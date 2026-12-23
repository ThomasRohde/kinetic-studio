// Pass a trusted, unpacked 2.4.1 production build. Uses a disposable context for each player.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, mkdtemp, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { session, collect } from './collect.mjs'

const old = await realpath(process.argv[2] || '.test/baseline')
const current = await realpath('dist')
assert.notEqual(old, current)
const base = 'http://127.0.0.1:49157/kinetic-studio/'
await mkdir('.test/adapter', { recursive: true })
const folder = await mkdtemp('.test/adapter/legacy-')
const file = path.resolve(folder, 'gantry.zip')
const s = await session({ input: '.test/adapter/gantry.kinetic.json', authorize: true })
try {
  const { result } = await s.build({ profile: 'bundle', collisionIds: ['power_box', 'gate0', 'gate2'] })
  await collect(s, result, file)
  assert.deepEqual(s.events, { dialogs: 0, downloads: 0, errors: [] })
  console.log('Legacy output', result.bytes, result.artifact.sha256)
} finally {
  await s.close()
}
const assets = path.join(old, 'assets')
const archive = (await readdir(assets)).find((f) => /^marlow-[\w-]+\.zip$/.test(f))
assert(archive, 'Expected bundled Marlow runtime project')
const browser = await chromium.launch({
  channel: process.env.KINETIC_BROWSER || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const [dist, input, expected] of [
    [old, file, 'Gantry'],
    [current, path.join(assets, archive), 'Marlow'],
  ]) {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const issues = []
    page.on('pageerror', (e) => issues.push(e.message))
    await page.context().route('**/*', async (r) => {
      const url = r.request().url().split('?')[0]
      if (!url.startsWith(base) || r.request().method() !== 'GET') return r.abort()
      const rel = url.slice(base.length)
      if (!/^[a-zA-Z0-9._/-]+$/.test(rel) || rel.includes('..')) return r.abort()
      const loc = path.resolve(dist, rel === 'runtime/' ? 'runtime/index.html' : rel)
      if (!loc.startsWith(dist + path.sep)) return r.abort()
      await r.fulfill({ path: loc }).catch(() => r.abort())
    })
    await page.goto(base + 'runtime/')
    await page.getByRole('heading', { name: /Marlow/ }).waitFor()
    const check = async (input, expected) => {
      await page.locator('#files').setInputFiles(input)
      await page.getByRole('heading', { name: new RegExp(expected, 'i') }).waitFor({ timeout: 15000 })
      for (const level of ['Medium', 'Distant', 'Collision', 'Full']) {
        const button = page.getByRole('button', { name: level, exact: true })
        await button.click()
        await page.locator('#source').filter({ hasText: level }).waitFor()
        assert.equal(await button.getAttribute('aria-pressed'), 'true')
      }
      if (await page.getByRole('button', { name: 'Pause', exact: true }).isVisible())
        await page.locator('#play').click()
      const before = await page.locator('#time').textContent()
      await page.getByRole('button', { name: 'Play', exact: true }).click()
      await page.locator('#time').filter({ hasText: before }).waitFor({ state: 'hidden', timeout: 6000 })
      await page.getByRole('button', { name: 'Pause', exact: true }).click()
    }
    // Switch away from the sample before checking a reload of the old delivery.
    if (dist === current) await check(file, 'Gantry')
    await check(input, expected)
    assert.deepEqual(issues, [])
    console.log(
      dist === old ? 'Baseline player' : 'Current player',
      expected,
      'four levels and playback passed',
    )
    await page.close()
  }
} finally {
  await browser.close()
}
