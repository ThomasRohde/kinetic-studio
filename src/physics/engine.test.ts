import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Euler, Quaternion, Vector3 } from 'three'
import {
  applyCommands,
  createDocument,
  evaluate,
  parseDocument,
  serializeDocument,
  worldMatrices,
  type Command,
} from '../core'
import { runSimulation } from './client'
import { sampleBake } from './playback'
import { gateFixture } from './gate.fixture'

const ramp = applyCommands(createDocument(), gateFixture())
const guide = readFileSync(new URL('../../docs/physics.md', import.meta.url), 'utf8')
const [hinge, marbleBatch] = Array.from(guide.matchAll(/^```json\r?\n([\s\S]*?)^```/gm), (m) => m[1])

describe('gravity and authored mechanical motion', () => {
  it('accepts the published world and marble commands and reports undersampled spin', async () => {
    const doc = applyCommands(createDocument(), [
      { op: 'create', node: { id: 'ball', name: 'Ball' } },
      ...(JSON.parse(marbleBatch) as Command[]),
    ])
    const body = doc.physics!.bodies[0]
    expect(body.mass).toBe(0.012)
    const spinning = applyCommands(doc, [{ op: 'body', body: { ...body, angularVelocity: [0, 0, 14400] } }])
    expect((await runSimulation(spinning, { steps: 3 })).warnings).toEqual([])
    const slowRate = applyCommands(spinning, [{ op: 'physics', patch: { hz: 60 } }])
    expect((await runSimulation(slowRate, { steps: 3 })).warnings[0]).toMatch(/ball.*180°.*rate/)
  })
  it('rolls down the incline, waits behind the moving gate and reaches the stop', async () => {
    const result = await runSimulation(ramp)
    const { bake } = result
    const position = (t: number) => sampleBake(bake, t).get('ball')!.position
    expect(position(0)).toEqual([-130, 0, 78])
    expect(position(0.25)[0]).toBeGreaterThan(-120)
    expect(position(0.25)[2]).toBeLessThan(77)
    expect(position(1)[0]).toBeCloseTo(-11, 0)
    expect(position(1.75)[0]).toBeGreaterThan(10)
    expect(position(3)[0]).toBeCloseTo(137, 0)
    expect(
      result.contacts.some(
        (c) => [c.a, c.b].includes('gate') && c.start < 1 && c.end > 1 && c.point && c.normal,
      ),
    ).toBe(true)
    expect(result.contacts.some((c) => [c.a, c.b].includes('stop') && c.active)).toBe(true)
    expect(result.states.at(-1)!.linearVelocity[0]).toBeCloseTo(0, 0)
    const accepted = applyCommands(ramp, [{ op: 'bake', bake }])
    const restored = parseDocument(serializeDocument(accepted))
    expect(evaluate(restored, 1.303).transforms.get('ball')!.position).toEqual(position(1.303))
    const again = await runSimulation(restored)
    expect(again.bake).toEqual(bake)
    expect(again.contacts).toEqual(result.contacts)
  })

  it('finds an obstruction and restores the route after correction without touching the camera or geometry', async () => {
    const obstructed = applyCommands(createDocument(), [
      ...gateFixture(true),
      { op: 'select', ids: ['gate'] },
    ])
    const stuck = await runSimulation(obstructed)
    expect(stuck.contacts.some((c) => [c.a, c.b].includes('barrier') && c.active)).toBe(true)
    expect(stuck.states.find((b) => b.targetId === 'ball')!.position[0]).toBeCloseTo(52, 0)
    const saved = applyCommands(obstructed, [{ op: 'bake', bake: stuck.bake }])
    const corrected = applyCommands(saved, [{ op: 'remove', id: 'barrier' }])
    expect(corrected.physics?.bake).toBeUndefined()
    expect(corrected.selection).toEqual(['gate'])
    expect(corrected.nodes[0]).toBe(obstructed.nodes[0])
    expect(corrected.camera).toBe(obstructed.camera)
    const released = await runSimulation(corrected)
    expect(released.contacts.some((c) => [c.a, c.b].includes('stop') && c.active)).toBe(true)
  })

  it('single-steps at fixed rate, independent of display fps and caller timing', async () => {
    const commands: Command[] = [
      { op: 'create', node: { id: 'b', name: 'Moving part' } },
      { op: 'physics', patch: { hz: 60, gravity: [0, 0, 0] } },
      {
        op: 'body',
        body: {
          targetId: 'b',
          type: 'dynamic',
          linearVelocity: [120, 0, 0],
          colliders: [{ kind: 'sphere', radius: 2 }],
        },
      },
    ]
    const doc = applyCommands(createDocument(), commands)
    const one = await runSimulation(doc, { steps: 1 })
    expect(one.bake.steps).toBe(1)
    expect(one.states[0].position[0]).toBeCloseTo(2, 5)
    const second = await runSimulation(applyCommands(doc, [{ op: 'timeline', patch: { fps: 120 } }]), {
      steps: 2,
    })
    expect(second.bake.tracks[0].values.slice(0, 14)).toEqual(one.bake.tracks[0].values)
    expect(second.states[0].position[0]).toBeCloseTo(4, 5)
  })

  it('recovers local transforms with ancestor scale, nonzero pivots, initial velocity and world impulses', async () => {
    const doc = applyCommands(createDocument(), [
      { op: 'physics', patch: { gravity: [0, 0, 0] } },
      {
        op: 'create',
        node: {
          id: 'base',
          name: 'Base',
          position: [3, 8, 2],
          rotation: [25, 10, 85],
          scale: [2, 2, 2],
          pivot: [0, -4, 1],
        },
      },
      {
        op: 'create',
        node: {
          id: 'b',
          name: 'Wheel',
          parentId: 'base',
          position: [4, 5, 6],
          pivot: [2, 0, 0],
          rotation: [0, 0, 45],
          scale: [1.5, 1.5, 1.5],
        },
      },
      {
        op: 'body',
        body: {
          targetId: 'b',
          type: 'dynamic',
          mass: 0.1,
          colliders: [{ kind: 'sphere', radius: 2 }],
          linearVelocity: [6, -20, 10],
          angularVelocity: [0, 0, 90],
          impulse: [0, 2, 0],
        },
      },
    ])
    const initial = worldMatrices(doc).get('b')!
    const expected = new Vector3().setFromMatrixPosition(initial).add(new Vector3(6, 0, 10))
    const q0 = new Quaternion()
    initial.decompose(new Vector3(), q0, new Vector3())
    const qExpected = new Quaternion().setFromEuler(new Euler(0, 0, Math.PI / 2)).multiply(q0)
    const result = await runSimulation(doc, { steps: 120 })
    const recorded = applyCommands(doc, [{ op: 'bake', bake: result.bake }])
    const final = worldMatrices(recorded, evaluate(recorded, 1)).get('b')!
    const actual = new Vector3(),
      qActual = new Quaternion(),
      size = new Vector3()
    final.decompose(actual, qActual, size)
    expect(size.x).toBeCloseTo(3)
    expect(actual.distanceTo(expected)).toBeLessThan(0.002)
    expect(qActual.angleTo(qExpected)).toBeLessThan(0.001)
    expect(actual.distanceTo(new Vector3(...result.states.at(-1)!.position))).toBeLessThan(0.0001)
    expect(result.states.at(-1)!.linearVelocity[1]).toBeCloseTo(0)
    expect(doc.nodes[1].position).toEqual([4, 5, 6])
  })
})

