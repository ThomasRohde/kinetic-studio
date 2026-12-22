import { Box3, Vector3, type Matrix4 } from 'three'
import { plan } from './graph'
import type { SceneDocument, Vec3 } from './schema'

export type Bounds = { min: Vec3; max: Vec3 }
export type Measure = (id: string) => Bounds | null | undefined
export function boxOf(b: Bounds) {
  return new Box3(new Vector3(...b.min), new Vector3(...b.max))
}
const rounded = (v: Vector3) => v.toArray().map((x) => +x.toFixed(7)) as Vec3
export function dimensions(b: Box3 | undefined) {
  if (!b || b.isEmpty()) return undefined
  return {
    min: rounded(b.min),
    max: rounded(b.max),
    center: rounded(b.getCenter(new Vector3())),
    size: rounded(b.getSize(new Vector3())),
    method: 'local box union' as const,
  }
}

/** Transform each solid once, then union from leaves to roots. Repeatedly
 * transforming aggregate boxes through groups would inflate rotated bounds. */
export function assemblyBounds(
  doc: SceneDocument,
  matrices: Map<string, Matrix4>,
  measure?: Measure,
  visibleOnly = false,
) {
  const { parentsFirst } = plan(doc)
  const boxes = new Map<string, Box3>(),
    visible = new Set<string>(),
    solids = new Map<string, Box3>()
  const scene = new Box3()
  let unavailable = 0
  for (const n of parentsFirst) {
    if (visibleOnly && (!n.visible || (n.parentId && !visible.has(n.parentId)))) continue
    visible.add(n.id)
    if (!n.geometry && !n.sourceId && !n.living) continue
    const info = measure?.(n.id) ?? (n.sourceId ? measure?.(n.sourceId) : undefined)
    if (!info) {
      unavailable++
      continue
    }
    const box = boxOf(info).applyMatrix4(matrices.get(n.id)!)
    boxes.set(n.id, box.clone())
    solids.set(n.id, box)
    scene.union(box)
  }
  for (let i = parentsFirst.length - 1; i >= 0; i--) {
    const { parentId, id } = parentsFirst[i],
      box = boxes.get(id)
    if (!parentId || !box) continue
    const parent = boxes.get(parentId)
    if (parent) parent.union(box)
    else boxes.set(parentId, box.clone())
  }
  const combined = (ids?: Iterable<string>) => {
    if (!ids) return scene
    const result = new Box3()
    for (const id of ids) {
      const box = boxes.get(id)
      if (box) result.union(box)
    }
    return result
  }
  return { boxes, solids, scene, combined, unavailable }
}
