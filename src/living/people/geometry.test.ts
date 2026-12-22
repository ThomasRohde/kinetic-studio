import * as T from 'three'
import { expect, it } from 'vitest'
import { makeMechanism, makePerson, operatorPerson, personSchema } from './index'
import { axisFor, heatmap, jointInfo, trajectory } from './jointTools'
import { fitReview } from './wardrobe'
import { measure, vec } from './math'

it('masks covered triangles without modifying the source scalp, hair, morphs or another occurrence', () => {
  const recipe = personSchema.parse({
    action: 'rest',
    cloth: 'off',
    helmet: false,
    jacket: false,
    gloves: false,
  })
  const before = makePerson(recipe)
  const dressed = makePerson({ ...recipe, helmet: true, jacket: true, gloves: true })
  const after = makePerson(recipe)
  expect(before.inspect(0).wardrobe.masks).toEqual([])
  expect(after.inspect(0).wardrobe.masks).toEqual([])
  const masks = dressed.inspect(0).wardrobe.masks
  for (const name of ['helmet', 'jacket', 'gloves'])
    expect(masks.some((q) => q.maskedTriangles[name] > 0)).toBe(true)
  for (const name of ['Skin and lips', 'Hair and brows']) {
    const geometry = (p: typeof before) => (p.root.getObjectByName(name) as T.SkinnedMesh).geometry
    const original = geometry(before),
      covered = geometry(dressed),
      restored = geometry(after)
    const identical = (a: ArrayLike<number>, b: ArrayLike<number>) =>
      a.length === b.length && Array.prototype.every.call(a, (x: number, i: number) => x === b[i])
    expect(identical(original.attributes.position.array, covered.attributes.position.array)).toBe(true)
    const baseMorphs = original.morphAttributes.position
    const nextMorphs = covered.morphAttributes.position
    if (!baseMorphs || !nextMorphs) throw Error('Missing facial controls on ' + name)
    for (const [i, target] of baseMorphs.entries())
      expect(identical(target.array, nextMorphs[i].array)).toBe(true)
    expect(covered.index!.count).toBeLessThan(original.index!.count)
    expect(identical(original.index!.array, restored.index!.array)).toBe(true)
  }
})

it('keeps gaze welded to both lids across blinks and collapses the entire aperture at eye closure', () => {
  const person = makePerson({
    action: 'idle',
    expression: 0.62,
    gaze: [-800, 400, 1300],
    cues: [
      { time: 0, blink: 0 },
      { time: 1, blink: 1 },
      { time: 2, blink: 0, gaze: [840, 560, 1750] },
    ],
  })
  const eyes = person.root.getObjectByName('Eyes') as T.SkinnedMesh
  const face = person.root.getObjectByName('Skin and lips') as T.SkinnedMesh
  const a = vec(),
    b = vec()
  const key = (mesh: T.SkinnedMesh, i: number) =>
    a.fromBufferAttribute(mesh.geometry.attributes.position, i).toArray().join(',')
  const rim = new Map<string, number>()
  for (let i = 0; i < face.geometry.attributes.position.count; i++) rim.set(key(face, i), i)
  const cols = 51,
    rows = 21
  expect(eyes.geometry.attributes.position.count).toBe(2 * cols * rows)
  for (const time of [0, 0.5, 1, 1.37, 2]) {
    person.seek(time)
    person.root.updateMatrixWorld(true)
    let gap = 0,
      aperture = 0
    for (let i = 0; i < eyes.geometry.attributes.position.count; i++) {
      const row = Math.floor(i / cols) % rows
      if (row === 0 || row === rows - 1) {
        const j = rim.get(key(eyes, i))
        if (j === undefined) throw Error('Missing matching lid vertex ' + i)
        gap = Math.max(gap, eyes.getVertexPosition(i, a).distanceTo(face.getVertexPosition(j, b)))
      }
      aperture = Math.max(
        aperture,
        eyes.getVertexPosition(i, a).distanceTo(eyes.getVertexPosition(i - row * cols, b)),
      )
    }
    expect(gap).toBeLessThan(0.0002)
    if (time === 1) expect(aperture).toBeLessThan(0.0002)
    else expect(aperture).toBeGreaterThan(1)
  }
})

