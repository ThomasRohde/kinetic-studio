// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { driver } from './phase2.mjs'

// Two five-note phrases. The score determines only the shutter openings.
// The actual attack time and force of every note come from the simulation.
const notes = ['D5', 'E5', 'F#5', 'A5', 'B5']
const score = [0, 1, 2, 4, 3, 1, 3, 4, 2, 0]
const beats = [0, 2, 3, 4, 6, 8, 10, 11, 12, 14]
const barIds = notes.map((_, i) => 'bar-' + i)
const duration = 6.6
const hz = 240
const lane = (i) => (i - 2) * 44
const rad = Math.PI / 180
const facing = [90, 0, 0]
const material = (color, metalness = 0.7, roughness = 0.24) => ({ color, metalness, roughness })
const gold = material('#f3bc61', 0.88),
  bronze = material('#c08032', 0.88, 0.29)
const nickel = material('#d4e4e6', 0.79, 0.18),
  ink = material('#152937', 0.64, 0.27)
const enamel = material('#09545a', 0.43, 0.2),
  felt = material('#104040', 0.08, 0.88)
const wood = material('#8f4323', 0.04, 0.4)
const box = (width, depth, height, edge = 0) => ({
  kind: 'box',
  width,
  depth,
  height,
  ...(edge ? { operations: [{ kind: 'bevel', width: edge, segments: 3 }] } : {}),
})
const drum = (radius, height) => ({ kind: 'cylinder', radius, height, segments: 48 })
const ring = (radius, tube) => ({ kind: 'torus', radius, tube, segments: 44 })
const sphere = (radius) => ({ kind: 'sphere', radius, segments: 40 })
const round = (x) => +x.toFixed(5)

