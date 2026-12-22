import { it, expect } from 'vitest'
import * as T from 'three'
import { bakeFabric, fabric, fabricStatus } from './fabric'
import { operatorMechanism, operatorPerson, personSchema, stationMechanism, stationPeople } from './schema'
import { measure } from './math'
import { evaluate, fabricMounts } from './pose'
import { makeMechanism, makePerson } from './index'

const wind = { direction: 146, key: 'laboratory', sample: (t: number) => 3 + 2 * Math.sin(t) }
it('keeps the ponytail tied to the head through motion, wind, a wardrobe change and replay', async () => {
  const person = personSchema.parse({ action: 'walk', hairstyle: 'ponytail', helmet: false, jacket: false })
  const motion = fabric(person)
  expect(motion.count).toBe(27)
  const at = (t: number) => motion.sample(t, wind)[0].positions.map((p) => p.clone())
  const first = at(0),
    later = at(1)
  expect(first.slice(0, 3)).toEqual(later.slice(0, 3))
  expect(first.at(-1)!.distanceTo(later.at(-1)!)).toBeGreaterThan(1)
  expect(at(0)).toEqual(first)
  expect(at(1)).toEqual(later)
  expect(motion.status().layers[0].depth).toBeLessThan(1e-8)
  const bake = await bakeFabric(person, undefined, wind, 1)
  expect(fabricStatus({ ...person, bake, hair: '#552211' }, undefined, wind).state).toBe('baked')
  expect(fabricStatus({ ...person, bake, gaze: [0, 0, 1800] }, undefined, wind).state).toBe('stale')
  for (const jacket of [true, false]) {
    const actor = makePerson({ ...person, jacket })
    actor.seek(0.43, 3)
    const hair = actor.root.getObjectByName('Tied hair') as T.SkinnedMesh
    actor.root.updateMatrixWorld(true)
    expect(hair).toBeInstanceOf(T.SkinnedMesh)
    expect(!!actor.root.getObjectByName('Storm flap and shoulder tag')).toBe(jacket)
    const v = new T.Vector3()
    let escaped = 0
    for (let i = 0; i < hair.geometry.attributes.position.count; i++) {
      hair.getVertexPosition(i, v)
      escaped = Math.max(escaped, hair.boundingBox!.distanceToPoint(v))
    }
    expect(escaped).toBeLessThan(0.001)
  }
})
it('checks portable fabric integrity, local input changes and unaffected colour changes', async () => {
  const link = { mechanism: operatorMechanism, matrix: new T.Matrix4() }
  const bake = await bakeFabric(operatorPerson, link, wind, 1)
  const p = personSchema.parse({ ...operatorPerson, bake })
  expect(bake.frames).toBe(61)
  expect(bake.data.length).toBe(8 * bake.frames * bake.count)
  const status = (patch: Partial<typeof p>) => fabricStatus({ ...p, ...patch }, link, wind).state
  expect(status({})).toBe('baked')
  expect(status({ helmet: false, hair: '#552211', tape: '#ddccff', suit: '#00ff00' })).toBe('baked')
  expect(status({ fit: 1.04 })).toBe('stale')
  expect(status({ leftPole: [0, 0, 10] })).toBe('stale')
  expect(
    status({
      strips: [
        {
          id: 'raise',
          name: 'Reach',
          action: 'reach',
          start: 0,
          duration: 1,
          trimIn: 0,
          trimOut: 1,
          rate: 1,
          mask: 'arms',
          loop: false,
          additive: false,
          weight: 1,
          fadeIn: 0,
          fadeOut: 0,
          muted: false,
        },
      ],
    }),
  ).toBe('stale')
  expect(fabricStatus(p, { ...link, matrix: new T.Matrix4().makeTranslation(30, 0, 0) }, wind).state).toBe(
    'stale',
  )
  expect(fabricStatus(p, link, { ...wind, key: 'calm' }).state).toBe('stale')
  const corrupt = { ...bake, data: (bake.data[0] === 'Q' ? 'P' : 'Q') + bake.data.slice(1) }
  expect(status({ bake: corrupt })).toBe('damaged')
  const live = fabric({ ...p, bake: undefined })
  const recovered = fabric({ ...p, bake: corrupt })
  expect(recovered.sample(0.84, wind, link)[0].positions).toEqual(live.sample(0.84, wind, link)[0].positions)
  const replay = fabric(p)
  replay.sample(1.2, wind, link)
  expect(replay.status().state).toBe('outside bake')
  replay.sample(0.36, wind, link)
  expect(replay.status().state).toBe('baked')
  expect(personSchema.safeParse({ ...p, bake: { ...bake, frames: 62 } }).success).toBe(false)
})

it('keeps mirrored shoulder recordings tied to the correct hand controls', async () => {
  const p = personSchema.parse({ action: 'reach', mirror: true, offset: 1.5 })
  const bake = await bakeFabric(p, undefined, wind, 0.6)
  const state = (patch: Partial<typeof p>) => fabricStatus({ ...p, bake, ...patch }, undefined, wind).state
  expect(state({})).toBe('baked')
  expect(state({ rightGrip: [201, 309, 1358] })).toBe('stale')
  expect(state({ rightWrist: [20, 2, 1] })).toBe('stale')
  expect(state({ rightPole: [120, -150, 901] })).toBe('stale')
  expect(state({ rightFK: true })).toBe('stale')
  expect(state({ leftGrip: [230, 370, 1270], leftFK: true })).toBe('baked')
})

