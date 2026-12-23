// SPDX-License-Identifier: GPL-3.0-or-later
// Starts Chrome and speaks the DevTools protocol over a private pipe. A pipe,
// unlike a debugging port, cannot be reached by other programs or web pages.
import { spawn } from 'node:child_process'

const sandboxHelp =
  'Start Claude as a normal user. In a container that you trust, you can set KINETIC_NO_SANDBOX=1 instead.'

export function startError(code, text) {
  if (/running as root without --no-sandbox/i.test(text))
    return Error('Chrome does not run as root with its sandbox. ' + sandboxHelp)
  if (/no usable sandbox|sandbox_host_linux|setuid sandbox/i.test(text))
    return Error('This system does not permit the Chrome sandbox. ' + sandboxHelp)
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1)
  return Error('Exit code ' + code + '.' + (line ? ' ' + line.slice(0, 300) : ''))
}

/** A minimal DevTools connection. Messages are JSON, separated by a zero byte. */
export class Chrome {
  #next = 1
  #waiting = new Map()
  #listeners = new Set()
  #buffer = []
  #errors = ''
  closed = false
  ready = false

  constructor(child) {
    this.child = child
    this.output = child.stdio[3]
    child.stdio[4].on('data', (chunk) => this.#read(chunk))
    // The exit event follows a broken pipe and gives the reason.
    for (const stream of [child.stdio[3], child.stdio[4]]) stream.on('error', () => {})
    child.stdio[2]?.setEncoding('utf8').on('data', (text) => {
      if (!this.ready) this.#errors = (this.#errors + text).slice(-4000)
    })
    child.on('error', (error) => this.#end(error))
    child.on('exit', (code) => {
      if (this.ready) return this.#end()
      // The last error text can arrive after the exit event.
      const fail = () => this.#end(startError(code, this.#errors))
      child.once('close', fail)
      setTimeout(fail, 500).unref()
    })
  }

  static launch(file, profile, { headless = false, extra = [] } = {}) {
    const args = [
      '--remote-debugging-pipe',
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      // Claude's own window normally covers this one. Keep rendering behind it.
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--window-size=1480,940',
      ...(headless ? ['--headless=new', '--enable-unsafe-swiftshader'] : []),
      ...extra,
      'about:blank',
    ]
    return new Chrome(spawn(file, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }))
  }

  #read(chunk) {
    let start = 0
    for (let end; (end = chunk.indexOf(0, start)) !== -1; start = end + 1) {
      this.#buffer.push(chunk.subarray(start, end))
      const text = Buffer.concat(this.#buffer).toString('utf8')
      this.#buffer = []
      this.#receive(JSON.parse(text))
    }
    if (start < chunk.length) this.#buffer.push(chunk.subarray(start))
  }

  #receive(message) {
    this.ready = true
    if (!message.id) {
      for (const listener of this.#listeners) listener(message)
      return
    }
    const waiting = this.#waiting.get(message.id)
    this.#waiting.delete(message.id)
    if (message.error) waiting?.reject(Error(message.error.message))
    else waiting?.resolve(message.result)
  }

  #end(error) {
    if (this.closed) return
    this.closed = true
    this.onEnd?.()
    for (const { reject } of this.#waiting.values())
      reject(Error(error ? 'The browser did not start. ' + error.message : 'The Studio window closed.'))
    this.#waiting.clear()
  }

  on(listener) {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(Error('The Studio window closed.'))
    const id = this.#next++
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject })
      this.output.write(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + '\0')
    })
  }

  async close() {
    if (this.closed) return
    const gone = new Promise((resolve) => this.child.once('exit', resolve))
    this.send('Browser.close').catch(() => {})
    const timer = setTimeout(() => this.child.kill(), 4000)
    await gone
    clearTimeout(timer)
  }
}
