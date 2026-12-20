import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, type Command, type NodeInput } from '../../src/core'
import { MAX_ACOUSTIC_PAIRS } from '../../src/physics/schema'
import { planSound, MAX_STRIKES, type Score } from '../../src/sound/events'
import { dimensions, partials, pitchOf, timbre } from '../../src/sound/materials'
import { generate, MAX_VOICES, mixdown, section } from '../../src/sound/mix'
import { baseRate as rate, type Binding, type SoundPatch } from '../../src/sound/schema'
import { sampleIndex } from '../../src/sound/sdt'

const engine = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
const create = (id: string, props: Partial<NodeInput> = {}): Command => ({
  op: 'create',
  node: { id, name: id, ...props },
})
const voice = (id: string, patch: SoundPatch): Command => ({ op: 'sound', ids: [id], patch })
const scene = (...commands: Command[]) =>
  applyCommands(createDocument(), [
    { op: 'timeline', patch: { duration: 1 } },
    { op: 'camera', patch: { position: [0, -100, 0], target: [0, 0, 0] } },
    ...commands,
  ])
const peak = (pcm: Float32Array) => pcm.reduce((a, x) => Math.max(a, Math.abs(x)), 0)
const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i])
const dry = { room: 0, gain: 0, spatial: 1, seed: 1234 }
function render(score: Score, seed = dry.seed) {
  const settings = { ...dry, seed }
  return mixdown(score, generate(score, engine, settings), settings)
}

describe('mechanical triggers', () => {
  function wheel(speed: number, bindings: Binding[], duration = 1) {
    return planSound(
      scene(
        { op: 'timeline', patch: { duration } },
        create('shaft'),
        create('stock', { geometry: { kind: 'gear', teeth: 20, module: 2, height: 5 } }),
        create('wheel', { sourceId: 'stock' }),
        create('case', { position: [30, 0, 0] }),
        { op: 'motion', motion: { id: 'spin', targetId: 'shaft', kind: 'spin', speed } },
        {
          op: 'motion',
          motion: {
            id: 'mesh',
            targetId: 'wheel',
            kind: 'gear',
            sourceId: 'shaft',
            sourceTeeth: 30,
            teeth: 20,
          },
        },
        voice('case', { bindings: bindings.map((b) => ({ ...b, driveId: 'wheel' })) }),
      ),
    )
  }
  it('infers 20 teeth on a linked part, tracks signed gear ratios and interpolates substep crossings', () => {
    const bindings: Binding[] = [
      { kind: 'gear', phase: 9, direction: 'down' },
      { kind: 'motor', reference: 270 },
    ]
    const run = wheel(360, bindings)
    expect(run.hits).toHaveLength(30)
    for (const [j, h] of run.hits.entries()) {
      expect(h.time).toBeCloseTo((9 + j * 18) / 540, 9)
      expect(h.point).toEqual([30, 0, 0])
      expect(h.strikes[0].sourceId).toBe('case')
    }
    expect(run.streams[0].points.every((p) => Math.abs(p.speed - 2) < 1e-8)).toBe(true)
    const slow = wheel(180, bindings)
    expect(slow.hits).toHaveLength(15)
    expect(slow.streams[0].points.at(-1)?.speed).toBeCloseTo(1)
    expect(wheel(-360, bindings).hits).toHaveLength(0)
    expect(wheel(-240, [{ kind: 'gear', direction: 'up', teeth: 12, phase: 15 }]).hits).toHaveLength(12)
    expect(render(wheel(0, bindings)).peak).toBe(0)
  })
  it('distinguishes local crossing, world distance, reversals and travel speed under a scaled parent', () => {
    const score = planSound(
      scene(
        create('base', { position: [40, 0, 0], scale: [2, 2, 2] }),
        create('slide', { parentId: 'base' }),
        create('stop', { position: [80, 0, 0] }),
        {
          op: 'motion',
          motion: {
            kind: 'keys',
            id: 'move',
            targetId: 'slide',
            property: 'position',
            axis: 'x',
            keys: [
              { time: 0, value: -10 },
              { time: 0.25, value: 10 },
              { time: 0.75, value: -10 },
              { time: 1, value: 10 },
            ],
          },
        },
        voice('slide', {
          bindings: [
            { kind: 'turn', axis: 'x' },
            { kind: 'cross', axis: 'x', phase: -1, direction: 'down' },
            { kind: 'distance', otherId: 'stop', phase: 35, direction: 'down' },
            { kind: 'travel', axis: 'x', reference: 40 },
          ],
        }),
      ),
    )
    expect(score.hits.map((h) => h.kind)).toEqual(['distance', 'turn', 'cross', 'turn', 'distance'])
    for (const [j, t] of [0.15625, 0.25, 0.525, 0.75, 0.90625].entries())
      expect(score.hits[j].time).toBeCloseTo(t, 8)
    expect(score.hits[0].partner).toBe('stop')
    expect(score.hits[0].point[0]).toBeCloseTo(45)
    expect(score.hits[2].point[0]).toBeCloseTo(38)
    const path = score.streams[0].points
    expect(path[0].speed).toBeCloseTo(2)
    expect(path[60].speed).toBeCloseTo(1)
    expect(path.at(-1)?.speed).toBeCloseTo(2)
    expect(render(score).peak).toBeGreaterThan(0)
  })
  it('counts exact phase boundaries once and excludes the next loop start', () => {
    const score = wheel(-240, [
      { kind: 'tick', interval: 90 },
      { kind: 'pulse', interval: 0.25 },
    ])
    expect(score.hits.filter((h) => h.kind === 'tick').map((h) => h.time)).toEqual([0.25, 0.5, 0.75])
    expect(score.hits.filter((h) => h.kind === 'pulse').map((h) => h.time)).toEqual([0, 0.25, 0.5, 0.75])
    expect(wheel(240, [{ kind: 'tick', phase: 45, interval: 90 }]).hits.map((h) => h.time)).toEqual([
      0.125, 0.375, 0.625, 0.875,
    ])
  })
  it('bounds crossings per step and per take, with an explicit dropped count', () => {
    const burst = wheel(2400, [{ kind: 'tick', interval: 0.1 }], 4)
    expect(burst.hits).toHaveLength(MAX_STRIKES)
    expect(burst.dropped).toBe(144000 - MAX_STRIKES)
    expect(burst.warnings.join(' ')).toContain(String(burst.dropped))
    expect(burst.hits.filter((h) => h.time <= 1 / 120)).toHaveLength(24)
    expect(() => wheel(60, [], 121)).toThrow(/120 seconds/)
  })
})

