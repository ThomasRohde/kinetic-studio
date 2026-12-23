import { z } from 'zod'
import { idSchema, MAX_TIME, vec3Schema, type SceneDocument } from '../core/schema'
import { invalid } from '../core/errors'
import { plan } from '../core/graph'
import { mechanicalTargets } from '../mechanics/graph'

const time = z.number().min(0).max(MAX_TIME)
const distance = z.number().min(0).max(1e7)
const ids = z.array(idSchema).min(1).max(100)
const pairs = z
  .array(z.tuple([idSchema, idSchema]))
  .min(1)
  .max(64)
export const validation = z.strictObject({
  ids: ids.optional(),
  pose: z.enum(['current', 'setup']).optional(),
  surfaces: z.record(z.string(), z.string().trim().min(1).max(128)).optional(),
  time: time.optional(),
  times: z.array(time).min(1).max(96).optional(),
  ground: z
    .strictObject({
      ids: ids.optional(),
      height: z.number().min(-1e7).max(1e7).default(0),
      normal: vec3Schema.default([0, 0, 1]),
      tolerance: distance.default(0.05),
    })
    .optional(),
  interference: z
    .strictObject({
      mode: z.enum(['bounds', 'mesh']).default('bounds'),
      movingOnly: z
        .boolean()
        .optional()
        .describe('Skip solids on the same animation carrier in an open search.'),
      clearance: distance.default(0),
      tolerance: distance.default(0.001),
      pairs: pairs.optional(),
      exclude: pairs.optional(),
      maxGap: distance.optional(),
      detail: z
        .enum(['pairs', 'positions'])
        .optional()
        .describe('One line per pair, or one row per pair and time. Default pairs for an open search.'),
      closer: z.boolean().optional().describe('false skips the extra samples between times.'),
    })
    .optional(),
  limit: z.int().min(1).max(240).default(60),
})
export type SpatialQuery = z.output<typeof validation>

// The same semantics with larger request windows. Only the planner accepts
// these. A single foreground worker request still has the original limits.
export const studyQuery = validation.extend({
  ids: ids.max(12000).optional(),
  times: z.array(time).min(1).max(2048).optional(),
  ground: validation.shape.ground
    .unwrap()
    .extend({ ids: ids.max(4096).optional() })
    .optional(),
  interference: validation.shape.interference
    .unwrap()
    .extend({
      pairs: pairs.max(4096).optional(),
      exclude: pairs.max(2048).optional(),
    })
    .optional(),
})
export const studySchema = z.strictObject({
  cases: z.record(idSchema, studyQuery),
})
export type Study = z.output<typeof studySchema>