it('builds a 1780 mm bind skeleton with a crown at 1780 and an outsole on the floor', () => {
  const p = makePerson({ action: 'rest', helmet: false, hairstyle: 'shaved', cloth: 'off' })
  const skin = p.root.getObjectByName('Skin and lips') as T.SkinnedMesh
  const shoes = p.root.getObjectByName('Work leather and reinforcements') as T.SkinnedMesh
  p.root.updateMatrixWorld(true)
  function extent(mesh: T.SkinnedMesh, mode: 'min' | 'max') {
    const v = vec()
    let z = mode === 'min' ? Infinity : -Infinity
    for (let i = 0; i < mesh.geometry.attributes.position.count; i++)
      z = Math[mode](z, mesh.getVertexPosition(i, v).z)
    return z
  }
  expect(extent(skin, 'max') - extent(shoes, 'min')).toBeCloseTo(1780, 2)
  expect(p.inspect(0).measurements.stature).toBe(1780)
})

it('retains normalized finite weights and usable bounds across body, face, gloves and footwear changes', () => {
  for (const tall of [true, false]) {
    const ratio = tall ? 1.15 : 0.85
    const p = personSchema.parse({
      action: 'crouch',
      height: tall ? 2080 : 1500,
      build: tall ? 1.35 : 0.75,
      head: ratio,
      cheeks: ratio,
      jaw: ratio,
      face: ratio,
      nose: ratio,
      suit: '#ffffff',
      tape: '#ffffff',
      gloveColor: '#ffffff',
      legs: ratio,
      arms: ratio,
      helmet: tall,
      jacket: tall,
      boots: tall,
      gloves: tall,
      hairstyle: 'bun',
      fit: tall ? 1.12 : 0.96,
      tool: tall,
    })
    const actor = makePerson(p)
    actor.seek(2.15, 3)
    actor.root.updateMatrixWorld(true)
    const temp = vec()
    let maxNormal = 0,
      maxWeight = 0,
      maxOutside = 0,
      vertices = 0
    actor.root.traverse((o) => {
      if (!(o instanceof T.SkinnedMesh)) return
      const { color } = o.geometry.attributes
      expect(
        color.array.every((channel: number) => Number.isFinite(channel) && channel >= 0 && channel <= 1),
      ).toBe(true)
      const { normal, skinWeight, skinIndex } = o.geometry.attributes
      for (let i = 0; i < normal.count; i++) {
        maxNormal = Math.max(maxNormal, Math.abs(temp.fromBufferAttribute(normal, i).length() - 1))
        let total = 0
        for (let k = 0; k < 4; k++) {
          total += skinWeight.getComponent(i, k)
          if (skinIndex.getComponent(i, k) >= o.skeleton.bones.length) throw Error('Undefined skin influence')
        }
        maxWeight = Math.max(maxWeight, Math.abs(total - 1))
        maxOutside = Math.max(maxOutside, o.boundingBox!.distanceToPoint(o.getVertexPosition(i, temp)))
        vertices++
      }
    })
    expect(vertices).toBeGreaterThan(10000)
    expect(maxNormal).toBeLessThan(1e-5)
    expect(maxWeight).toBeLessThan(1e-6)
    expect(maxOutside).toBeLessThan(0.001)
    expect(!!actor.root.getObjectByName('Hands')).toBe(!tall)
    expect(!!actor.root.getObjectByName('Hard hat and ear cups')).toBe(tall)
    expect(fitReview(p).warnings.length).toBeGreaterThan(0)
  }
})