/** JSON batches only. No imports from the studio, renderer or physics code. */
export function xylophone() {
  const batches = []
  const seen = new Map()
  let commands
  function batch(label) {
    commands = []
    batches.push({ label, commands })
  }
  function add(parentId, id, name, position, geometry, finish, rotation = [0, 0, 0]) {
    const node = { id, parentId, name, position: position.map(round), rotation }
    if (geometry) {
      const key = JSON.stringify(geometry)
      if (seen.has(key)) node.sourceId = seen.get(key)
      else {
        seen.set(key, id)
        node.geometry = geometry
      }
      node.material = finish
    }
    commands.push({ op: 'create', node })
  }
  function body(targetId, type, colliders, friction = 0, mass = 0.016) {
    commands.push({ op: 'body', body: { targetId, type, colliders, friction, restitution: 0, mass } })
  }
  const shape = (size, offset) => ({ kind: 'box', size, ...(offset ? { offset } : {}) })
  const motion = (motion) => commands.push({ op: 'motion', motion })

  batch('Build the walnut case and jewel-lined catch tray')
  commands.push(
    { op: 'rename', name: 'Pavane · Five-bar xylophone' },
    { op: 'timeline', patch: { duration, fps: 30, loop: false } },
    { op: 'physics', patch: { enabled: true, hz, gravity: [0, 0, -2160] } },
    { op: 'lighting', patch: { intensity: 1, azimuth: 62, background: '#182734', shadows: true } },
  )
  add(null, 'case', 'Walnut cabinet', [0, 0, 0])
  const part = (...args) => add('case', ...args)
  part('deck', 'Walnut · soundboard', [0, 0, 8], box(310, 194, 16, 5.5), wood)
  part('bottom', 'Brass reveal', [0, 0, 0.2], box(304, 188, 2, 0.75), gold)
  part('border', 'Brass inlay', [0, 0, 16.15], box(294, 180, 1, 0.4), gold)
  part('top', 'Enamel recess', [0, 0, 16.85], box(291, 177, 1.4, 0.4), enamel)
  for (const x of [-130, 130])
    for (const y of [-73, 73]) {
      const id = 'foot-' + x + '-' + y
      part(id, 'Turned foot', [x, y, -3.3], drum(10, 6), ink)
      part(id + '-ring', 'Foot band', [x, y, -4], drum(10.3, 1.4), gold)
    }
  part('tray', 'Catch tray · felt', [0, -59, 18.3], box(220, 58, 1.6, 0.6), felt)
  part('lip', 'Walnut · gallery rail', [0, -87, 25], box(225, 6, 15, 2), wood)
  part('lip-edge', 'Piano wire trim', [0, -87, 32.6], box(223, 2, 1.1, 0.42), gold)
  part('lip-string', 'Brass stringing', [0, -90.32, 25], box(220, 0.8, 0.82, 0.22), gold)
  part('cartouche', 'Pavane · maker plate', [0, -90.35, 25], box(66, 1.1, 12.5, 0.46), gold)
  part('signed', 'Black lacquer insert', [0, -91, 25], box(63.5, 0.68, 10.6, 0.24), ink)
  for (const side of [-1, 1]) {
    part('rivet-' + side, 'Maker plate screw', [side * 28, -91.4, 25], drum(1.3, 0.7), gold, facing)
    part('front-boss-' + side, 'Escutcheon', [side * 129, -74, 17.9], drum(8, 0.8), ink)
    part('front-ring-' + side, 'Escutcheon ring', [side * 129, -74, 18.3], ring(6.7, 0.45), gold)
    part('front-gem-' + side, 'Pearl stud', [side * 129, -74, 18.4], drum(3.2, 1.3), gold)
  }
  // Original engraved capitals built from the same bevelled stock as the trim.
  const glyphs = {
    P: [
      [0, 0, 0, 6],
      [0, 6, 3.8, 6],
      [3.8, 6, 3.8, 3],
      [0, 3, 3.8, 3],
    ],
    A: [
      [0, 0, 2, 6],
      [2, 6, 4, 0],
      [0.8, 2.4, 3.2, 2.4],
    ],
    V: [
      [0, 6, 2, 0],
      [2, 0, 4, 6],
    ],
    N: [
      [0, 0, 0, 6],
      [0, 6, 4, 0],
      [4, 0, 4, 6],
    ],
    E: [
      [0, 0, 0, 6],
      [0, 6, 4, 6],
      [0, 3, 3.2, 3],
      [0, 0, 4, 0],
    ],
  }
  for (const [i, glyph] of [...'PAVANE'].entries())
    for (const [j, [x, z, x1, z1]] of glyphs[glyph].entries()) {
      const length = Math.hypot(x1 - x, z1 - z)
      add(
        'signed',
        'glyph-' + i + '-' + j,
        'Engraving · ' + glyph,
        [(i - 2.5) * 7.5 - 2 + (x + x1) / 2, -0.44, -3 + (z + z1) / 2],
        box(length + 0.34, 0.31, 0.61, 0.12),
        gold,
        [0, round(-Math.atan2(z1 - z, x1 - x) / rad), 0],
      )
    }
  body('tray', 'fixed', [shape([220, 58, 1.6]), shape([225, 6, 15], [0, -28, 6.7])], 1)
  for (let i = 0; i < 6; i++)
    part('fin-' + i, 'Tray divider', [(i - 2.5) * 44, -61, 21.5], box(1.7, 45, 6, 0.68), bronze)

  batch('Turn the brass columns and mesh the escapement wheels')
  part('head', 'Walnut · crown', [0, 18, 151], box(275, 28, 12, 3), wood)
  part('crown', 'Crown inlay', [0, 18, 157], box(271, 25, 1.4, 0.62), gold)
  part('crown-in', 'Crown enamel', [0, 18, 157.8], box(266, 21, 1, 0.35), enamel)
  for (const z of [89, 120]) part('rail-' + z, 'Slide bearing', [0, 41, z], box(257, 8, 9, 1.4), ink)
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 44
    part('rod-' + i, 'Shutter guide', [x, 24, 110], drum(1.8, 72), gold)
    for (const z of [76, 89, 120, 143])
      part('ferrule-' + i + '-' + z, 'Guide ferrule', [x, 24, z], drum(3.1, 4.2), bronze)
  }
  part('brace', 'Lower brass comb', [0, 24, 75], box(258, 5.6, 4, 1), gold)
  for (const side of [-1, 1]) {
    const x = side * 129,
      prefix = side === 1 ? 'right' : 'left'
    part(prefix + '-tower', 'Turquoise column', [x, 22, 82], box(23, 24, 130, 3.8), enamel)
    part(prefix + '-trim', 'Vertical inlay', [x, 9.6, 82], box(5, 1.2, 128, 0.5), gold)
    for (const z of [22, 144])
      part(prefix + '-base-' + z, 'Column capital', [x, 22, z], box(29, 30, 7, 2), gold)
    part(prefix + '-cap', 'Crown jewel', [x, 18, 158.2], sphere(5), gold)
    const wheel = prefix + '-wheel',
      pinion = prefix + '-pinion'
    for (const [id, z, teeth] of [
      [wheel, 80, 26],
      [pinion, 110.45, 16],
    ]) {
      add('case', id, teeth + 'T · train', [x, 4, z])
      const geometry =
        teeth === 26
          ? {
              kind: 'source',
              source:
                'solid = gear(26,module=1.45,h=5,bore=3.1) | cut(cyl(3.5,9,segs=24), at=[(10.7*cos(i*pi/3),10.7*sin(i*pi/3),0) for i in range(6)])',
            }
          : { kind: 'gear', teeth, module: 1.45, height: 5, bore: 3.1 }
      add(id, id + '-gear', 'Cut gear', [0, 0, 0], geometry, teeth === 26 ? gold : nickel, facing)
      part(id + '-axle', 'Axle', [x, 7, z], drum(3, 14), bronze, facing)
      part(id + '-bezel', 'Hub bezel', [x, 1.2, z], drum(5, 2), ink, facing)
      part(id + '-centre', 'Hub cabochon', [x, -0.1, z], sphere(2.8), gold)
    }
    motion({ kind: 'spin', id: wheel + '-drive', targetId: wheel, axis: 'y', speed: side * 70.3125 })
    motion({
      kind: 'gear',
      id: pinion + '-drive',
      sourceId: wheel,
      targetId: pinion,
      axis: 'y',
      sourceTeeth: 26,
      teeth: 16,
      phase: 11.25,
    })
  }
  batch('Suspend and tune five graduated brass bars')
  const colors = ['#dd4735', '#f09d29', '#18b999', '#277ad9', '#ac5cc9']
  const brass = ['#dc8046', '#e49a50', '#eda94f', '#f3be6d', '#f6d794']
  const tilt = 10,
    cos = Math.cos(tilt * rad),
    sin = Math.sin(tilt * rad)
  for (const [i, note] of notes.entries()) {
    const x = lane(i),
      id = barIds[i],
      depth = 118 - i * 10
    const center = [x, -37 + (cos * depth) / 2, 29.5 + (sin * depth) / 2]
    add('case', id, 'Chime · ' + note, center, box(34, depth, 6, 1.7), material(brass[i], 0.8, 0.26), [
      tilt,
      0,
      0,
    ])
    body(id, 'fixed', [shape([34, depth, 6])], 1.2)
    for (const end of [-1, 1]) {
      const k = end * (depth / 2 - 9)
      for (const edge of [-1, 1]) {
        const key = id + '-' + end + '-' + edge
        add(id, key, 'Suspension eye', [edge * 12, k, 3], drum(2.3, 0.9), ink)
        add(id, key + '-stud', 'Gold pin', [edge * 12, k, 3.5], drum(1.25, 1), gold)
      }
      const h = center[2] + k * sin - 18
      part(id + '-cradle-' + end, 'Bar cradle', [x, center[1] + k * cos, 17 + h / 2], box(29, 5, h, 1.2), ink)
    }
    part(id + '-id', 'Pitch bezel', [x, 3.6, 151], drum(4.5, 1.2), gold, facing)
    part(
      id + '-stone',
      'Pitch marker',
      [x, 2.7, 151],
      drum(3.4, 1.4),
      material(colors[i], 0.24, 0.19),
      facing,
    )
    commands.push({
      op: 'sound',
      ids: [id],
      patch: {
        preset: 'brass',
        note,
        threshold: 210,
        decay: 1.9 - i * 0.12,
        damping: 0.09,
        brightness: 0.77,
        hardness: 0.82,
        velocity: 0.46,
        gain: 0,
        impact: 1,
        roll: 0,
        slip: 0,
      },
    })
  }
  commands.push(
    { op: 'mix', patch: { gain: 0, room: 0.27, spatial: 0.72, seed: 24719 } },
    { op: 'selectionSet', set: { id: 'chimes', name: 'Tuned bars', ids: barIds } },
  )

  batch('Load ten marbles and program the two shutter banks')
  for (const [j, i] of score.entries()) {
    const bank = j < 5 ? 0 : 1,
      x = lane(i),
      z = 99 + bank * 31
    const gate = 'shelf-' + j,
      marble = 'marble-' + j
    add('case', gate, 'Release slide ' + (j + 1), [x, 5, z - 9.99], box(23, 16, 3, 1.1), nickel)
    body(gate, 'kinematic', [shape([23, 16, 3])])
    add(gate, gate + '-edge', 'Slide lip', [0, -7.75, 0], box(22, 1.2, 3.2, 0.5), gold)
    add(gate, gate + '-tail', 'Slide tongue', [0, 22, 0], box(8, 30, 2, 0.7), bronze)
    const open = 0.31 + beats[j] * 0.32 - bank * 0.06
    motion({
      id: 'release-' + j,
      kind: 'keys',
      targetId: gate,
      property: 'position',
      axis: 'y',
      keys: [
        { time: round(open), value: 5 },
        { time: round(open + 0.075), value: 28.5 },
      ],
    })
    add(
      'case',
      marble,
      'Marble ' + (j + 1) + ' · ' + notes[i],
      [x, 5, z],
      sphere(8.5),
      material(colors[i], 0.29, 0.17),
    )
    body(marble, 'dynamic', [{ kind: 'sphere', radius: 8.5 }])
    add(marble, marble + '-band', 'Equator inlay', [0, 0, 0], ring(8.42, 0.22), gold, [22, 18, 0])
  }
  batch('Compose a slow arc across both phrases')
  const pose = (t) => {
    const k = t / duration,
      u = k * k * (3 - 2 * k)
    const angle = (-17 + 33 * u) * rad,
      elevation = (18 + 5 * Math.sin(Math.PI * k)) * rad
    const r = 735 - 15 * Math.sin(Math.PI * k)
    const center = [0, 0, 56]
    return [
      r * Math.cos(elevation) * Math.sin(angle),
      -r * Math.cos(elevation) * Math.cos(angle),
      56 + r * Math.sin(elevation),
      ...center,
    ].map(round)
  }
  const start = pose(0)
  commands.push({
    op: 'camera',
    patch: { position: start.slice(0, 3), target: start.slice(3), fov: 21, projection: 'perspective' },
  })
  for (let k = 0; k < 3; k++) {
    const keys = Array.from({ length: 34 }, (_, n) => ({ time: n / 5, value: pose(n / 5)[k] }))
    motion({
      id: 'camera-' + k,
      kind: 'keys',
      targetId: '$camera',
      property: 'cameraPosition',
      axis: 'xyz'[k],
      keys,
    })
  }
  return batches
}

