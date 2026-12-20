import { InstancedMesh, Matrix4, Mesh, Vector3, type Object3D } from 'three'
import { invalid } from '../core/errors'
import type { SceneDocument } from '../core/schema'
import type { CollisionMesh, SolidLookup } from './protocol'
import { MAX_MESH_TRIANGLES } from './schema'

/** Source geometry is a tree, not necessarily a single Mesh. Traverse local
 * transforms starting at the visual subtree. This preserves the Sculta GLB
 * basis and nested instances without applying the current viewport pose. */
export function extractMesh(root: Object3D, limit = MAX_MESH_TRIANGLES): CollisionMesh {
  const vertices: number[] = [],
    indices: number[] = []
  const point = new Vector3()
  function append(mesh: Mesh, matrix: Matrix4) {
    const geometry = mesh.geometry
    const attribute = geometry.getAttribute('position')
    if (!attribute) invalid('A mesh collider needs vertex positions.')
    const index = geometry.getIndex()
    const count = index?.count ?? attribute.count
    if (
      count % 3 !== 0 ||
      count + indices.length > 3 * limit ||
      attribute.count + vertices.length / 3 > 3 * limit
    )
      invalid(
        `Static mesh colliders support up to ${MAX_MESH_TRIANGLES.toLocaleString('en-US')} triangles total. Simplify the geometry or use primitive colliders.`,
      )
    const first = vertices.length / 3
    for (let i = 0; i < attribute.count; i++) {
      point.fromBufferAttribute(attribute, i).applyMatrix4(matrix)
      if (!Number.isFinite(point.lengthSq()) || point.lengthSq() > 1e16) invalid('Mesh vertex out of range.')
      vertices.push(point.x, point.y, point.z)
    }
    const mirrored = matrix.determinant() < 0
    for (let i = 0; i < count; i++) {
      // Reversing the second and third corners preserves the face winding.
      const corner = mirrored && i % 3 !== 0 ? i + (i % 3 === 1 ? 1 : -1) : i
      const n = index ? index.getX(corner) : corner
      if (!Number.isSafeInteger(n) || n < 0 || n >= attribute.count)
        invalid('Mesh collider contains a bad index.')
      indices.push(first + n)
    }
  }
  function visit(o: Object3D, parent: Matrix4) {
    const local = o.matrixAutoUpdate ? new Matrix4().compose(o.position, o.quaternion, o.scale) : o.matrix
    const matrix = new Matrix4().multiplyMatrices(parent, local)
    if (o instanceof InstancedMesh) {
      const instance = new Matrix4()
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, instance)
        append(o, instance.premultiply(matrix))
      }
    } else if (o instanceof Mesh) append(o, matrix)
    for (const child of o.children) visit(child, matrix)
  }
  visit(root, new Matrix4())
  if (!indices.length) invalid('The static collider has no triangles. Choose a solid or a primitive proxy.')
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

export function collisionMeshes(doc: SceneDocument, solid?: SolidLookup) {
  const meshes = new Map<string, CollisionMesh>()
  let remaining = MAX_MESH_TRIANGLES
  for (const b of doc.physics?.bodies ?? []) {
    if (!b.colliders.some((c) => c.kind === 'mesh')) continue
    const root = solid?.(b.targetId)
    if (!root)
      invalid(
        `Missing geometry for mesh collider "${b.targetId}". Wait for modeling to finish or choose a box.`,
      )
    const mesh = extractMesh(root, remaining)
    remaining -= mesh.indices.length / 3
    meshes.set(b.targetId, mesh)
  }
  return meshes
}
