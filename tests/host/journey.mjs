import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { planetary } from '../../src/examples/planetary.ts'

// Only the command data is shared with the gallery. No scene engine, adapter,
// page scripts or private browser state. The human uses visible UI controls.
export async function run({ tools, callTool, page, out = '.test/host', download = true }) {
  await mkdir(out, { recursive: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const menu = async (name) => {
    await button('File and projects').click()
    await page.getByRole('menuitem', { name, exact: false }).first().click()
  }
  const shot = async (name) => {
    await delay(240)
    await page.screenshot({ path: path.join(out, name + '.png') })
  }
  const inventory = await tools()
  const names = new Set(inventory.map((t) => t.name))
  for (const name of [
    'studio_describe',
    'scene_apply',
    'geometry_eval',
    'geometry_inspect',
    'scene_inspect',
    'scene_history',
    'scene_validate',
    'motion_define',
    'timeline_control',
    'camera_control',
    'project_export',
    'scene_capture',
  ])
    assert(names.has(name), name)
  let stamp = {}
  const read = async (name, args = {}) => {
    const value = await callTool(name, args)
    assert.equal(value.ok, true, name + ' ' + JSON.stringify(value).slice(0, 600))
    return value
  }
  function remember(d) {
    stamp = { projectId: d.projectId, revision: d.revision }
  }
  const change = async (name, args) => {
    const value = await read(name, { ...stamp, ...args })
    remember(value)
    return value
  }
  const apply = (commands, label) => change('scene_apply', { label, commands })
  const describe = await read('studio_describe')
  assert.equal(describe.nodes, 0, 'Open a blank studio with ?new=1')
  remember(describe)
  const projectId = stamp.projectId
  await read('studio_describe', { topic: 'planetary' })
  const start = performance.now()
  const batches = planetary()
  assert.equal(batches.length, 5)
  await change('scene_apply', batches[0])
  await shot('01-housing')
  await change('scene_apply', batches[1])
  const sun = await read('geometry_inspect', { id: 'sun' })
  assert.equal(sun.diagnostics.watertight, true)
  const motions = batches[4].commands.filter((c) => c.op === 'motion').map((c) => c.motion)
  await change('motion_define', { motions: motions.slice(0, 1), label: 'Drive the sun' })
  await change('timeline_control', { time: 0.25, playing: true })
  await shot('02-sun')
  const canvas = await page.getByLabel('3D viewport').boundingBox()
  assert(canvas)
  const x = canvas.x + canvas.width * 0.45,
    y = canvas.y + canvas.height * 0.49
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 18, y + 12, { steps: 5 })
  await page.mouse.up()
  await delay(160)
  const userCamera = (await read('scene_inspect')).camera
  assert.notDeepEqual(userCamera.position, batches[0].commands.find((c) => c.op === 'camera').patch.position)
  // User selects a solid during the build. Selection and orbit have no edit revision.
  if (await button('Show outliner').isVisible()) await button('Show outliner').click()
  await page.getByRole('tree').getByRole('button', { name: '24T · Sun gear', exact: true }).click()
  assert.equal((await read('scene_inspect', { detail: 'selection' })).activeId, 'sun')
  await change('scene_apply', batches[2])
  await change('motion_define', { motions: motions.slice(1), label: 'Link carrier and planet teeth' })
  await shot('03-planets')
  await change('scene_apply', batches[3])
  await apply(
    batches[4].commands.filter((c) => c.op !== 'motion'),
    'Set cycle duration',
  )
  const playing = await read('scene_inspect')
  assert.equal(playing.total, 41)
  assert.equal(playing.motionCount, 13)
  assert.equal(playing.activeId, 'sun')
  assert.deepEqual(playing.camera, userCamera)
  assert.equal(playing.timeline.playing, true)
  const invalid = await callTool('scene_apply', {
    ...stamp,
    label: 'Try an invalid cut',
    commands: [
      { op: 'update', id: 'shell', patch: { name: 'Should roll back' } },
      {
        op: 'update',
        id: 'sun',
        patch: {
          geometry: { kind: 'source', source: 'solid = gear(24, module=2, h=9) | unknown_cutter(2)' },
        },
      },
    ],
  })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.revision, stamp.revision)
  const afterFailure = await read('scene_inspect', { detail: 'nodes', ids: ['shell', 'sun'] })
  assert.equal(afterFailure.nodes[0].name, 'Titanium housing')
  const old = afterFailure.nodes[1]
  assert.equal(old.geometry.teeth, 24)
  assert.equal((await read('geometry_inspect', { id: 'sun' })).diagnostics.volume, sun.diagnostics.volume)
  const geometry = { ...old.geometry, bore: 8.82 }
  assert.equal((await read('geometry_eval', { geometry })).diagnostics.watertight, true)
  const stale = { ...stamp }
  await apply([{ op: 'update', id: 'sun', patch: { geometry } }], 'Finish the brass bore')
  const volume = (await read('geometry_inspect', { id: 'sun' })).diagnostics.volume
  assert(volume < sun.diagnostics.volume)
  const advancing = await read('scene_inspect')
  assert.equal(advancing.timeline.playing, true)
  assert.notEqual(advancing.timeline.time, playing.timeline.time)
  assert.equal(advancing.activeId, 'sun')
  assert.deepEqual(advancing.camera, userCamera)
  const conflict = await callTool('scene_apply', {
    ...stale,
    commands: [{ op: 'rename', name: 'Stale edit' }],
  })
  assert.equal(conflict.code, 'stale')
  await apply(
    [{ op: 'update', id: 'sun', patch: { material: { color: '#bb0099' } } }],
    'Compare an alternate finish',
  )
  await change('scene_history', { action: 'undo' })
  const posed = await read('scene_inspect', {
    detail: 'world',
    ids: ['sun', 'carrier', 'planet-1', 'bridge'],
    time: 1,
    explode: 1,
  })
  const pose = Object.fromEntries(posed.nodes.map((n) => [n.id, n]))
  assert.equal(pose.sun.local.rotation[2], 120)
  assert.equal(pose.carrier.local.rotation[2], 30)
  assert.equal(pose['planet-1'].local.rotation[2], -82.5)
  assert.equal(pose.bridge.worldOrigin[2], 56)
  const report = await read('scene_validate')
  assert(report.valid, JSON.stringify(report.issues))
  await change('timeline_control', { playing: false, time: 2.55, explode: 0.78 })
  await change('camera_control', {
    action: 'set',
    patch: { position: [168, -215, 235], target: [0, 0, 9], fov: 39 },
  })
  await read('scene_capture')
  await shot('04-exploded')
  await change('timeline_control', { explode: 0, time: 1.75 })
  await change('camera_control', {
    action: 'set',
    patch: { position: [134, -147, 270], target: [0, 0, 7], fov: 37 },
  })
  const inspectAll = async () => {
    const result = await read('scene_inspect', { detail: 'nodes', limit: 100 })
    const { motions } = await read('scene_inspect', { detail: 'motion', limit: 100 })
    const { nodes, camera, lighting, name, selection } = result
    const gear = nodes.find((n) => n.id === 'sun')
    assert.deepEqual(gear.material, old.material)
    assert.equal(gear.geometry.bore, 8.82)
    assert.equal(nodes.find((n) => n.id === 'planet-3').parentId, 'carrier')
    assert.equal(nodes.find((n) => n.id === 'planet-3').sourceId, 'planet-1')
    return { nodes, camera, lighting, name, selection, motions }
  }
  const expected = await inspectAll()
  console.log(
    'Built',
    expected.nodes.length,
    'nodes and',
    expected.motions.total,
    'motions,',
    report.solids,
    'valid solids,',
    report.triangles,
    'triangles in',
    Math.round(performance.now() - start),
    'ms incl. UI checks',
  )
  console.log('Rollback, stale edit, undo, playback, selection and camera verified')
  await menu(/^Save\b(?! as)/)
  await page.getByText('Saved a local checkpoint', { exact: true }).waitFor()
  await menu(/^New project/)
  await button('Create project').click()
  await page.getByText('Empty scene', { exact: true }).waitFor()
  assert.equal((await read('studio_describe')).nodes, 0)
  await menu(/^Open project/)
  await page.getByRole('dialog').getByRole('button', { name: expected.name, exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('.loading').waitFor({ state: 'hidden' })
  const reopened = await read('studio_describe')
  assert.equal(reopened.projectId, projectId)
  remember(reopened)
  assert.deepEqual(await inspectAll(), expected)
  assert.equal((await read('geometry_inspect', { id: 'sun' })).diagnostics.volume, volume)
  await change('timeline_control', { time: 1.75, playing: false })
  await shot('05-reopened')
  await change('project_export', { format: 'animated' })
  await button('Download').waitFor()
  if (download) {
    const waiting = page.waitForEvent('download', { timeout: 45000 })
    await button('Download').click()
    const file = await waiting
    const dest = path.join(out, 'Atlas.glb')
    await file.saveAs(dest)
    const glb = await readFile(dest)
    assert.equal(glb.toString('ascii', 0, 4), 'glTF')
    const data = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
    assert.equal(data.animations.length, 1)
    assert(data.meshes.length > 0 && data.materials.length > 0)
    console.log(
      'Saved, reopened, animated GLB bytes',
      glb.length,
      'channels',
      data.animations[0].channels.length,
    )
  } else {
    await shot('06-export-review')
    await button('Cancel').click()
    console.log('Saved and reopened. Export prepared for human review, no download requested.')
  }
  return { nodes: expected.nodes.length, tracks: expected.motions.total }
}
