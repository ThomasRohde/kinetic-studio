import { it, expect } from 'vitest'
import * as T from 'three'
import { bakeFabric, fabric, fabricStatus } from './fabric'
import { operatorMechanism, operatorPerson, personSchema, stationMechanism } from './schema'
import { makeMechanism, makePerson } from './index'

const wind = { direction: 146, key: 'laboratory', sample: (t: number) => 3 + 2 * Math.sin(t) }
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
