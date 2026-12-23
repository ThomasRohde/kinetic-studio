import { linkageFaults } from './guide'
import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import {
  applyCommands,
  cameraAt,
  cameraTracksChanged,
  createDocument,
  evaluate,
  parseDocument,
  serializeDocument,
  worldMatrices,
  type Command,
  type NodeInput,
  type SceneDocument,
  type Vec3,
} from '../core'
import {
  includeMechanics,
  mechanicalChannels,
  mechanicalReferences,
  mechanicalTargets,
  mechanicalTurns,
} from './graph'
import { attachmentSchema, constraintSchema, type Anchor, type ConstraintInput } from './schema'
import { remapAttachment, remapConstraint } from './author'
import { requireMechanicalPose } from './solve'

const create = (id: string, patch: Partial<NodeInput> = {}): Command => ({
  op: 'create',
  node: { id, name: id, ...patch },
})
const bind = (constraint: ConstraintInput): Command => ({ op: 'constraint', constraint })
const make = (...commands: Command[]) => applyCommands(createDocument('Rig', 'rig'), commands)
function point(doc: SceneDocument, id: string, time = 0, p: Vec3 = [0, 0, 0]) {
  return new Vector3(...p).applyMatrix4(worldMatrices(doc, evaluate(doc, time)).get(id)!)
}
const sample = (doc: SceneDocument, t = 0, id?: string) =>
  evaluate(doc, t).mechanics!.find((r) => !id || r.id === id)!

