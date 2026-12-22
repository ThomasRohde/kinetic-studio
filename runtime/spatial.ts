import * as T from 'three'
import { partMatrix, rotation, type Rig, partBounds } from './kinetic'
import type { ProxyShape, XYZ } from './format'
import { values } from './checks'

export function studioPoint([x, y, z]: XYZ) {
  return new T.Vector3(x, z, -y).multiplyScalar(0.001)
}
export function studioSize([x, y, z]: XYZ) {
  return new T.Vector3(x, z, y).multiplyScalar(0.001)
}
const basis = new T.Matrix4().makeRotationX(-Math.PI / 2).scale(new T.Vector3(0.001, 0.001, 0.001))
const inverse = basis.clone().invert()
export function verifyBasis(rig: Rig) {
  for (const [id, n] of rig.anchors) {
    if (rig.parts.get(id)?.parentId) continue
    const parent = n.parent
    if (
      !parent ||
      parent.parent !== rig.asset.scene ||
      !parent.matrix.elements.every((x, i) => Math.abs(x - basis.elements[i]) < 1e-8)
    )
      throw Error(
        'FRAME · Expected a single Z-up mm basis for ' + id + '. Re-export without extra root transforms.',
      )
  }
}
function positive(n: unknown) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}
export function shapes(rig: Rig): ProxyShape[] {
  const list =
    rig.model.colliders ??
    [...rig.parts.values()].flatMap((p) => {
      if (p.semantic?.collision !== 'manual') return []
      const moving = [p.id]
      for (let i = 0; i < moving.length && i < 64; i++) {
        const parent = rig.parts.get(moving[i])?.parentId
        if (parent) moving.push(parent)
      }
      const animated =
        rig.model.actions?.some((a) => a.bindings.some((b) => moving.includes(b.partId))) ?? false
      return (p.semantic.proxies ?? []).map((s): ProxyShape => ({
        ...s,
        id: p.id,
        body: animated ? 'kinematic' : 'fixed',
        category: p.semantic?.category,
        moving: animated,
        offset: s.position ?? [0, 0, 0],
        rotation: s.rotation ?? [0, 0, 0],
      }))
    })
  if (!Array.isArray(list) || list.length > 12000 * 32) throw Error('PROXY · Invalid collider count.')
  for (const p of list) {
    if (
      !p ||
      !rig.parts.has(p.id) ||
      !['box', 'sphere', 'cylinder', 'capsule', 'hull', 'mesh'].includes(p.kind) ||
      !['fixed', 'kinematic', 'dynamic'].includes(p.body) ||
      typeof p.moving !== 'boolean' ||
      !values(p.offset, 3) ||
      !values(p.rotation, 3) ||
      (p.kind === 'box' && (!values(p.size, 3) || !p.size!.every(positive))) ||
      (['sphere', 'cylinder', 'capsule'].includes(p.kind) && !positive(p.radius)) ||
      (p.kind === 'capsule' && !(p.length === 0 || positive(p.length))) ||
      (p.kind === 'cylinder' && !positive(p.height))
    )
      throw Error('PROXY · Invalid shape on ' + p?.id + '. Check owner, units and dimensions.')
  }
  return list
}

export function proxyWorld(rig: Rig, shape: ProxyShape) {
  const owner = partMatrix(rig, shape.id)
  const pose = new T.Matrix4()
    .makeRotationFromQuaternion(rotation(shape.rotation))
    .setPosition(...shape.offset)
  // Convert local shape axes once. The owner's inherited transform already
  // includes the Studio-to-glTF basis, along with any consumer placement.
  const matrix = owner.clone().multiply(pose).multiply(inverse)
  const center = new T.Vector3().setFromMatrixPosition(matrix)
  const radius = (shape.radius ?? 0) / 1000,
    straight = (shape.length ?? shape.height ?? 0) / 1000
  const dimensions =
    shape.kind === 'box'
      ? studioSize(shape.size!)
      : radius
        ? new T.Vector3(2 * radius, straight + (shape.kind === 'cylinder' ? 0 : 2 * radius), 2 * radius)
        : undefined
  const half = dimensions?.clone().multiplyScalar(0.5)
  const bounds = new T.Box3()
  const corners: T.Vector3[] = []
  if (shape.kind === 'box' && half) {
    for (const x of [-half.x, half.x])
      for (const y of [-half.y, half.y])
        for (const z of [-half.z, half.z]) {
          const v = new T.Vector3(x, y, z).applyMatrix4(matrix)
          corners.push(v)
          bounds.expandByPoint(v)
        }
  } else if (radius) {
    const e = matrix.elements
    const extent = new T.Vector3()
    for (let row = 0; row < 3; row++) {
      const radial = radius * Math.hypot(e[row], shape.kind === 'cylinder' ? 0 : e[4 + row], e[8 + row])
      extent.setComponent(row, radial + (Math.abs(e[4 + row]) * straight) / 2)
    }
    bounds.set(center.clone().sub(extent), center.clone().add(extent))
  } else bounds.copy(partBounds(rig, new Set([shape.id])))
  return {
    shape,
    owner,
    matrix,
    center,
    dimensions,
    halfExtents: half,
    corners,
    bounds,
    worldSize: bounds.getSize(new T.Vector3()),
    radius,
    straightLength: straight,
  }
}
export type Collider = ReturnType<typeof proxyWorld>
