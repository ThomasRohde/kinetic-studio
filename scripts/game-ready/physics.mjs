// Copied into the isolated Gantry consumer by adapter:verify --physics.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import R from '@dimforge/rapier3d-compat'
import { Quaternion, Vector3 } from 'three'
import { loadGameAsset } from 'kinetic-studio-three'
import { rapierDescriptors } from 'kinetic-studio-three/physics'

await R.init()
const source = await loadGameAsset(await readFile('public/gantry.zip'))
const crane = source.instantiate()
const world = new R.World({ x: 0, y: 0, z: 0 })
try {
  const bodies = rapierDescriptors(R, crane.at('collision')).map((spec) => {
    const body = world.createRigidBody(spec.desc)
    for (const shape of spec.colliders) world.createCollider(shape, body)
    return { spec, body }
  })
  const cabinet = bodies.find(({ spec }) => spec.id === 'power_box')
  assert.equal(cabinet.spec.body, 'fixed')
  // Rapier's extents are collider-local. Compare the eight corners in world metres.
  const box = cabinet.body.collider(0)
  const half = box.halfExtents()
  const { x, y, z, w } = box.rotation()
  const rotation = new Quaternion(x, y, z, w).normalize()
  const origin = new Vector3().copy(box.translation())
  assert(origin.distanceTo(new Vector3(-1.73, 1.145, 0.85)) < 1e-5)
  const corners = [...crane.colliders('power_box')[0].corners]
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      for (const k of [-1, 1]) {
        const v = new Vector3(i * half.x, j * half.y, k * half.z).applyQuaternion(rotation)
        assert(Math.hypot(Math.abs(v.x) - 0.79, Math.abs(v.y) - 0.925, Math.abs(v.z) - 0.22) < 1e-5)
        v.add(origin)
        const match = corners.findIndex((corner) => corner.distanceTo(v) < 1e-5)
        assert(match >= 0)
        corners.splice(match, 1)
      }
  assert.equal(corners.length, 0)
  const leaves = bodies.filter(({ spec }) => ['gate0', 'gate2'].includes(spec.id))
  assert.equal(leaves.length, 2)
  const start = leaves.map(({ body }) => body.translation().x)
  for (const phase of [0.25, 0.5, 1]) {
    crane.actions.sample('gate.open', phase)
    crane.update(0)
    for (const { spec, body } of leaves) spec.next(body)
    world.step()
    for (const { spec, body } of leaves) {
      const expected = crane.colliders(spec.id)[0].center
      const { x, y, z } = body.collider(0).translation()
      assert(Math.hypot(x - expected.x, y - expected.y, z - expected.z) < 1e-5)
    }
  }
  assert(leaves.every(({ body }, i) => Math.abs(body.translation().x - start[i]) > 0.01))
  console.log(
    'Optional Rapier import, eight world-space cabinet corners and two moving gate colliders passed',
  )
} finally {
  world.free()
  crane.dispose()
  source.dispose()
}
