import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function driver({ page, callTool, out = '.test/phase2' }) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const row = (name) => page.getByRole('tree').getByRole('button', { name, exact: true })
  const shot = async (name) => {
    await mkdir(out, { recursive: true })
    await delay(240)
    await page.screenshot({ path: path.join(out, name + '.png') })
  }
  async function call(name, args = {}) {
    const value = await callTool(name, args)
    assert.equal(value.ok, true, name + ' ' + JSON.stringify(value).slice(0, 600))
    return value
  }
  const inspect = (detail, params) => call('scene_inspect', { detail, ...params })
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const selected = (d) => ({ ...stamp(d), selectionRevision: d.selectionRevision })
  return { button, row, shot, call, stamp, selected, inspect }
}

export async function selectionJourney(host) {
  const { button, row, shot, call, stamp, selected, inspect } = driver(host)
  const { callTool } = host
  if (await button('Show outliner').isVisible()) await button('Show outliner').click()
  if (await button('Expand all').isVisible()) await button('Expand all').click()
  const choose = (i, add = true) => row('24T · Planet ' + i).click({ modifiers: add ? ['Shift'] : [] })
  await choose(1, false)
  await choose(2)
  await choose(3)
  const before = await inspect('selection')
  const ids = ['planet-1', 'planet-2', 'planet-3']
  assert.deepEqual(before.selected.items, ids)
  assert.equal(before.activeId, 'planet-3')
  assert.equal(before.items[0].linkedCount, 2)
  assert(before.items.every((n) => n.localSize && n.motionCount && n.worldMatrix.length === 16))
  const original = await inspect('nodes', { limit: 100 })
  const motion = await inspect('motion')
  await call('timeline_control', { ...stamp(before), playing: true })
  const material = { color: '#d47c51', roughness: 0.16, metalness: 0.93 }
  const batch = { label: 'Polish three copper planets', commands: [{ op: 'finish', ids, material }] }
  await choose(3)
  const stale = await callTool('scene_apply', { ...selected(before), ...batch })
  assert.equal(stale.code, 'selection_changed', JSON.stringify(stale))
  assert.equal(stale.revision, before.revision)
  await choose(3)
  const again = await inspect('selection')
  assert(again.selectionRevision > before.selectionRevision)
  assert.equal((await callTool('scene_apply', { ...selected(before), ...batch })).code, 'selection_changed')
  const latest = await inspect('summary')
  const edited = await call('scene_apply', { ...selected(again), ...batch })
  const check = async (copper) => {
    const after = await inspect('nodes', { limit: 100 })
    assert.equal(after.total, 41)
    assert.deepEqual(
      after.nodes,
      original.nodes.map((n) => (copper && ids.includes(n.id) ? { ...n, material } : n)),
    )
    assert.deepEqual(after.selection, ids)
    assert.deepEqual(after.camera, original.camera)
    assert.deepEqual((await inspect('motion')).motions, motion.motions)
    assert.equal(after.timeline.playing, true)
    return after
  }
  await delay(220)
  const post = await check(true)
  assert.notEqual(post.timeline.time, latest.timeline.time)
  const undone = await call('scene_history', { ...stamp(edited), action: 'undo' })
  await check(false)
  const redone = await call('scene_history', { ...stamp(undone), action: 'redo' })
  await check(true)
  await shot('01-selection')
  const set = { id: 'planets', name: 'Polished planets', ids }
  await call('scene_apply', { ...stamp(redone), commands: [{ op: 'selectionSet', set }] })
  assert.deepEqual((await inspect('sets', { setId: set.id })).ids.items, ids)
  console.log(
    'Atlas • 3 planets, 38 unchanged, playback, camera, linked geometry, undo, redo, set and stale selection verified',
  )
}
import { transferImage } from '../../scripts/transfer-image.mjs'
import { fileURLToPath } from 'node:url'
const texture = fileURLToPath(new URL('../../public/textures/walnut.png', import.meta.url))
const walnutHash = '080b6dcee6b1571bcc7cf4bae40eb40f0a22556af2077367331ef9865dd8b820'

// A file-capable local adapter sends bytes directly over site tool arguments.
// No language model sees the encoding. This is separate from the file picker.
export async function upload(host, file = texture) {
  const { stamp, inspect } = driver(host)
  const target = stamp(await inspect('summary'))
  const start = performance.now()
  const { asset, chunks } = await transferImage({ callTool: host.callTool, file, ...target })
  console.log(
    'Direct site transfer',
    JSON.stringify({
      name: asset.name,
      hash: asset.hash,
      size: asset.size,
      chunks,
      ms: Math.round(performance.now() - start),
    }),
  )
  return asset
}

