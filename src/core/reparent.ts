import { Matrix4, MathUtils, Vector3 } from 'three'
import { invalid, SceneError } from './errors'
import { MAX_DEPTH } from './graph'
import { localMatrix } from './motion'
import { transformSchema, type SceneNode, type Vec3 } from './schema'

// Work on the actual transaction draft, including earlier changes in this
// batch. The graph need not be complete outside the two affected paths.
function lineage(nodes: ReadonlyMap<string, SceneNode>, id: string | null, moving: string) {
  const path: SceneNode[] = []
  const seen = new Set([moving])
  while (id) {
    if (seen.has(id))
      invalid('Reparenting “' + moving + '” would create a hierarchy cycle through “' + id + '”.')
    if (path.length >= MAX_DEPTH) invalid('Reduce the hierarchy to ' + MAX_DEPTH + ' levels.')
    const part = nodes.get(id)
    if (!part) throw new SceneError('not_found', 'Create parent “' + id + '” first.')
    seen.add(id)
    path.push(part)
    id = part.parentId
  }
  return path
}
function chain(path: SceneNode[]) {
  const result = new Matrix4()
  for (let i = path.length - 1; i >= 0; i--) result.multiply(localMatrix(path[i]))
  return result
}
function matches(a: Matrix4, b: Matrix4) {
  return a.elements.every((v, i) => Math.abs(v - b.elements[i]) <= 1e-8 + 1e-12 * Math.abs(v))
}

// Preserve winding as closely as possible in XYZ, including either
// representation of the middle angle. At a pole the old Z is free. Recover
// X from the two unrolled YZ rows without dividing by the cosine of Y.
function nearAngles(m: Matrix4, rest: Vec3): Vec3 {
  const r = m.elements
  const cy = Math.hypot(r[0], r[4])
  const z = cy < 1e-12 ? MathUtils.degToRad(rest[2]) : Math.atan2(-r[4], r[0])
  const y = Math.atan2(r[8], cy)
  const s = Math.sin(z),
    c = Math.cos(z)
  const x = Math.atan2(r[2] * s + r[6] * c, r[1] * s + r[5] * c)
  const near = (angles: number[]) =>
    angles.map((r, i) => {
      const a = MathUtils.radToDeg(r)
      return a + 360 * Math.round((rest[i] - a) / 360) || 0
    }) as Vec3
  const a = near([x, y, z]),
    b = near([x + Math.PI, Math.PI - y, z + Math.PI])
  const distance = (v: Vec3) => v.reduce((sum, k, i) => sum + (k - rest[i]) ** 2, 0)
  return distance(a) <= distance(b) ? a : b
}

/** Preserve every local point in the unanimated world rest frame. Key values,
 * drivers, pins, pivots, geometry reflection and constraint frames stay local.
 * A new moving parent can therefore change the evaluated trajectory. */
export function reparent(nodes: Map<string, SceneNode>, id: string, parentId: string | null) {
  const node = nodes.get(id)
  if (!node) throw new SceneError('not_found', 'Cannot reparent unknown object “' + id + '”.')
  if (node.parentId === parentId) return
  const from = lineage(nodes, node.parentId, id),
    to = lineage(nodes, parentId, id)
  // Cancel common ancestors before inversion. This also avoids losing
  // precision under a very distant translated or scaled common mount.
  while (from.length && from.at(-1) === to.at(-1)) {
    from.pop()
    to.pop()
  }
  const old = chain(from).multiply(localMatrix(node))
  const parent = chain(to)
  const local = parent.clone().invert().multiply(old)
  const lengths = new Vector3().setFromMatrixScale(local)
  const scale = lengths.toArray()
  if (!transformSchema.shape.scale.safeParse(scale).success)
    invalid('The new local scale is out of range. Check the dimensions of both parents.')
  const axes = local.clone().scale(new Vector3(1, 1, 1).divide(lengths))
  const columns = [0, 1, 2].map((i) => new Vector3().setFromMatrixColumn(axes, i))
  if (columns.some((v, i) => Math.abs(v.dot(columns[(i + 1) % 3])) > 1e-10))
    invalid(
      'Preserving the rest pose would shear the part. Use uniform parent scales or keep local coordinates instead.',
    )
  const pivot = new Vector3(...node.pivot)
  const position = pivot.clone().applyMatrix4(local).sub(pivot).toArray()
  const next = { ...node, parentId, position, scale }
  if (!matches(local, localMatrix(next))) next.rotation = nearAngles(axes, node.rotation)
  if (!transformSchema.safeParse({ position, rotation: next.rotation, scale, pivot: node.pivot }).success)
    invalid('The new local transform is out of range. Move the parent closer or reduce its scale.')
  const check = localMatrix(next)
  if (!matches(local, check) || !matches(old, parent.multiply(check)))
    invalid(
      'Preserving the rest pose would shear the part or lose precision. Use uniform parent scales or keep local coordinates instead.',
    )
  nodes.set(id, next)
}
