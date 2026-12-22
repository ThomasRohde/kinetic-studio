import { z } from 'zod'
import { idSchema, vec3Schema, MAX_NODES, type SceneDocument } from '../../core/schema'
import { dependencies, plan } from '../../core/graph'
import { invalid, SceneError } from '../../core/errors'
import { regionMaterial } from '../../core/materials'
import { constraintReferences } from '../../mechanics/author'
import { outputs } from '../../mechanics/graph'
import type { GeometryDiagnostics } from '../../geometry/protocol'
import type { Measure } from '../../core/bounds'

export const modes = [
  'shaded',
  'wireframe',
  'shadedWire',
  'materials',
  'normals',
  'skeleton',
  'weights',
  'clay',
  'highlight',
  'clearance',
] as const
export const scopes = ['nodes', 'subtrees', 'linked', 'driven', 'mechanism'] as const
const collection = z.array(idSchema).min(1).max(MAX_NODES)
export const sectionSchema = z.strictObject({ normal: vec3Schema, offsetMm: z.number().min(-1e9).max(1e9) })
export const inspectionSchema = z.strictObject({
  ids: z.union([collection, z.literal('selection')]).optional(),
  peers: collection.optional(),
  scope: z.enum(scopes).optional(),
  mode: z.enum(modes).optional(),
  bone: z.string().trim().min(1).max(128).optional(),
  context: z.enum(['hide', 'ghost', 'show']).optional(),
  ghostOpacity: z.number().min(0.015).max(0.65).optional(),
  section: sectionSchema.optional(),
  datum: sectionSchema.optional(),
  witness: z.tuple([vec3Schema, vec3Schema]).optional(),
})
export type Inspection = z.output<typeof inspectionSchema>
export type Mode = (typeof modes)[number]
export type Scope = (typeof scopes)[number]
export type Plane = z.output<typeof sectionSchema>
export type Drawing = {
  primary: Set<string>
  secondary: Set<string>
  context: NonNullable<Inspection['context']>
  mode: Mode
  bone?: string
  ghostOpacity: number
  section?: Plane
  datum?: Plane
  witness?: Inspection['witness']
}
export const accents = {
  focus: '#feac44',
  peer: '#50d5ef',
  cut: '#ff667b',
  datum: '#7acdf8',
  neutral: '#bac3c9',
}
export function swatch(name: string) {
  // Stable across workers, captures and a reordered palette. No warm/cold
  // lighting is applied to material IDs.
  let id = 2166136261
  for (let i = 0; i < name.length; i++) id = Math.imul(id ^ name.charCodeAt(i), 16777619) >>> 0
  id = Math.imul(id ^ (id >>> 16), 2246822519) >>> 0
  const hue = (id % 360) / 60,
    s = 0.58 + (0.24 * ((id >>> 20) % 8)) / 7,
    v = 0.75 + (0.21 * ((id >>> 24) % 8)) / 7
  const rgb = [0, 4, 2].map((n) => {
    const k = (n + hue) % 6
    const c = v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0')
  })
  return '#' + rgb.join('')
}
function graph(doc: SceneDocument, scope: Scope) {
  const adj = new Map<string, Set<string>>()
  const edge = (from: string, to: string) => {
    if (!adj.has(from)) adj.set(from, new Set())
    adj.get(from)!.add(to)
  }
  const both = (left: string, right: string) => {
    edge(left, right)
    edge(right, left)
  }
  if (scope === 'nodes') return adj
  const master = new Map(doc.assemblies?.map((a) => [a.id, a.rootId]))
  const instances = new Map(doc.occurrences?.map((o) => [o.id, master.get(o.definitionId)!]))
  for (const n of doc.nodes) {
    if (n.parentId) edge(n.parentId, n.id)
    if (scope === 'linked') {
      if (n.sourceId) both(n.id, n.sourceId)
      if (instances.has(n.id)) both(n.id, instances.get(n.id)!)
      // Include parameter variants and group members even when there is
      // no shared geometry link. IDs are produced by expandAssemblies.
      for (let j = n.id.indexOf(':'); j >= 0; j = n.id.indexOf(':', j + 1)) {
        if (instances.has(n.id.slice(0, j))) both(n.id, n.id.slice(j + 1))
      }
    }
  }
  if (scope === 'driven' || scope === 'mechanism') {
    const connect = scope === 'driven' ? edge : both
    const mounts = new Map(doc.attachments?.map((a) => [a.id, a.targetId]))
    for (const m of doc.motions)
      if (m.enabled && m.targetId !== '$camera') for (const dep of dependencies(m)) connect(dep, m.targetId)
    for (const c of doc.constraints ?? []) {
      if (!c.enabled) continue
      const refs = constraintReferences(c)
      // A single intermediate vertex avoids a product of all cable points
      // and links. Such a key cannot be a user ID.
      const key = '/constraint/' + c.id
      for (const source of refs.nodes) connect(source, key)
      for (const id of refs.attachments) if (mounts.has(id)) connect(mounts.get(id)!, key)
      for (const [id] of outputs(c)) connect(key, id)
    }
  }
  return adj
}

