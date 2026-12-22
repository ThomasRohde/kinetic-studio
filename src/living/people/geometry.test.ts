import * as T from 'three'
import { expect, it } from 'vitest'
import { makePerson, operatorPerson, personSchema } from './index'
import { axisFor, heatmap, jointInfo, trajectory } from './jointTools'
import { fitReview } from './wardrobe'
import { vec } from './math'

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
