import { Euler, Matrix3, Matrix4, MathUtils, Quaternion, Vector3 } from 'three'
import { dragPose } from './author'
import { invalid } from './errors'
import { resolvedNode, resolvedMaterial, localCopy } from './materials'
import { effectiveGeometry, plan } from './graph'
import { evaluate, worldMatrices } from './motion'
import type { Command, Material, Pin, SceneDocument, SceneNode, Vec3 } from './schema'

export function selectedNodes(doc: SceneDocument, ids = doc.selection) {
  const { nodes } = plan(doc)
  return ids.map((id) => nodes.get(id)!).filter(Boolean)
}
export function roots(doc: SceneDocument, ids = doc.selection) {
  const wanted = new Set(ids),
    { nodes } = plan(doc)
  return selectedNodes(doc, ids).filter((n) => {
    let p = n.parentId
    while (p) {
      if (wanted.has(p)) return false
      p = nodes.get(p)!.parentId
    }
    return true
  })
}
export function descendants(doc: SceneDocument, ids = doc.selection) {
  const inside = new Set(ids)
  for (const n of plan(doc).parentsFirst) if (n.parentId && inside.has(n.parentId)) inside.add(n.id)
  return [...inside]
}
export function similar(
  doc: SceneDocument,
  by: 'material' | 'geometry' | 'source',
  n = selectedNodes(doc).at(-1),
) {
  if (!n) return []
  const key = (a: SceneNode) =>
    by === 'source'
      ? (a.sourceId ?? a.id)
      : by === 'material'
        ? JSON.stringify(resolvedMaterial(doc, a))
        : JSON.stringify(effectiveGeometry(doc, a))
  const ref = key(n)
  return [
    ...doc.nodes
      .filter(
        (a) =>
          a.id !== n.id && !!(a.sourceId || a.geometry) === !!(n.sourceId || n.geometry) && key(a) === ref,
      )
      .map((a) => a.id),
    n.id,
  ]
}
export function dependentRoots(nodes: Map<string, SceneNode>, ids: string[]) {
  const keep = new Set(ids)
  for (const id of keep) {
    const n = nodes.get(id)
    if (!n) invalid('Unknown object “' + id + '”.')
    if (n.parentId) keep.add(n.parentId)
  }
  return keep
}
export function changeVisible(
  nodes: Map<string, SceneNode>,
  ids: string[],
  mode: 'hide' | 'show' | 'isolate' | 'all',
) {
  if (!ids.length && mode !== 'all') invalid('Select at least one object.')
  const members = new Set(ids)
  const keep = dependentRoots(nodes, ids)
  if (mode === 'isolate') {
    const children = new Map<string, string[]>()
    for (const n of nodes.values())
      if (n.parentId) {
        const ids = children.get(n.parentId) ?? []
        ids.push(n.id)
        children.set(n.parentId, ids)
      }
    for (const id of members)
      for (const child of children.get(id) ?? []) {
        members.add(child)
        keep.add(child)
      }
  }
  for (const n of nodes.values()) {
    const visible =
      mode === 'all' ||
      (mode === 'isolate'
        ? keep.has(n.id)
        : mode === 'hide'
          ? n.visible && !members.has(n.id)
          : n.visible || keep.has(n.id))
    if (n.visible !== visible) nodes.set(n.id, { ...n, visible })
  }
}

export const standardSurface: Material = { color: '#b5bdcc', metalness: 0.55, roughness: 0.32 }
export function solidSelection(doc: SceneDocument, ids = doc.selection) {
  return selectedNodes(doc, ids)
    .filter((n) => n.geometry || n.sourceId)
    .map((n) => resolvedNode(doc, n))
}
type SurfacePatch = Omit<Partial<Material>, 'maps' | 'mapping' | 'procedural'> & {
  procedural?: Material['procedural'] | null
  maps?: Partial<Record<keyof NonNullable<Material['maps']>, string | null>>
  mapping?: Partial<NonNullable<Material['mapping']>>
}
export function surfacePatch(
  doc: SceneDocument,
  ids: string[],
  patch: SurfacePatch,
  editShared = false,
): Command[] {
  const targets = solidSelection(doc, ids)
  if (!targets.length) invalid('Choose a solid. Select descendants to include parts in a group.')
  const linked = new Set(editShared ? targets.map((n) => n.material?.shared).filter(Boolean) : [])
  const explicit = new Set(targets.map((n) => n.id))
  const result = new Map<string, { material: Material; ids: string[] }>()
  for (const node of doc.nodes) {
    const m = resolvedMaterial(doc, node) ?? standardSurface
    if (node.inheritMaterial && m.shared && linked.has(m.shared)) continue
    if (!explicit.has(node.id) && !(m.shared && linked.has(m.shared))) continue
    const { maps, mapping, procedural, ...rest } = patch
    const next: Material = { ...m, ...rest }
    if (procedural === null) delete next.procedural
    else if (procedural) next.procedural = procedural
    if (!editShared) delete next.shared
    if (maps) {
      next.maps = { ...m.maps }
      for (const key of Object.keys(maps) as (keyof typeof maps)[]) {
        const value = maps[key]
        if (value) next.maps[key] = value
        else delete next.maps[key]
      }
      if (!Object.keys(next.maps).length) delete next.maps
    }
    if (mapping) next.mapping = { mode: 'box', ...m.mapping, ...mapping }
    if (procedural === null && next.mapping?.reliefMask) next.mapping = { ...next.mapping, reliefMask: false }
    const k = JSON.stringify(next)
    if (!result.has(k)) result.set(k, { material: next, ids: [] })
    result.get(k)!.ids.push(node.id)
  }
  return [...result.values()].map(({ ids, material }) =>
    doc.version >= 3 && material.shared
      ? { op: 'material', id: material.shared, replace: true, material: localCopy(material)! }
      : { op: 'finish', ids, material },
  )
}