it('sews both trouser halves from inseam through the waist under a crouch and a full step', () => {
  for (const action of ['walk', 'crouch'] as const) {
    const p = personSchema.parse({
      action,
      rig: action === 'walk' ? 'standard' : 'field',
      cloth: 'off',
      build: action === 'walk' ? 1.1 : 0.88,
    })
    const actor = makePerson(p)
    const m = measure(p)
    const garment = actor.root.getObjectByName('Storm jacket and coveralls') as T.SkinnedMesh
    const fabric = garment.geometry
    const pairs = new Map<string, number[]>()
    const a = vec(),
      b = vec()
    const used = new Set(fabric.index!.array)
    for (const i of used) {
      a.fromBufferAttribute(fabric.attributes.position, i)
      if (Math.abs(a.x) > 0.001 || a.z < m.hip - 0.23 * m.thigh || a.z > m.hip + 0.12 * m.thigh) continue
      const key = [a.y, a.z].map((q) => Math.round(q * 1000)).join('/')
      const ids = pairs.get(key) ?? []
      ids.push(i)
      pairs.set(key, ids)
    }
    expect(pairs.size).toBeGreaterThan(18)
    for (const ids of pairs.values()) expect(ids.length).toBeGreaterThanOrEqual(2)
    for (const t of [0, 0.45, 1.21, 2.1, 2.93, 3.8]) {
      actor.seek(t)
      actor.root.updateMatrixWorld(true)
      for (const [first, ...rest] of pairs.values()) {
        garment.getVertexPosition(first, a)
        for (const second of rest)
          expect(garment.getVertexPosition(second, b).distanceTo(a)).toBeLessThan(0.001)
      }
    }
  }
})

it('keeps the cheek normals smooth through the denser nostril rings', () => {
  const p = personSchema.parse({ action: 'rest', helmet: false, cloth: 'off' })
  const m = measure(p)
  const actor = makePerson(p)
  const skin = actor.root.getObjectByName('Skin and lips') as T.SkinnedMesh
  const map = (skin.material as T.MeshStandardMaterial).map
  expect(map?.name).toBe('Complexion')
  const { position, normal } = skin.geometry.attributes
  for (const side of [-1, 1]) {
    const rings = new Map<number, number>()
    for (let i = 0; i < position.count; i++) {
      const z = position.getZ(i) - m.chin,
        x = position.getX(i)
      if (z < 59.9 || z > 76.1 || position.getY(i) < 35 || Math.abs(x * side - 39) > 5) continue
      const prior = rings.get(z)
      if (prior === undefined || Math.abs(x * side - 39) < Math.abs(position.getX(prior) * side - 39))
        rings.set(z, i)
    }
    expect(rings.size).toBeGreaterThan(11)
    const heights = [...rings.keys()].sort((a, b) => a - b)
    const nz = (z: number) => normal.getZ(rings.get(z)!)
    let variation = 0
    heights.slice(1).forEach((z, i) => {
      const h = heights[i]
      variation = Math.max(variation, Math.abs(nz(z) - nz(h)) / (z - h))
    })
    expect(variation).toBeLessThan(0.04)
  }
})

it('exposes stable mechanism channels independently of visible labels and handoff ownership', () => {
  for (const kind of ['valve', 'hoist'] as const) {
    const model = makeMechanism({ kind, cloth: 'off' })
    const channels = new Map<string, T.Object3D>()
    model.root.traverse((node) => {
      if (node.userData.drive) {
        expect(channels.has(node.userData.drive)).toBe(false)
        channels.set(node.userData.drive, node)
      }
    })
    const expected =
      kind === 'valve'
        ? ['wheel', 'stem', 'needle']
        : ['command', 'load', 'hook', 'pin', 'car', 'hub', 'cable']
    expect([...channels.keys()].sort()).toEqual(expected.sort())
    for (const time of [0, 11, 14, 31, 42]) {
      model.seek(time)
      for (const [role, node] of channels) expect(node.userData.drive).toBe(role)
    }
  }
})

it('attaches and removes generic bone inspection without changing source weights or materials', () => {
  const { root } = makePerson({ ...operatorPerson, rig: 'field' })
  const joint = jointInfo(root, 'RightLowerArm')!
  const count = () => {
    let n = 0
    root.traverse((o) => {
      if (o.userData.diagnostic) n++
    })
    return n
  }
  const garment = root.getObjectByName('Storm jacket and coveralls') as T.SkinnedMesh
  const material = garment.material
  const positions = garment.geometry.attributes.position
  const axes = axisFor(joint.bone)
  const mask = heatmap(joint.slots)
  const track = trajectory(root, operatorPerson, 'RightGrip', 12, 14)
  expect(mask.count).toBeGreaterThan(0)
  expect(count()).toBeGreaterThan(2)
  expect(garment.material).toBe(material)
  expect(garment.geometry.attributes.position).toBe(positions)
  mask.dispose()
  track()
  axes()
  expect(count()).toBe(0)
})
