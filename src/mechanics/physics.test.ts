import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate, type Command } from '../core'
import { runSimulation } from '../physics/client'
import { gateFixture } from '../physics/gate.fixture'
import { prepareSimulation } from '../physics/request'

const release = gateFixture().find((m) => m.op === 'motion')!
const guide: Command[] = [
  { op: 'create', node: { id: 'slide', name: 'Guide frame' } },
  { op: 'create', node: { id: 'pin', name: 'Lift guide', parentId: 'slide' } },
  { op: 'create', node: { id: 'lamp', name: 'Stationary observer' } },
  { op: 'attachment', attachment: { id: 'socket', targetId: 'pin', role: 'bar stop' } },
  { op: 'motion', motion: { ...release.motion, targetId: 'pin' } },
  {
    op: 'constraint',
    constraint: {
      kind: 'tether',
      id: 'bar',
      targetId: 'gate',
      from: { attachmentId: 'socket' },
      to: { nodeId: 'pin', point: [100, 0, 0] },
      restLength: 100,
    },
  },
  {
    op: 'constraint',
    constraint: { kind: 'aim', id: 'observe', targetId: 'lamp', aimAt: { nodeId: 'ball' } },
  },
  {
    op: 'constraint',
    constraint: { kind: 'aim', id: 'follow', targetId: '$camera', aimAt: { nodeId: 'ball' } },
  },
]

describe('kinematic authority and constraints', () => {
  it('uses the same graph in a slim physics request, applies a recording before tracking its moving target', async () => {
    const direct = applyCommands(createDocument(), gateFixture())
    const rigged = applyCommands(direct, guide)
    const request = prepareSimulation(rigged, {})
    expect(request.doc.constraints?.map((c) => c.id)).toEqual(['bar'])
    expect(request.doc.nodes.map((n) => n.id)).toEqual(['ramp', 'gate', 'stop', 'ball', 'slide', 'pin'])
    expect(request.doc.attachments?.map((a) => a.id)).toEqual(['socket'])
    const actual = await runSimulation(rigged)
    const reference = await runSimulation(direct)
    expect(actual.bake).toEqual(reference.bake)
    expect(actual.contacts).toEqual(reference.contacts)
    const baked = applyCommands(rigged, [{ op: 'bake', bake: actual.bake }])
    const frame = evaluate(baked, 1.8)
    const position = frame.transforms.get('ball')!.position
    expect(position[0]).toBeGreaterThan(10)
    expect(frame.mechanics!.find((r) => r.id === 'observe')!.target).toEqual(position)
    for (const i of [0, 1, 2]) expect(frame.camera.target[i]).toBeCloseTo(position[i], 7)

    const keep = applyCommands(baked, [
      {
        op: 'attachment',
        attachment: { id: 'socket', targetId: 'pin', name: 'Polished pin', role: 'service' },
      },
      { op: 'constraint', constraint: { ...baked.constraints![0], name: 'Release arm' } },
      { op: 'update', id: 'lamp', patch: { position: [50, 0, 0] } },
    ])
    expect(keep.physics?.bake).toBe(baked.physics?.bake)
    for (const c of [
      { op: 'attachment', attachment: { id: 'socket', targetId: 'pin', position: [0, 0, 2] } },
      { op: 'update', id: 'slide', patch: { position: [1, 0, 0] } },
      { op: 'constraint', constraint: { ...baked.constraints![0], enabled: false } },
      { op: 'removeMotion', id: 'release' },
    ] as Command[])
      expect(applyCommands(keep, [c]).physics?.bake).toBeUndefined()
  })

  it('prevents feedback through a dynamic target, scale-changing collision shapes and moving static bodies', () => {
    const d = applyCommands(createDocument(), [...gateFixture(), ...guide])
    expect(() =>
      applyCommands(d, [{ op: 'attachment', attachment: { id: 'socket', targetId: 'ball' } }]),
    ).toThrow(/depends on dynamic/)
    expect(() =>
      applyCommands(d, [
        { op: 'constraint', constraint: { kind: 'aim', id: 'fake', targetId: 'stop', aimAt: [1, 0, 0] } },
      ]),
    ).toThrow(/fixed body/)
    expect(() =>
      applyCommands(d, [
        { op: 'create', node: { id: 'line', name: 'Cable' } },
        {
          op: 'constraint',
          constraint: { id: 'reeving', kind: 'cable', targetId: 'line', from: [0, 0, 0], to: [50, 0, 0] },
        },
        {
          op: 'body',
          body: { targetId: 'line.link000', type: 'kinematic', colliders: [{ kind: 'sphere', radius: 1 }] },
        },
      ]),
    ).toThrow(/constant scale/)
  })

  it('fails a kinematic recording at the first unsolvable pose instead of baking a rest pose', async () => {
    const d = applyCommands(createDocument(), [
      ...gateFixture(),
      ...guide,
      {
        op: 'constraint',
        constraint: {
          kind: 'tether',
          id: 'bar',
          targetId: 'gate',
          from: { attachmentId: 'socket' },
          to: [0, 0, 96],
        },
      },
    ])
    await expect(runSimulation(d)).rejects.toThrow(/bar.*1.5.*coincide/)
  })
})
