import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { driver } from './phase2.mjs'

// A disposable native Ternlet tab. All site calls are reads. Only the
// editor's visible controls change the view, edit or start the monitor.
export async function run(host) {
  const { tools, page, out, callTool } = host
  const { call, inspect, button, shot } = driver(host)
  const inventory = async () => {
    const list = await tools()
    assert.equal(list.length, 19)
    const properties = list.find((t) => t.name === 'camera_control').inputSchema.properties.patch.properties
    for (const key of ['position', 'target']) {
      assert.equal(properties[key].items.type, 'number')
      assert.equal(properties[key].minItems, 3)
      assert.equal(properties[key].maxItems, 3)
    }
    return list.map((t) => t.name).sort()
  }
  const names = await inventory()
  await page.locator('.saveState.saved').waitFor({ timeout: 60000 })
  const start = await inspect('summary')
  assert.equal(start.total, 404, 'Use ?example=metamorphosis')
  if (start.timeline.playing) await button('Pause (Space)').click()
  const main = page.locator('.transport')
  const control = (name) => main.getByRole('button', { name, exact: true })
  const canvas = page.locator('canvas').first()
  const box = await canvas.boundingBox()
  const { x, y, width, height } = box
  const { actualCamera: initial } = await call('scene_capture')
  await page.mouse.move(x + width * 0.5, y + height * 0.48)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.5 + 63, y + height * 0.48 - 18, { steps: 10 })
  await page.mouse.up()
  await delay(380)
  const live = await call('scene_capture')
  assert.equal(live.cameraSource, 'live')
  assert.notDeepEqual(live.actualCamera, initial)
  const before = await inspect('summary')
  const tree = await inspect('tree', { time: 10 })
  assert.equal(tree.items.length, 300)
  assert.equal(tree.nextOffset, 300)
  const page2 = await inspect('tree', { offset: tree.nextOffset })
  assert.equal(page2.items.length, 104)
  const { motions: m } = await inspect('motionSummary', { limit: 100 })
  assert.equal(m.total, 46)
  const b = await call('sound_inspect', { detail: 'bindings', limit: 40 })
  assert.equal(b.items.length, 20)
  assert(b.items.every((item) => item.bindings.length === 1 && item.bindings[0].kind === 'motor'))
  assert.equal(b.nextOffset, null)
  assert.equal(b.reviewCount, 0)
  const levels = await call('sound_inspect', { detail: 'activity' })
  assert(levels.events.every((n) => n === 0))
  assert(levels.sustainedSources.some((n) => n > 0))
  const z = await call('scene_validate', {
    times: [0, 1.9, 5.47, 11, 16.53, 22],
    ground: { ids: ['front_R', 'sole_R', 'stabilizer'] },
    interference: { mode: 'mesh', pairs: [['front_R', 'arch_R']], clearance: 0.25 },
  })
  assert(z.valid && z.solids === 352 && z.invalid === 0)
  assert.equal(z.spatial.samples[1].ground[2].state, 'grounded')
  assert.equal(z.spatial.samples[3].ground[1].state, 'grounded')
  assert(z.spatial.interference.findings.every((f) => f.gap > 1.69))
  async function capture(name, args) {
    const t = Date.now()
    const result = await callTool('scene_capture', { width: 304, height: 284, inline: true, ...args })
    const [note, block] = result.content
    assert(note?.type === 'text' && block?.type === 'image' && block.mimeType === 'image/png')
    const metadata = JSON.parse(note.text)
    const bytes = Buffer.from(block.data, 'base64')
    assert.equal(bytes.readUInt32BE(16), metadata.width)
    assert.equal(bytes.readUInt32BE(20), metadata.height)
    await writeFile(out + '/' + name + '.png', bytes)
    await writeFile(out + '/' + name + '.json', JSON.stringify(metadata, null, 2))
    console.log(
      name,
      metadata.renderer,
      metadata.width,
      metadata.height,
      bytes.length,
      'bytes',
      Date.now() - t,
      'ms',
    )
    return metadata
  }
  const axes = await capture('directions', {
    views: ['front', 'right', 'rear'],
    times: [0, 10.73],
    projection: 'orthographic',
  })
  assert.equal(axes.cameraSource, 'override')
  assert.equal(axes.cells.length, 6)
  const after = await inspect('summary')
  assert.deepEqual(after.camera, before.camera)
  assert.deepEqual(after.timeline, before.timeline)
  assert.deepEqual(after.selection, before.selection)
  assert.deepEqual(await canvas.boundingBox(), box)
  assert.deepEqual((await call('scene_capture')).actualCamera, live.actualCamera)
  assert.equal(start.revision, after.revision)
  assert.equal(start.projectId, after.projectId)
  assert.equal(before.selectionRevision, after.selectionRevision)
  await shot('orbit')
  await control('Enable sound').click()
  const deadline = Date.now() + 65000
  while (true) {
    const a = await call('sound_inspect')
    if (a.playback.audible && !a.playback.busy && a.output) break
    assert(Date.now() < deadline, 'Monitor not ready')
    await delay(200)
  }
  await control('Play (Space)').click()
  await delay(440)
  const sound = await call('sound_inspect')
  const frames = await capture('sequence', { times: [0, 4.4, 6.65, 10.7, 14, 17.4], columns: 3 })
  assert.equal(frames.cameraSource, 'track')
  const playing = await call('sound_inspect')
  assert(
    playing.playback.audible && playing.playback.playing && playing.playback.clock !== sound.playback.clock,
  )
  assert.equal(playing.revision, before.revision)
  await shot('transport')
  await control('Pause (Space)').click()
  await control('Mute sound').click()
  const refreshed = await inventory()
  assert.deepEqual(refreshed, names)
  console.log(
    'Verified',
    out,
    refreshed.length,
    'tools and camera vectors,',
    tree.total,
    'parts,',
    m.total,
    'tracks,',
    b.total,
    'voices. Clock',
    sound.playback.clock,
    playing.playback.clock,
  )
}
