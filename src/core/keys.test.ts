import { describe, it, expect } from 'vitest'
import {
  applyCommands,
  createDocument,
  evaluate,
  worldMatrices,
  parseDocument,
  serializeDocument,
  SceneStore,
  curves,
  type Command,
  type KeysTrack,
  type Vec3,
} from './index'
import { keyTime, keyTimes, returnTime, sampleTrack, easing } from './keys'
import { authored, dragPose } from './author'
import { tools } from '../agent/tools'
import { planSound } from '../sound/events'
const blank = createDocument('Test rig', 'rig')
const lid = {
  kind: 'keys',
  id: 'open',
  targetId: 'lid',
  property: 'rotation',
  enabled: true,
  keys: [
    { time: 0, value: [0, 0, 0], interpolation: 'easeInOut' },
    { time: 4, value: [0, 0, 720], interpolation: 'linear' },
  ],
  pingPong: { hold: [4, 6], returnEnd: 10 },
} satisfies KeysTrack
const batch: Command[] = [
  { op: 'create', node: { id: 'base', name: 'Carrier', rotation: [0, 0, 90] } },
  { op: 'create', node: { id: 'lid', name: 'Lid', parentId: 'base', pivot: [-10, 0, 0] } },
  { op: 'create', node: { id: 'motor', name: 'Motor' } },
  {
    op: 'motion',
    motion: {
      kind: 'keys',
      id: 'bias',
      targetId: 'lid',
      property: 'rotation',
      axis: 'x',
      keys: [{ time: 0, value: 22.5 }],
    },
  },
  { op: 'motion', motion: lid },
  {
    op: 'motion',
    motion: { kind: 'link', id: 'response', targetId: 'motor', sourceId: 'lid', ratio: -0.25 },
  },
  {
    op: 'motion',
    motion: {
      ...lid,
      id: 'location',
      property: 'position',
      keys: [
        { time: 0.3, value: [0, 0, 0] },
        { time: 3.7, value: [22, -5, 50] },
      ],
    },
  },
  {
    op: 'motion',
    motion: {
      ...lid,
      id: 'size',
      property: 'scale',
      keys: [
        { time: 1, value: [1, 1, 1] },
        { time: 4, value: [2, 3, 4] },
      ],
    },
  },
  {
    op: 'motion',
    motion: {
      ...lid,
      id: 'eye',
      targetId: '$camera',
      property: 'cameraPosition',
      keys: [
        { time: 0, value: [50, -70, 0] },
        { time: 4, value: [10, -20, 60] },
      ],
    },
  },
  {
    op: 'motion',
    motion: {
      ...lid,
      id: 'aim',
      targetId: '$camera',
      property: 'cameraTarget',
      keys: [
        { time: 1, value: [0, 0, 0] },
        { time: 3, value: [0, 5, 12] },
      ],
    },
  },
]
const scene = applyCommands(blank, batch)
describe('articulated motion', () => {
  it('times drive crossings, held silence and a sub-frame reversal from the same clock', () => {
    const p = applyCommands(blank, [
      {
        op: 'create',
        node: { id: 'lift', name: 'Lift', geometry: { kind: 'box', width: 2, depth: 3, height: 2 } },
      },
      {
        op: 'motion',
        motion: {
          kind: 'keys',
          targetId: 'lift',
          id: 'up',
          property: 'position',
          pingPong: { hold: [0.403, 0.781], returnEnd: 1.184 },
          keys: [
            { time: 0, value: [0, 0, 0] },
            { time: 0.403, value: [0, 1, 6] },
          ],
        },
      },
      {
        op: 'sound',
        ids: ['lift'],
        patch: {
          preset: 'steel',
          bindings: [{ kind: 'cross', phase: 3 }, { kind: 'turn' }, { kind: 'travel', reference: 10 }],
        },
      },
    ])
    const score = planSound(p)
    expect(score.hits.map((h) => h.kind)).toEqual(['cross', 'turn', 'cross'])
    expect(score.hits.map((h) => +h.time.toFixed(5))).toEqual([0.2015, 0.781, 0.9825])
    const silent = score.streams[0].points.filter((p) => p.time > 0.45 && p.time < 0.77)
    expect(silent.length).toBeGreaterThan(30)
    expect(silent.every((p) => p.speed === 0)).toBe(true)
  })
  it('orders vector, scalar overrides, drivers and parent frames under deterministic random seeks', () => {
    for (const t of [4, 2, 7.53, 1.001, 10, 6, 0, 9.9999, 5]) {
      const one = evaluate(scene, t),
        other = evaluate(scene, 10 - t)
      const values = worldMatrices(scene, one).get('lid')!.elements
      worldMatrices(scene, other)
        .get('lid')!
        .elements.forEach((v, i) => expect(v).toBeCloseTo(values[i], 10))
      expect(one.transforms.get('lid')!.rotation[0]).toBe(22.5)
      const z = one.transforms.get('lid')!.rotation[2]
      expect(one.transforms.get('motor')!.rotation[2]).toBeCloseTo(-z / 4, 10)
      if (t >= 4 && t <= 6) {
        expect(z).toBe(720)
        expect(one.transforms.get('lid')!.scale).toEqual([2, 3, 4])
        expect(one.camera).toMatchObject({ position: [10, -20, 60], target: [0, 5, 12] })
      }
    }
    expect(evaluate(scene, 2).transforms.get('lid')!.rotation[2]).toBe(360)
    expect(evaluate(scene, 11).transforms.get('motor')!.rotation[2]).toBe(0)
    expect(evaluate({ ...scene, motions: scene.motions.slice().reverse() }, 7.237)).toEqual(
      evaluate(scene, 7.237),
    )
  })
  it('places exact return steps and stretched intervals without changing endpoints', () => {
    const track: KeysTrack = {
      ...lid,
      axis: 'y',
      pingPong: { start: 1, hold: [4, 6], returnEnd: 11.2 },
      keys: [
        { time: 1, value: 0, interpolation: 'step' },
        { time: 1.75, value: 12, interpolation: 'step' },
        { time: 4, value: 90, interpolation: 'linear' },
      ],
    }
    const reverse = returnTime(1.75, track.pingPong!)
    expect(sampleTrack(track, reverse)).toBe(12)
    expect(sampleTrack(track, reverse + 1e-8)).toBe(0)
    expect(sampleTrack(track, 6)).toBe(90)
    expect(sampleTrack(track, 6.001)).toBe(12)
    expect(keyTime(track, 11.2)).toBe(1)
    expect([...keyTimes(track)]).toContain(reverse)
    expect([
      ...keyTimes({ ...lid, keys: [{ ...lid.keys[0], interpolation: 'settle' }, lid.keys[1]] }),
    ]).toContain(4 * 0.68)
  })
  it('validates easing extrema and inverts the Bézier time coordinate', () => {
    const at = (u: number, interpolation: (typeof curves)[number]) =>
      easing({ time: 0, value: 0, interpolation, bezier: [1, 0, 0, 1] }, u)
    for (const c of curves) expect([at(0, c), at(1, c)]).toEqual([0, 1])
    expect(at(0.5, 'bezier')).toBe(0.5)
    expect(at(0.5, 'easeIn')).toBe(0.125)
    expect(at(0.5, 'easeOut')).toBe(0.875)
    expect(at(0.4, 'backIn')).toBeLessThan(0)
    expect(at(0.6, 'backOut')).toBeGreaterThan(1)
    expect(at(0.68, 'settle')).toBeCloseTo(1.055)
    const value = easing({ time: 0, value: 0, interpolation: 'bezier', bezier: [0, 0, 0, 1] }, 0.125)
    expect(value).toBeCloseTo(0.5, 9)
    for (const k of [{ interpolation: 'backIn' }, { bezier: [0.45, -1, 0.6, 1] }]) {
      expect(() =>
        applyCommands(scene, [
          {
            op: 'motion',
            motion: {
              ...lid,
              id: 'size',
              property: 'scale',
              keys: [
                { time: 0, value: [1, 0.0001, 1], ...k },
                { time: 1, value: [1, 1, 1] },
              ],
            },
          },
        ] as Command[]),
      ).toThrow('Scale keys')
    }
  })
  it('maps return gestures to one vector sample and the scalar override, with undo and a portable v3 record', async () => {
    const store = new SceneStore(scene)
    const from: Vec3 = [22.5, 0, 360]
    const commands = dragPose(scene, scene.nodes[1], 'rotation', 8, from, [18, 45, 370])
    expect(commands).toHaveLength(2)
    const edited = await store.apply(commands)
    expect(authored(edited, edited.nodes[1], 'rotation', 8)).toEqual([18, 45, 370])
    // The X override has its own non-reversing clock. At 2 s it has
    // traveled one quarter of the way from 22.5 to 18.
    expect(authored(edited, edited.nodes[1], 'rotation', 2)).toEqual([21.375, 45, 370])
    expect((edited.motions.find((m) => m.id === 'open') as KeysTrack).keys[1]).toMatchObject({
      time: 2,
      value: [0, 45, 370],
    })
    expect(parseDocument(serializeDocument(edited))).toEqual(edited)
    expect(edited.version).toBe(3)
    expect(() => parseDocument({ ...edited, version: 2 })).toThrow('version 3')
    expect((await store.undo()).motions).toEqual(scene.motions)
    expect((await store.redo()).motions).toEqual(edited.motions)
    expect(blank.version).toBe(2)
  })
  it('rejects mixed values, missing axes, duplicate channels and incompatible timing atomically', async () => {
    const store = new SceneStore(scene)
    for (const patch of [
      { axis: 'z' },
      { keys: [{ time: 1, value: 4 }] },
      {
        keys: [
          { time: 1, value: [1, 1, 1] },
          { time: 2, value: 2 },
        ],
      },
      { id: 'other' },
      { pingPong: { hold: [3, 6], returnEnd: 10 } },
      { pingPong: { hold: [4, 5], returnEnd: 5 } },
      { pingPong: { start: 1, hold: [4, 5], returnEnd: 7 } },
      { keys: [{ time: 1, value: [1, 1, 1], interpolation: 'bezier' }] },
      { keys: [{ time: 1, value: [1, 1, 1], bezier: [2, 0.1, 0.4, 1] }] },
    ]) {
      await expect(
        store.apply([
          { op: 'rename', name: 'Invalid change' },
          { op: 'motion', motion: { ...lid, ...patch } },
        ] as Command[]),
      ).rejects.toThrow()
      expect(store.getSnapshot().name).toBe(scene.name)
    }
    expect(store.history).toHaveLength(0)
  })
  it('draws one smooth curve through spline keys', () => {
    const track = (keys: unknown[], patch = {}) =>
      ({
        id: 's',
        kind: 'keys',
        enabled: true,
        targetId: 'lid',
        property: 'position',
        axis: 'x',
        keys: keys.map((k) => ({ interpolation: 'spline', ...(k as object) })),
        ...patch,
      }) as KeysTrack
    const at = (m: KeysTrack, t: number) => sampleTrack(m, t) as number
    // Four or more keys of a cubic give that cubic back.
    const cubic = (t: number) => t ** 3 - 4 * t ** 2 + t + 2
    const exact = track([0, 0.5, 1.7, 2.2, 4].map((time) => ({ time, value: cubic(time) })))
    for (let t = 0; t <= 4; t += 0.1) expect(at(exact, t)).toBeCloseTo(cubic(t), 9)
    // A sine with 13 keys is much closer than with straight lines.
    const times = Array.from({ length: 13 }, (_, i) => i / 2)
    const error = (interpolation: string) => {
      const m = track(times.map((time) => ({ time, value: Math.sin(time), interpolation })))
      return Math.max(...Array.from({ length: 121 }, (_, i) => Math.abs(at(m, i / 20) - Math.sin(i / 20))))
    }
    expect(error('spline')).toBeLessThan(error('linear') / 10)
    // Speed stays continuous at the keys, also next to a dwell.
    const dwell = track([
      { time: 0, value: 0 },
      { time: 1, value: 5 },
      { time: 2, value: 8, interpolation: 'linear' },
      { time: 3, value: 8 },
      { time: 4, value: 1 },
    ])
    for (const t of [1, 2, 3])
      expect((at(dwell, t + 1e-5) - at(dwell, t)) / 1e-5).toBeCloseTo(
        (at(dwell, t) - at(dwell, t - 1e-5)) / 1e-5,
        2,
      )
    expect(at(dwell, 2.5)).toBe(8)
    // Turning points are knots for export and sound, and count for scale limits.
    const peak = track([
      { time: 0, value: 0 },
      { time: 1, value: 1 },
      { time: 2, value: 0 },
      { time: 3, value: 0 },
    ])
    const top = Math.max(...Array.from({ length: 3001 }, (_, i) => at(peak, i / 1000)))
    expect(Math.max(...[...keyTimes(peak)].map((t) => at(peak, t)))).toBeCloseTo(top, 5)
    expect(
      at(
        track([
          { time: 1, value: 3 },
          { time: 2, value: 5 },
        ]),
        1.5,
      ),
    ).toBe(4)
    const vector = track(
      [0, 1, 2, 3].map((time) => ({ time, value: [cubic(time), time, 7] })),
      { axis: undefined },
    )
    const [x, y, z] = sampleTrack(vector, 1.3) as Vec3
    expect([x, y, z].map((v) => +v.toFixed(9))).toEqual([+cubic(1.3).toFixed(9), 1.3, 7])
  })
  it('supports compact discovery with explicit key drill-down', async () => {
    const get = tools({ store: new SceneStore(scene) }).find((t) => t.name === 'scene_inspect')!
    const a = await get.execute({ detail: 'motionSummary', motionId: 'open' })
    expect(a).toMatchObject({
      motions: { items: [{ id: 'open', axis: 'xyz', keyCount: 2, range: [0, 10] }] },
    })
    expect(JSON.stringify(a)).not.toContain('"value"')
    expect(await get.execute({ detail: 'keys', motionId: 'open', limit: 1 })).toMatchObject({
      keys: { items: [lid.keys[0]], nextOffset: 1 },
    })
    expect(await get.execute({ detail: 'motionSummary', ids: ['motor'] })).toMatchObject({
      motions: { items: [{ dependencies: ['lid'] }] },
    })
  })
})
