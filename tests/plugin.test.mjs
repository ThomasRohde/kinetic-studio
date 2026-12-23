import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { packPlugin, site } from '../scripts/plugin/pack.ts'
import { candidates } from '../plugin/server/chrome.mjs'
import { savePictures } from '../plugin/server/pictures.mjs'
import { claimProfile } from '../plugin/server/profile.mjs'
import { toolResult } from '../plugin/server/result.mjs'
import { publicSite, siteUrl } from '../plugin/server/studio.mjs'

let home
beforeEach(() => (home = mkdtempSync(path.join(tmpdir(), 'kinetic-plugin-'))))
afterEach(() => rmSync(home, { recursive: true, force: true }))

it('loads Studio only from https or this computer', () => {
  expect(siteUrl({}).href).toBe(publicSite)
  expect(siteUrl({ KINETIC_STUDIO_URL: 'http://127.0.0.1:5189/kinetic-studio?x=1#y' }).href).toBe(
    'http://127.0.0.1:5189/kinetic-studio/',
  )
  expect(() => siteUrl({ KINETIC_STUDIO_URL: 'http://example.com/' })).toThrow('https')
  expect(() => siteUrl({ KINETIC_STUDIO_URL: 'file:///tmp/' })).toThrow('https')
})

it('looks for Chrome before Edge in the usual Windows folders', () => {
  const list = candidates('win32', { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' })
  expect(list[0]).toBe('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  expect(list).toContain('C:\\Users\\a\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')
  expect(list.findIndex((f) => f.includes('Edge'))).toBe(3)
})

it('keeps the main profile for the next session after a crash', () => {
  // This process is the owner's parent, so it is alive and is not this one.
  writeFileSync(path.join(home, 'profile.lock'), String(process.ppid))
  const second = claimProfile(home)
  expect(second.slot).toBe(2)
  second.release()
  expect(existsSync(path.join(home, 'profile-2.lock'))).toBe(false)
  writeFileSync(path.join(home, 'profile.lock'), '99999999')
  const first = claimProfile(home)
  expect(first.slot).toBe(1)
  first.release()
  const other = claimProfile(home)
  first.release()
  expect(existsSync(path.join(home, 'profile.lock'))).toBe(true)
  other.release()
})

it('gives two sessions different profiles when both find an old lock', async () => {
  const module = JSON.stringify(new URL('../plugin/server/profile.mjs', import.meta.url).href)
  const code = `import { claimProfile } from ${module}
    let mine
    process.on('message', (root) => {
      if (root) process.send((mine = claimProfile(root)).slot)
      else process.send(mine.release() ?? 0)
    })
    process.send('ready')`
  const sessions = [0, 1].map(() =>
    spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: [0, 1, 2, 'ipc'] }),
  )
  const reply = (child) => new Promise((resolve) => child.once('message', resolve))
  const ask = (message) =>
    Promise.all(
      sessions.map((child) => {
        const answer = reply(child)
        child.send(message)
        return answer
      }),
    )
  try {
    await Promise.all(sessions.map(reply))
    for (let round = 0; round < 400; round++) {
      writeFileSync(path.join(home, 'profile.lock'), '99999999')
      const slots = await ask(home)
      expect(new Set(slots).size, 'round ' + round).toBe(2)
      await ask('')
    }
  } finally {
    for (const child of sessions) child.kill()
  }
})

it('saves each picture as a file and names it', () => {
  expect(savePictures([{ type: 'text', text: 'a' }], home)).toEqual([])
  const [note] = savePictures([{ type: 'image', mimeType: 'image/png', data: 'AAEC' }], home)
  const file = note.text.match(/Studio: (.*?\.png)/)[1]
  expect([...readFileSync(file)]).toEqual([0, 1, 2])
})

it('passes pictures through and marks refusals as errors', () => {
  const image = { type: 'image', mimeType: 'image/png', data: 'aa' }
  expect(toolResult({ content: [image] })).toEqual({ content: [image], isError: false })
  expect(toolResult({ ok: false, code: 'conflict' }).isError).toBe(true)
  expect(JSON.parse(toolResult({ ok: true, revision: 2 }).content[0].text).revision).toBe(2)
})

it('lists the tools without opening a browser', async () => {
  const child = spawn(process.execPath, ['plugin/server/index.mjs'], {
    env: { ...process.env, KINETIC_HOME: home, KINETIC_CHROME: path.join(home, 'missing') },
  })
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const ask = async (message) => {
    child.stdin.write((typeof message === 'string' ? message : JSON.stringify(message)) + '\n')
    return JSON.parse((await replies.next()).value)
  }
  const hello = await ask({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
  expect(hello.result.protocolVersion).toBe('2025-06-18')
  const { result } = await ask({ id: 2, method: 'tools/list' })
  const saved = JSON.parse(readFileSync('plugin/server/tools.json', 'utf8'))
  expect(result.tools.map((t) => t.name)).toEqual(['studio_window', ...saved.map((t) => t.name)])
  expect((await ask('{')).error.code).toBe(-32700)
  expect((await ask({ id: 3, method: 'constructor' })).error.code).toBe(-32601)
  const failed = await ask({ id: 4, method: 'tools/call', params: { name: 'studio_describe' } })
  expect(failed.result.isError).toBe(true)
  expect(failed.result.content[0].text).toContain('KINETIC_CHROME')
  const exit = new Promise((resolve) => child.on('exit', resolve))
  child.stdin.end()
  expect(await exit).toBe(0)
})

it('packs the same zip each time and pins it in the catalog', () => {
  const { zip, catalog } = packPlugin(path.resolve('plugin'))
  expect(packPlugin(path.resolve('plugin')).catalog).toBe(catalog)
  const files = unzipSync(zip)
  expect(Object.keys(files).every((name) => name.startsWith('kinetic-studio/'))).toBe(true)
  for (const name of ['.claude-plugin/plugin.json', '.mcp.json', 'server/index.mjs', 'LICENSE'])
    expect(Buffer.from(files['kinetic-studio/' + name])).toEqual(readFileSync('plugin/' + name))
  const [entry] = JSON.parse(catalog).plugins
  expect(site).toBe(publicSite)
  expect(entry.source.url.startsWith(site + 'plugin/kinetic-studio-plugin.zip')).toBe(true)
  expect(entry.source.sha256).toBe(createHash('sha256').update(zip).digest('hex'))
  expect(entry.version).toBeUndefined()
})
