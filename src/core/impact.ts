import { definitions } from '../living/characters'
import { dependencies } from './graph'
import { palette, resolvedMaterial } from './materials'
import { geometryRegions } from '../geometry/regions'
import { constraintReferences } from '../mechanics/author'
import type { SceneDocument } from './schema'

export type RefKind =
  | 'node'
  | 'motion'
  | 'constraint'
  | 'attachment'
  | 'assembly'
  | 'material'
  | 'asset'
  | 'sound'
  | 'soundtrack'
  | 'pin'
  | 'fit'
  | 'set'
  | 'body'
  | 'joint'
export type Reference = { kind: RefKind; id: string }
export type Edge = { from: Reference; to: Reference; role: string }
const label = (r: Reference) => r.kind + '/' + r.id
const node = (id: string): Reference => ({ kind: 'node', id })
const cache = new WeakMap<SceneDocument, Edge[]>()
/** Direction is always user -> resource. A key is qualified by kind so a
 * material named like a solid never captures its dependency queries. */
export function references(d: SceneDocument) {
  const found = cache.get(d)
  if (found) return found
  const edges: Edge[] = []
  const instances = new Set(d.occurrences?.map((o) => o.id))
  function add(from: Reference, to: Reference, role: string) {
    edges.push({ from, to, role })
  }
  const characters = d.version === 5 ? definitions(d) : undefined
  for (const n of d.nodes) {
    const from = node(n.id)
    for (let i = n.id.indexOf(':'); i >= 0; i = n.id.indexOf(':', i + 1))
      if (instances.has(n.id.slice(0, i))) {
        add(from, node(n.id.slice(i + 1)), 'master member')
        break
      }
    if (n.parentId) add(from, node(n.parentId), 'child')
    const recipe = n.living
    if (recipe?.kind === 'model') add(from, { kind: 'asset', id: recipe.options.assetId }, 'model')
    if ((recipe?.kind === 'person' || recipe?.kind === 'model') && recipe.mechanismId)
      add(from, node(recipe.mechanismId), 'equipment')
    if (recipe?.kind === 'person') {
      if (recipe.definition)
        for (const peer of characters?.get(recipe.definition) ?? []) {
          if (peer.id !== n.id) add(from, node(peer.id), 'character ' + recipe.definition)
        }
    }
    if (n.sourceId) add(from, node(n.sourceId), n.inheritMaterial ? 'geometry and finish' : 'geometry')
    for (const id of new Set(geometryRegions(n.geometry ?? undefined).map((c) => c.id)))
      add(from, { kind: 'material', id }, 'Sculta binding')
    for (const [part, id] of Object.entries(n.regions ?? {}))
      add(from, { kind: 'material', id }, 'region ' + part)
    const m = resolvedMaterial(d, n)
    if (m?.shared) add(from, { kind: 'material', id: m.shared }, 'finish')
    else
      for (const [role, id] of Object.entries(m?.maps ?? {})) if (id) add(from, { kind: 'asset', id }, role)
  }
  for (const [key, m] of palette(d))
    for (const [role, id] of Object.entries(m.maps ?? {}))
      if (id) add({ kind: 'material', id: key }, { kind: 'asset', id }, role)
  for (const a of d.assemblies ?? []) add({ kind: 'assembly', id: a.id }, node(a.rootId), 'master')
  for (const o of d.occurrences ?? []) add(node(o.id), { kind: 'assembly', id: o.definitionId }, 'occurrence')
  for (const m of d.motions) {
    const ref: Reference = { kind: 'motion', id: m.id }
    add(ref, node(m.targetId), 'target')
    for (const id of dependencies(m)) {
      add(ref, node(id), 'driver')
      add(node(m.targetId), node(id), 'driven by ' + m.id)
    }
  }
  for (const a of d.attachments ?? []) add({ kind: 'attachment', id: a.id }, node(a.targetId), 'mounted on')
  for (const c of d.constraints ?? []) {
    const ref: Reference = { kind: 'constraint', id: c.id }
    const links = constraintReferences(c)
    for (const id of links.nodes) add(ref, node(id), c.targetId === id ? 'target' : 'mechanical reference')
    for (const id of links.attachments) add(ref, { kind: 'attachment', id }, 'attachment')
    add(node(c.targetId), ref, 'controlled by')
  }
  for (const s of d.sound?.sources ?? []) {
    const ref: Reference = { kind: 'sound', id: s.targetId }
    add(ref, node(s.targetId), 'emitter')
    if (s.clip) add(ref, { kind: 'asset', id: s.clip.assetId }, 'recording')
    for (const b of s.bindings ?? []) {
      if (b.driveId) add(ref, node(b.driveId), 'sound driver')
      if (b.otherId) add(ref, node(b.otherId), 'sound reference')
    }
  }
  for (const t of d.sound?.tracks ?? [])
    add({ kind: 'soundtrack', id: t.id }, { kind: 'asset', id: t.assetId }, 'recording')
  for (const p of d.pins ?? []) add({ kind: 'pin', id: p.id }, node(p.targetId), 'surface pin')
  for (const f of d.fits ?? [])
    for (const id of [f.a, f.b]) add({ kind: 'fit', id: f.id }, node(id), 'intended fit')
  for (const s of d.selectionSets ?? [])
    for (const id of s.ids) add({ kind: 'set', id: s.id }, node(id), 'selection member')
  for (const b of d.physics?.bodies ?? [])
    add({ kind: 'body', id: b.targetId }, node(b.targetId), 'rigid body')
  for (const j of d.physics?.joints ?? [])
    for (const id of [j.a, j.b]) if (id) add({ kind: 'joint', id: j.id }, node(id), 'joint participant')
  if (Object.isFrozen(d)) cache.set(d, edges)
  return edges
}
export function impact(d: SceneDocument, query: Reference[], deep = true) {
  const edges = references(d)
  const roots = new Set(query.map(label)),
    seen = new Set(roots)
  const inputs = edges.filter((e) => roots.has(label(e.from)))
  const byTarget = new Map<string, Edge[]>()
  for (const link of edges) {
    const key = label(link.to)
    const group = byTarget.get(key) ?? []
    group.push(link)
    byTarget.set(key, group)
  }
  const uses: Edge[] = []
  for (const key of seen)
    for (const edge of byTarget.get(key) ?? []) {
      uses.push(edge)
      if (deep) seen.add(label(edge.from))
    }
  const affected = new Set(uses.map((e) => label(e.from)))
  return { inputs, uses, direct: uses.filter((e) => roots.has(label(e.to))).length, affected: affected.size }
}