// Synthetic version-1 pressure recordings let the planner handle precise seam
// and retrigger timings independently of the Rapier integration tests.
function row(tick: number, approach: number, impulse: number, roll = 0, slip = 0, segment = 0) {
  return [
    tick,
    segment,
    100 * segment,
    0,
    0,
    0,
    0,
    -10000,
    approach * 10,
    Math.round(impulse * 1e5),
    roll * 10,
    slip * 10,
  ]
}
function contact(rows: number[][], ball: SoundPatch = {}, rail: SoundPatch = {}) {
  const box = { kind: 'box' as const, size: [60, 30, 4] as [number, number, number] }
  const pairs = Array.from({ length: Math.max(...rows.map((r) => r[1])) + 1 }, (_, colliderB) => ({
    a: 'ball',
    b: 'rail',
    colliderA: 0,
    colliderB,
  }))
  return scene(
    create('ball', { geometry: { kind: 'sphere', radius: 8 } }),
    create('rail', { geometry: { kind: 'box', width: 120, depth: 30, height: 4 } }),
    { op: 'physics', patch: { enabled: true, hz: 120 } },
    {
      op: 'body',
      body: { targetId: 'ball', type: 'dynamic', mass: 0.01, colliders: [{ kind: 'sphere', radius: 8 }] },
    },
    { op: 'body', body: { targetId: 'rail', type: 'fixed', colliders: [box, box] } },
    {
      op: 'bake',
      bake: {
        hz: 120,
        steps: 120,
        tracks: [
          { targetId: 'ball', values: Array.from({ length: 121 }, () => [0, 0, 0, 0, 0, 0, 1]).flat() },
        ],
        acoustic: { version: 1, overflow: 0, pairs, values: rows.flat() },
      },
    },
    voice('ball', { preset: 'glass', ...ball }),
    voice('rail', { preset: 'brass', ...rail }),
  )
}

