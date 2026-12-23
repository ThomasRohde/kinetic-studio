// SPDX-License-Identifier: GPL-3.0-or-later
// Starts Chrome and speaks the DevTools protocol over a private pipe. A pipe,
// unlike a debugging port, cannot be reached by other programs or web pages.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const windowsFolders = (env) =>
  [
    env.PROGRAMFILES || 'C:\\Program Files',
    env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
    env.LOCALAPPDATA,
  ].filter(Boolean)

/** Every place to look for a browser, best first. */
export function candidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const folders = windowsFolders(env)
    return [
      ...folders.map((f) => path.win32.join(f, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...folders.map((f) => path.win32.join(f, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ]
  }
  if (platform === 'darwin')
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']
  const folders = (env.PATH || '/usr/bin').split(':').filter(Boolean)
  return names.flatMap((name) => folders.map((folder) => path.posix.join(folder, name)))
}

export function findChrome(env = process.env) {
  if (env.KINETIC_CHROME) {
    if (!existsSync(env.KINETIC_CHROME)) throw Error('KINETIC_CHROME does not point to a file.')
    return env.KINETIC_CHROME
  }
  const found = candidates(process.platform, env).find((file) => existsSync(file))
  if (!found)
    throw Error(
      'Chrome or Edge was not found. Install Google Chrome, or set KINETIC_CHROME to the browser file.',
    )
  return found
}

/** A minimal DevTools connection. Messages are JSON, separated by a zero byte. */
export class Chrome {
  #next = 1
  #waiting = new Map()
  #listeners = new Set()
  #buffer = []
  closed = false
  ready = false

  constructor(child) {
    this.child = child
    this.output = child.stdio[3]
    child.stdio[4].on('data', (chunk) => this.#read(chunk))
    // The exit event follows a broken pipe and gives the reason.
    for (const stream of [child.stdio[3], child.stdio[4]]) stream.on('error', () => {})
    child.on('error', (error) => this.#end(error))
    child.on('exit', (code) => this.#end(this.ready ? undefined : Error('Exit code ' + code + '.')))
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
    return new Chrome(spawn(file, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }))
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