describe('physical joints', () => {
  const support: Command[] = [
    { op: 'create', node: { id: 'support', name: 'Support' } },
    {
      op: 'body',
      body: { targetId: 'support', type: 'fixed', colliders: [{ kind: 'box', size: [4, 4, 4] }] },
    },
  ]
  it('rotates a pendulum about an offset hinge and enforces angular stops in degrees', async () => {
    const doc = applyCommands(createDocument(), [
      ...support,
      { op: 'create', node: { id: 'arm', name: 'Pendulum', position: [20, 0, 0] } },
      {
        op: 'body',
        body: { targetId: 'arm', type: 'dynamic', colliders: [{ kind: 'box', size: [40, 3, 3] }] },
      },
      JSON.parse(hinge) as Command,
    ])
    const result = await runSimulation(doc, { steps: 120 })
    const state = result.states[1]
    expect(state.rotation[1]).toBeCloseTo(30, 0)
    expect(state.position[0]).toBeCloseTo(Math.sqrt(300), 0)
    expect(state.position[2]).toBeCloseTo(-10, 0)
    expect(state.position[1]).toBeCloseTo(0)
  })
  it('constrains linear travel to a slider axis and its millimetre limits', async () => {
    const doc = applyCommands(createDocument(), [
      ...support,
      { op: 'create', node: { id: 'carriage', name: 'Carriage' } },
      {
        op: 'body',
        body: {
          targetId: 'carriage',
          type: 'dynamic',
          colliders: [{ kind: 'box', size: [6, 6, 6] }],
          impulse: [10, 0, 0],
        },
      },
      {
        op: 'joint',
        joint: {
          id: 'guide',
          kind: 'slider',
          a: 'support',
          b: 'carriage',
          axis: [2, 0, 0],
          limits: [-5, 25],
        },
      },
    ])
    const { states } = await runSimulation(doc, { steps: 120 })
    expect(states[1].position[0]).toBeCloseTo(25, 0)
    expect(states[1].position[1]).toBeCloseTo(0)
    expect(states[1].position[2]).toBeCloseTo(0)
  })
})
