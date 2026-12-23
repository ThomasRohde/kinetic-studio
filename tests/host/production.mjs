// SPDX-License-Identifier: GPL-3.0-or-later
// Native host read journey. The only possible change is Play in the disposable
// browser tab via the studio's visible button. No write permission is needed.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { driver } from './phase2.mjs'

export async function run(host) {
  const { tools, page, callTool, out } = host
  const { button, inspect, call, stamp, shot } = driver(host)
  const names = (await tools()).map((t) => t.name).sort()
  assert.equal(new Set(names).size, 19)
  await page.locator('.saveState.saved').waitFor({ timeout: 60000 })
  const start = await inspect('summary')
  assert.equal(start.name, 'FIELD UNIT 12 · Sounding ice', 'Open ?example=field-unit')
  assert.equal(start.total, 217)
  assert.equal(start.soundSources, 10)
  const guide = await call('studio_describe', { topic: 'production' })
  assert.equal(guide.examples[0].action, 'estimate')
  assert.equal(guide.examples[0].options.includeSound, true)
  assert.deepEqual(stamp(guide.examples[0]), stamp(start))
  const rig = await inspect('mechanics', { time: 8.68 })
  assert.equal(rig.constraints, 7)
  assert.equal(rig.issueCount, 0)
  const assemblies = await inspect('assemblies')
  assert.equal(assemblies.definitions.total, 3)
  const canopy = await call('geometry_inspect', { id: 'housing', detail: 'regions' })
  assert.equal(canopy.regions.total, 6)
  assert.deepEqual(canopy.shading, { mode: 'smooth', crease: 45 })
  if (!start.timeline.playing) await button('Play (Space)').click()
  const before = await inspect('summary')
  assert(before.timeline.playing)
  const ids = ['dist0', 'dist1', 'dist2', 'tool']
  const result = await callTool('scene_capture', {
    time: 8.68,
    camera: { position: [177, -284, 82], target: [90, -63, 45], projection: 'perspective', fov: 26 },
    inline: true,
    width: 720,
    height: 640,
    inspection: { ids, peers: ['press'], mode: 'clearance', context: 'ghost' },
  })
  const image = result.content.find((b) => b.type === 'image' && b.mimeType === 'image/png')
  assert(image, 'Expected native inline image block')
  const bytes = Buffer.from(image.data, 'base64')
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [720, 640])
  await writeFile(out + '/grip.png', bytes)
  const fit = await call('scene_validate', {
    times: [7.33, 7.87, 8.68, 10.38],
    ground: { ids: ['skid', 'bootL:skid'], tolerance: 0.01 },
    interference: {
      mode: 'mesh',
      maxGap: 22,
      pairs: [...ids.map((id) => ['press', id]), ['probe', 'dist0']],
    },
  })
  assert.equal(fit.warnings, 0)
  assert.equal(fit.solids, 191)
  assert.equal(fit.spatial.samples.length, 4)
  for (const sample of fit.spatial.samples) {
    assert.deepEqual(sample.counts, { clear: 5 })
    assert.deepEqual(
      sample.ground.map((g) => g.gap),
      [0, 0],
    )
  }
  const grip = fit.spatial.interference.findings.filter((f) => f.time === 8.68 && f.a === 'press')
  assert.equal(grip.length, 4)
  for (const id of ids) assert(Math.abs(grip.find((f) => f.b === id).gap - 0.02) < 0.00001)
  const after = await inspect('summary')
  assert.deepEqual(stamp(after), stamp(start))
  for (const key of ['selection', 'selectionRevision', 'camera']) assert.deepEqual(after[key], before[key])
  assert(after.timeline.playing)
  assert.notEqual(after.timeline.time, before.timeline.time)
  await shot('field-unit')
  const summary = {
    names,
    project: stamp(start),
    constraints: rig.constraints,
    definitions: assemblies.definitions.total,
    regions: canopy.regions.total,
    solids: fit.solids,
    pairChecks: fit.spatial.samples.length * 5,
    grounded: fit.spatial.samples.length * 2,
    grip,
    png: bytes.length,
    playback: [before.timeline.time, after.timeline.time],
  }
  await writeFile(out + '/field-unit.json', JSON.stringify(summary, null, 2))
  console.log('Native FIELD UNIT review', summary)
}
