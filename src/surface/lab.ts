import type { SceneDocument, Command, Material, SceneNode } from '../core/schema'
import { assemblyOwner } from '../core/assemblies'
import { usedMaterials, localCopy, regionMaterial, resolvedMaterial, palette } from '../core/materials'
import { solidSelection, standardSurface } from '../core/selection'
import { finishes, type FinishKind } from '../finishes/schema'

export type RegionTarget = { nodeId: string; part: string; sourceId?: string }
export function regionPatch(doc: SceneDocument, target: RegionTarget, materialId: string | null): Command {
  const { nodeId: id, part } = target
  const o = assemblyOwner(doc, id)
  if (!o) return { op: 'region', id, part, materialId }
  const member = id.slice(o.id.length + 1)
  const regions = { ...o.regions }
  const fields = { ...regions[member] }
  if (materialId) fields[part] = materialId
  else delete fields[part]
  if (Object.keys(fields).length) regions[member] = fields
  else delete regions[member]
  return { op: 'occurrence', id: o.id, patch: { regions } }
}
export function regionAssignment(doc: SceneDocument, n: SceneNode, part: string) {
  const o = assemblyOwner(doc, n.id)
  const overrides = o ? o.regions?.[n.id.slice(o.id.length + 1)] : n.regions
  return overrides && Object.hasOwn(overrides, part) ? overrides[part] : undefined
}
export function sampleRecipe(kind: FinishKind): Material {
  const { color, roughness, metalness } = finishes[kind]
  return { color, roughness, metalness, procedural: { kind, seed: 17, resolution: 256 } }
}
export function cleanRecipe(m: Material): Material {
  const p = m.procedural
  return p?.weather ? { ...m, procedural: { ...p, weather: { ...p.weather, age: 0 } } } : m
}

const references = new WeakMap<SceneDocument['nodes'], Map<string, number>>()
export function paletteCounts(d: SceneDocument) {
  let counts = references.get(d.nodes)
  if (!counts) {
    counts = new Map<string, number>()
    for (const n of d.nodes) for (const id of usedMaterials(d, n)) counts.set(id, 1 + (counts.get(id) ?? 0))
    if (Object.isFrozen(d.nodes)) references.set(d.nodes, counts)
  }
  return counts
}

export type Destination = 'local' | 'new' | 'edit'
export function labTarget(doc: SceneDocument, region?: RegionTarget) {
  const selection = solidSelection(doc)
  const active = region ? doc.nodes.find((n) => n.id === region.nodeId) : selection.at(-1)
  const ids = region ? [region.nodeId] : selection.map((n) => n.id)
  const m = active
    ? region
      ? regionMaterial(doc, active, region.part, region.sourceId)
      : resolvedMaterial(doc, active)
    : null
  const shared =
    m?.shared && (region || selection.every((n) => n.material?.shared === m.shared)) ? m.shared : undefined
  const initial = m ? localCopy(m)! : region ? { ...standardSurface } : sampleRecipe('brushedSteel')
  const allowLocal = ids.length > 0 && !region && !ids.some((id) => !!assemblyOwner(doc, id))
  return { region, active, ids, shared, initial, allowLocal }
}

export function assignDraft(
  doc: SceneDocument,
  target: ReturnType<typeof labTarget>,
  draft: Material,
  destination: Destination,
  newId: string,
): Command[] {
  const { ids, shared, region, allowLocal } = target
  const material = localCopy(draft)!
  if (destination === 'edit') {
    if (!shared || !palette(doc).has(shared)) throw Error('Choose a shared finish to edit.')
    return [{ op: 'material', id: shared, material, replace: true }]
  }
  if (destination === 'local') {
    if (!allowLocal) throw Error('Choose a solid or save the finish to the project palette.')
    return [{ op: 'finish', ids, material }]
  }
  const id = newId.trim()
  if (!id || palette(doc).has(id)) throw Error('Choose a new, unused material ID.')
  const create: Command = { op: 'material', id, material }
  if (region) return [create, regionPatch(doc, region, id)]
  if (!allowLocal) return [create]
  return [create, { op: 'finish', ids, materialId: id }]
}