describe('mechanical dependency graph and aiming', () => {
  it('mirrored trackers share the same off-axis feature on a moving external target', () => {
    const rig = make(
      create('mount'),
      create('sensor', { parentId: 'mount', position: [0, 1, 1] }),
      create('beacon', { position: [30, 13, 9] }),
      { op: 'motion', motion: { kind: 'spin', id: 'sweep', targetId: 'beacon', speed: 93 } },
      bind({
        kind: 'aim',
        id: 'follow',
        targetId: 'sensor',
        aimAt: { nodeId: 'beacon', point: [5, -2, 7] },
        upFrame: 'target',
        up: [1, 0, 1],
      }),
      { op: 'defineAssembly', rootId: 'mount', id: 'post' },
      { op: 'instantiate', id: 'pair', definitionId: 'post', position: [8, -10, 5], mirror: 'x' },
    )
    expect(rig.constraints!.find((c) => c.id === 'pair:follow')).toMatchObject({
      aimAt: { nodeId: 'beacon', point: [5, -2, 7] },
      up: [1, 0, 1],
      forward: [-1, 0, 0],
    })
    for (const t of [0, 3.8, 1, 7.128, 0.12]) {
      const feature = point(rig, 'beacon', t, [5, -2, 7])
      for (const [id, sign] of [
        ['sensor', 1],
        ['pair:sensor', -1],
      ] as const) {
        const origin = point(rig, id, t)
        const axis = point(rig, id, t, [sign, 0, 0]).sub(origin).normalize()
        expect(axis.distanceTo(feature.clone().sub(origin).normalize())).toBeLessThan(1e-10)
      }
    }
    const internal = applyCommands(rig, [{ op: 'reparent', id: 'beacon', parentId: 'mount' }])
    expect(internal.constraints!.find((c) => c.id === 'pair:follow')).toMatchObject({
      aimAt: { nodeId: 'pair:beacon', point: [-5, -2, 7] },
      up: [-1, 0, 1],
    })
  })
  it('leaves an external pulley axis and wrap in their original frame', () => {
    const route = constraintSchema.parse({
      kind: 'cable',
      id: 'pull',
      targetId: 'path',
      from: [-10, 0, 0],
      to: [10, 0, 0],
      via: [
        { center: { nodeId: 'tower', point: [4, 0, 0] }, axis: [1, 0, 0], wrap: 'cw', radius: 2 },
        { center: { attachmentId: 'eye' }, axis: [1, 0, 0], wrap: 'cw', radius: 2 },
        { center: { local: [4, 0, 0] }, axis: [1, 0, 0], wrap: 'cw', radius: 2 },
      ],
    })
    const mapped = remapConstraint(
      route,
      (s) => (s === 'tower' ? s : 'unit:' + s),
      (s) => s,
      (s) => 'unit:' + s,
      'x',
    )
    expect(mapped).toMatchObject({
      via: [
        { center: { nodeId: 'tower', point: [4, 0, 0] }, axis: [1, 0, 0], wrap: 'cw' },
        { center: { attachmentId: 'eye' }, axis: [1, 0, 0], wrap: 'cw' },
        { center: { local: [-4, 0, 0] }, axis: [-1, 0, 0], wrap: 'ccw' },
      ],
    })
  })
  it('resolves an attachment under a moving mount at arbitrary timestamps and after reparenting', () => {
    const doc = make(
      create('arm', { position: [1, 0, 5], rotation: [5, 20, 2] }),
      create('pan', { position: [1, 4, 6], parentId: 'arm', pivot: [1, 2, 0] }),
      create('subject', { position: [-29, 1, 30], rotation: [0, 30, 0] }),
      {
        op: 'attachment',
        attachment: { id: 'eye', targetId: 'subject', position: [2, 1, 0], rotation: [20, 35, 40] },
      },
      bind({
        id: 'follow',
        kind: 'aim',
        targetId: 'pan',
        aimAt: { attachmentId: 'eye' },
        forward: [0, -1, 0],
        upFrame: 'target',
      }),
      { op: 'motion', motion: { kind: 'spin', id: 'drive', targetId: 'arm', speed: 240 } },
    )
    for (const rig of [doc, applyCommands(doc, [{ op: 'update', id: 'pan', patch: { parentId: null } }])]) {
      for (const t of [5, 1, 2.5, 0, 12, Math.PI]) {
        const from = point(rig, 'pan', t, [1, 2, 0])
        const line = point(rig, 'pan', t, [1, 1, 0]).sub(from).normalize()
        expect(line.distanceTo(point(rig, 'subject', t, [2, 1, 0]).sub(from).normalize())).toBeLessThan(1e-10)
      }
    }
    const changed = applyCommands(doc, [{ op: 'attachment', attachment: { id: 'eye', targetId: 'arm' } }])
    expect(changed.nodes).toBe(doc.nodes)
    expect(sample(changed).target).toEqual([1, 0, 5])
    expect(evaluate(doc, 3.5)).toEqual(evaluate(parseDocument(serializeDocument(doc)), 3.5))
  })

  it('applies limits, offsets and blending and returns diagnostics for singular targets', () => {
    const aim = (aimAt: Anchor, patch: Partial<Extract<ConstraintInput, { kind: 'aim' }>> = {}) =>
      make(create('eye'), bind({ id: 'point', kind: 'aim', targetId: 'eye', aimAt, ...patch }))
    const limited = aim([0, 10, 0], { maxAngle: 40, blend: 0.5 })
    expect(evaluate(limited, 0).transforms.get('eye')!.rotation[2]).toBeCloseTo(20, 8)
    expect(sample(limited).angleError).toBeCloseTo(70, 8)
    expect(sample(aim([2, 0, 0], { offset: [0, 0, 13] })).angleError).toBeCloseTo(13, 8)
    expect(sample(aim([0, 0, 0])).status).toBe('warning')
    expect(sample(aim([0, 0, 10])).angleError).toBeCloseTo(0)
    expect(sample(aim([1e-7, 0, 10])).angleError).toBeCloseTo(0)
    expect(() => aim([0, 10, 0], { forward: [0, 0, -1] })).toThrow(/localUp/)
  })

  it('keeps the camera motion and shot sampler consistent with mechanical tracking', () => {
    const doc = make(create('stage'), {
      op: 'motion',
      motion: {
        kind: 'oscillate',
        id: 'move',
        targetId: 'stage',
        property: 'position',
        axis: 'z',
        amplitude: 80,
        frequency: 1,
      },
    })
    const next = applyCommands(doc, [
      bind({ kind: 'aim', id: 'follow', targetId: '$camera', aimAt: { nodeId: 'stage' } }),
    ])
    expect(cameraTracksChanged(doc, next)).toBe(true)
    expect(cameraAt(next, 0.25)).toEqual(evaluate(next, 0.25).camera)
    expect(new Vector3(...cameraAt(next, 0.25).target).distanceTo(new Vector3(0, 0, 80))).toBeLessThan(1e-10)
    const shot = applyCommands(next, [
      {
        op: 'shot',
        shot: { id: 'wide', name: 'Wide', start: 0, end: 1, from: doc.camera, transition: 'cut' },
      },
    ])
    expect(cameraTracksChanged(next, shot)).toBe(true)
    expect(cameraAt(shot, 0.25)).toEqual(doc.camera)
    expect(cameraAt(shot, 1.25)).toEqual(cameraAt(next, 1.25))
  })

  it('preserves exact unwrapped rest angles and the camera orbit center at zero influence', () => {
    const doc = make(
      create('pan', { rotation: [10, 720, 8] }),
      bind({ id: 'idle', kind: 'aim', targetId: 'pan', aimAt: [-9, 3, 8], blend: 0 }),
      bind({ id: 'lens', kind: 'aim', targetId: '$camera', aimAt: [110, 8, 7], blend: 0 }),
    )
    const frame = evaluate(doc, 1)
    expect(frame.transforms.get('pan')!.rotation).toEqual([10, 720, 8])
    expect(frame.camera).toEqual(doc.camera)
    const limited = applyCommands(doc, [
      bind({ id: 'lens', kind: 'aim', targetId: '$camera', aimAt: [110, 8, 7], maxAngle: 0 }),
    ])
    expect(cameraAt(limited, 2)).toEqual(doc.camera)
    expect(sample(limited, 2, 'lens').status).toBe('warning')
  })

  it('rejects duplicate writers, ancestry, driver and attachment cycles before staging a new pose', () => {
    const aim = bind({ id: 'aim', kind: 'aim', targetId: 'a', aimAt: { nodeId: 'b' } })
    const direct = (id: string, targetId: string): Command => ({
      op: 'motion',
      motion: { id, kind: 'spin', targetId, speed: 10 },
    })
    expect(() => make(create('a'), create('b'), aim, direct('turn', 'a'))).toThrow(/both drive/)
    expect(() => make(create('a'), create('b', { parentId: 'a' }), aim)).toThrow(/cycle/)
    expect(() =>
      make(create('a'), create('b'), aim, {
        op: 'motion',
        motion: { kind: 'link', id: 'drive', sourceId: 'a', targetId: 'b', ratio: -1 },
      }),
    ).toThrow(/cycle/)
    expect(() =>
      make(
        create('a'),
        create('b'),
        aim,
        { op: 'attachment', attachment: { id: 'socket', targetId: 'a' } },
        bind({ id: 'loop', kind: 'aim', targetId: 'b', aimAt: { attachmentId: 'socket' } }),
      ),
    ).toThrow(/cycle/)
    expect(() =>
      make(
        create('a'),
        bind({ id: 'missing', kind: 'aim', targetId: 'a', aimAt: { attachmentId: 'socket' } }),
      ),
    ).toThrow(/socket/)
    expect(() => make(create('a'), create('b'), aim, { op: 'remove', id: 'b' })).toThrow(/Reassign/)
  })
})

