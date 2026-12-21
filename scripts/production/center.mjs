import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { go, button } from '../../tests/browser/ui.mjs'

const dir = process.env.OUT || '.test/p23/center'
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5329/kinetic-studio/'
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1540, height: 1010 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(20000)
const call = (name, args = {}) => page.webmcp.callTool(name, args)
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') problems.push(e.text().slice(0, 200))
})
const shot = (name) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 94 })
const download = async (label, name) => {
  const event = page.waitForEvent('download')
  await button(page, label).click()
  const file = await event
  const path = resolve(dir, name)
  await file.saveAs(path)
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}
try {
  await go(page, './?example=rigger')
  await page.webmcp.tools()
  const { projectId, revision, nodes } = await call('studio_describe')
  const ask = (action, args = {}) => call('project_export', { projectId, revision, action, ...args })
  console.log(nodes, 'nodes')
  await call('timeline_control', { projectId, revision, playing: false, time: 2.5 })
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog', { name: 'Export' })
  await button(dialog, 'Animation MP4 or WebM').click()
  await page.getByAltText('Output framing preview').waitFor()
  await button(page, 'Safe areas').click()
  for (const [width, height] of [
    [1540, 1010],
    [832, 760],
    [390, 714],
    [1250, 680],
  ]) {
    await page.setViewportSize({ width, height })
    await shot('video-' + width)
    await expect(button(page, 'Download')).toBeInViewport()
    await expect(dialog.locator('.outputPreview')).toHaveCount(1)
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(3)
  }
  await page.setViewportSize({ width: 1490, height: 920 })
  await button(dialog, 'Game asset GLB · ZIP').click()
  await page.getByAltText('Output framing preview').waitFor()
  await shot('runtime')
  await button(dialog, 'Clearances').click()
  await button(dialog, 'Pair').click()
  await shot('study')
  await button(dialog, 'Cancel').click()
  const a = await ask('start', { format: 'animated', options: { aspect: 16 / 9 } })
  expect(a.ok).toBe(true)
  console.log(a.estimate.profile, a.estimate.outputBytes)
  await expect
    .poll(async () => (await ask('status', { jobId: a.jobId })).status, { timeout: 40000 })
    .toBe('complete')
  await ask('review', { jobId: a.jobId })
  await expect(dialog).toBeVisible()
  await shot('ready')
  const first = await download('Download', 'first.glb')
  const second = await download('Download again', 'second.glb')
  expect(first).toBe(second)
  await shot('retried')
  console.log('Reissued GLB', first)
  await button(dialog, 'Release').click()
  await expect(dialog.getByText('No jobs in this project.', { exact: false })).toBeVisible()
  await button(dialog, 'Done').click()
  expect((await ask('list')).jobs).toHaveLength(0)
  expect(problems).toEqual([])
} catch (error) {
  await shot('failure')
  console.log(problems)
  throw error
} finally {
  await writeFile(dir + '/errors.json', JSON.stringify(problems))
  await browser.close()
}
