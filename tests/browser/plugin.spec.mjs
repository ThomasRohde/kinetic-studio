// Runs the Claude plugin's server against this build, in its own browser.
import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { registrar } from '../../plugin/server/registrar.mjs'
import { Studio } from '../../plugin/server/studio.mjs'
import { choose, go } from './ui.mjs'

/** A quiet stereo WAV, larger than one inline import. */
function tone(seconds, rate = 48000) {
  const n = seconds * rate,
    out = Buffer.alloc(44 + n * 4)
  out.write('RIFF')
  out.writeUInt32LE(36 + n * 4, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n * 2; i++) out.writeInt16LE(Math.round(3000 * Math.sin(i / 40)), 44 + i * 2)
  return out
}

test('Claude plugin serves the live tools and keeps the project', async ({ baseURL, playwright }, info) => {
  test.skip(process.platform === 'win32', 'The browser wrapper is a shell script.')
  // Test runners often lack Chrome's sandbox. The plugin itself never turns it off.
  const chrome = info.outputPath('chrome')
  await writeFile(chrome, `#!/bin/sh\nexec '${playwright.chromium.executablePath()}' --no-sandbox "$@"\n`)
  await chmod(chrome, 0o755)
  const env = {
    ...process.env,
    KINETIC_HOME: info.outputPath('home'),
    KINETIC_HEADLESS: '1',
    KINETIC_CHROME: path.resolve(chrome),
    KINETIC_STUDIO_URL: baseURL,
  }
  const child = spawn(process.execPath, ['plugin/server/index.mjs'], {
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const waiting = new Map()
  const notices = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    if (message.id) waiting.get(message.id)(message.result)
    else notices.push(message.method)
  })
  let next = 0
  const ask = (method, params) =>
    new Promise((resolve) => {
      waiting.set(++next, resolve)
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: next, method, params }) + '\n')
    })
  const call = async (name, input = {}) => {
    const result = await ask('tools/call', { name, arguments: input })
    return { ...JSON.parse(result.content[0].text), blocks: result.content }
  }
  try {
    await ask('initialize', { protocolVersion: '2025-06-18' })
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    expect(await call('studio_window', { action: 'new' })).toMatchObject({ ok: true })
    const { tools } = await ask('tools/list')
    const saved = JSON.parse(await readFile('plugin/server/tools.json', 'utf8'))
    expect(tools.slice(2), 'Run npm run plugin:tools').toEqual(saved)
    expect(notices).toEqual([])

    const start = await call('studio_describe')
    expect(start.nodes).toBe(0)
    const gear = { kind: 'gear', teeth: 24, module: 1, height: 5, bore: 3 }
    const made = await call('scene_apply', {
      projectId: start.projectId,
      revision: start.revision,
      commands: [{ op: 'create', node: { id: 'driver', name: 'Driver', geometry: gear } }],
    })
    expect(made.changed).toEqual(['driver'])
    const shot = await call('scene_capture', { inline: true, width: 240, height: 160 })
    expect(shot.blocks.map((block) => block.type)).toEqual(['text', 'image', 'text'])
    expect(shot.blocks[2].text).toContain('pictures')

    // Music made on this computer goes to the project without a copy in the chat.
    const music = info.outputPath('music.wav')
    await writeFile(music, tone(2))
    const stamp = { projectId: start.projectId, revision: made.revision }
    const added = await call('studio_import', { ...stamp, path: path.resolve(music) })
    expect(added, JSON.stringify(added)).toMatchObject({ ok: true, assets: [{ name: 'music.wav' }] })
    const placed = await call('scene_apply', {
      projectId: start.projectId,
      revision: added.revision,
      commands: [{ op: 'soundtrack', id: 'music', patch: { assetId: added.assets[0].id } }],
    })
    expect(placed).toMatchObject({ ok: true })
    for (const file of ['music.wav', info.outputPath('missing.wav'), path.resolve('package.json')])
      expect(await call('studio_import', { ...stamp, path: file })).toMatchObject({
        ok: false,
        code: 'invalid',
      })

    // A new project must wait for autosave, and closing must not lose work.
    expect(await call('studio_window', { action: 'new' })).toMatchObject({ ok: true })
    expect((await call('studio_describe')).projectId).not.toBe(start.projectId)
    expect((await call('studio_window', { action: 'close' })).open).toBe(false)
    const restored = await call('studio_describe')
    expect(restored.ok).toBe(true)

    // A new project asked for while another call opens the window is not lost.
    await call('studio_window', { action: 'close' })
    const [, joined] = await Promise.all([
      call('studio_window', { action: 'open' }),
      call('studio_window', { action: 'new' }),
    ])
    expect(joined.ok).toBe(true)
    expect((await call('studio_describe')).projectId).not.toBe(restored.projectId)

    // Closing waits for a call that is still opening the window.
    await call('studio_window', { action: 'close' })
    const [described, closed] = await Promise.all([
      call('studio_describe'),
      call('studio_window', { action: 'close' }),
    ])
    expect(described.ok).toBe(true)
    expect(closed).toMatchObject({ ok: true, open: false })
    expect(existsSync(path.join(env.KINETIC_HOME, 'profile.lock'))).toBe(false)
  } finally {
    const exit = new Promise((resolve) => child.on('exit', resolve))
    child.stdin.end()
    expect(await exit).toBe(0)
  }
})