export function spatialPin(pin: Pin, matrix: Matrix4) {
  const v = (p: Vector3) => p.toArray().map((x) => +x.toFixed(7))
  return {
    ...pin,
    ...(pin.invalidated
      ? { reason: 'Geometry changed. Place a new pin on the regenerated solid.' }
      : {
          worldPoint: v(new Vector3(...pin.point).applyMatrix4(matrix)),
          worldNormal: v(new Vector3(...pin.normal).applyNormalMatrix(new Matrix3().getNormalMatrix(matrix))),
        }),
  }
}

export type PivotMode = 'center' | 'active' | 'individual'
// Capture a reference pose once per gesture. Moving a selected parent also
// moves its descendants. Applying a second delta to a child would double it.
export class GroupTransform {
  readonly center = new Vector3()
  readonly parts
  constructor(
    readonly doc: SceneDocument,
    readonly time: number,
    explode: number | undefined,
    readonly pivot: PivotMode = 'center',
  ) {
    const frame = evaluate(doc, time, explode)
    const world = worldMatrices(doc, frame)
    this.parts = roots(doc).map((n) => {
      const from = frame.transforms.get(n.id)!
      const matrix = world.get(n.id)!
      const parentInverse = n.parentId ? world.get(n.parentId)!.clone().invert() : new Matrix4()
      const origin = new Vector3(...from.pivot).applyMatrix4(matrix)
      this.center.add(origin)
      return { node: n, from, matrix, parentInverse, origin }
    })
    this.center.divideScalar(this.parts.length || 1)
    const active = selectedNodes(doc).at(-1)
    if (pivot === 'active' && active) this.center.fromArray(active.pivot).applyMatrix4(world.get(active.id)!)
  }
  apply(offset: Vector3, rotation: Quaternion, scale: Vector3) {
    if (Math.min(...scale.toArray()) <= 0) invalid('Use positive scale factors.')
    const delta = new Matrix4().compose(new Vector3(), rotation, scale)
    return this.parts.map(({ node, from, matrix, origin, parentInverse }) => {
      const about = this.pivot === 'individual' ? origin : this.center
      const move = new Matrix4()
        .setPosition(about.clone().add(offset))
        .multiply(delta)
        .multiply(new Matrix4().setPosition(about.clone().negate()))
      const local = parentInverse.clone().multiply(move).multiply(matrix)
      const t = new Vector3(),
        q = new Quaternion(),
        size = new Vector3()
      local.decompose(t, q, size)
      const composed = new Matrix4().compose(t, q, size)
      if (composed.elements.some((v, i) => Math.abs(local.elements[i] - v) > 1e-6 * Math.max(1, Math.abs(v))))
        invalid('This transform would shear a part. Use uniform scale or adjust the parent first.')
      const position = new Vector3(...node.pivot)
        .applyMatrix4(local)
        .sub(new Vector3(...node.pivot))
        .toArray()
      const e = new Euler().setFromQuaternion(q, 'XYZ')
      const r =
        rotation.angleTo(new Quaternion()) < 1e-7
          ? from.rotation
          : ([e.x, e.y, e.z].map(MathUtils.radToDeg) as Vec3)
      return { node, from, to: { position, rotation: r, scale: size.toArray(), pivot: from.pivot } }
    })
  }
  commands(...args: Parameters<GroupTransform['apply']>) {
    const updates: Command[] = []
    for (const { node, from, to } of this.apply(...args))
      for (const field of ['position', 'rotation', 'scale'] as const)
        if (from[field].some((x, i) => Math.abs(x - to[field][i]) > 1e-7))
          updates.push(...dragPose(this.doc, node, field, this.time, from[field], to[field]))
    return updates
  }
}
