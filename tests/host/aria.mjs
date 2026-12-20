import assert from 'node:assert/strict'
import { aria, barId, marbleId, pins } from '../../src/examples/aria.ts'
import { driver } from './phase2.mjs'

// A site client can reproduce the instrument with ordinary scene commands.
// Only the application compiles the shapes, resolves textures and bakes.
export async function buildInstrument(host) {
  const { call, stamp, inspect } = driver(host)
  const empty = await inspect('summary')
  assert.equal(empty.total, 0)
  let state = stamp(empty)
  const edit = async (name, args) => {
    const response = await call(name, { ...state, ...args })
    state = stamp(response)
    return response
  }
  for (const batch of aria()) {
    console.log(batch.label, batch.commands.length)
    await edit('scene_apply', batch)
  }
  const cabinet = ['deck', 'lip']
  await edit('material_apply', { ids: cabinet, preset: 'walnut' })
  await edit('material_apply', {
    ids: cabinet,
    patch: { mapping: { size: [415, 415], rotation: 1.75, offset: [0.14, 0.11] } },
  })
  const validity = await call('scene_validate')
  console.log('Geometry', validity.solids, validity.triangles, validity.warnings)
  assert(validity.valid && validity.warnings === 0, JSON.stringify(validity).slice(0, 1000))
  const result = await edit('simulation_control', { action: 'run', play: false })
  console.log('Performed', result.computeMs, 'ms', result.steps, 'steps', result.contactCount, 'contacts')
  assert.deepEqual(result.warnings, [])
  const strikes = []
  let offset = 0
  do {
    const page = await call('sound_inspect', {
      detail: 'events',
      ids: [...new Set(pins.map((p) => barId(p.pitch)))],
      limit: 40,
      offset,
    })
    assert.equal(page.dropped, 0)
    assert.deepEqual(page.warnings, [])
    strikes.push(...page.items)
    offset = page.nextOffset
  } while (offset != null)
  assert.equal(strikes.length, pins.length)
  let worst = 0
  for (const pin of pins) {
    const hit = strikes.find(
      (h) =>
        h.kind === 'impact' &&
        h.contact.a === marbleId(pin.pitch) &&
        h.contact.b === barId(pin.pitch) &&
        Math.abs(h.time - pin.time) < 0.02,
    )
    assert(hit, JSON.stringify(pin))
    worst = Math.max(worst, Math.abs(pin.time - hit.time))
  }
  console.log('Played', strikes.length, 'strikes. Largest release error', 1000 * worst, 'ms')
  await edit('simulation_control', { action: 'bake', previewId: result.previewId })
  await edit('timeline_control', { time: 0.575, playing: false })
  return { edit, strikes }
}

export async function run(host) {
  const { edit } = await buildInstrument(host)
  await driver(host).shot('aria')
  await edit('timeline_control', { time: 0, playing: true })
}