describe('physical contacts', () => {
  it('reports legacy and saturated recordings without inventing or replaying missing strikes', () => {
    const doc = contact([row(12, 420, 1)])
    const { bake, bodies } = doc.physics!
    const legacy = { hz: bake!.hz, steps: bake!.steps, tracks: bake!.tracks }
    const old = planSound(applyCommands(doc, [{ op: 'bake', bake: legacy }]))
    expect(old.hits).toHaveLength(0)
    expect(old.warnings.join(' ')).toMatch(/predates sound/i)

    // Exhaust the pair dictionary with distinct compound collider indices.
    // This still describes one spatial impact, even on a saturated tick.
    const count = 64
    const pairs = Array.from({ length: MAX_ACOUSTIC_PAIRS }, (_, i) => ({
      a: 'ball',
      b: 'rail',
      colliderA: i % count,
      colliderB: Math.floor(i / count),
    }))
    const values = pairs.flatMap((_, i) => row(12, i === 0 ? 420 : 0, 0.001, 0, 0, i))
    const saturated = planSound(
      applyCommands(doc, [
        { op: 'body', body: { ...bodies[0], colliders: Array(count).fill(bodies[0].colliders[0]) } },
        {
          op: 'body',
          body: { ...bodies[1], colliders: Array(MAX_ACOUSTIC_PAIRS / count).fill(bodies[1].colliders[0]) },
        },
        { op: 'bake', bake: { ...legacy, acoustic: { version: 1, overflow: 37, pairs, values } } },
      ]),
    )
    expect(saturated.hits).toHaveLength(1)
    expect(saturated.hits[0].contact?.approach).toBe(420)
    expect(saturated.warnings.join(' ')).toContain('37 pressure samples')
  })
  it('merges seams and repeated load into one event for two resonators, with partner-specific tuning', () => {
    const score = planSound(
      contact(
        [
          row(12, 420, 1),
          row(12, 190, 2, 0, 0, 1),
          row(13, 300, 1),
          row(17, 310, 2),
          row(29, 20, 1),
          row(45, 0, 1),
        ],
        { hardness: 1 },
        { hardness: 0.25, bindings: [{ kind: 'collision', otherId: 'ball', note: 'A4', decay: 0.35 }] },
      ),
    )
    expect(score.hits.map((h) => h.time)).toEqual([0.1, 17 / 120])
    expect(score.hits[0].contact).toMatchObject({ impulse: 3, approach: 420, colliderB: 1, point: [1, 0, 0] })
    expect(score.hits[0].strikes).toMatchObject([
      { sourceId: 'ball', hardness: 0.5 },
      { sourceId: 'rail', hardness: 0.5, hz: 440, decay: 0.35, pitched: true },
    ])
    expect(score.streams).toEqual([])
  })
  it('responds to closing speed, impulse and material while velocity 0 removes dynamic accents', () => {
    const rows = [row(10, 200, 1), row(30, 200, 4), row(50, 800, 4)]
    const score = planSound(contact(rows, { mute: true }, { velocity: 1 }))
    const [a, b, c] = score.hits.map((h) => h.strikes[0].strength)
    expect(b / a).toBeCloseTo(2)
    expect(c / b).toBeCloseTo(2)
    const flat = planSound(contact(rows, { mute: true }, { velocity: 0 }))
    expect(flat.hits.map((h) => h.strikes[0].strength)).toEqual([1, 1, 1])
    const soft = planSound(contact(rows, { mute: true, preset: 'rubber' }, { velocity: 1 }))
    expect(soft.hits[0].strikes[0].hardness).toBeLessThan(score.hits[0].strikes[0].hardness)
    const stems = generate(score, engine, dry)
    expect(peak(stems.parts[1].data)).toBeGreaterThan(peak(stems.parts[0].data))
    expect(peak(generate(soft, engine, dry).parts[0].data)).toBeLessThan(peak(stems.parts[0].data))
  })
  it('records one surface per pair, leaves gaps silent and renders pure slip as well as roll', () => {
    const rows = [row(1, 0, 1), row(2, 0, 1, 2, 4)]
    for (let i = 12; i < 30; i++) rows.push(row(i, 0, 0.4, 165))
    for (let i = 48; i < 66; i++) rows.push(row(i, 0, 1.6, 0, 165))
    const doc = contact(rows)
    const score = planSound(doc)
    expect(score.hits).toHaveLength(0)
    expect(score.streams).toHaveLength(2)
    const [roll, slip] = score.streams
    expect(roll.points).toHaveLength(18)
    expect(roll.points[0]).toMatchObject({ speed: 165, slip: 0 })
    expect(slip.points[0]).toMatchObject({ speed: 0, slip: 165 })
    expect(slip.points[0].load / roll.points[0].load).toBeCloseTo((2 * 0.5) / 0.6)
    const pcm = render(score)
    expect(section(pcm, rate, 0.1, 0.15).rms).toBeGreaterThan(0.00001)
    expect(section(pcm, rate, 0.25, 0.15).peak).toBe(0)
    expect(section(pcm, rate, 0.4, 0.15).rms).toBeGreaterThan(0.00001)
    expect(section(pcm, rate, 0.55, 0.45).peak).toBe(0)
    expect(same(pcm.left, render(score).left)).toBe(true)
    expect(same(pcm.left, render(score, 5678).left)).toBe(false)
    expect(
      planSound(
        applyCommands(doc, [voice('ball', { roll: 0, slip: 0 }), voice('rail', { roll: 0, slip: 0 })]),
      ).streams,
    ).toEqual([])
  })
})

