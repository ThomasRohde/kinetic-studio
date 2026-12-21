import type Rapier from '@dimforge/rapier3d-compat'
import * as T from 'three'
import { partMatrix, rotation, type Rig } from './kinetic'
import type { ProxyShape, SourceRange } from './format'

type Library = typeof Rapier
type Item = { mesh: T.Mesh; geometry: T.BufferGeometry; range: SourceRange }

function poseOf(rig: Rig, id: string) {
  const matrix = partMatrix(rig, id)
  const position = new T.Vector3(),
    quaternion = new T.Quaternion(),
    scale = new T.Vector3()
  matrix.decompose(position, quaternion, scale)
  quaternion.normalize()
  const inverse = new T.Matrix4().makeRotationFromQuaternion(quaternion).setPosition(position).invert()
  const residual = matrix.premultiply(inverse)
  // Strip translation noise before comparing frames. A rigid body can move
  // but cannot change the local shape of its attached colliders.
  residual.setPosition(0, 0, 0)
  return { position, quaternion, inverse, residual }
}

function equal(a: T.Matrix4, b: T.Matrix4) {
  return a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-8 * Math.max(1, Math.abs(v)))
}

function surfaceData(items: Item[], inverse: T.Matrix4) {
  const size = items.reduce((n, x) => n + x.range[2], 0)
  const count = items.reduce((n, x) => n + x.range[4], 0)
  if (!size || !count) throw Error('Missing collision triangles. Load the complete collision GLB.')
  const points = new Float32Array(3 * size),
    index = new Uint32Array(3 * count)
  const point = new T.Vector3(),
    matrix = new T.Matrix4()
  let offset = 0,
    cursor = 0
  for (const {
    mesh,
    geometry: g,
    range: [, first, n, face, faces],
  } of items) {
    matrix.multiplyMatrices(inverse, mesh.matrixWorld)
    for (let i = 0; i < n; i++)
      point
        .fromBufferAttribute(g.attributes.position, first + i)
        .applyMatrix4(matrix)
        .toArray(points, 3 * (offset + i))
    for (let i = 3 * face; i < 3 * (face + faces); i++) {
      const vertex = (g.index?.getX(i) ?? i) - first
      if (vertex < 0 || vertex >= n)
        throw Error('A collider points outside its vertex range. Re-export collision geometry.')
      index[cursor++] = offset + vertex
    }
    offset += n
  }
  return { points, index }
}

function collider(R: Library, pose: ReturnType<typeof poseOf>, shape: ProxyShape, items: Item[]) {
  if (shape.kind === 'hull' || shape.kind === 'mesh') {
    const { points, index } = surfaceData(items, pose.inverse)
    if (shape.kind === 'mesh') {
      if (shape.body !== 'fixed') throw Error('Moving bodies need a convex or primitive proxy.')
      return R.ColliderDesc.trimesh(
        points,
        index,
        R.TriMeshFlags.DELETE_DEGENERATE_TRIANGLES | R.TriMeshFlags.FIX_INTERNAL_EDGES,
      )
    }
    const hull = R.ColliderDesc.convexHull(points)
    if (!hull)
      throw Error('Could not reconstruct the convex hull of "' + shape.id + '". Try a box or manual proxy.')
    return hull
  }
  const k = pose.residual.elements[0]
  if (k <= 0 || !equal(pose.residual, new T.Matrix4().makeScale(k, k, k)))
    throw Error(
      'A primitive on "' +
        shape.id +
        '" has shear or nonuniform scale. Use a hull or a uniformly scaled owner.',
    )
  const q = rotation(shape.rotation)
  const C = R.ColliderDesc
  let desc: Rapier.ColliderDesc
  if (shape.kind === 'box') {
    const [x, y, z] = shape.size!.map((n) => (n * k) / 2)
    desc = C.cuboid(x, y, z)
  } else if (shape.kind === 'sphere') desc = C.ball(k * shape.radius!)
  else {
    q.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), Math.PI / 2))
    desc =
      shape.kind === 'cylinder'
        ? C.cylinder((shape.height! * k) / 2, shape.radius! * k)
        : C.capsule((shape.length! * k) / 2, shape.radius! * k)
  }
  const [x, y, z] = shape.offset.map((n) => n * k)
  return desc.setTranslation(x, y, z).setRotation(q)
}

/** Optional adapter for a Y-up, metre-scale Three.js game. Pass an
 * initialized Rapier module. No runtime import or world mutation here.
 * One descriptor per owner, potentially with several attached shapes. */
export function rapierDescriptors(R: Library, rig: Rig) {
  const shapes = rig.model.colliders
  if (!shapes?.length || shapes.length > 24000) throw Error('Load a collision GLB with up to 24,000 proxies.')
  rig.asset.scene.updateMatrixWorld(true)
  const ranges = new Map<string, Item[]>()
  for (const { mesh, geometry, ranges: source } of rig.surfaces)
    for (const range of source) {
      const key = range[5]
      if (!key) continue
      const list = ranges.get(key) ?? []
      list.push({ mesh, geometry, range })
      ranges.set(key, list)
    }
  const groups = new Map<string, number[]>()
  for (const [i, s] of shapes.entries()) {
    const group = groups.get(s.id) ?? []
    group.push(i)
    groups.set(s.id, group)
  }
  return Array.from(groups, ([id, indices]) => {
    const { body, category } = shapes[indices[0]]
    const pose = poseOf(rig, id)
    const desc =
      body === 'fixed'
        ? R.RigidBodyDesc.fixed()
        : body === 'dynamic'
          ? R.RigidBodyDesc.dynamic()
          : R.RigidBodyDesc.kinematicPositionBased()
    desc.setTranslation(...pose.position.toArray()).setRotation(pose.quaternion)
    const colliders = indices.map((i) => collider(R, pose, shapes[i], ranges.get('proxy-' + i) ?? []))
    function next(target: Rapier.RigidBody) {
      if (body !== 'kinematic') throw Error('Only kinematic bodies follow animation.')
      const current = poseOf(rig, id)
      if (!equal(current.residual, pose.residual))
        throw Error('Scale changed on "' + id + '". Rebuild the collider or use a rigid animation.')
      target.setNextKinematicTranslation(current.position)
      target.setNextKinematicRotation(current.quaternion)
    }
    return { id, body, category, desc, colliders, next }
  })
}
