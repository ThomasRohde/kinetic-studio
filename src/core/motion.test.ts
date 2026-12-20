import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  applyCommands,
  createDocument,
  evaluate,
  localMatrix,
  sampleKeys,
  worldMatrices,
  type Command,
  type Keyframe,
  type MotionInput,
  type SceneDocument,
  type Vec3,
} from './index'

const blank = createDocument('Mechanism', 'test')
function addMotions(doc: SceneDocument, ...motions: MotionInput[]) {
  return applyCommands(
    doc,
    motions.map((motion) => ({ op: 'motion', motion })),
  )
}
function gearset() {
  return applyCommands(blank, [
    { op: 'create', node: { id: 'planet', name: 'Planet', position: [27, 0, 0], parentId: 'carrier' } },
    { op: 'create', node: { id: 'carrier', name: 'Carrier' } },
    { op: 'create', node: { id: 'sun', name: 'Sun' } },
    { op: 'create', node: { id: 'ring', name: 'Ring' } },
  ])
}

describe('frame evaluation', () => {
  it('uses the outgoing interpolation mode and holds end keys', () => {
    const keys: Keyframe[] = [
      { time: 1, value: 0, interpolation: 'step' },
      { time: 2, value: 30, interpolation: 'linear' },
      { time: 4, value: 50, interpolation: 'smooth' },
      { time: 6, value: 90, interpolation: 'linear' },
    ]
    expect([-1, 1, 1.99, 2, 3, 4, 4.5, 6, 9].map((time) => sampleKeys(keys, time))).toEqual([
      0, 0, 0, 30, 40, 50, 56.25, 90, 90,
    ])
  })

  it('resolves an epicyclic train in the rotating carrier frame, independent of authoring and seek order', () => {
    const doc = addMotions(
      gearset(),
      {
        id: 'mesh',
        kind: 'gear',
        targetId: 'planet',
        sourceId: 'sun',
        sourceTeeth: 24,
        teeth: 30,
        carrierId: 'carrier',
        phase: 6,
      },
      { id: 'speed', kind: 'link', sourceId: 'sun', targetId: 'carrier', ratio: 24 / 108 },
      { id: 'drive', kind: 'spin', targetId: 'sun', speed: 90 },
      {
        id: 'inner',
        kind: 'gear',
        targetId: 'ring',
        sourceId: 'planet',
        carrierId: 'carrier',
        internal: true,
        sourceTeeth: 30,
        teeth: 84,
        phase: (-6 * 30) / 84,
      },
    )
    for (const t of [4.5, 0, 2, 1, 1.25, 11]) {
      const frame = evaluate(doc, t),
        matrices = worldMatrices(doc, frame)
      const get = (id: string) => frame.transforms.get(id)!.rotation[2]
      const sun = get('sun'),
        carrier = get('carrier'),
        ring = get('ring'),
        planet = get('planet')
      expect(sun).toBeCloseTo(90 * t)
      expect(carrier).toBeCloseTo(20 * t)
      expect(planet).toBeCloseTo(-56 * t + 6)
      expect(ring).toBeCloseTo(0)
      expect(24 * (sun - carrier) + 84 * (ring - carrier)).toBeCloseTo(0)
      const center = new Vector3().setFromMatrixPosition(matrices.get('planet')!)
      expect(center.x).toBeCloseTo(27 * Math.cos((t * Math.PI) / 9))
      expect(center.y).toBeCloseTo(27 * Math.sin((t * Math.PI) / 9))
    }
    expect(evaluate(doc, 4.5)).toEqual(evaluate(doc, 4.5))
    expect(doc.nodes[0].position).toEqual([27, 0, 0])
    // The planet is the driven gear of one mesh and the driver of the other.
    const nested = applyCommands(doc, [
      { op: 'create', node: { id: 'bearings', name: 'Bearings', parentId: 'carrier' } },
      { op: 'update', id: 'planet', patch: { parentId: 'bearings' } },
    ])
    for (const t of [0, 1, 3.125]) {
      const expected = worldMatrices(doc, evaluate(doc, t))
      const actual = worldMatrices(nested, evaluate(nested, t))
      for (const id of ['planet', 'ring']) expect(actual.get(id)).toEqual(expected.get(id))
    }
  })

  it('combines absolute channels, oscillation, pivot orbits, explosion override and camera animation', () => {
    const keys = [
      { time: 0, value: 2 },
      { time: 2, value: 6 },
    ]
    const doc = addMotions(
      gearset(),
      { id: 'orbit', kind: 'orbit', targetId: 'sun', speed: 90, pivot: [1, 0, 0] },
      { id: 'spread', kind: 'explode', targetId: 'sun', offset: [0, 0, 10], start: 0, end: 2 },
      { id: 'scale', kind: 'keys', targetId: 'sun', property: 'scale', axis: 'y', keys },
      { id: 'rail', kind: 'keys', targetId: 'sun', property: 'position', axis: 'x', keys },
      { id: 'cam', kind: 'keys', targetId: '$camera', property: 'cameraPosition', axis: 'x', keys },
      { id: 'aim', kind: 'keys', targetId: '$camera', property: 'cameraTarget', axis: 'z', keys },
      { id: 'drive', kind: 'spin', targetId: 'sun', speed: 45, enabled: false },
      { id: 'sway', kind: 'oscillate', targetId: 'sun', frequency: 0.25, amplitude: 32, axis: 'y' },
    )
    const f = evaluate(doc, 1)
    const sun = f.transforms.get('sun')!
    expect(sun.position[0]).toBeCloseTo(1)
    expect(sun.position.slice(1)).toEqual([3, 5])
    expect(sun.scale).toEqual([1, 4, 1])
    expect(sun.rotation).toEqual([0, 32, 0])
    expect(f.camera.position[0]).toBe(4)
    expect(f.camera.target[2]).toBe(4)
    expect(evaluate(doc, 1, 0.25).transforms.get('sun')!.position[2]).toBe(2.5)
  })

  it('models a slider-crank along another axis, including its finite connecting rod', () => {
    const doc = addMotions(
      gearset(),
      {
        id: 'slider',
        kind: 'crank',
        targetId: 'ring',
        axis: 'x',
        sourceId: 'sun',
        sourceAxis: 'z',
        radius: 3,
        rodLength: 5,
      },
      { id: 'shaft', kind: 'spin', targetId: 'sun', axis: 'z', speed: 90 },
    )
    for (const [t, x] of [3, -1, -3, -1, 3].entries())
      expect(evaluate(doc, t).transforms.get('ring')!.position[0]).toBeCloseTo(x, 12)
  })

  it('composes scaled, offset pivots and nested transforms in a right-handed coordinate system', () => {
    const pivot: Vec3 = [5, 0, 0]
    const matrix = localMatrix({ position: [3, 0, 0], rotation: [0, 0, 90], scale: [2, 3, 1], pivot })
    const anchor = new Vector3(...pivot).applyMatrix4(matrix)
    expect(anchor.x).toBeCloseTo(8)
    expect(anchor.y).toBeCloseTo(0)
    const doc = applyCommands(blank, [
      {
        op: 'create',
        node: {
          id: 'base',
          name: 'Base',
          position: [3, 0, 0],
          rotation: [0, 0, 90],
          scale: [2, 3, 1],
          pivot,
        },
      },
      {
        op: 'create',
        node: { id: 'leaf', name: 'Leaf', position: [7, 1, 0], parentId: 'base', rotation: [90, 0, 0] },
      },
    ])
    const point = new Vector3(0, 1, 0).applyMatrix4(worldMatrices(doc).get('leaf')!)
    expect(point.x).toBeCloseTo(5)
    expect(point.y).toBeCloseTo(4)
    expect(point.z).toBeCloseTo(1)
  })

  it('rejects invalid key channels, bad dimensions, missing dependencies and cyclic links', () => {
    const doc = gearset()
    const track: MotionInput = {
      id: 'k',
      kind: 'keys',
      targetId: 'sun',
      axis: 'x',
      property: 'scale',
      keys: [{ time: 0, value: 1 }],
    }
    expect(() => addMotions(doc, track, { ...track, id: 'kk' })).toThrow('Duplicate keyframe')
    expect(() => addMotions(doc, { ...track, keys: [{ time: 0, value: 0 }] })).toThrow('Scale keys')
    expect(() =>
      addMotions(doc, {
        ...track,
        keys: [
          { time: 0, value: 1 },
          { time: 0, value: 2 },
        ],
      }),
    ).toThrow('increasing')
    expect(() => addMotions(doc, { ...track, property: 'cameraPosition' })).toThrow('$camera')
    expect(() =>
      addMotions(doc, { id: 'explode', targetId: 'sun', kind: 'explode', offset: [3, 0, 0], start: 1 }),
    ).toThrow('start and end')
    expect(() =>
      addMotions(doc, { id: 'p', targetId: 'sun', sourceId: 'ring', kind: 'crank', radius: 8, rodLength: 7 }),
    ).toThrow('radius')
    expect(() =>
      addMotions(doc, { id: 'missing', targetId: 'sun', kind: 'link', sourceId: 'unknown', ratio: 1 }),
    ).toThrow('missing node')
    expect(() =>
      addMotions(
        doc,
        { id: 'a', targetId: 'sun', kind: 'link', sourceId: 'ring', ratio: 1 },
        { id: 'b', targetId: 'ring', kind: 'link', sourceId: 'sun', ratio: 2 },
      ),
    ).toThrow('Motion cycle')
  })

  it('evaluates a scene with hundreds of independent links without cloning geometry or state', () => {
    const commands: Command[] = [
      {
        op: 'create',
        node: { id: 'motor', name: 'Motor', geometry: { kind: 'gear', teeth: 32, module: 1, height: 1 } },
      },
      { op: 'motion', motion: { id: 'drive', kind: 'spin', targetId: 'motor', speed: 360 } },
    ]
    for (let i = 1; i <= 450; i++)
      commands.push(
        { op: 'create', node: { id: 'link' + i, name: 'Linked ' + i, sourceId: 'motor' } },
        {
          op: 'motion',
          motion: {
            id: 'spin' + i,
            kind: 'link',
            sourceId: 'motor',
            targetId: 'link' + i,
            ratio: i % 2 ? -1 : 1,
            phase: i,
          },
        },
      )
    const doc = applyCommands(blank, commands)
    const pose = evaluate(doc, 1.5)
    expect(pose.transforms.size).toBe(451)
    expect(pose.transforms.get('link450')!.rotation[2]).toBe(990)
    expect(pose.transforms.get('link1')!.rotation[2]).toBe(-539)
  })
})
