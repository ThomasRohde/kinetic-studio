// Run against an isolated production preview. All modifications are confined
// to the disposable browser context. Pass --film for the full 600-frame movie.
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { button, choose, go } from '../../tests/browser/ui.mjs'

const url = process.env.STUDIO_URL || 'http://127.0.0.1:5368/kinetic-studio/'
const out = process.env.OUT || '.test/p23/foundry/browser'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
const report = { errors: [], outputs: {} }
async function fresh(path) {
  const page = await browser.newPage({
    baseURL: url,
    viewport: { width: 1600, height: 1040 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') report.errors.push(e.text().slice(0, 200))
  })
  await go(page, path)
  await page.webmcp.tools()
  return page
}
let page
const stamp = ({ projectId, revision }) => ({ projectId, revision })
async function call(name, args = {}) {
  const result = await page.webmcp.callTool(name, args)
  if (!result.ok) throw Error(name + ' ' + JSON.stringify(result).slice(0, 800))
  return result
}
async function capture(name, args) {
  const result = await page.webmcp.callTool('scene_capture', { inline: true, ...args })
  const image = result.content?.find((b) => b.type === 'image')
  if (!image) throw Error(name + ' capture failed ' + JSON.stringify(result).slice(0, 200))
  await writeFile(resolve(out, name + '.png'), Buffer.from(image.data, 'base64'))
}
async function verify(ridges, color) {
  const barrel = await call('geometry_inspect', { id: 'barrel', detail: 'parameters' })
  expect(barrel.parameters.items.find((p) => p.name === 'ridges').value).toBe(ridges)
  const lamp = await call('geometry_inspect', { id: 'warning', detail: 'regions' })
  const read = (part) => lamp.regions.items.find((r) => r.part === part)
  expect(read('led')).toMatchObject({ materialId: 'cyan', effective: color })
  expect(read('window').effective).toBe('quartz')
  const aged = await call('scene_inspect', { detail: 'palette', materialId: 'heat' })
  expect(aged.material.procedural.weather.oxidation).toBeCloseTo(0.61)
  expect(aged.material.mapping.reliefMask).toBe(true)
  return stamp(lamp)
}
async function deliver(format, options = {}) {
  const target = stamp(await call('scene_inspect'))
  const task = (action, params) => call('project_export', { ...target, action, ...params })
  const plan = await task('estimate', { format, options })
  expect(plan.estimate.feasible).toBe(true)
  const { jobId } = await task('start', { format, options })
  let last
  await expect
    .poll(
      async () => {
        last = await task('status', { jobId })
        return last.status
      },
      { timeout: format === 'video' ? 600000 : 90000, intervals: [250, 500, 1000, 2000] },
    )
    .toMatch(/^(complete|partial|cancelled|failed)$/)
  expect(last.status, JSON.stringify(last.error)).toBe('complete')
  await task('review', { jobId })
  const dialog = page.getByRole('dialog', { name: 'Export' })
  const download = page.waitForEvent('download')
  await button(dialog, 'Download').click()
  const file = await download
  const path = resolve(out, file.suggestedFilename())
  await file.saveAs(path)
  report.outputs[format] = {
    name: file.suggestedFilename(),
    bytes: (await stat(path)).size,
    elapsedMs: last.elapsedMs,
  }
  console.log(format, report.outputs[format])
  await button(dialog, 'Release').click()
  await expect(button(dialog, 'Release')).toHaveCount(0)
  await button(dialog, 'Done').click()
  return path
}
try {
  page = await fresh('./?example=foundry')
  const start = await call('scene_inspect')
  expect(start.name).toMatch(/FOUNDRY/)
  await call('timeline_control', { ...stamp(start), time: 0, playing: false })
  report.validation = await call('scene_validate')
  expect(report.validation).toMatchObject({ valid: true, solids: 58, warnings: 0 })
  report.sound = await call('sound_render', { ...stamp(start), duration: 20 })
  expect(report.sound.activeChannels).toBe(3)
  expect(report.sound.peak).toBeGreaterThan(0.1)
  expect(report.sound.peak).toBeLessThan(1)
  await verify(56, 'amber')
  await capture('portrait', { time: 0, width: 940, height: 700 })
  await capture('sequence', { times: [0, 5.35, 8.4, 11, 14.6, 17], width: 556, height: 438, columns: 2 })
  const { bookmarks } = await call('scene_inspect', { detail: 'shots' })
  await capture('hatch', {
    time: 0,
    camera: bookmarks.items.find((m) => m.id === 'service').camera,
    width: 1180,
    height: 920,
  })
  await capture('iris', {
    times: [4, 5.35, 6.8],
    width: 488,
    height: 450,
    columns: 3,
    labels: false,
    camera: { position: [-34, -249, 59], target: [-34, -54, 59], fov: 28 },
  })
  const commands = [
    { op: 'patchSource', id: 'barrel', definition: 'ridges', find: '56', replaceWith: '44' },
    { op: 'region', id: 'warning', part: 'led', materialId: 'cyan' },
  ]
  report.preview = await call('scene_apply', { ...stamp(start), commands, dryRun: true })
  expect(report.preview.applied).toBe(0)
  await call('scene_apply', { ...stamp(start), commands, label: 'Remill collar and fit matching indicators' })
  await capture('variant', { time: 0, width: 940, height: 700 })
  await call('scene_history', { ...(await verify(44, 'cyan')), action: 'undo' })
  const restored = await verify(56, 'amber')
  const glb = await readFile(await deliver('animated', { aspect: 4 / 3 }))
  expect(glb.toString('ascii', 0, 4)).toBe('glTF')
  const scene = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
  report.glb = {
    channels: scene.animations[0].channels.length,
    images: scene.images.length,
    materials: scene.materials.length,
    extensions: scene.extensionsUsed,
    normalMaps: scene.materials.filter((m) => m.normalTexture).length,
  }
  expect(report.glb.channels).toBeGreaterThanOrEqual(12)
  expect(report.glb.normalMaps).toBeGreaterThanOrEqual(13)
  expect(scene.extensionsUsed).toEqual(
    expect.arrayContaining(['KHR_materials_transmission', 'KHR_materials_clearcoat']),
  )
  if (process.argv.includes('--film'))
    await deliver('video', { width: 1280, height: 960, fps: 30, quality: 'high', includeSound: true })
  const project = await deliver('project')
  expect(stamp(await call('scene_inspect'))).toEqual(restored)
  await page.close()
  page = await fresh('./?new=1')
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await chooser).setFiles(project)
  await button(page, start.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const reopened = await verify(56, 'amber')
  report.reopened = await call('scene_validate')
  expect(report.reopened.triangles).toBe(report.validation.triangles)
  await call('timeline_control', { ...reopened, playing: false, time: 0 })
  const { selectionRevision } = await call('scene_inspect')
  await call('scene_apply', { ...reopened, selectionRevision, commands: [{ op: 'select', ids: ['hatch'] }] })
  await button(page, 'Object').click()
  await page.getByTitle('lid · heat', { exact: true }).click()
  await button(page, 'Edit region finish').click()
  await button(page, 'Age').click()
  await button(page, 'Compare clean').click()
  await expect(page.getByLabel('Comparison position')).toBeVisible()
  await expect(page.getByText('Updating', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: resolve(out, 'weathering.png') })
  await button(page, 'Cancel').click()
  expect(stamp(await call('scene_inspect'))).toEqual(reopened)
  expect(report.errors).toEqual([])
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: resolve(out, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2))
}
