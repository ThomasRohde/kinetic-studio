import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate, parseDocument, SceneStore, type Command } from '../core'
import { physicsChanged, simulationSteps } from './authority'
import { runSimulation } from './client'
import { sampleBake } from './playback'
import { prepareSimulation } from './request'
import {
  MAX_BODIES,
  MAX_COLLIDERS,
  MAX_STEPS,
  physicsSchema,
  type PhysicsBake,
  type PhysicsBodyInput,
} from './schema'

const dynamic: PhysicsBodyInput = {
  targetId: 'marble',
  type: 'dynamic',
  colliders: [{ kind: 'sphere', radius: 8 }],
}
const original = applyCommands(createDocument('Kinematics', 'original'), [
  { op: 'create', node: { id: 'base', name: 'Base' } },
  { op: 'create', node: { id: 'prototype', name: 'Prototype', geometry: { kind: 'sphere', radius: 8 } } },
  { op: 'create', node: { id: 'marble', name: 'Marble', sourceId: 'prototype', parentId: 'base' } },
  { op: 'create', node: { id: 'gate', name: 'Gate' } },
  { op: 'create', node: { id: 'drive', name: 'Drive' } },
  { op: 'create', node: { id: 'trim', name: 'Decoration' } },
  { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'drive', speed: 30 } },
  { op: 'motion', motion: { id: 'link', kind: 'link', targetId: 'gate', sourceId: 'drive', ratio: -1 } },
  { op: 'body', body: dynamic },
  {
    op: 'body',
    body: { targetId: 'gate', type: 'kinematic', colliders: [{ kind: 'box', size: [2, 2, 2] }] },
  },
])
const bake: PhysicsBake = {
  hz: 120,
  steps: 1,
  tracks: [
    {
      targetId: 'marble',
      values: [
        0,
        0,
        0,
        0,
        0,
        0,
        1,
        3,
        0,
        0,
        0,
        0,
        Math.sin((175 * Math.PI) / 180),
        Math.cos((175 * Math.PI) / 180),
      ],
    },
  ],
}
const baked = applyCommands(original, [{ op: 'bake', bake }])