it('preserves moving support inertia through checkpoints, reset, pause and arbitrary fractional seeks', () => {
  const p = personSchema.parse({ action: 'reach', leftGrip: [-240, 416, 1284] })
  const run = fabric(p)
  const snapshots = new Map<number, number[]>()
  function record(engine: ReturnType<typeof fabric>, t: number) {
    return engine.sample(t, wind).flatMap((s) => s.positions.flatMap((q) => q.toArray()))
  }
  for (const time of [0, 0.83, 1.011, 1.9, 2, 2.4, 2.7]) snapshots.set(time, record(run, time))
  for (const t of [1.9, 0.83, 2.7, 1.011, 2.4, 0]) expect(record(run, t)).toEqual(snapshots.get(t))
  expect(run.status().checkpoints).toBe(6)
  run.reset()
  expect(record(run, 1.9)).toEqual(snapshots.get(1.9))
  const pause = fabric(personSchema.parse({ ...p, simulation: { pause: 1.011 } }))
  expect(record(pause, 4)).toEqual(snapshots.get(1.011))
  expect(record(pause, 2)).toEqual(snapshots.get(1.011))
})

it('matches a full pose when sampling fabric mounts alone, including layered FK and proportional extremes', () => {
  const models = [
    operatorPerson,
    ...stationPeople,
    personSchema.parse({ ...operatorPerson, hairstyle: 'ponytail', height: 1630, build: 0.92 }),
    personSchema.parse({
      ...operatorPerson,
      pose: [{ bone: 'Chest', rotation: [6, 5, 4] }],
      mirror: true,
      hairstyle: 'ponytail',
    }),
  ]
  for (const p of models) {
    const m = measure(p)
    const link = {
      mechanism: p.action === 'operator' ? operatorMechanism : stationMechanism,
      matrix: new T.Matrix4().makeTranslation(17, -4, 26),
    }
    for (const seconds of [0, 3.8, 6.51, 7.23, 9.245, 14.4, 16.75, 28.901, 31.495]) {
      const expected = evaluate(p, seconds, link, m).frames
      const { frames } = fabricMounts(p, seconds, link, m)
      for (const parent of ['Spine', 'LeftUpperArm', ...(p.hairstyle === 'ponytail' ? ['Head'] : [])])
        expect(frames[parent]).toEqual(expected[parent])
    }
  }
})

it('preserves unaffected fabric tracks when a linked machine moves, matching a clean replay at every seek', () => {
  for (const recipe of [operatorPerson, ...stationPeople]) {
    const p = personSchema.parse({ ...recipe, offset: 6, cloth: 'light' })
    const engine = fabric(p)
    const mechanism = p.action === 'operator' ? operatorMechanism : stationMechanism
    const points = (run: ReturnType<typeof fabric>, t: number, x: number) =>
      run
        .sample(t, wind, { mechanism, matrix: new T.Matrix4().makeTranslation(x, 0, 0) })
        .map((layer) => layer.positions.flatMap((q) => q.toArray()))
    const original = points(engine, 3.104, 0)
    const moved = points(engine, 3.104, 15)
    expect(moved[0]).toEqual(original[0])
    if (p.action === 'hoist') expect(moved[1]).toEqual(original[1])
    else expect(moved[1]).not.toEqual(original[1])
    for (const [t, x] of [
      [3.104, 15],
      [0.304, 15],
      [3.104, -23],
      [0.96, -23],
      [4.12, -4],
      [2.104, 0],
      [0, 9],
    ])
      expect(points(engine, t, x)).toEqual(points(fabric(p), t, x))
    expect(points(engine, 3.104, 0)).toEqual(original)
  }
}, 20000)

it('cancels without returning partial samples and drops the simulation armature in static mode', async () => {
  const controller = new AbortController()
  await expect(
    bakeFabric(operatorPerson, undefined, wind, 18, controller.signal, () => controller.abort()),
  ).rejects.toThrow()
  const p = makePerson({ ...operatorPerson, cloth: 'off' })
  const flag = makeMechanism({ ...stationMechanism, cloth: 'off' })
  p.seek(3.125)
  flag.seek(3.125)
  expect(p.root.getObjectByName('ShoulderTag_0_0')).toBeUndefined()
  expect(p.root.getObjectByName('Storm flap and shoulder tag')).toBeInstanceOf(T.SkinnedMesh)
  expect(flag.root.getObjectByName('SafetyFlag')).toBeInstanceOf(T.Mesh)
  expect(flag.root.getObjectByName('SafetyFlag')).not.toBeInstanceOf(T.SkinnedMesh)
  expect(flag.simulation.status().state).toBe('off')
  expect(p.simulation.status().state).toBe('off')
})