describe('two-bone reach', () => {
  function arm(goal: Anchor, patch: Partial<Extract<ConstraintInput, { kind: 'ik2bone' }>> = {}, l2 = 10) {
    return make(
      create('arm'),
      create('elbow', { parentId: 'arm', position: [10, 0, 0] }),
      create('tip', { parentId: 'elbow', position: [l2, 0, 0] }),
      bind({
        kind: 'ik2bone',
        id: 'reach',
        targetId: 'arm',
        jointId: 'elbow',
        endId: 'tip',
        goal,
        pole: [0, 0, 40],
        ...patch,
      }),
    )
  }
  it('solves folded, extended, degenerate, near-singular and unreachable targets without corrupting rest', () => {
    for (const target of [
      [0, 0, 0],
      [1e-7, 0, 0],
      [20, 0, 0],
      [19.999999, 0, 0],
      [-20, 0, 0],
      [0, 0, 19],
      [0, 0, 20],
      [0, -4, 9],
    ] as Vec3[]) {
      const doc = arm(target)
      expect(point(doc, 'tip').distanceTo(new Vector3(...target))).toBeLessThan(1e-6)
      expect(sample(doc).reachable).toBe(true)
      expect(doc.nodes[1].position).toEqual([10, 0, 0])
      expect([...worldMatrices(doc).values()].every((m) => m.elements.every(Number.isFinite))).toBe(true)
    }
    const [fault] = linkageFaults(arm([23, 0, 0]), [0, 0.5, 1])
    expect(fault).toMatchObject({ id: 'reach', status: 'warning', miss: 3, from: 0, to: 1, positions: 3 })
    expect(linkageFaults(arm([19, 0, 0]), [0, 1])).toEqual([])
    const tooFar = sample(arm([23, 0, 0]))
    expect(tooFar.reachable).toBe(false)
    expect(tooFar.residual).toBeCloseTo(3)
    expect(sample(arm([0, 0, 0], {}, 5)).residual).toBeCloseTo(5)
    expect(sample(arm([23, 0, 0], { stretch: 1.2 })).stretch).toBeCloseTo(1.15)
    expect(sample(arm([23, 0, 0], { stretch: 1.2 })).reachable).toBe(true)
    expect(sample(arm([23, 0, 0], { stretch: 1.1 })).residual).toBeCloseTo(1)
    expect(sample(arm([10, 0, 0], { flex: [0, 90] })).flexion).toBeCloseTo(90, 8)
    expect(sample(arm([0, 20, 0], { maxSwing: 45 })).reachable).toBe(false)
    expect(point(arm([15, 0, 0]), 'elbow').z).toBeGreaterThan(0)
    expect(point(arm([15, 0, 0], { bend: -1 }), 'elbow').z).toBeLessThan(0)
    expect(() => arm([12, 0, 0], { flex: [110, 35] })).toThrow(/flex/)
    expect(() => arm([12, 0, 0], { jointId: 'tip' })).toThrow(/parent chain/)
  })
  it('resolves moving transformed parents and offset pivots independently of seek order', () => {
    const doc = make(
      create('mount', { position: [120, 20, 55], scale: [1.5, 1.5, 1.5], rotation: [30, 20, 50] }),
      create('arm', { parentId: 'mount', pivot: [1, 0, 0], rotation: [20, 40, 31], scale: [2, 2, 2] }),
      create('elbow', { parentId: 'arm', position: [11, 0, 0], pivot: [0, 1, 1.5], rotation: [31, 9, -14] }),
      create('tip', { parentId: 'elbow', position: [-2, 9, 0], pivot: [0, 2, 0] }),
      create('guide', { parentId: 'mount', position: [17, -2, 4] }),
      { op: 'motion', motion: { kind: 'spin', id: 'drive', targetId: 'mount', speed: 200 } },
      {
        op: 'motion',
        motion: {
          kind: 'oscillate',
          id: 'slide',
          targetId: 'guide',
          property: 'position',
          axis: 'y',
          frequency: 0.65,
          amplitude: 18,
        },
      },
      bind({
        kind: 'ik2bone',
        targetId: 'arm',
        jointId: 'elbow',
        endId: 'tip',
        id: 'reach',
        goal: { nodeId: 'guide' },
        pole: { local: [0, 0, 60] },
      }),
      bind({ kind: 'aim', targetId: 'tip', id: 'inspect', aimAt: [-5, 21, 30] }),
    )
    const first = evaluate(doc, 2.53)
    for (let i = 0; i < 200; i++) {
      const time = ((i * 931) % 601) / 50
      expect(point(doc, 'tip', time, [0, 2, 0]).distanceTo(point(doc, 'guide', time))).toBeLessThan(1e-7)
      expect(sample(doc, time, 'inspect').angleError).toBeLessThan(0.00001)
    }
    expect(evaluate(doc, 2.53)).toEqual(first)
  })
  it('lets a legacy wrist gear follow a stretched arm without taking over its endpoint position', () => {
    const doc = applyCommands(arm([14, 0, 21], { stretch: 1.4 }), [
      {
        op: 'motion',
        motion: { kind: 'link', id: 'wristGear', targetId: 'tip', sourceId: 'arm', axis: 'y', ratio: -1 },
      },
    ])
    const frame = evaluate(doc, 0)
    expect(frame.transforms.get('tip')!.rotation[1]).toBeCloseTo(-frame.transforms.get('arm')!.rotation[1])
    expect(frame.transforms.get('tip')!.position[0]).toBeGreaterThan(12)
    expect(point(doc, 'tip').distanceTo(new Vector3(14, 0, 21))).toBeLessThan(1e-7)
  })
  it('mirrors local goal, pole and socket, preserving handedness of angular offsets', () => {
    const original = arm({ local: [12, 2, 4] }, { pole: { local: [3, 2, 40] } })
    const copy = remapConstraint(
      original.constraints![0],
      (s) => 'R' + s,
      (s) => 'R' + s,
      (s) => 'R' + s,
      'x',
    )
    const doc = applyCommands(original, [
      create('Rarm'),
      create('Relbow', { parentId: 'Rarm', position: [-10, 0, 0] }),
      create('Rtip', { parentId: 'Relbow', position: [-10, 0, 0] }),
      bind(copy),
    ])
    for (const id of ['tip', 'elbow']) {
      const { x, y, z } = point(doc, id)
      expect(point(doc, 'R' + id).distanceTo(new Vector3(-x, y, z))).toBeLessThan(1e-9)
    }
    const a = attachmentSchema.parse({
      id: 'a',
      targetId: 'arm',
      position: [2, 3, 4],
      rotation: [11, 22, 33],
      axis: [1, 0, 0],
    })
    expect(
      remapAttachment(
        a,
        (s) => 'R' + s,
        (s) => 'R' + s,
        'x',
      ),
    ).toMatchObject({ position: [-2, 3, 4], rotation: [11, -22, -33], axis: [-1, 0, 0] })
  })
})