describe('geometry and acoustic response', () => {
  it('distinguishes length, thickness, actual fill and physical mass while tuning stays explicit', () => {
    const doc = scene(
      create('bar', { geometry: { kind: 'box', width: 80, depth: 20, height: 5 } }),
      create('long', { sourceId: 'bar', scale: [2, 1, 1] }),
      create('thick', { sourceId: 'bar', scale: [1, 1, 2] }),
      { op: 'sound', ids: ['bar', 'long', 'thick'], patch: { preset: 'steel' } },
    )
    const voices = planSound(doc).instruments
    const bar = voices.get('bar')!
    expect(voices.get('long')!.body.baseHz).toBeLessThan(bar.body.baseHz)
    expect(voices.get('thick')!.body.baseHz).toBeGreaterThan(bar.body.baseHz)
    expect(voices.get('long')!.body.estimate).toBeCloseTo(2 * bar.body.estimate)
    const sparse = planSound(doc, { bar: { size: [80, 20, 5], volume: 2000 } }).instruments.get('bar')!
    expect(sparse.body.fill).toBe(0.25)
    expect(sparse.body.estimate).toBeCloseTo(bar.body.estimate / 4)
    expect(sparse.body.baseHz).toBeLessThan(bar.body.baseHz)
    const source = doc.nodes[0]
    const heavy = timbre(bar.settings, source, source.geometry, undefined, bar.body.estimate * 4)
    expect(heavy.baseHz).toBeLessThan(bar.body.baseHz)
    const pipe = { kind: 'pipe' as const, outerRadius: 10, innerRadius: 9, height: 80 }
    expect(dimensions(pipe)).toEqual([20, 20, 80])
    expect(timbre(bar.settings, source, pipe).baseHz).toBeLessThan(
      timbre(bar.settings, source, { ...pipe, innerRadius: 2 }).baseHz,
    )
    const tuned = applyCommands(doc, [
      { op: 'sound', ids: ['bar', 'long', 'thick'], patch: { note: 'A4', pitch: 12 } },
    ])
    expect([...planSound(tuned).instruments.values()].map((v) => pitchOf(v))).toEqual([880, 880, 880])
  })
  it('changes modal weights with strike point, damps tails and removes out-of-band partials', () => {
    const doc = scene(create('bar'), voice('bar', { preset: 'steel', decay: 1, note: 440 }))
    const tuned = planSound(doc).instruments.get('bar')!
    const middle = partials(tuned, 440, true, 0.5)
    const edge = partials(tuned, 440, true, 0.17)
    expect(middle[0]).toEqual(edge[0])
    expect(middle.map((m) => m[1])).not.toEqual(edge.map((m) => m[1]))
    const damped = planSound(
      applyCommands(doc, [voice('bar', { damping: 1, harmonicity: 1 })]),
    ).instruments.get('bar')!
    expect(damped.body.decay).toBeCloseTo(tuned.body.decay / 8)
    for (const [hz] of partials(damped, 440, true, 0.17)) expect(hz % 440).toBe(0)
    const high = partials(tuned, 9500, true, 0.5)
    expect(high.length).toBeGreaterThan(0)
    expect(high.length).toBeLessThan(middle.length)
    expect(high.every(([hz]) => hz <= 16900)).toBe(true)
  })
})