export async function buildInstrument(host) {
  const { call, stamp, inspect } = driver(host)
  const blank = await inspect('summary')
  assert.equal(blank.total, 0, 'Start with a blank project')
  let current = stamp(blank)
  const edit = async (name, args) => {
    const value = await call(name, { ...current, ...args })
    current = stamp(value)
    return value
  }
  for (const batch of xylophone()) {
    await edit('scene_apply', batch)
    console.log(batch.label, current.revision)
  }
  await edit('material_apply', { ids: ['deck', 'lip', 'head'], preset: 'walnut' })
  await edit('material_apply', {
    ids: ['deck', 'lip', 'head'],
    patch: { mapping: { size: [285, 285], rotation: 1.75, offset: [0.14, 0.11] } },
  })
  const run = await edit('simulation_control', { action: 'run', ids: barIds, limit: 50 })
  assert.equal(run.steps, duration * hz)
  assert.deepEqual(run.warnings, [])
  const take = await edit('simulation_control', { action: 'bake', previewId: run.previewId })
  assert.equal(take.state, 'baked')
  const events = await call('sound_inspect', { detail: 'events', limit: 40 })
  const summary = await inspect('summary')
  const ids = score.map((_, j) => 'marble-' + j)
  const motion = await inspect('motion', { ids })
  assert.equal(motion.motions.total, 0, 'The marble positions must come from the solve')
  const final = await inspect('world', { ids, time: duration })
  assert.equal(final.nodes.length, score.length)
  for (const marble of final.nodes) {
    const [x, y, z] = marble.worldOrigin
    const bar = score[ids.indexOf(marble.id)]
    assert(
      Math.abs(x - lane(bar)) < 0.2 && y < -37 && y > -78 && Math.abs(z - 27.6) < 0.2,
      marble.id + ' missed its tray',
    )
  }
  assert.equal(summary.imageCount, 1)
  assert.equal(summary.audioCount, 0)
  const data = events.items.map((e) => ({
    time: e.time,
    note: e.strikes[0]?.hz,
    bar: e.contact?.b,
    ball: e.contact?.a,
    approach: e.contact?.approach,
  }))
  console.log(
    'Performance',
    JSON.stringify({
      nodes: summary.total,
      events: events.total,
      hits: data,
      warnings: events.warnings,
      dropped: events.dropped,
    }),
  )
  assert.equal(events.recording, 'baked')
  assert.equal(events.sources, notes.length)
  assert.equal(events.streams, 0)
  assert.deepEqual(events.warnings, [])
  assert.equal(events.dropped, 0)
  assert.equal(events.total, score.length)
  for (const [j, e] of events.items.entries()) {
    assert.equal(e.kind, 'impact')
    assert.equal(e.contact.a, 'marble-' + j)
    assert.equal(e.contact.b, barIds[score[j]])
    assert.equal(e.strikes.length, 1)
    assert.equal(e.strikes[0].sourceId, e.contact.b)
    assert(e.strikes[0].pitched)
    const midi = [74, 76, 78, 81, 83][score[j]]
    assert(Math.abs(e.strikes[0].hz - 440 * 2 ** ((midi - 69) / 12)) < 0.01, 'Wrong tuning')
    assert.equal(e.time, e.contact.tick / hz)
    assert(Math.abs(e.time - (0.56 + 0.32 * beats[j])) < 0.02, 'Missed the intended beat')
    assert(e.contact.approach >= 210 && e.contact.impulse > 0)
  }
  const check = await call('scene_validate')
  assert(check.valid && !check.warnings, JSON.stringify(check))
  await edit('timeline_control', { time: 0, playing: false })
  return { edit, events, run }
}

export async function run(host) {
  await buildInstrument(host)
  await driver(host).shot('xylophone-studio')
}
