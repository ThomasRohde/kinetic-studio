import { describe, expect, it } from 'vitest'
import {
  applyCommands,
  createDocument,
  parseDocument,
  serializeDocument,
  type Command,
  type Vec3,
} from '../core'
import { cascade } from '../examples/cascade'
import { acousticFrameCount, acousticFrames } from './acoustic'
import { physicsChanged, validatePhysics } from './authority'
import { runSimulation } from './client'
import { gateFixture } from './gate.fixture'
import { prepareSimulation } from './request'
import { MAX_ACOUSTIC_FRAMES, MAX_CONTACTS, type AcousticRecording, type PhysicsBodyInput } from './schema'

const sphere = { kind: 'sphere', radius: 4 } as const
const plate: PhysicsBodyInput['colliders'][number] = { kind: 'box', size: [30, 30, 10] }
function add(id: string, position: Vec3, spec: Omit<PhysicsBodyInput, 'targetId'>): Command[] {
  return [
    { op: 'create', node: { id, name: id, position } },
    { op: 'body', body: { targetId: id, restitution: 0, ...spec } },
  ]
}
const still: Command = { op: 'physics', patch: { gravity: [0, 0, 0] } }
const scene = (...commands: Command[]) => applyCommands(createDocument(), commands)

describe('physical evidence for sound', () => {
  it('captures short CCD impacts with pre-impact speed and impulse, then ends contact in flight', async () => {
    for (const speed of [300, 1000]) {
      const doc = scene(
        still,
        ...add('base', [0, 0, 0], { type: 'fixed', colliders: [plate], restitution: 0.8 }),
        ...add('ball', [0, 0, 10], {
          type: 'dynamic',
          colliders: [sphere],
          mass: 0.01,
          restitution: 0.8,
          linearVelocity: [0, 0, -speed],
        }),
      )
      const result = await runSimulation(doc, { steps: 10 })
      const frames = [...acousticFrames(result.bake)]
      expect(frames).toHaveLength(1)
      expect(frames[0]).toMatchObject({
        tick: 1,
        duration: 1 / 120,
        a: 'ball',
        b: 'base',
        colliderA: 0,
        colliderB: 0,
        approach: speed,
        normal: [0, 0, -1],
        roll: 0,
        slip: 0,
      })
      expect(frames[0].impulse).toBeCloseTo(0.01 * speed * 1.8, 3)
      expect(frames[0].point[2]).toBeCloseTo(5, 0)
    }
  })

  it('combines both dynamic velocities and emits one oriented pair per tick', async () => {
    const doc = scene(
      still,
      ...add('left', [-4.1, 0, 0], { type: 'dynamic', colliders: [sphere], linearVelocity: [50, 0, 0] }),
      ...add('right', [4.1, 0, 0], { type: 'dynamic', colliders: [sphere], linearVelocity: [-50, 0, 0] }),
    )
    const result = await runSimulation(doc, { steps: 3 })
    const [frame] = acousticFrames(result.bake)
    expect(frame).toMatchObject({ a: 'left', b: 'right', approach: 100, normal: [1, 0, 0] })
    expect(result.bake.acoustic!.pairs).toHaveLength(1)
  })

  it('measures first-tick kinematic approach and sliding against a stationary marble', async () => {
    for (const axis of ['x', 'z'] as const) {
      const doc = scene(
        ...add('base', [0, 0, 0], { type: 'kinematic', colliders: [plate], friction: 0 }),
        ...add('ball', [0, 0, axis === 'z' ? 9.3 : 8.99], {
          type: 'dynamic',
          colliders: [sphere],
          friction: 0,
        }),
        {
          op: 'motion',
          motion: {
            id: 'slide',
            targetId: 'base',
            kind: 'keys',
            axis,
            property: 'position',
            keys: [
              { time: 0, value: 0 },
              { time: 1, value: 150 },
            ],
          },
        },
        ...(axis === 'z' ? [still] : []),
      )
      const result = await runSimulation(doc, { steps: 2 })
      const [frame] = acousticFrames(result.bake)
      if (axis === 'z') expect(frame).toMatchObject({ tick: 1, approach: 150, impulse: 15 })
      else expect(frame).toMatchObject({ tick: 1, approach: 0, roll: 0, slip: 150 })
    }
  })

  it('separates static support, rolling, and frictionless sliding at equal normal load', async () => {
    for (const [speed, spin, roll, slip] of [
      [0, 0, 0, 0],
      [50, 50 / 4, 50, 0],
      [50, 0, 0, 50],
    ]) {
      const doc = scene(
        ...add('plate', [0, 0, 0], { type: 'fixed', colliders: [plate], friction: 0 }),
        ...add('ball', [0, 0, 8.99], {
          type: 'dynamic',
          colliders: [sphere],
          friction: 0,
          linearVelocity: [speed, 0, 0],
          angularVelocity: [0, (spin * 180) / Math.PI, 0],
        }),
      )
      const result = await runSimulation(doc, { steps: 8 })
      expect(acousticFrameCount(result.bake)).toBe(8)
      let totalImpulse = 0
      for (const frame of acousticFrames(result.bake)) {
        totalImpulse += frame.impulse
        expect(frame).toMatchObject({ roll, slip })
        if (!speed) expect(frame.approach).toBe(0)
      }
      // The first two solver steps can redistribute some of the weight.
      expect((totalImpulse * 120) / 8).toBeCloseTo(0.1 * 9810, 1)
    }
  })

  it('retains a later impact even after diagnostic capacity is exhausted', async () => {
    const n = Math.ceil(Math.sqrt(MAX_CONTACTS + 1))
    const doc = scene(
      ...add('bed', [0, 0, 0], { type: 'fixed', colliders: Array(n).fill(plate) }),
      ...add('dense', [0, 0, 8.99], { type: 'dynamic', colliders: Array(n).fill(sphere) }),
      ...add('stop', [100, 0, 0], { type: 'fixed', colliders: [plate] }),
      ...add('later', [100, 0, 10], { type: 'dynamic', colliders: [sphere] }),
    )
    const result = await runSimulation(doc, { steps: 5 })
    expect(result.truncated).toBe(true)
    expect(result.contacts.every((c) => c.a !== 'later' && c.b !== 'later')).toBe(true)
    expect(
      [...acousticFrames(result.bake)].some((f) => f.a === 'later' && f.b === 'stop' && f.approach > 100),
    ).toBe(true)
    expect(result.bake.acoustic!.overflow).toBe(0)
  })

  it('bounds dense support data and reports dropped frames while retaining every pose', async () => {
    const colliders = Array.from({ length: 25 }, (_, i) => ({
      ...sphere,
      offset: [((i % 5) - 2) * 5, (Math.floor(i / 5) - 2) * 5, 0] as Vec3,
    }))
    const doc = scene(
      { op: 'timeline', patch: { duration: 30 } },
      ...add('bed', [0, 0, 0], { type: 'fixed', colliders: [plate] }),
      ...add('raft', [0, 0, 8.99], { type: 'dynamic', colliders }),
    )
    const result = await runSimulation(doc, { steps: 2700 })
    expect(acousticFrameCount(result.bake)).toBe(MAX_ACOUSTIC_FRAMES)
    expect(result.bake.acoustic!.overflow).toBeGreaterThan(0)
    expect(result.warnings.join(' ')).toContain(String(result.bake.acoustic!.overflow))
    expect(result.bake.tracks[0].values).toHaveLength(2701 * 7)
    expect(result.truncated).toBe(false)
    validatePhysics({ ...doc, physics: { ...doc.physics!, bake: result.bake } })
  }, 15000)

  it('records five real Cascade marbles, rail travel, kinematic stops and release', async () => {
    const doc = cascade().reduce((d, b) => applyCommands(d, b.commands), createDocument())
    const { bake } = await runSimulation(doc)
    const frames = [...acousticFrames(bake)]
    expect(new Set(frames.map((f) => f.a)).size).toBe(5)
    expect(frames.filter((f) => f.b === 'gate' && f.approach > 400 && f.impulse > 5)).toHaveLength(10)
    expect(frames.some((f) => f.b === 'front' && f.roll > 300 && f.slip < 5)).toBe(true)
    expect(frames.some((f) => f.b === 'bend' && f.slip > 80)).toBe(true)
    expect(bake.acoustic!.overflow).toBe(0)
    expect(JSON.stringify(bake.acoustic).length).toBeLessThan(2_000_000)
  }, 15000)
})

