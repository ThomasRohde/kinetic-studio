import { motionScope } from '../render/glbSampling'
import { planSound } from '../sound/events'
import { cloudTravel } from '../render/lighting/horizon'
import { it, expect } from 'vitest'
import {
  applyCommands,
  createDocument,
  evaluate,
  frameShot,
  cameraAt,
  serializeDocument,
  parseDocument,
  type CameraShot,
} from '../core'
import { flight } from '../living/nature/schema'
import { animalView } from '../living/nature/paths'

const shot: CameraShot = {
  id: 'following',
  name: 'Follow',
  start: 0,
  end: 10,
  from: { projection: 'perspective', position: [0, -300, 150], target: [0, 0, 50], fov: 30 },
  follow: { ids: ['subject'], mode: 'dolly', offset: [0, 0, 80] },
}
it('tracks nested, materially moving subjects and preserves the lens on a cut', () => {
  const doc = applyCommands(createDocument(), [
    { op: 'create', node: { id: 'rig', name: 'Rig', rotation: [0, 0, 90] } },
    { op: 'create', node: { id: 'subject', parentId: 'rig', name: 'Hatch', position: [1000, 0, 40] } },
    {
      op: 'motion',
      motion: {
        id: 'lift',
        targetId: 'rig',
        kind: 'keys',
        property: 'position',
        keys: [
          { time: 0, value: [0, 0, 0] },
          { time: 10, value: [0, 0, 100] },
        ],
      },
    },
    { op: 'shot', shot },
    { op: 'shot', shot: { ...shot, id: 'cut', start: 10, end: 12, follow: undefined } },
  ])
  expect(doc.version).toBe(5)
  const copy = parseDocument(serializeDocument(doc))
  for (const time of [0, 5, 8, 2, 9.999]) {
    const c = cameraAt(copy, time)
    expect(c).toEqual(evaluate(copy, time).camera)
    expect(c.target[0]).toBeCloseTo(0)
    expect(c.target[1]).toBeCloseTo(1000)
    expect(c.target[2]).toBeCloseTo(120 + 10 * time)
    expect(c.position[1]).toBeCloseTo(700)
  }
  expect(cameraAt(doc, 10)).toEqual(shot.from)
  expect(frameShot(doc, shot, 10).position[2]).toBeCloseTo(320)
})
it('frames a moving group, honors a fixed eye and repairs the list on removal', () => {
  const doc = applyCommands(createDocument(), [
    { op: 'create', node: { id: 'subject', name: 'First', position: [-5000, 0, 0] } },
    { op: 'create', node: { id: 'mate', name: 'Second', position: [5000, 0, 0] } },
    { op: 'shot', shot: { ...shot, follow: { ids: ['mate', 'subject'], mode: 'group', radius: 500 } } },
  ])
  const view = cameraAt(doc, 1)
  expect(view.target).toEqual([0, 0, 0])
  expect(Math.hypot(...view.position) * Math.sin(Math.PI / 12)).toBeGreaterThan(5500)
  const aim = frameShot(doc, { ...shot, follow: { ids: ['mate'], mode: 'aim' } }, 1)
  expect(aim.position).toEqual(shot.from.position)
  expect(aim.target).toEqual([5000, 0, 0])
  for (const ids of [['subject', 'subject'], ['missing']])
    expect(() =>
      applyCommands(doc, [{ op: 'shot', shot: { ...shot, follow: { ids, mode: 'aim' } } }]),
    ).toThrow()
  const one = applyCommands(doc, [{ op: 'remove', id: 'mate' }])
  expect(one.shots![0].follow?.ids).toEqual(['subject'])
  expect(cameraAt(applyCommands(one, [{ op: 'remove', id: 'subject' }]), 1)).toEqual(shot.from)
})
it('travels with a bird through accelerated departure and arbitrary seeks', () => {
  const bird = { ...flight, takeoff: 1, duration: 12, distance: 22500, scale: 1 }
  const doc = applyCommands(createDocument(), [
    {
      op: 'create',
      node: {
        id: 'subject',
        name: 'Raven',
        position: [0, 0, 77000],
        living: { kind: 'animal', options: bird },
      },
    },
    { op: 'shot', shot },
  ])
  for (const t of [5.2, 0, 1.22, 8, 2.38]) {
    const p = animalView(bird, t).position
    expect(cameraAt(doc, t).target).toEqual([p[0], p[1], p[2] + 210 + 77000 + 80])
  }
})
it('follows a linked wrist and responds to a change in mechanism height', () => {
  const scene = applyCommands(createDocument(), [
    {
      op: 'create',
      node: { id: 'machine', name: 'Pump', living: { kind: 'mechanism', options: { kind: 'valve' } } },
    },
    {
      op: 'create',
      node: {
        id: 'subject',
        name: 'Worker',
        living: { kind: 'person', mechanismId: 'machine', options: { action: 'operator' } },
      },
    },
    { op: 'shot', shot: { ...shot, follow: { ids: ['subject'], mode: 'aim', anchor: 'RightHand' } } },
  ])
  const hand = (doc: typeof scene) => frameShot(doc, doc.shots![0], 16).target
  const raised = applyCommands(scene, [
    {
      op: 'update',
      id: 'machine',
      patch: { living: { kind: 'mechanism', options: { kind: 'valve', valveOffset: 80 } } },
    },
  ])
  expect(hand(raised)[1] - hand(scene)[1]).toBeCloseTo(80, 1)
  expect(() =>
    applyCommands(scene, [
      { op: 'shot', shot: { ...shot, follow: { ids: ['machine'], mode: 'dolly', anchor: 'LeftHand' } } },
    ]),
  ).toThrow(/person/)
})

it('preserves camera targets when compacting an audio or glTF graph', () => {
  const doc = applyCommands(createDocument(), [
    { op: 'create', node: { id: 'rig', name: 'Tower', position: [20000, 0, 4100] } },
    {
      op: 'create',
      node: {
        id: 'subject',
        parentId: 'rig',
        name: 'Actor',
        living: { kind: 'animal', options: { ...flight, takeoff: 1, duration: 12 } },
      },
    },
    { op: 'shot', shot },
  ])
  const { sparse } = motionScope(doc)
  expect(evaluate(sparse, 5).camera).toEqual(cameraAt(doc, 5))
  const score = planSound(doc)
  expect(score.cameras.find((s) => s.time === 5)?.view).toEqual(cameraAt(doc, 5))
})
it('integrates wind through key changes without phase discontinuities on the horizon', () => {
  const c = {
    speed: 0,
    direction: 220,
    mist: 0,
    gust: 0.23,
    keys: [
      { time: 0, speed: 2 },
      { time: 8, speed: 6 },
    ],
  }
  expect([10, 8, 2, 0, 8].map((t) => cloudTravel(c, t))).toEqual([44, 32, 4.4375, 0, 32])
  expect(cloudTravel(c, 8 + 1e-8) - cloudTravel(c, 8 - 1e-8)).toBeCloseTo(1.2e-7, 10)
})
