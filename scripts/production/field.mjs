/** Reopen the result of the in-app authoring sessions. All changes to the
 * design are made in Studio. This is a separate, read-only review pass. */
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { button, choose, go } from '../../tests/browser/ui.mjs'
import { fromStudio } from './delivery.mjs'
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5344/kinetic-studio/'
const dir = resolve(process.env.OUT || '.test/p23/field/review')
const source = resolve(process.env.FIELD || 'public/examples/field-unit.kinetic')
await mkdir(dir, { recursive: true })
const raw = await readFile(source)
const expected = JSON.parse(raw)
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--mute-audio', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1540, height: 1010 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(45000)
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const call = async (name, args = {}) => {
  const r = await page.webmcp.callTool(name, args)
  if (r.ok === false) throw Error(name + ' ' + JSON.stringify(r))
  return r
}
const shoot = async (name, options) => {
  const reply = await call('scene_capture', { inline: true, ...options })
  const bytes = Buffer.from(reply.content.find((part) => part.type === 'image').data, 'base64')
  await writeFile(join(dir, name + '.png'), bytes)
  return JSON.parse(reply.content.find((part) => part.type === 'text').text)
}
const lens = (position, target, fov = 28) => ({ position, target, projection: 'perspective', fov })
const all = {
  source: createHash('sha256').update(raw).digest('hex'),
  original: expected.revision,
  chrome: browser.version(),
  outputs: {},
  errors,
}
try {
  await go(page)
  await page.webmcp.tools()
  const file = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await file).setFiles({ name: 'field.kinetic.json', mimeType: 'application/json', buffer: raw })
  await button(page, expected.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const current = await call('scene_inspect')
  const tree = await call('scene_inspect', { detail: 'tree', limit: 300 })
  assert.equal(tree.total, expected.nodes.length)
  assert.equal(current.motionCount, expected.motions.length)
  assert.deepEqual(current.camera, expected.camera)
  all.current = current
  all.tree = tree
  all.validate = await call('scene_validate')
  assert.equal(all.validate.valid, true)
  assert.equal(all.validate.warnings, 0)
  assert.equal(current.selectionSetCount, 7)
  assert.equal(current.soundSources, 10)
  all.hood = await call('geometry_inspect', { id: 'housing', detail: 'regions' })
  all.face = await shoot('face', {
    camera: lens([192, -285, 286], [0, -9, 237]),
    width: 1200,
    height: 824,
    time: 0,
  })
  all.ear = await shoot('indices', {
    inspection: { scope: 'subtrees', ids: ['ear_R', 'ear_L', 'insignia_L'], context: 'hide' },
    views: ['left', 'right'],
    width: 342,
    height: 302,
    time: 0,
  })
  all.loop = await shoot('umbilical', {
    camera: lens([185, 329, 218], [0, 0, 186], 29),
    times: [3, 8.5],
    columns: 2,
    width: 512,
    height: 554,
  })
  all.hero = await shoot('hero', { time: 0, width: 1350, height: 1000 })
  all.shots = await shoot('montage', {
    times: [0, 2.1, 3.8, 5.25, 7.5, 8.68, 9.95, 11.8, 14.4],
    width: 486,
    height: 390,
    columns: 3,
    labels: false,
  })
  all.witness = await shoot('flats', {
    inspection: { ids: ['dist0', 'dist1', 'dist2', 'tool', 'press'], context: 'hide', mode: 'materials' },
    time: 8.68,
    views: ['front', 'iso'],
    width: 462,
    height: 462,
  })
  all.clearance = await shoot('clearance', {
    time: 8.68,
    camera: lens([177, -284, 82], [90, -63, 45], 26),
    inspection: {
      ids: ['dist0', 'dist1', 'dist2', 'tool'],
      peers: ['press'],
      mode: 'clearance',
      context: 'ghost',
    },
    width: 720,
    height: 640,
  })
  all.probe = await shoot('probe', {
    camera: lens([177, -284, 82], [90, -63, 45], 26),
    times: [7.3, 7.91, 8.7],
    columns: 3,
    width: 474,
    height: 512,
  })
  all.body = await shoot('states', {
    camera: lens([325, -624, 304], [0, -3, 151], 29),
    times: [0, 3.2, 8.7],
    columns: 3,
    width: 528,
    height: 614,
  })
  all.fit = await call('scene_validate', {
    times: [7.33, 7.87, 8.68, 10.38],
    ground: { ids: ['skid', 'bootL:skid'], tolerance: 0.01 },
    interference: {
      mode: 'mesh',
      maxGap: 22,
      pairs: [
        ['press', 'dist0'],
        ['press', 'dist1'],
        ['press', 'dist2'],
        ['press', 'tool'],
        ['probe', 'dist0'],
      ],
    },
  })
  for (const sample of all.fit.spatial.samples) {
    assert.deepEqual(sample.counts, { clear: 5 })
    assert.deepEqual(
      sample.ground.map((g) => g.gap),
      [0, 0],
    )
  }
  all.mix = await call('sound_render', {
    projectId: current.projectId,
    revision: current.revision,
    duration: 16,
  })
  assert.equal(all.mix.activeChannels, 10)
  assert.ok(all.mix.peak > 0.45 && all.mix.peak < 1)
  assert.equal(all.mix.limited, 0)
  if (process.argv.includes('--film') || process.env.OUTPUTS === '1') {
    const deliver = fromStudio(page, call, dir, all)
    const animated = await readFile(await deliver('animated', { aspect: 4 / 3 }))
    const scene = JSON.parse(animated.toString('utf8', 20, 20 + animated.readUInt32LE(12)))
    all.animation = {
      channels: scene.animations[0].channels.length,
      materials: scene.materials.length,
      images: scene.images.length,
      cameras: scene.cameras?.length,
    }
    assert.ok(all.animation.channels > 150)
    assert.ok(all.animation.cameras >= 1)
    await deliver('wav')
    await deliver('video', { width: 1440, height: 1080, fps: 30, quality: 'high', includeSound: true })
  }
  await page.screenshot({ path: join(dir, 'editor.jpg'), quality: 96 })
  const after = await call('scene_inspect')
  for (const key of ['projectId', 'revision', 'camera', 'timeline', 'selection', 'selectionRevision'])
    assert.deepEqual(after[key], current[key])
  console.log(all.source, expected.revision, tree.total, current.motionCount, all.validate.triangles, errors)
  assert.deepEqual(errors, [])
} finally {
  await writeFile(join(dir, 'review.json'), JSON.stringify(all, null, 2))
  await browser.close()
}