export const machineBase = [
  {
    op: 'create',
    node: {
      id: 'timber',
      name: 'Machined base',
      position: [0, 0, -8],
      geometry: { kind: 'source', source: 'solid = box(249,112,16) | bevel(all,3.8,segs=5)' },
      material: { color: '#324252', metalness: 0.8, roughness: 0.36 },
    },
  },
  {
    op: 'create',
    node: {
      id: 'rim',
      name: 'Brass reveal',
      position: [0, 0, -16.2],
      geometry: { kind: 'source', source: 'solid = box(241,104,1.8) | bevel(all,.68,segs=3)' },
      material: { color: '#edb560', metalness: 0.87, roughness: 0.21 },
    },
  },
  {
    op: 'create',
    node: {
      id: 'foot',
      name: 'Floating plinth',
      position: [0, 0, -19.2],
      geometry: { kind: 'source', source: 'solid = box(234,97,5) | bevel(all,1.2,segs=3)' },
      material: { color: '#171c23', metalness: 0.36, roughness: 0.49 },
    },
  },
  { op: 'camera', patch: { position: [146, -302, 156], target: [0, 0, 31], fov: 36 } },
  { op: 'rename', name: 'Tidal · Walnut edition' },
]
export async function textureJourney(host, { fileChooser = true } = {}) {
  const { button, row, shot, call, inspect, stamp, selected } = driver(host)
  const { page } = host
  const scene = await inspect('summary')
  assert.match(scene.name, /Tidal/)
  await call('timeline_control', { ...stamp(scene), playing: false, time: 0.67 })
  await call('scene_apply', { ...stamp(scene), label: 'Fit a machined base', commands: machineBase })
  if (await button('Show outliner').isVisible()) await button('Show outliner').click()
  await row('Machined base').click()
  const before = await inspect('selection')
  assert.deepEqual(before.selected.items, ['timber'])
  const asset = await upload(host)
  assert.equal(asset.hash, walnutHash)
  assert.equal(asset.width, 1254)
  assert.equal(asset.height, 1254)
  const imported = await inspect('selection')
  assert.equal(imported.selectionRevision, before.selectionRevision)
  assert.equal(imported.revision, before.revision + 1)
  if (fileChooser) {
    await call('asset_import', { ...stamp(imported), action: 'choose' })
    const chooseFile = page.waitForEvent('filechooser')
    await button('Import images').click()
    await (await chooseFile).setFiles(texture)
    await page.getByText('Reused existing image', { exact: true }).waitFor()
    await button('Close library').click()
    const assets = await inspect('assets')
    assert.equal(assets.revision, imported.revision)
    assert.equal(assets.assets.total, 1)
  }
  const original = await call('material_apply', {
    ...selected(imported),
    patch: {
      maps: { baseColor: asset.id },
      color: '#ffffff',
      roughness: 0.42,
      metalness: 0,
      clearcoat: 0.22,
      mapping: { mode: 'box', size: [70, 70], mirror: true, rotation: 90 },
    },
  })
  await shot('02-before-mapping')
  await call('material_apply', {
    ...selected(original),
    patch: { mapping: { size: [235, 235], rotation: 2, offset: [0.14, 0.18] } },
  })
  const result = await inspect('selection')
  assert.equal(result.items[0].material.maps.baseColor, asset.id)
  assert.equal(result.items[0].material.mapping.mirror, true)
  assert.deepEqual(result.items[0].material.mapping.size, [235, 235])
  assert.deepEqual((await inspect('assets')).assets.items[0].uses, ['timber'])
  await page.getByLabel('Texture rotation', { exact: true }).scrollIntoViewIfNeeded()
  await shot('02-walnut')
  return result
}
export async function examples(host, name) {
  const { button } = driver(host),
    { page } = host
  await button('File and projects').click()
  await page.getByRole('menuitem', { name: 'Examples' }).first().click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: new RegExp('^' + name) })
    .click()
  await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 45000 })
  await page.locator('.saveState.saved').waitFor()
}
export async function run(host) {
  await physicsJourney(host)
  await examples(host, 'Atlas')
  await selectionJourney(host)
  await examples(host, 'Tidal')
  await textureJourney(host)
  console.log('Texture applied via native bridge, duplicate through file picker verified.')
}
import { gateFixture } from '../../src/physics/gate.fixture.ts'