export type Fit = NonNullable<SceneDocument['fits']>[number]
export const pairKey = (a: string, b: string) => (a < b ? a + '/' + b : b + '/' + a)
export function scopeFor(doc: SceneDocument, q: SpatialQuery, now: number, planned = false) {
  const { nodes, parentsFirst } = plan(doc)
  if (q.times && q.time !== undefined) invalid('Choose time or times.')
  const times = q.times ?? [q.time ?? now]
  if (times.some((t) => t > doc.timeline.duration))
    invalid('Sample within 0..' + doc.timeline.duration + ' s.')
  const ground = q.ground
  if (ground && Math.hypot(...ground.normal) < 1e-8) invalid('Supply a nonzero ground normal.')
  const spec = q.interference
  if (spec?.movingOnly && spec.pairs) invalid('movingOnly filters open searches. Omit it for explicit pairs.')
  for (const id of Object.keys(q.surfaces ?? {})) {
    if (!nodes.get(id)?.living) invalid('Choose a living occurrence for the surface filter on ' + id + '.')
  }
  const carriers = new Map<string, string>()
  if (spec?.movingOnly) {
    const active = new Set(doc.motions.filter((m) => m.enabled).map((m) => m.targetId))
    if (q.pose !== 'setup') for (const n of doc.nodes) if (n.living) active.add(n.id)
    for (const target of mechanicalTargets(doc)) active.add(target)
    if (doc.physics?.enabled) for (const t of doc.physics.bake?.tracks ?? []) active.add(t.targetId)
    for (const n of parentsFirst)
      carriers.set(n.id, active.has(n.id) ? n.id : (carriers.get(n.parentId ?? '') ?? ''))
  }
  if (spec?.maxGap !== undefined && (!spec.pairs || spec.maxGap < spec.clearance))
    invalid('Use maxGap with explicit pairs, at least as large as clearance.')
  const solids = doc.nodes.filter((n) => !!(n.geometry || n.sourceId || n.living)).map((n) => n.id)
  const bodies = new Set(solids)
  const sets = new Map<string, string[]>()
  let groups: Map<string, string[]> | undefined
  function members(id: string, empty = false) {
    if (!nodes.has(id)) invalid('Unknown validation target “' + id + '”. Inspect detail tree.')
    const cached = sets.get(id)
    if (cached) return cached
    // A solid ID is literal. An assembly group targets its descendant solids.
    if (bodies.has(id)) {
      sets.set(id, [id])
      return [id]
    }
    if (!groups) {
      groups = new Map()
      // Build once, in document order, so an exact tie has a stable witness.
      for (const solid of solids) {
        let parent = nodes.get(solid)!.parentId
        while (parent) {
          const children = groups.get(parent) ?? []
          children.push(solid)
          groups.set(parent, children)
          parent = nodes.get(parent)!.parentId
        }
      }
    }
    const result = groups.get(id) ?? []
    if (!result.length && empty) return result
    if (!result.length) invalid('“' + id + '” has no solids. Choose a populated assembly or solid.')
    sets.set(id, result)
    return result
  }
  const selected = new Set(q.ids ? [] : solids)
  for (const id of new Set(q.ids)) for (const member of members(id)) selected.add(member)
  if (!selected.size) invalid('Choose at least one solid for spatial validation.')
  const used = new Set<string>()
  const include = (id: string) => {
    const part = members(id)
    for (const n of part) {
      if (!selected.has(n)) invalid('Target “' + id + '” lies outside ids. Broaden the scope or omit ids.')
      used.add(n)
    }
    return part
  }
  const targets = ground ? (ground.ids ?? q.ids ?? ['$scene']) : []
  if (!planned && targets.length * times.length > 480)
    invalid('For more than 480 ground samples use a validation job.')
  if (planned && targets.length * times.length > 60000)
    invalid('Limit validation jobs to 60,000 ground readings.')
  if (targets.includes('$scene')) sets.set('$scene', [...selected])
  for (const id of new Set(targets))
    if (id === '$scene') {
      for (const n of selected) used.add(n)
    } else include(id)
  let comparisons = 0
  if (spec) {
    if (spec.pairs) {
      if (planned && spec.pairs.length * times.length > 60000)
        invalid('Limit validation jobs to 60,000 explicit pair readings.')
      for (const [a, b] of spec.pairs) {
        const A = include(a),
          B = include(b)
        const group = new Set(B)
        if (A.some((n) => group.has(n))) invalid('Choose two disjoint targets for each pair.')
        comparisons += A.length * B.length
        if (planned && comparisons * times.length > 300000000)
          invalid('Request at most 300 million solid comparisons per job. Narrow ids or times.')
      }
    } else {
      for (const id of selected) used.add(id)
      comparisons = (selected.size * (selected.size - 1)) / 2
    }
    let exclusions = 0
    for (const [a, b] of spec.exclude ?? []) exclusions += members(a).length * members(b).length
    if (exclusions > 60000) invalid('Exclude at most 60,000 solid combinations.')
    if (!planned && comparisons * times.length > 1500000)
      invalid(
        'Limit foreground comparisons to 1,500,000. Use a validation job for automatic partitioning, ids or explicit pairs.',
      )
  }
  const fits = new Map<string, Fit>()
  if (spec)
    for (const fit of doc.fits ?? [])
      // A group keeps its fit after its last solid is removed.
      for (const a of members(fit.a, true))
        for (const b of members(fit.b, true)) {
          if (a === b || !selected.has(a) || !selected.has(b)) continue
          fits.set(pairKey(a, b), fit)
          if (fits.size > 8192)
            invalid('Fits cover more than 8,192 solid pairs. Name solids, not large groups.')
        }
  // Time-only validation returns all scoped bounds and transform checks.
  const meshIds = spec?.mode === 'mesh' ? used : new Set([...new Set(targets)].flatMap((id) => sets.get(id)!))
  return { times, selected: [...selected], targets, sets, meshIds, carriers, comparisons, fits }
}