// Speak to the plugin's server as Claude does, with a hidden window.
function hidden(env) {
  const child = spawn(process.execPath, ['plugin/server/index.mjs'], {
    env: { ...process.env, KINETIC_HEADLESS: '1', KINETIC_NO_SANDBOX: '1', ...env },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const waiting = new Map()
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    waiting.get(message.id)?.(message.result)
  })
  let next = 0
  return {
    call: async (name, input = {}) => {
      const result = await new Promise((resolve) => {
        waiting.set(++next, resolve)
        const params = { name, arguments: input }
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: next, method: 'tools/call', params }) + '\n')
      })
      return JSON.parse(result.content[0].text)
    },
    stop: async () => {
      const exit = new Promise((resolve) => child.on('exit', resolve))
      child.stdin.end()
      expect(await exit).toBe(0)
    },
  }
}

test('A hidden plugin window saves models to its own folder with no person', async ({
  baseURL,
  page,
  playwright,
}, info) => {
  const home = info.outputPath('home')
  const output = path.join(home, 'output')
  const { call, stop } = hidden({
    KINETIC_HOME: home,
    KINETIC_CHROME: playwright.chromium.executablePath(),
    KINETIC_STUDIO_URL: baseURL,
  })
  try {
    expect(await call('studio_window', { action: 'new' })).toMatchObject({ visible: false, output })
    const start = await call('studio_describe')
    expect(start.unattendedSession).toMatchObject({ active: true, startedBy: 'host', folder: output })
    expect(existsSync(output)).toBe(false)
    const gear = { kind: 'gear', teeth: 24, module: 1, height: 5, bore: 3 }
    const { projectId, revision } = await call('scene_apply', {
      projectId: start.projectId,
      revision: start.revision,
      commands: [
        { op: 'create', node: { id: 'driver', name: 'Driver', geometry: gear } },
        { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'driver', speed: 45 } },
      ],
    })
    const save = (format, name) =>
      call('project_export', { projectId, revision, action: 'save', format, name })
    expect(await save('animated', '../driver')).toMatchObject({ ok: false })
    expect(await save('animated', 'driver')).toMatchObject({ saved: 'driver.glb', folder: output })
    expect(await save('project', 'driver')).toMatchObject({ saved: 'driver.kinetic.json' })

    // Reloading the page must connect the folder again and keep both files.
    await call('studio_window', { action: 'new' })
    const again = await call('studio_describe')
    const empty = { projectId: again.projectId, revision: again.revision }
    const second = { ...empty, action: 'save', format: 'project', name: 'driver' }
    expect(await call('project_export', second)).toMatchObject({ saved: 'driver 2.kinetic.json' })
    expect(
      await call('asset_import', { ...empty, action: 'url', media: 'model', url: 'https://a.example/x.glb' }),
    ).toMatchObject({ ok: false, code: 'permission' })
  } finally {
    await stop()
  }
  const glb = await readFile(path.join(output, 'driver.glb'))
  const model = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString())
  expect(glb.readUInt32LE(8)).toBe(glb.length)
  expect(model.animations.length).toBeGreaterThan(0)
  expect(JSON.stringify(model.nodes)).toContain('Driver')
  await go(page)
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await chooser).setFiles(path.join(output, 'driver.kinetic.json'))
  await expect(page.getByRole('treeitem', { name: /Driver/ })).toBeVisible()
})