describe('portable physics acoustics', () => {
  const gate = scene(...gateFixture())
  it('persists and regenerates the same observations from editable starts and silent legacy bakes', async () => {
    const { bake } = await runSimulation(gate)
    const project = applyCommands(gate, [{ op: 'bake', bake }])
    const reopened = parseDocument(serializeDocument(project))
    expect(reopened.physics!.bake!.acoustic).toEqual(bake.acoustic)
    const finished = applyCommands(reopened, [
      { op: 'finish', ids: ['ball'], material: { color: '#fedcba' } },
    ])
    expect(finished.physics?.bake).toBe(reopened.physics!.bake)
    const decorated = applyCommands(finished, [
      { op: 'sound', ids: ['ball'], patch: { preset: 'glass', note: 'D5' } },
      { op: 'mix', patch: { gain: -3 } },
    ])
    expect(physicsChanged(finished, decorated)).toBe(false)
    expect(decorated.physics!.bake).toBe(finished.physics!.bake)
    expect(prepareSimulation(decorated, {}).doc).not.toHaveProperty('sound')
    const moved = applyCommands(finished, [{ op: 'update', id: 'ramp', patch: { rotation: [0, 4, 0] } }])
    expect(moved.physics?.bake).toBeUndefined()
    const legacy = { ...bake, acoustic: undefined }
    const old = parseDocument(serializeDocument(applyCommands(gate, [{ op: 'bake', bake: legacy }])))
    expect([...acousticFrames(old.physics!.bake!)]).toEqual([])
    expect(acousticFrameCount(legacy)).toBe(0)
    expect((await runSimulation(old)).bake).toEqual(bake)
  })

  it('rejects broken pair references, malformed ticks, repeated samples and invalid contact measurements', async () => {
    const { bake } = await runSimulation(gate, { steps: 4 })
    const source = bake.acoustic!
    const invalid = (change: Partial<AcousticRecording>) =>
      expect(() =>
        applyCommands(gate, [{ op: 'bake', bake: { ...bake, acoustic: { ...source, ...change } } }]),
      ).toThrow()
    invalid({ pairs: [{ ...source.pairs[0], a: 'missing' }] })
    invalid({ pairs: [{ ...source.pairs[0], b: 'ball' }] })
    invalid({ pairs: [{ ...source.pairs[0], colliderB: 5 }] })
    invalid({ pairs: [...source.pairs, ...source.pairs] })
    invalid({ overflow: 1 })
    invalid({ values: source.values.slice(1) })
    for (const [index, bad] of [
      [0, 0],
      [0, 5],
      [0, 3.5],
      [1, 1],
      [5, 0],
      [8, -1],
      [9, 0],
      [10, -1],
      [11, -1],
      [12, 3],
    ]) {
      const values = source.values.slice()
      values[index] = bad
      invalid({ values })
    }
    expect(() =>
      parseDocument({
        ...gate,
        physics: { ...gate.physics, bake: { ...bake, acoustic: { ...source, version: 2 } } },
      }),
    ).toThrow()
  })
})
