// SPDX-License-Identifier: GPL-3.0-or-later
// One Studio window, opened on the first call and reopened if the user closes it.
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { findBrowser, rememberBrowser } from './browser.mjs'
import { Chrome } from './chrome.mjs'
import { Output } from './output.mjs'
import { claimProfile, home } from './profile.mjs'
import { registrar } from './registrar.mjs'

export const publicSite = 'https://thomasrohde.github.io/kinetic-studio/'

export function siteUrl(env = process.env) {
  const url = new URL(env.KINETIC_STUDIO_URL || publicSite)
  const local = ['127.0.0.1', 'localhost'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw Error('KINETIC_STUDIO_URL must use https, or http on this computer.')
  url.search = url.hash = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

export class Studio {
  #opening
  #loading
  #calls = 0
  /** How many windows this session has opened. */
  windows = 0
  constructor({ env = process.env, onTools = () => {} } = {}) {
    this.env = env
    this.site = siteUrl(env)
    this.onTools = onTools
  }

  get isOpen() {
    return !!this.page && !this.chrome.closed
  }

  /** Resolve with true if this call opened a window with its own query. A call
   * that joins another call's opening gets false. */
  async open(query = '') {
    // The page exists before Studio is ready, so an opening in progress comes first.
    if (this.#opening) {
      await this.#opening
      return false
    }
    if (this.isOpen) return false
    await (this.#opening = this.#start(query).finally(() => (this.#opening = undefined)))
    return true
  }

  async #start(query) {
    // A closed tab can leave the browser process behind on some systems.
    await this.close()
    this.profile = claimProfile(home(this.env))
    try {
      const file = findBrowser(this.profile.folder, this.env)
      const noDisplay = process.platform === 'linux' && !this.env.DISPLAY && !this.env.WAYLAND_DISPLAY
      this.headless = this.env.KINETIC_HEADLESS === '1' || noDisplay
      // Nobody can choose a folder in a hidden window, so the plugin supplies one.
      // In a visible window, only the user can start a session that saves files.
      this.output = this.headless ? new Output(path.join(home(this.env), 'output')) : undefined
      this.chrome = Chrome.launch(file, this.profile.folder, {
        headless: this.headless,
        extra: this.env.KINETIC_NO_SANDBOX === '1' ? ['--no-sandbox'] : [],
      })
      // Let the next session use these projects as soon as the browser stops.
      this.chrome.onEnd = this.profile.release
      await this.chrome.send('Target.setDiscoverTargets', { discover: true })
      rememberBrowser(this.profile.folder, file)
      let target
      for (let i = 0; i < 100 && !target; i++) {
        const { targetInfos } = await this.chrome.send('Target.getTargets')
        target = targetInfos.find((t) => t.type === 'page')
        if (!target) await wait(50)
      }
      if (!target) throw Error('The browser opened no window.')
      const { sessionId } = await this.chrome.send('Target.attachToTarget', {
        targetId: target.targetId,
        flatten: true,
      })
      this.chrome.on(({ method, params }) => {
        if (method !== 'Target.targetDestroyed' || params.targetId !== target.targetId) return
        this.page = undefined
        // On some systems the browser stays after its last window closes.
        void this.#closeIfEmpty().catch(() => {})
      })
      this.page = sessionId
      await this.#send('Page.enable')
      const { origin, pathname } = this.site
      await this.#send('Page.addScriptToEvaluateOnNewDocument', {
        source: `(${registrar})(${[origin, pathname, this.output?.folder ?? null].map((v) => JSON.stringify(v)).join()})`,
      })
      if (this.output) void this.#serveFiles()
      await this.navigate(query)
      this.windows++
    } catch (error) {
      await this.close()
      throw error
    }
  }

  async #closeIfEmpty() {
    const { chrome } = this
    const { targetInfos } = await chrome.send('Target.getTargets')
    if (!targetInfos.some((t) => t.type === 'page')) await chrome.close()
  }

  #send(method, params) {
    if (!this.page) return Promise.reject(Error('The Studio window closed.'))
    return this.chrome.send(method, params, this.page)
  }

  async #evaluate(expression) {
    const { result, exceptionDetails } = await this.#send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails)
      throw Error(exceptionDetails.exception?.description?.split('\n')[0] ?? exceptionDetails.text)
    return result.value
  }

  /** Load Studio and wait until it has registered its tools. Other calls wait too. */
  navigate(query = '') {
    const loading = this.#load(query).finally(() => {
      if (this.#loading === loading) this.#loading = undefined
    })
    return (this.#loading = loading)
  }

  async #load(query) {
    const { errorText } = await this.#send('Page.navigate', { url: this.site.href + query })
    if (errorText) throw Error('Could not load ' + this.site.href + ' (' + errorText + ').')
    await this.#settle()
  }

  /** Write the files that Studio saves, until the window closes. */
  async #serveFiles() {
    const { page, output } = this
    while (this.page === page) {
      // A reload ends this call at any time. Then wait for the next page.
      const request = await this.#evaluate('__kineticPlugin.nextFile()').catch(() => {})
      if (!request) {
        await wait(100)
        continue
      }
      const { id } = request
      let value, failure
      try {
        value = await output.handle(request, (offset, length) =>
          this.#evaluate(`__kineticPlugin.readFile(${id},${offset},${length})`),
        )
      } catch (error) {
        failure = { name: error.name, message: error.message }
      }
      if (this.page !== page) return
      await this.#evaluate(
        `__kineticPlugin.answerFile(${id},${JSON.stringify(value ?? null)},${JSON.stringify(failure ?? null)})`,
      ).catch(() => {})
    }
  }

  /** Explain an address that can never work, before the long wait ends. */
  async #checkAddress() {
    const found = await this.#evaluate(
      `(() => {
      if (document.readyState !== 'complete') return
      const { responseStatus: status } = performance.getEntriesByType('navigation')[0] ?? {}
      const script = document.querySelector('script[type=module][src]')?.getAttribute('src')
      return { status, script: script && new URL(script, location.href).pathname }
    })()`,
    ).catch(() => undefined)
    if (!found) return
    const { href, pathname } = this.site
    if (found.status >= 400)
      throw Error('The Studio address ' + href + ' answered with HTTP ' + found.status + '.')
    if (!found.script) throw Error('The page at ' + href + ' is not Kinetic Studio.')
    // A build puts its code in assets/ directly below its base path.
    const base = /^(.*\/)assets\/[^/]+$/.exec(found.script)?.[1]
    if (base ? base !== pathname : !found.script.startsWith(pathname))
      throw Error(
        `The page at ${href} loads its code from ${found.script}, not from ${pathname}. ` +
          'This Studio build has another base path. Serve it there and set KINETIC_STUDIO_URL to that address.',
      )
  }

  async #settle() {
    let count = 0
    for (const end = Date.now() + 45000; Date.now() < end; await wait(100)) {
      const tools = await this.#evaluate('globalThis.__kineticPlugin?.list()').catch((error) => {
        if (!this.isOpen) throw error
      })
      // All tools register together. Two equal readings mean the list is complete.
      if (tools?.length && tools.length === count) return this.onTools(tools)
      count = tools?.length ?? 0
      if (!count) await this.#checkAddress()
    }
    const shown = await this.#evaluate('document.body?.innerText.trim().slice(0, 240)').catch(() => '')
    throw Error(
      'Studio did not offer its tools.' + (shown ? ' The page shows: ' + JSON.stringify(shown) : ''),
    )
  }

  /** Let autosave finish, so that a new project cannot cut it short. */
  async saved() {
    for (const end = Date.now() + 15000; Date.now() < end; await wait(100)) {
      const state = await this.#evaluate('globalThis.__kineticPlugin?.storage()')
      if (state === 'issue') return false
      if (state !== 'saving') return true
    }
    return false
  }

  async call(name, input, signal) {
    const opened = await this.open()
    await this.#loading
    // The user may have followed a link or reloaded the page.
    if (!opened && !(await this.#evaluate('!!globalThis.__kineticPlugin?.list().length'))) {
      const here = await this.#evaluate('location.href')
      if (here.startsWith(this.site.href)) await this.#settle().catch(() => {})
      else await this.navigate()
    }
    signal?.throwIfAborted()
    const id = ++this.#calls
    const cancel = () => this.#evaluate(`__kineticPlugin.cancel(${id})`).catch(() => {})
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      return await this.#evaluate(
        `__kineticPlugin.call(${id},${JSON.stringify(name)},${JSON.stringify(input ?? {})})`,
      )
    } catch (error) {
      if (!this.isOpen || /navigated|context/i.test(error.message)) error.interrupted = true
      throw error
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }

  async focus() {
    await this.#send('Page.bringToFront')
  }

  async close() {
    const { chrome, profile } = this
    this.page = this.chrome = this.profile = undefined
    await chrome?.close()
    profile?.release()
  }
}
