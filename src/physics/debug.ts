import { Euler, Quaternion, Vector3, type Object3D } from 'three'
import { SceneError } from '../core/errors'
import { worldMatrices } from '../core/motion'
import type { SceneDocument, Transform, Vec3 } from '../core/schema'
import { extractMesh } from './mesh'
import type { SolidLookup } from './protocol'
import { MAX_MESH_TRIANGLES, type Collider } from './schema'

const wireCache = new WeakMap<object, Float32Array>()

function primitive(c: Exclude<Collider, { kind: 'mesh' }>) {
  const cached = wireCache.get(c)
  if (cached) return cached
  const lines: number[] = []
  const [x, y, z] = c.rotation.map((a) => (a * Math.PI) / 180)
  const q = new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'))
  const center = new Vector3(...c.offset)
  function line(a: Vec3, b: Vec3) {
    for (const p of [a, b]) {
      const v = new Vector3(...p).applyQuaternion(q).add(center)
      lines.push(v.x, v.y, v.z)
    }
  }
  if (c.kind === 'box') {
    const corner = (i: number): Vec3 => c.size.map((v, k) => (i & (1 << k) ? v : -v) / 2) as Vec3
    for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) line(corner(i), corner(i | bit))
  } else {
    const point = (angle: number, axis: number, height = 0): Vec3 => {
      const p: Vec3 = [0, 0, 0]
      p[axis] = height
      p[(axis + 1) % 3] = c.radius * Math.cos(angle)
      p[(axis + 2) % 3] = c.radius * Math.sin(angle)
      return p
    }
    const step = Math.PI / 16
    for (let i = 0; i < 32; i++) {
      const a = i * step,
        b = (i + 1) * step
      if (c.kind === 'sphere') {
        for (const axis of [0, 1, 2]) line(point(a, axis), point(b, axis))
      } else {
        const h = c.height / 2
        line(point(a, 2, h), point(b, 2, h))
        line(point(a, 2, -h), point(b, 2, -h))
        if (i % 4 === 0) line(point(a, 2, -h), point(a, 2, h))
      }
    }
  }
  const wire = new Float32Array(lines)
  if (Object.isFrozen(c)) wireCache.set(c, wire)
  return wire
}

function meshWire(root: Object3D) {
  const cached = wireCache.get(root)
  if (cached) return cached
  let mesh
  try {
    mesh = extractMesh(root)
  } catch (error) {
    // An unsupported collider must not stop viewport rendering. Simulation
    // preparation reports the exact geometry/budget error when Run is used.
    if (!(error instanceof SceneError)) throw error
    const empty = new Float32Array()
    wireCache.set(root, empty)
    return empty
  }
  const { vertices, indices } = mesh
  const stride = 3 * Math.ceil(indices.length / 30_000)
  const lines = new Float32Array(18 * Math.ceil(indices.length / stride))
  let offset = 0
  for (let i = 0; i < indices.length; i += stride)
    for (const j of [0, 1, 1, 2, 2, 0]) {
      const start = indices[i + j] * 3
      lines[offset++] = vertices[start]
      lines[offset++] = vertices[start + 1]
      lines[offset++] = vertices[start + 2]
    }
  wireCache.set(root, lines)
  return lines
}

/** World-space endpoint pairs in mm, suitable for THREE.LineSegments.
 * Mesh outlines sample at most 10,000 faces per part. */
export function collisionLines(
  doc: SceneDocument,
  transforms: Map<string, Transform>,
  solid?: SolidLookup,
): Float32Array {
  const bodies = doc.physics?.bodies
  if (!bodies?.length) return new Float32Array()
  const world = worldMatrices(doc, { camera: doc.camera, transforms })
  const chunks: { wire: Float32Array; id: string }[] = []
  let size = 0,
    meshBudget = 18 * MAX_MESH_TRIANGLES
  for (const b of bodies) {
    for (const c of b.colliders) {
      let wire: Float32Array
      if (c.kind === 'mesh') {
        const root = solid?.(b.targetId)
        if (!root || meshBudget <= 0) continue
        wire = meshWire(root)
        meshBudget -= wire.length
        if (meshBudget < 0) continue
      } else wire = primitive(c)
      chunks.push({ wire, id: b.targetId })
      size += wire.length
    }
  }
  const result = new Float32Array(size),
    v = new Vector3()
  let offset = 0
  for (const { wire, id } of chunks) {
    const matrix = world.get(id)!
    for (let i = 0; i < wire.length; i += 3) {
      v.fromArray(wire, i).applyMatrix4(matrix).toArray(result, offset)
      offset += 3
    }
  }
  return result
}