export function inspected(doc: SceneDocument, options: Inspection, measure?: Measure) {
  const { nodes, parentsFirst } = plan(doc)
  const {
    ids,
    scope = 'subtrees',
    mode = 'shaded',
    peers = [],
    ghostOpacity = 0.105,
    section,
    datum,
  } = options
  for (const plane of [section, datum])
    if (plane && Math.hypot(...plane.normal) < 1e-8) invalid('Choose a nonzero section or datum normal.')
  const roots = ids === 'selection' ? doc.selection : ids
  if (roots && !roots.length) invalid('Select a visible component first or supply inspection.ids.')
  if (peers.length && !roots) invalid('Choose inspection.ids for the first side of a pair.')
  if (mode === 'clearance' && (!roots || (!peers.length && !datum)))
    invalid(
      'For clearance highlight provide inspection.ids and either peers or a ground datum. Measure first with scene_validate.',
    )
  if (mode === 'highlight' && !roots)
    invalid('Supply inspection.ids or use "selection" to highlight a component.')
  const context = options.context ?? (mode === 'highlight' ? 'ghost' : 'hide')
  const visible = new Set<string>(),
    solids: string[] = []
  for (const n of parentsFirst) {
    if (!n.visible || (n.parentId && !visible.has(n.parentId))) continue
    visible.add(n.id)
    if (n.geometry || n.sourceId || n.living) solids.push(n.id)
  }
  const edges = roots ? graph(doc, scope) : new Map<string, Set<string>>()
  const group = (list: string[] | undefined) => {
    if (!list) return new Set(solids)
    for (const id of list)
      if (!nodes.has(id))
        throw new SceneError('not_found', 'Unknown inspection target “' + id + '”. Inspect the current tree.')
    const all = new Set(list)
    for (const id of all) for (const child of edges.get(id) ?? []) all.add(child)
    return new Set(solids.filter((id) => all.has(id)))
  }
  const primary = group(roots),
    secondary = group(peers)
  if ((roots && !primary.size) || (peers.length && !secondary.size))
    invalid(
      'No visible solids in this inspection group. For group IDs, include subtrees. Hidden branches stay hidden.',
    )
  for (const id of secondary)
    if (primary.has(id))
      invalid('Inspection groups overlap at “' + id + '”. Choose distinct nodes or a narrower scope.')
  const drawing: Drawing = {
    primary,
    secondary,
    context,
    mode,
    ghostOpacity,
    section,
    datum,
    ...(options.witness ? { witness: options.witness } : {}),
    ...(options.bone ? { bone: options.bone } : {}),
  }
  const lit = new Set([...primary, ...secondary])
  const materials = new Map<string, { name: string; color: string; assignments: number }>()
  const assignments: { id: string; part: string; finish: string; side: 'focus' | 'peer' }[] = []
  let draws = 0,
    triangles = 0,
    unknown = 0,
    regionCount = 0
  for (const id of context === 'hide' ? lit : solids) {
    const n = nodes.get(id)!
    const d = (measure?.(id) ?? (n.sourceId ? measure?.(n.sourceId) : undefined)) as
      GeometryDiagnostics | undefined
    if (d?.triangles !== undefined) triangles += d.triangles
    else unknown++
    draws += d?.regions?.length || d?.parts || 1
    if (!lit.has(id)) continue
    for (const r of d?.regions?.length ? d.regions : [{ part: 'result' }]) {
      const m = regionMaterial(doc, n, r.part, r.materialId)
      const name = m?.shared ?? m?.color ?? r.native ?? 'Default'
      const entry = materials.get(name) ?? { name, color: swatch(name), assignments: 0 }
      entry.assignments++
      materials.set(name, entry)
      if (assignments.length < 36)
        assignments.push({ id, part: r.part, finish: name, side: primary.has(id) ? 'focus' : 'peer' })
      regionCount++
    }
  }
  const portion = (set: Set<string>) => ({
    count: set.size,
    ids: [...set].slice(0, 48),
    truncated: set.size > 48,
  })
  return {
    drawing,
    lit,
    triangles,
    unknown,
    draws,
    summary: {
      mode,
      scope,
      context,
      section,
      datum,
      ...(options.witness ? { witness: options.witness } : {}),
      ...(options.bone ? { bone: options.bone } : {}),
      ...(context === 'ghost' ? { ghostOpacity } : {}),
      focus: portion(primary),
      peers: portion(secondary),
      surrounding: context === 'hide' ? 0 : solids.length - lit.size,
      hidden: doc.nodes.filter((n) => (n.sourceId || n.geometry || n.living) && !visible.has(n.id)).length,
      materials: [...materials.values()].slice(0, 48),
      materialCount: materials.size,
      assignments,
      assignmentCount: regionCount,
      colors: accents,
      basis:
        'Visible solids before cropping, occlusion and clipping. Assignments are sampled from focus and peers. Color IDs use shared names, inline labels or local base colors. They may coincide.',
      ...(mode === 'clearance'
        ? {
            warning:
              'Pair and datum colors identify participants only. For measured gaps use scene_validate or a clearance study.',
          }
        : {}),
      ...(section
        ? { clipping: 'Keep dot(unit normal, world XYZ) >= offsetMm. Open cut without caps.' }
        : {}),
    },
  }
}
