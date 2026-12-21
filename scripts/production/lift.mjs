// Reopen a public-tool authored lift study. Exercise the inspector and native
// tools against the downloaded source in a second clean profile.
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { go, choose, button } from '../../tests/browser/ui.mjs'

const url = process.env.STUDIO_URL || 'http://127.0.0.1:5326/kinetic-studio/'
const dir = process.env.OUT || '.test/p23/lift'
const project = resolve(process.env.LIFT || '.test/p23/lift/study.kinetic.json')
const master = JSON.parse(await readFile(project))
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  viewport: { width: 1540, height: 1040 },
  baseURL: url,
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(11000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const shot = (name) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 94 })
const call = (name, args = {}) => page.webmcp.callTool(name, args)
try {
  await go(page)
  await page.webmcp.tools()
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await chooser).setFiles(project)
  await button(page, master.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const { projectId, revision, nodes } = await call('studio_describe')
  assert.equal(nodes, master.nodes.length)
  await button(page, 'Collapse timeline').click()
  await button(page, 'Motion').click()
  const reads = []
  for (const [time, name, label] of [
    [0, 'cable', 'Main hoist Cable'],
    [2, 'ik', 'reach Two-bone IK'],
  ]) {
    await call('timeline_control', { projectId, revision, playing: false, time })
    await button(page, label).click()
    await page.locator('.mechActions').scrollIntoViewIfNeeded()
    const result = await call('scene_inspect', { detail: 'mechanics', time })
    reads.push(result)
    await shot(name)
  }
  const check = await call('scene_validate', {
    times: [0, 1.25, 2],
    ids: ['wheel', 'drum'],
    interference: { mode: 'mesh', pairs: [['wheel', 'drum']] },
  })
  await writeFile(dir + '/results.json', JSON.stringify({ reads, check, errors }, null, 2))
  assert.equal(check.valid, true)
  const get = (i, id) => reads[i].items.find((r) => r.constraint?.id === id).reading
  assert.ok(Math.abs(get(0, 'hoist').length - get(1, 'hoist').length - 30) < 1e-8)
  assert.ok(get(1, 'reach').residual < 1e-10)
  assert.deepEqual(errors, [])
  console.log('Passed both poses and three clearance samples')
} catch (error) {
  console.log((await page.locator('.inspector').innerText()).slice(-900))
  await shot('problem')
  throw error
} finally {
  await browser.close()
}
