import { Box3, Matrix4, Vector3 } from 'three'
import type { Bounds } from '../core/bounds'
import type { SceneDocument } from '../core/schema'
import type { scopeFor, SpatialQuery } from './query'

export interface MeshData {
  local: number[]
  positions: Float32Array
  indices?: Uint8Array | Uint16Array | Uint32Array
}
export interface Request {
  doc: SceneDocument
  spec: SpatialQuery
  scope: ReturnType<typeof scopeFor> & { crossAt?: number }
  explode?: number
  solids: Map<string, { bounds: Bounds; meshes: MeshData[] }>
  study?: boolean
  living?: import('../living/runtime').Source[]
}
export interface Branch {
  box: Box3
  first: number
  end: number
  a?: Branch
  b?: Branch
}
export interface HitPoint {
  point: [number, number, number]
  face?: number
  component?: string
}
export type Witness = { a: HitPoint; b: HitPoint }
export interface Surface {
  foot?: HitPoint
  open?: boolean
  components?: { name: string; end: number }[]
  box: Box3
  points: Float64Array
  index: Uint32Array
  floor: number
  order?: Uint32Array
  tree?: Branch
}

export function transformed(meshes: MeshData[], matrix: Matrix4, plane?: Vector3): Surface {
  const points = new Float64Array(meshes.reduce((sum, m) => sum + m.positions.length, 0))
  const index = new Uint32Array(
    meshes.reduce((sum, m) => sum + (m.indices?.length ?? m.positions.length / 3), 0),
  )
  const box = new Box3(),
    v = new Vector3()
  let floor = Infinity,
    j = 0,
    k = 0
  for (const mesh of meshes) {
    const world = new Matrix4().fromArray(mesh.local).premultiply(matrix)
    const first = j / 3
    for (let i = 0; i < mesh.positions.length; i += 3) {
      v.fromArray(mesh.positions, i).applyMatrix4(world)
      v.toArray(points, j)
      j += 3
    }
    const count = mesh.indices?.length ?? mesh.positions.length / 3
    for (let i = 0; i < count; i++) {
      const point = first + (mesh.indices?.[i] ?? i)
      index[k++] = point
      // An indexed primitive may share its position buffer with other
      // parts. Unreferenced vertices must not prop up the assembly.
      v.fromArray(points, 3 * point)
      box.expandByPoint(v)
      if (plane) floor = Math.min(floor, plane.dot(v))
    }
  }
  return { box, floor, index, points }
}

export function boxGap(a: Box3, b: Box3) {
  const x = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x)
  const y = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y)
  const z = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z)
  return Math.sqrt(x * x + y * y + z * z)
}

/** A lazy tree for the posed triangles of a single solid. Splitting along
 * the longest extent limits subdivision, including for large coplanar fans. */
export function treeFor(s: Surface) {
  if (s.tree) return s.tree
  const { points, index } = s
  const order = (s.order = Uint32Array.from({ length: index.length / 3 }, (_, i) => i))
  const v = new Vector3(),
    extent = new Vector3()
  const mid = (f: number, d: number) =>
    points[3 * index[f * 3] + d] + points[3 * index[f * 3 + 1] + d] + points[3 * index[f * 3 + 2] + d]
  function branch(first: number, end: number): Branch {
    const box = new Box3()
    for (let i = first; i < end; i++) {
      const face = 3 * order[i]
      for (let j = face; j < face + 3; j++) box.expandByPoint(v.fromArray(points, 3 * index[j]))
    }
    if (end - first <= 6) return { box, first, end }
    box.getSize(extent)
    const d = extent.x > extent.y ? (extent.x > extent.z ? 0 : 2) : extent.y > extent.z ? 1 : 2
    const pivot = 1.5 * (box.max.getComponent(d) + box.min.getComponent(d))
    let split = first
    for (let i = first; i < end; i++) {
      const f = order[i]
      if (mid(f, d) < pivot) {
        order[i] = order[split]
        order[split++] = f
      }
    }
    if (Math.min(split - first, end - split) < (end - first) * 0.12) split = Math.floor((first + end) / 2)
    return { box, first, end, a: branch(first, split), b: branch(split, end) }
  }
  return (s.tree = branch(0, order.length))
}
