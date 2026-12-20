import assert from 'node:assert/strict'
import { gateFixture } from '../../src/physics/gate.fixture.ts'
import { driver } from './phase2.mjs'
import { preview } from './acoustics.mjs'

// Keep the gate motion from the existing four-body regression, but end the
// ramp early. Its centre slides along the original slope. The only authored
// motion remains the shutter. All marble positions come from Rapier.
function fixture() {
  const rampZ = 50 + 45 * Math.tan((7 * Math.PI) / 180)
  const commands = gateFixture().filter((c) => c.node?.id !== 'stop' && c.body?.targetId !== 'stop')
  for (const c of commands) {
    if (c.op === 'rename') c.name = 'Gravity · Falling chime'
    if (c.op === 'physics') c.patch.hz = 240
    if (c.op === 'timeline') c.patch.loop = false
    if (c.op === 'camera') c.patch = { position: [119, -528, 189], target: [0, 0, 20], fov: 33 }
    if (c.node?.id === 'ramp') {
      c.node.name = 'Maple incline'
      c.node.material = { color: '#b78550', roughness: 0.43, metalness: 0.1 }
      c.node.position = [-45, 0, rampZ]
      c.node.geometry.width = 270
    }
    if (c.body?.targetId === 'ramp') c.body.colliders[0].size[0] = 270
  }
  function part(id, name, position, size, color, physical = false, tilt = 0) {
    const [width, depth, height] = size
    commands.push({
      op: 'create',
      node: {
        id,
        name,
        position,
        rotation: [0, tilt, 0],
        geometry: { kind: 'box', width, depth, height, operations: [{ kind: 'bevel', width: 0.75 }] },
        material: { color, roughness: 0.27, metalness: 0.78 },
      },
    })
    if (physical)
      commands.push({
        op: 'body',
        body: {
          targetId: id,
          type: 'fixed',
          colliders: [{ kind: 'box', size }],
          friction: 0.62,
          restitution: 0,
        },
      })
  }
  part('base', 'Catch tray', [0, 0, -39], [380, 72, 10], '#263449', true)
  part('bar', 'Brass resonator', [131, 0, -18], [75, 61, 8], '#f4b545', true)
  part('end', 'End stop', [175, 0, -9], [9, 59, 50], '#496d88', true)
  part('front', 'Front rim', [-44, 19, rampZ + 6], [270, 3, 7], '#ffe5ae', false, 7)
  part('back', 'Rear rim', [-44, -19, rampZ + 6], [270, 3, 7], '#ffe5ae', false, 7)
  for (const x of [-158, 67]) {
    const h = 81 - x * Math.tan((7 * Math.PI) / 180)
    part('leg' + x, 'Track support ' + x, [x, 0, h / 2 - 34], [12, 31, h], '#56758b')
  }
  for (const x of [105, 155]) part('pad' + x, 'Felt ' + x, [x, 0, -28], [12, 27, 12], '#3e5b68')
  for (const y of [-25, 25]) part('rail' + y, 'Gate rail ' + y, [0, y, 38], [10, 9, 144], '#7192a1')
  part('arch', 'Shutter rail', [0, 0, 114], [15, 63, 8], '#e9b955')
  const quiet = { impact: 0, roll: 0, slip: 0 }
  commands.push(
    { op: 'mix', patch: { room: 0 } },
    { op: 'sound', ids: ['ball'], patch: { ...quiet, preset: 'glass' } },
    {
      op: 'sound',
      ids: ['ramp'],
      patch: { ...quiet, preset: 'hardwood', roll: 1.04, slip: 0.12, roughness: 0.46 },
    },
    { op: 'sound', ids: ['gate'], patch: { ...quiet, preset: 'steel', impact: 0.25, decay: 0.115 } },
    {
      op: 'sound',
      ids: ['bar'],
      patch: { ...quiet, preset: 'brass', note: 'D5', decay: 1.05, impact: 1, threshold: 150, gain: -6 },
    },
  )
  return commands
}

