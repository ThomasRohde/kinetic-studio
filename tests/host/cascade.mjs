import assert from 'node:assert/strict'
import { cascade } from '../../src/examples/cascade.ts'
import { driver } from './phase2.mjs'

// Start on ?new=1. Author every part, its physics, the surface and the
// accepted recording through the production tools registered by the page.
export async function buildMachine(host) {
  const { call, stamp, inspect } = driver(host)
  const start = await inspect('summary')
  assert.equal(start.total, 0)
  let current = stamp(start)
  const edit = async (name, args) => {
    const value = await call(name, { ...current, ...args })
    current = stamp(value)
    return value
  }
  for (const batch of cascade()) await edit('scene_apply', batch)
  await edit('material_apply', { ids: ['deck'], preset: 'walnut' })
  await edit('material_apply', {
    ids: ['deck'],
    patch: { mapping: { size: [326, 326], rotation: 1.75, offset: [0.14, 0.11] } },
  })
  const run = await edit('simulation_control', { action: 'run', ids: ['gate'], limit: 50 })
  assert.equal(run.steps, 3600)
  assert.deepEqual(run.warnings, [])
  const marbles = ['cherry', 'jade', 'gold', 'blue', 'pearl']
  for (const id of marbles) {
    const hits = run.contacts.items.filter((c) => c.a === id || c.b === id)
    assert.equal(hits.length, 2, id + ' must visit the gate twice')
    assert(hits.every((hit) => hit.end - hit.start > 0.07))
  }
  const positions = async (time) =>
    (await inspect('world', { ids: marbles, time })).nodes.map((n) => n.worldOrigin)
  const first = await positions(0)
  const end = await positions(15)
  const gap = end.map((p, i) => Math.hypot(...p.map((x, j) => x - first[i][j])))
  assert(Math.max(...gap) < 6, JSON.stringify(gap))
  const baked = await edit('simulation_control', { action: 'bake', previewId: run.previewId })
  assert.equal(baked.state, 'baked')
  assert.deepEqual(await positions(15), end)
  await edit('timeline_control', { time: 0, playing: false })
  const validation = await call('scene_validate')
  assert(validation.valid && validation.warnings === 0, JSON.stringify(validation))
  console.log(
    'Cascade',
    JSON.stringify({
      revision: current.revision,
      nodes: (await inspect('summary')).total,
      solverMs: run.computeMs,
      contacts: run.contactCount,
      gate: run.contacts.total,
      gap,
    }),
  )
  return edit
}

export async function run(host) {
  const edit = await buildMachine(host)
  await driver(host).shot('05-cascade')
  await edit('timeline_control', { playing: true })
}