export async function physicsJourney(host) {
  const { button, row, shot, call, stamp, inspect } = driver(host)
  const { callTool, page } = host
  const scene = await inspect('summary')
  assert.equal(scene.total, 0)
  const start = await call('scene_apply', {
    ...stamp(scene),
    label: 'Build a gravity gate',
    commands: gateFixture(),
  })
  let current = stamp(start)
  const sim = async (action, options = {}) => {
    const value = await call('simulation_control', { ...current, action, ...options })
    current = stamp(value)
    return value
  }
  const position = async (time) => (await inspect('world', { ids: ['ball'], time })).nodes[0].worldOrigin
  if (await button('Show outliner').isVisible()) await button('Show outliner').click()
  await row('Blue marble').click()
  if (await button('Show inspector').isVisible()) await button('Show inspector').click()
  await button('Physics').click()
  assert.equal((await inspect('physics')).bodies.total, 4)
  assert.equal((await sim('step')).steps, 1)
  await sim('reset')
  assert.equal((await position(1))[0], -130)
  const a = await sim('run')
  assert.equal(a.steps, 360)
  assert.equal(a.state, 'preview')
  assert.equal(a.revision, start.revision)
  const checkGate = async (result) => {
    const points = []
    for (const t of [0, 0.38, 0.9, 1.1, 1.75, 3]) points.push(await position(t))
    assert.equal(points[0][0], -130)
    assert(points[1][0] > -120 && points[1][2] < points[0][2])
    assert(Math.abs(points[2][0] + 11) < 0.25)
    assert(Math.abs(points[3][0] - points[2][0]) < 0.1)
    assert(points[4][0] > 68 && points[4][0] < 81)
    assert(Math.abs(points[5][0] - 137) < 0.25)
    const contact = (id) =>
      result.contacts.items.find((c) => [c.a, c.b].includes(id) && [c.a, c.b].includes('ball'))
    assert(contact('ramp'))
    assert(contact('gate').start < 0.6 && contact('gate').end > 1.3)
    assert(contact('stop').start > 1.8)
    return points
  }
  const points = await checkGate(a)
  await call('timeline_control', { ...current, time: 1, playing: false })
  await shot('03-collision')
  await sim('overlay', { visible: true })
  await shot('03-colliders')
  await sim('overlay', { visible: false })
  await call('timeline_control', { ...current, time: 1.75, playing: false })
  await shot('03-release')
  assert.equal((await call('scene_capture', { time: 1 })).time, 1)
  assert.equal((await inspect('summary')).timeline.time, 1.75)
  const reset = await sim('reset')
  assert.equal(reset.state, 'initial')
  assert.equal(reset.time, 0)
  const rerun = await sim('run')
  assert.deepEqual(await checkGate(rerun), points)
  assert.notEqual(a.previewId, rerun.previewId)
  assert.equal(
    (await callTool('simulation_control', { ...current, action: 'bake', previewId: a.previewId })).code,
    'stale',
  )
  const baked = await sim('bake', { previewId: rerun.previewId })
  assert.equal(baked.revision, start.revision + 1)
  assert.equal(baked.state, 'baked')
  assert.deepEqual(await position(1.75), points[4])
  await call('timeline_control', { ...current, time: 1.75, playing: false })
  await shot('03-baked')
  const geometry = await inspect('nodes')
  const motions = await inspect('motion')
  const barrier = gateFixture(true).filter((c) => c.node?.id === 'barrier' || c.body?.targetId === 'barrier')
  current = stamp(
    await call('scene_apply', { ...current, label: 'Introduce a test obstruction', commands: barrier }),
  )
  assert.equal((await sim('inspect')).state, 'initial')
  const blocked = await sim('run')
  const stopped = blocked.states.items.find((s) => s.targetId === 'ball')
  assert(Math.abs(stopped.position[0] - 52) < 0.25)
  const collisions = await sim('inspect', { ids: ['ball'] })
  const held = collisions.contacts.items.find((c) => c.active && c.normal && Math.abs(c.normal[0]) > 0.9)
  assert(held, 'look for a horizontal contact preventing progress')
  const suspect = held.a === 'ball' ? held.b : held.a
  const blocker = (await inspect('nodes', { ids: [suspect] })).nodes[0]
  assert.equal(blocker.position[0], 64)
  assert.equal(blocker.geometry.width, 8)
  const gap = blocker.position[0] - blocker.geometry.width / 2 - stopped.position[0]
  assert(Math.abs(gap - 8) < 0.2, 'forward surface of marble coincides with the blocker')
  await shot('04-obstruction')
  current = stamp(
    await call('scene_apply', {
      ...current,
      label: 'Clear the extra obstacle at x = 64 mm',
      commands: [{ op: 'remove', id: suspect }],
    }),
  )
  const fixed = await sim('run')
  const path = await checkGate(fixed)
  assert.deepEqual(path, points)
  assert.deepEqual((await inspect('nodes')).nodes, geometry.nodes)
  assert.deepEqual((await inspect('motion')).motions, motions.motions)
  await sim('bake', { previewId: fixed.previewId })
  await shot('04-corrected')
  const valid = await call('scene_validate')
  assert.equal(valid.valid, true)
  console.log(
    'Rapier gate and correction',
    JSON.stringify({
      states: points.map((p) => p.map((x) => +x.toFixed(3))),
      contacts: a.contacts.items.map((c) => [c.a, c.b, c.start, c.end]),
      heldAt: stopped.position[0],
      suspect,
      corrected: path.at(-1),
      ms: [a.computeMs, rerun.computeMs, blocked.computeMs, fixed.computeMs],
    }),
  )
  return current
}