function rms(wav, start, end) {
  const first = Math.round(48000 * start),
    last = Math.round(48000 * end)
  assert(first >= 0 && last > first && 44 + last * 4 <= wav.byteLength)
  let sum = 0
  for (let i = first; i < last; i++) {
    const at = 44 + i * 4
    sum += wav.readInt16LE(at) ** 2 + wav.readInt16LE(at + 2) ** 2
  }
  return Math.sqrt(sum / (2 * (last - first))) / 32768
}

async function evidence(host) {
  const { call } = driver(host)
  const events = await call('sound_inspect', { detail: 'events', limit: 40 })
  const streams = await call('sound_inspect', { detail: 'streams', limit: 40 })
  assert.equal(events.dropped, 0)
  assert.equal(events.total, events.items.length)
  assert.equal(streams.total, streams.items.length)
  const strikes = (id) => events.items.filter((e) => e.strikes.some((v) => v.sourceId === id))
  return {
    recording: events.recording,
    hits: events.items,
    gates: strikes('gate'),
    bars: strikes('bar'),
    streams: streams.items,
  }
}

// Start on ?new=1. This can run from a native WebMCP host with audio blocks.
export async function marbleJourney(host) {
  const { call, inspect, stamp, shot, row, button } = driver(host)
  const empty = await inspect('summary')
  assert.equal(empty.total, 0)
  let state = stamp(empty)
  const edit = async (name, args) => {
    const result = await call(name, { ...state, ...args })
    state = stamp(result)
    return result
  }
  const apply = (label, commands) => edit('scene_apply', { label, commands })
  const sim = (action, options = {}) =>
    edit('simulation_control', { action, limit: 40, ids: ['ball'], ...options })
  const at = async (time) => (await inspect('world', { ids: ['ball'], time })).nodes[0].worldOrigin
  const show = async (time, name) => {
    await edit('timeline_control', { time, playing: false })
    await shot(name)
  }
  await apply('Roll a marble off the end of a gated track', fixture())
  const run = await sim('run')
  assert.equal(run.state, 'preview')
  assert.equal(run.steps, 720)
  assert.equal(run.truncated, false)
  const initial = await evidence(host)
  assert.equal(initial.recording, 'preview')
  assert.equal(initial.gates.length, 1)
  assert.equal(initial.bars.length, 1)
  const hit = initial.bars[0],
    gate = initial.gates[0]
  assert.equal(hit.kind, 'impact')
  assert.equal(hit.contact.a, 'ball')
  assert.equal(hit.contact.b, 'bar')
  assert.equal(hit.contact.tick / 240, hit.time)
  assert(hit.contact.approach > 500 && hit.contact.impulse > 0)
  assert(Math.abs(hit.strikes[0].hz - 587.33) < 0.01)
  const runs = initial.streams.filter(
    (s) => s.kind === 'surface' && s.sourceId === 'ramp' && s.otherId === 'ball',
  )
  const exit = Math.max(...runs.map((s) => s.end))
  assert(runs.some((s) => s.time < gate.time && s.peakSpeed > 100))
  assert(runs.some((s) => s.time > gate.time && s.peakSpeed > 100))
  assert(hit.time - exit > 0.07, 'A distinct flight interval is required')
  const held = await at(1),
    launch = await at(exit),
    landed = await at(hit.time)
  assert(Math.abs(held[0] + 11) < 0.25)
  assert(launch[0] > 80 && landed[0] > launch[0] + 25 && launch[2] > landed[2] + 35)
  const take = await preview(host, state, 'marble-preview', 3)
  const expectedFrame = Math.round(hit.time * 48000)
  let onset = expectedFrame - 480
  for (; onset < expectedFrame + 480; onset++) {
    const index = 44 + 4 * onset
    if (Math.max(Math.abs(take.wav.readInt16LE(index)), Math.abs(take.wav.readInt16LE(index + 2))) > 32) break
  }
  assert(
    Math.abs(onset - expectedFrame) < 48,
    'The acoustic attack should land within 1 ms of the recorded contact',
  )
  const roll = rms(take.wav, exit - 0.12, exit - 0.01)
  const flight = rms(take.wav, exit + 0.005, hit.time - 0.005)
  const attack = rms(take.wav, hit.time + 0.002, hit.time + 0.072)
  const tail = rms(take.wav, hit.time + 0.34, hit.time + 0.41)
  assert(roll > 1e-4 && flight === 0, 'Dry rolling noise must stop in free flight')
  assert(attack > 0.003 && tail > 0 && tail < attack * 0.4)
  await row('Brass resonator').click()
  await button('Sound').click()
  await show(1, 'marble-held')
  await show((exit + hit.time) / 2, 'marble-airborne')
  await show(hit.time, 'marble-impact')
  const reset = await sim('reset')
  assert.equal(reset.state, 'initial')
  assert.equal((await evidence(host)).hits.length, 0)
  assert.equal((await call('sound_render', { ...state, duration: 3 })).peak, 0)
  const again = await sim('run')
  assert.notEqual(again.previewId, run.previewId)
  assert.deepEqual(again.contacts.items, run.contacts.items)
  assert.deepEqual(await evidence(host), initial)
  assert.equal((await preview(host, state, 'marble-rerun', 3)).hash, take.hash)
  assert.equal((await sim('bake', { previewId: again.previewId })).state, 'baked')
  const baked = await evidence(host)
  assert.deepEqual(baked, { ...initial, recording: 'baked' })
  assert.equal((await preview(host, state, 'marble-baked', 3)).hash, take.hash)

  await edit('sound_apply', { ids: ['bar'], patch: { note: 'A5' }, label: 'Retune the resonator' })
  const tuned = await evidence(host)
  assert.equal(tuned.recording, 'baked')
  assert.deepEqual(tuned.bars[0].contact, hit.contact)
  assert.equal(tuned.bars[0].strikes[0].hz, 880)
  assert.deepEqual(await at(hit.time), landed)
  assert.notEqual((await preview(host, state, 'marble-retuned', 3)).hash, take.hash)
  await edit('scene_history', { action: 'undo' })

  await apply('Remove the resonator', [{ op: 'remove', id: 'bar' }])
  assert.equal((await sim('inspect')).state, 'initial')
  const noTarget = await sim('run')
  assert(!noTarget.contacts.items.some((c) => [c.a, c.b].includes('bar')))
  const missing = await evidence(host)
  assert.equal(missing.bars.length, 0)
  assert.equal(missing.gates.length, 1)
  const quiet = await preview(host, state, 'marble-no-target', 3)
  assert.equal(rms(quiet.wav, hit.time, hit.time + 0.4), 0)
  await edit('scene_history', { action: 'undo' })
  assert.deepEqual(await evidence(host), baked)

  await apply('Raise the bar by 12 mm', [{ op: 'update', id: 'bar', patch: { position: [131, 0, -6] } }])
  assert.equal((await sim('inspect')).state, 'initial')
  await sim('run')
  const raised = (await evidence(host)).bars[0]
  assert(raised.time < hit.time && raised.contact.approach < hit.contact.approach)
  await edit('scene_history', { action: 'undo' })
  assert.deepEqual(await evidence(host), baked)
  assert.equal((await preview(host, state, 'marble-restored', 3)).hash, take.hash)
  await edit('timeline_control', { time: 0, playing: false })
  const stats = {
    gate: gate.time,
    exit,
    hit: hit.time,
    onsetFrames: onset - expectedFrame,
    raised: raised.time,
    approach: hit.contact.approach,
    impulse: hit.contact.impulse,
    roll,
    flight,
    attack,
    tail,
    hash: take.hash,
    solveMs: [run.computeMs, again.computeMs],
  }
  console.log('Gravity drop • measured dry contact and output', JSON.stringify(stats))
  return { state, baked, stats }
}

export async function checkMarbleCopy(host, { state, baked, stats }) {
  const { inspect } = driver(host)
  const reopened = await inspect('summary')
  assert.notEqual(reopened.projectId, state.projectId)
  assert.deepEqual(await evidence(host), baked)
  assert.equal((await preview(host, reopened, 'marble-reopened', 3)).hash, stats.hash)
}
