// Runs the Claude plugin's server against this build, in its own browser.
import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { registrar } from '../../plugin/server/registrar.mjs'
import { go } from './ui.mjs'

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
    expect(tools.slice(1), 'Run npm run plugin:tools').toEqual(saved)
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