describe('48 kHz synthesis and stereo mix', () => {
  const bell: SoundPatch = {
    preset: 'brass',
    note: 'A4',
    decay: 0.64,
    bindings: [{ kind: 'pulse', phase: 0.125 }],
  }
  it('replays seeded SDT attacks sample for sample and retains ringing in a cropped range', () => {
    const doc = scene(create('bell'), voice('bell', bell))
    const score = planSound(doc)
    const audio = render(score),
      replay = render(planSound(doc))
    expect(same(audio.left, replay.left) && same(audio.right, replay.right)).toBe(true)
    expect(audio.rate).toBe(48000)
    expect(audio.left).toHaveLength(rate)
    expect(audio.left.findIndex((x) => Math.abs(x) > 1e-6)).toBe(sampleIndex(0.125) + 1)
    const tail = section(audio, rate, 0.2, 0.1)
    expect(tail.rms).toBeGreaterThan(0.001)
    expect(same(tail.left, audio.left.subarray(9600, 14400))).toBe(true)
    const converted = section(audio, 44100, 0.2, 0.1)
    expect(converted.left).toHaveLength(4410)
    expect(converted.rms / tail.rms).toBeCloseTo(1, 2)
    expect(section(audio, rate, 0.8, 0.2).peak).toBe(0)
    expect(() => section(audio, rate, 0.8, 0.21)).toThrow(/timeline/)
  })
  it('honors source mute, solo and master mute, and swaps the stereo image across the camera axis', () => {
    const doc = scene(
      create('a', { position: [100, 0, 0] }),
      create('b', { position: [-100, 0, 0] }),
      voice('a', bell),
      voice('b', bell),
    )
    expect(planSound(doc).hits).toHaveLength(2)
    const solo = applyCommands(doc, [voice('a', { solo: true })])
    const score = planSound(solo)
    expect(score.hits).toHaveLength(1)
    expect(score.hits[0].strikes[0].sourceId).toBe('a')
    expect(planSound(applyCommands(doc, [voice('b', { mute: true })])).hits).toEqual(score.hits)
    const stems = generate(score, engine, dry)
    const front = mixdown(score, stems, dry)
    const behind = mixdown(score, stems, dry, { ...doc.camera, position: [0, 100, 0] })
    expect(peak(front.right)).toBeGreaterThan(2 * peak(front.left))
    expect(same(front.left, behind.right) && same(front.right, behind.left)).toBe(true)
    const flat = mixdown(score, stems, { ...dry, spatial: 0 })
    expect(same(flat.left, flat.right)).toBe(true)
    expect(mixdown(score, stems, { ...dry, mute: true, room: 1 }).peak).toBe(0)
    expect(front.channels.map((c) => c.id)).toEqual(['a'])
    expect(front.channels[0].levels[0]).toBe(0)
    expect(front.channels[0].levels[3]).toBeGreaterThan(0)
  })
  it('moves a continuous source across the stereo field and keeps reflections causal', () => {
    const score = planSound(
      scene(create('fan'), voice('fan', { bindings: [{ kind: 'bed' }] }), {
        op: 'motion',
        motion: {
          kind: 'keys',
          id: 'move',
          targetId: 'fan',
          axis: 'x',
          property: 'position',
          keys: [
            { time: 0, value: -100 },
            { time: 1, value: 100 },
          ],
        },
      }),
    )
    const audio = render(score)
    const start = section(audio, rate, 0.1, 0.1),
      end = section(audio, rate, 0.8, 0.1)
    expect(peak(start.left)).toBeGreaterThan(peak(start.right))
    expect(peak(end.right)).toBeGreaterThan(peak(end.left))
    const short = planSound(scene(create('bell'), voice('bell', { ...bell, decay: 0.025 })))
    const stems = generate(short, engine, dry)
    const wet = mixdown(short, stems, { ...dry, room: 1 })
    expect(section(wet, rate, 0, 0.125).peak).toBe(0)
    expect(section(mixdown(short, stems, dry), rate, 0.2, 0.1).peak).toBe(0)
    expect(section(wet, rate, 0.2, 0.1).peak).toBeGreaterThan(0.0001)
  })
  it('bounds simultaneous voices, returns released slots and limits hot mixes without clipping', () => {
    const score = planSound(
      scene(
        ...Array.from({ length: MAX_VOICES + 3 }, (_, i) => {
          const id = 'bell-' + i
          return [
            create(id),
            voice(id, { ...bell, decay: 0.04, bindings: [{ kind: 'pulse', phase: 0.125, interval: 0.5 }] }),
          ]
        }).flat(),
      ),
    )
    const audio = render(score)
    expect(audio.maxVoices).toBe(MAX_VOICES)
    expect(audio.limited).toBe(6)
    expect(audio.inputPeak).toBeGreaterThan(1)
    expect(audio.over).toBeGreaterThan(0)
    expect(audio.peak).toBeLessThan(0.87)
    expect(peak(audio.left)).toBeCloseTo(audio.peak, 6)
    expect(section(audio, rate, 0.625, 0.1).peak).toBeGreaterThan(0.8)
    expect(audio.left.at(-1)).toBe(0)
  })
})