test('A hidden window that reloads by itself still saves', async ({ baseURL, playwright }, info) => {
  const studio = new Studio({
    env: {
      ...process.env,
      KINETIC_HEADLESS: '1',
      KINETIC_NO_SANDBOX: '1',
      KINETIC_HOME: info.outputPath('home'),
      KINETIC_CHROME: playwright.chromium.executablePath(),
      KINETIC_STUDIO_URL: baseURL,
    },
  })
  const evaluate = (expression) =>
    studio.chrome.send('Runtime.evaluate', { expression, returnByValue: true }, studio.page)
  const save = async () => {
    const { projectId, revision } = await studio.call('studio_describe')
    const file = { action: 'save', format: 'project', name: 'spare' }
    return studio.call('project_export', { projectId, revision, ...file })
  }
  try {
    expect(await save()).toMatchObject({ saved: 'spare.kinetic.json' })
    await evaluate('window.old = true, setTimeout(() => location.reload())')
    // The new page must be complete before the next call.
    const loaded = '!window.old && !!globalThis.__kineticPlugin?.list().length'
    await expect.poll(async () => (await evaluate(loaded).catch(() => {}))?.result.value).toBe(true)
    expect(await save()).toMatchObject({ saved: 'spare 2.kinetic.json' })
  } finally {
    await studio.close()
  }
})

test('A Studio build with another base path gets a clear error at once', async ({ playwright }, info) => {
  const server = createServer(async (request, response) => {
    if (request.url !== '/') return response.writeHead(404).end('Not found')
    response.setHeader('content-type', 'text/html').end(await readFile('dist/index.html'))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const at = 'http://127.0.0.1:' + server.address().port
  try {
    for (const [route, message] of [
      ['/', /\/kinetic-studio\/.*another base path/],
      ['/missing/', /HTTP 404/],
    ]) {
      const { call, stop } = hidden({
        KINETIC_HOME: info.outputPath('home'),
        KINETIC_CHROME: playwright.chromium.executablePath(),
        KINETIC_STUDIO_URL: at + route,
      })
      const began = Date.now()
      expect((await call('studio_describe')).message).toMatch(message)
      expect(Date.now() - began).toBeLessThan(20_000)
      await stop()
    }
  } finally {
    server.close()
  }
})

test('The plugin still sees unsaved work in presentation mode', async ({ page, baseURL }) => {
  const { origin, pathname } = new URL(baseURL)
  await page.addInitScript(`(${registrar})(${JSON.stringify(origin)},${JSON.stringify(pathname)})`)
  await go(page)
  await expect.poll(() => page.evaluate(() => window.__kineticPlugin.list().length)).toBeGreaterThan(0)
  await page.keyboard.press('p')
  await expect(page.locator('.saveState')).toHaveCount(0)
  const storage = () => page.evaluate(() => window.__kineticPlugin.storage())
  expect(await storage()).toBe('saving')
  await expect(page.locator('.saveState')).toBeVisible()
  expect(await storage()).toBe('settled')
})