describe('tether and cable kinematics', () => {
  it('positions separate rigid housing and rod, preserving stops and moving pivots', () => {
    const rig = make(
      create('mount', { rotation: [4, 0, 35], scale: [2, 2, 2] }),
      create('body', { parentId: 'mount', pivot: [2, 0, 0] }),
      create('rod', { parentId: 'body', pivot: [0, 0, 1] }),
      create('pin', { position: [40, 30, 0] }),
      {
        op: 'motion',
        motion: {
          id: 'lift',
          kind: 'oscillate',
          targetId: 'pin',
          axis: 'y',
          property: 'position',
          amplitude: 20,
          frequency: 1,
        },
      },
      bind({
        kind: 'tether',
        id: 'ram',
        targetId: 'body',
        rodId: 'rod',
        from: [0, 0, 0],
        to: { nodeId: 'pin' },
        minimum: 40,
        maximum: 58,
      }),
    )
    for (const t of [0, 0.25, 0.5, 0.75, 2]) {
      const reading = sample(rig, t)
      const start = point(rig, 'body', t, [2, 0, 0]),
        end = point(rig, 'rod', t, [0, 0, 1])
      expect(start.length()).toBeLessThan(1e-8)
      expect(end.distanceTo(start)).toBeCloseTo(reading.extension!, 8)
      expect(
        point(rig, 'rod', t, [1, 0, 1])
          .sub(end)
          .normalize()
          .distanceTo(point(rig, 'pin', t).normalize()),
      ).toBeLessThan(1e-8)
      expect(evaluate(rig, t).transforms.get('body')!.scale).toEqual([1, 1, 1])
      expect(evaluate(rig, t).transforms.get('rod')!.scale).toEqual([1, 1, 1])
    }
    expect(sample(rig).length).toBeCloseTo(50)
    expect(sample(rig).stroke).toBeCloseTo(10)
    expect(sample(rig, 0.25).extension).toBeCloseTo(58)
    expect(sample(rig, 0.25).status).toBe('warning')
  })
  function suspended() {
    return make(
      create('route'),
      create('head'),
      create('drum'),
      create('pinion'),
      create('hook', { position: [130, -100, 0] }),
      create('lamp', { position: [1, 3, 4] }),
      create('indicator', { parentId: 'pinion', position: [3, 3, 0] }),
      create('unrelated'),
      bind({ kind: 'aim', id: 'track', targetId: 'lamp', aimAt: { nodeId: 'indicator' } }),
      {
        op: 'motion',
        motion: { kind: 'link', targetId: 'pinion', id: 'reducer', sourceId: 'drum', ratio: -2 },
      },
      {
        op: 'motion',
        motion: {
          kind: 'keys',
          targetId: 'hook',
          id: 'lift',
          axis: 'y',
          property: 'position',
          keys: [
            { time: 0, value: -100 },
            { time: 5, value: -10 },
          ],
        },
      },
      { op: 'attachment', attachment: { id: 'sheave', targetId: 'head' } },
      bind({
        kind: 'cable',
        id: 'rope',
        targetId: 'route',
        radius: 1.5,
        segments: 16,
        from: [-10, -100, 0],
        to: { nodeId: 'hook' },
        via: [
          { center: { attachmentId: 'sheave' }, wrap: 'cw', radius: 10 },
          { center: [120, 0, 0], axis: [0, 0, -1], wrap: 'ccw', radius: 10 },
        ],
        winch: { targetId: 'drum', axis: 'z', radius: 2, referenceLength: 320 + 10 * Math.PI },
      }),
    )
  }
  it('solves two opposite shaft frames, end tangency, non-wrapping winch travel and linked gear order', () => {
    const rig = suspended()
    const c = constraintSchema.parse(rig.constraints![1])
    expect(c.kind).toBe('cable')
    for (const t of [0, 1, 2.75, 5, 3.55, 0]) {
      const info = sample(rig, t, 'rope')
      expect(info.length).toBeCloseTo(320 + 10 * Math.PI - 18 * t, 8)
      expect(info.contacts![0].angle).toBeCloseTo(-90, 8)
      expect(info.contacts![1].angle).toBeCloseTo(90, 8)
      expect(info.status).toBe('ok')
      expect(info.drumAngle).toBeCloseTo((9 * t * 180) / Math.PI, 8)
      const frame = evaluate(rig, t)
      expect(frame.transforms.get('pinion')!.rotation[2]).toBeCloseTo(-2 * info.drumAngle!, 8)
      expect(sample(rig, t, 'track').angleError).toBeLessThan(0.00001)
      for (let i = 1; i < info.segments!; i++) {
        const previous = point(rig, 'route.link' + String(i - 1).padStart(3, '0'), t, [0, 0, 1.5])
        const current = point(rig, 'route.link' + String(i).padStart(3, '0'), t, [0, 0, -1.5])
        expect(previous.distanceTo(current)).toBeLessThan(1e-7)
      }
    }
    expect(mechanicalTargets(rig).size).toBe(71)
    expect(mechanicalChannels(rig).get('route.link000')?.has('scale')).toBe(true)
    expect(mechanicalReferences(rig).has('head')).toBe(true)
    expect(mechanicalTurns(rig)).toEqual([{ id: 'drum', axis: 'z' }])
    const keep = new Set(['lamp'])
    const partial = includeMechanics(rig, keep)
    expect(keep.has('unrelated')).toBe(false)
    expect(keep.has('head')).toBe(true)
    expect(keep.has('route.link034')).toBe(true)
    expect(partial.attachments).toEqual(rig.attachments)
    expect(partial.constraints).toEqual(rig.constraints)
    const slim = { ...rig, ...partial, nodes: rig.nodes.filter((n) => keep.has(n.id)) }
    expect(sample(slim, 4, 'rope')).toEqual(sample(rig, 4, 'rope'))
  })
  it('matches extra length at any resolution, reports insufficient bends and scales with the mounting frame', () => {
    for (const segments of [4, 7, 32]) {
      const doc = make(
        create('c', { scale: [2, 2, 2] }),
        bind({
          kind: 'cable',
          id: 'hose',
          targetId: 'c',
          from: { local: [0, 0, 0] },
          to: { local: [100, 0, 0] },
          slack: 15,
          segments,
          minBend: 100,
        }),
      )
      const info = sample(doc)
      expect(info.length).toBeCloseTo(230, 7)
      expect(info.status).toBe('warning')
      expect(point(doc, 'c.joint000').z).toBeLessThan(0)
      const next = applyCommands(doc, [
        { op: 'select', ids: ['c.link001'] },
        { op: 'removeConstraint', id: 'hose' },
      ])
      expect(next.nodes).toHaveLength(1)
      expect(next.selection).toEqual([])
    }
  })
  it('interpolates moving socket centers with continuous tangents and a resolution independent drum length', () => {
    const makeHose = (segments: number) =>
      make(
        create('line'),
        create('plug', { position: [20, 20, 3] }),
        create('drum'),
        {
          op: 'motion',
          motion: {
            id: 'lift',
            targetId: 'plug',
            kind: 'oscillate',
            axis: 'z',
            property: 'position',
            amplitude: 7,
            frequency: 0.5,
          },
        },
        bind({
          kind: 'cable',
          targetId: 'line',
          id: 'hose',
          smooth: true,
          radius: 0.4,
          from: [0, 0, 0],
          to: [60, 14, 18],
          segments,
          via: [{ nodeId: 'plug' }, [40, 14, 6]],
          winch: { targetId: 'drum', axis: 'x', radius: 8, referenceLength: 90 },
        }),
      )
    const low = makeHose(4),
      high = makeHose(42)
    const reopened = parseDocument(JSON.parse(serializeDocument(high)))
    for (const t of [0.5, 2.4, 6, 0]) {
      const a = sample(low, t),
        b = sample(high, t)
      expect(b.minBend).toBeGreaterThan(1)
      expect(b.length).toBe(a.length)
      expect(b.drumAngle).toBe(a.drumAngle)
      expect(b.minBend).toBe(a.minBend)
      expect(b.sampledLength).toBeGreaterThan(a.sampledLength!)
      expect(b.sampledLength).toBeCloseTo(b.length!, 1)
      expect(point(high, 'line.joint041', t)).toEqual(point(high, 'plug', t))
      const q = point(high, 'line.joint041', t)
      const v = q
        .clone()
        .sub(point(high, 'line.joint040', t))
        .normalize()
      expect(v.dot(point(high, 'line.joint042', t).sub(q).normalize())).toBeGreaterThan(0.996)
      expect(sample(reopened, t)).toEqual(b)
    }
    expect(sample(high, 0.5).length).not.toBe(sample(high, 0).length)
  })
  it('rejects mixed hose models, reports internal reversals and checks bend guidance', () => {
    const hose: ConstraintInput = {
      id: 'bend',
      kind: 'cable',
      targetId: 'c',
      smooth: true,
      segments: 6,
      radius: 1,
      from: [0, 0, 0],
      to: [20, 0, 0],
      via: [[10, 10, 0]],
      minBend: 300,
    }
    for (const patch of [
      { slack: 3 },
      { sag: 2 },
      { via: [{ center: [10, 5, 0] as Vec3, radius: 3, wrap: 'cw' as const }] },
    ])
      expect(() => make(create('c'), bind({ ...hose, ...patch }))).toThrow(/Smooth hose/)
    expect(sample(make(create('c'), bind(hose))).messages.join(' ')).toMatch(/hose guides/)
    const bad = make(create('c'), bind({ ...hose, via: [[40, 0, 0]] }))
    expect(() => requireMechanicalPose(evaluate(bad, 0), 0)).toThrow(/reverses/)
    const straight = sample(
      make(
        create('c'),
        bind({
          ...hose,
          via: [
            [4, 0, 0],
            [16, 0, 0],
          ],
        }),
      ),
    )
    expect(straight.status).toBe('ok')
    expect(straight.length).toBeCloseTo(20, 8)
  })
  it('exposes impossible routing without inventing a tangent and rejects edited or missing generated solids', () => {
    const doc = suspended()
    const invalid = applyCommands(doc, [{ op: 'update', id: 'head', patch: { position: [120, 0, 0] } }])
    expect(sample(invalid, 0, 'rope').status).toBe('error')
    expect(() => requireMechanicalPose(evaluate(invalid, 0), 0)).toThrow(/coincident/)
    const shifted = applyCommands(doc, [{ op: 'update', id: 'head', patch: { position: [0, 0, 0.1] } }])
    expect(() => requireMechanicalPose(evaluate(shifted, 0), 0)).toThrow(/plane/)
    const skewed = applyCommands(doc, [{ op: 'update', id: 'head', patch: { rotation: [20, 0, 0] } }])
    expect(sample(skewed, 1, 'rope').status).toBe('error')
    expect(() => applyCommands(doc, [{ op: 'remove', id: 'route.link001' }])).toThrow(/link/)
    expect(() =>
      applyCommands(doc, [
        {
          op: 'update',
          id: 'route.link001',
          patch: { geometry: { kind: 'box', depth: 1, height: 1, width: 1 } },
        },
      ]),
    ).toThrow(/owns/)
    expect(() =>
      applyCommands(doc, [{ op: 'update', id: 'route.joint000', patch: { scale: [1, 1, 7] } }]),
    ).toThrow(/owns/)
    expect(() =>
      applyCommands(doc, [
        {
          op: 'constraint',
          constraint: {
            kind: 'cable',
            id: 'rope',
            targetId: 'route',
            from: [0, 0, 0],
            to: [2, 2, 2],
            via: Array(10).fill([0, 0, 0]),
            sag: 10,
            segments: 32,
          },
        },
      ]),
    ).toThrow(/links/)
  })
  it('keeps links stable on ordinary route edits and hides disabled solids across global visibility commands', () => {
    const c: ConstraintInput = {
      id: 'wick',
      kind: 'cable',
      targetId: 'path',
      from: { local: [0, 0, 0] },
      to: { local: [40, 0, 0] },
      sag: 5,
    }
    const doc = make(create('assembly'), create('path', { parentId: 'assembly' }), bind(c))
    const hidden = applyCommands(doc, [{ op: 'visibility', ids: ['path.link000'], mode: 'hide' }])
    const edited = applyCommands(hidden, [bind({ ...c, sag: 9 })])
    expect(edited.nodes).toBe(hidden.nodes)
    const copies = applyCommands(edited, [
      { op: 'defineAssembly', rootId: 'assembly', id: 'guideFrame' },
      { op: 'instantiate', id: 'right', definitionId: 'guideFrame', position: [0, 80, 0], mirror: 'x' },
      bind({ ...c, enabled: false }),
    ])
    for (const mode of ['all', 'isolate'] as const) {
      const visible = applyCommands(copies, [{ op: 'visibility', ids: ['assembly', 'right'], mode }])
      expect(visible.nodes.filter((n) => !!(n.geometry || n.sourceId)).every((n) => !n.visible)).toBe(true)
      expect(parseDocument(serializeDocument(visible))).toEqual(visible)
      const restored = applyCommands(visible, [bind(c)])
      expect(restored.nodes.filter((n) => !!(n.geometry || n.sourceId)).every((n) => n.visible)).toBe(true)
      expect(sample(restored, 0, 'right:wick').length).toBeCloseTo(sample(doc).length!)
    }
    const conflict = make(create('c'), create('c.link002'), bind({ ...c, targetId: 'c', sag: 0 }))
    expect(() => applyCommands(conflict, [bind({ ...c, targetId: 'c' })])).toThrow(/already in use/)
  })
})