describe('recorded and authored motion authority', () => {
  it('uses shortest-arc quaternion sampling and holds the last key without changing the base pose', () => {
    const half = sampleBake(bake, 1 / 240).get('marble')!
    expect(half.position).toEqual([1.5, 0, 0])
    expect(half.rotation[2]).toBeCloseTo(-5)
    expect(evaluate(baked, 2).transforms.get('marble')!.position).toEqual([3, 0, 0])
    expect(evaluate(baked, 2).transforms.get('gate')!.rotation[2]).toEqual(-60)
    expect(evaluate(baked, -0.5).transforms.get('marble')!.position).toEqual([0, 0, 0])
    expect(physicsChanged(original, baked)).toBe(false)
    const reset = applyCommands(baked, [{ op: 'bake', bake: null }])
    expect(evaluate(reset, 2).transforms.get('marble')!.position).toEqual([0, 0, 0])
    expect(reset.nodes).toBe(baked.nodes)
    expect(reset.physics?.bodies).toBe(baked.physics?.bodies)
  })

  it('keeps accepted takes across finishing, framing and unrelated edits', () => {
    const changed = applyCommands(baked, [
      { op: 'finish', ids: ['marble'], material: { color: '#bb5533' } },
      { op: 'update', id: 'prototype', patch: { material: { color: '#001122' } } },
      { op: 'update', id: 'marble', patch: { name: 'Pearl', visible: false } },
      { op: 'update', id: 'trim', patch: { position: [0, 0, 11] } },
      { op: 'create', node: { id: 'stand', name: 'Stand' } },
      { op: 'motion', motion: { id: 'unrelated', kind: 'spin', targetId: 'trim', speed: 200 } },
      {
        op: 'motion',
        motion: {
          id: 'camera',
          kind: 'keys',
          targetId: '$camera',
          property: 'cameraPosition',
          axis: 'y',
          keys: [{ time: 0, value: 100 }],
        },
      },
      { op: 'lighting', patch: { intensity: 0.8 } },
      { op: 'timeline', patch: { fps: 60, loop: false } },
      { op: 'select', ids: ['marble'] },
    ])
    expect(physicsChanged(baked, changed)).toBe(false)
    expect(changed.physics?.bake).toBe(baked.physics?.bake)
    const request = prepareSimulation(changed, {})
    expect(request.doc.physics?.bake).toBeUndefined()
    expect(request.doc.nodes.map((n) => n.id)).toEqual(['base', 'marble', 'gate', 'drive'])
    expect(request.doc.motions.map((m) => m.id)).toEqual(['turn', 'link'])
    expect(request.doc.nodes.every((n) => n.material === null && n.geometry === null)).toBe(true)
  })

  it('invalidates dependent recordings and restores them on undo', async () => {
    const edits: Command[] = [
      { op: 'update', id: 'base', patch: { rotation: [90, 0, 0] } },
      { op: 'update', id: 'prototype', patch: { geometry: { kind: 'sphere', radius: 6 } } },
      { op: 'update', id: 'marble', patch: { parentId: null } },
      { op: 'update', id: 'marble', patch: { position: [1, 0, 0] } },
      { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'drive', speed: 60 } },
      { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'drive', speed: 30, enabled: false } },
      { op: 'body', body: { ...dynamic, friction: 1 } },
      { op: 'removeBody', targetId: 'gate' },
      { op: 'remove', id: 'marble' },
      { op: 'physics', patch: { gravity: [0, 0, 0] } },
      { op: 'physics', patch: { hz: 60 } },
      { op: 'timeline', patch: { duration: 6 } },
    ]
    for (const edit of edits) {
      const changed = applyCommands(baked, [edit])
      expect(physicsChanged(baked, changed)).toBe(true)
      expect(changed.physics?.bake).toBeUndefined()
    }
    const store = new SceneStore(baked)
    await store.apply([edits[0]], { actor: 'agent' })
    expect((await store.undo()).physics?.bake).toEqual(bake)
    expect((await store.redo()).physics?.bake).toBeUndefined()
  })

  it('rejects competing authored motion, animated scale and physics nested under dynamic parents', () => {
    for (const id of ['marble', 'base'])
      expect(() =>
        applyCommands(original, [
          { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: id, speed: 30 } },
        ]),
      ).toThrow('kinematic')
    expect(() =>
      applyCommands(original, [{ op: 'update', id: 'gate', patch: { parentId: 'marble' } }]),
    ).toThrow('descends')
    expect(() =>
      applyCommands(original, [
        { op: 'motion', motion: { id: 'bad', kind: 'link', targetId: 'trim', sourceId: 'marble', ratio: 1 } },
      ]),
    ).toThrow('authored driver')
    expect(() =>
      applyCommands(original, [{ op: 'update', id: 'base', patch: { scale: [2, 1, 1] } }]),
    ).toThrow('uniform scale')
    expect(() =>
      applyCommands(original, [
        {
          op: 'motion',
          motion: {
            id: 'resize',
            kind: 'keys',
            targetId: 'gate',
            property: 'scale',
            axis: 'x',
            keys: [{ time: 0, value: 1 }],
          },
        },
      ]),
    ).toThrow('constant scale')
    const inactive = applyCommands(original, [
      { op: 'physics', patch: { enabled: false } },
      { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: 'base', speed: 30 } },
    ])
    expect(() => simulationSteps(inactive)).toThrow('Enable')
    expect(() => applyCommands(inactive, [{ op: 'physics', patch: { enabled: true } }])).toThrow('kinematic')
  })

  it('guards references, shape domains, motion input and joints', () => {
    const reject = (cmd: Command, reason: RegExp) =>
      expect(() => applyCommands(original, [cmd])).toThrow(reason)
    reject({ op: 'body', body: { ...dynamic, targetId: 'missing' } }, /missing/)
    reject({ op: 'body', body: { ...dynamic, colliders: [{ kind: 'mesh' }] } }, /fixed/)
    reject({ op: 'body', body: { ...dynamic, colliders: [{ kind: 'sphere', radius: 0 }] } }, /radius/)
    reject({ op: 'body', body: { ...dynamic, type: 'fixed', impulse: [1, 0, 0] } }, /Velocities/)
    reject({ op: 'body', body: { ...dynamic, mass: 0.001, impulse: [200, 0, 0] } }, /speed/)
    reject({ op: 'joint', joint: { id: 'pivot', kind: 'hinge', a: 'gate', b: 'gate' } }, /distinct/)
    reject(
      { op: 'joint', joint: { id: 'pivot', kind: 'hinge', a: 'gate', b: 'marble', limits: [0, 205] } },
      /Hinge limits/,
    )
    reject(
      { op: 'joint', joint: { id: 'pivot', kind: 'slider', a: 'gate', b: 'marble', axis: [0, 0, 0] } },
      /nonzero/,
    )
    reject(
      { op: 'body', body: { ...dynamic, colliders: Array(MAX_COLLIDERS).fill(dynamic.colliders[0]) } },
      /at most/,
    )
    expect(() => physicsSchema.parse({ bodies: [{ ...dynamic, script: 'x' }] })).toThrow()
    expect(() => parseDocument({ ...original, physics: { bodies: [dynamic, dynamic] } })).toThrow(
      'one physics body',
    )
    const many = Array.from({ length: MAX_BODIES }, (_, i): Command[] => [
      { op: 'create', node: { id: 'p' + i, name: 'Body' } },
      { op: 'body', body: { ...dynamic, targetId: 'p' + i } },
    ])
    expect(() => applyCommands(original, many.flat())).toThrow('Limit physics')
  })

  it('bounds time, tracks, malformed quaternion data and authored starting poses', async () => {
    const invalid = (values: number[]) =>
      applyCommands(original, [{ op: 'bake', bake: { ...bake, tracks: [{ targetId: 'marble', values }] } }])
    const values = bake.tracks[0].values
    expect(() => invalid([...values, 0])).toThrow('incomplete')
    expect(() => invalid([...values.slice(0, 10), 0, 0, 0, 0])).toThrow('orientation')
    expect(() => invalid([1, ...values.slice(1)])).toThrow('authored pose')
    expect(() => applyCommands(original, [{ op: 'bake', bake: { ...bake, hz: 60 } }])).toThrow(
      'rate or duration',
    )
    expect(() => simulationSteps(original, 0)).toThrow('fixed steps')
    expect(() => simulationSteps(original, MAX_STEPS + 1)).toThrow('fixed steps')
    const noBody = applyCommands(original, [{ op: 'removeBody', targetId: 'marble' }])
    await expect(runSimulation(noBody)).rejects.toThrow('dynamic body')
    const joint = applyCommands(original, [
      { op: 'joint', joint: { id: 'axis', kind: 'hinge', a: 'gate', b: 'marble' } },
    ])
    expect(applyCommands(joint, [{ op: 'remove', id: 'gate' }]).physics?.joints).toEqual([])
  })
})
