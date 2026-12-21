import { invalid } from './errors'
import { keyRange, validateKeys } from './keys'
import { mechanicalPlan } from '../mechanics/graph'
import { CAMERA_ID, type Motion, type SceneDocument, type SceneNode } from './schema'

export const MAX_DEPTH = 64

// Bound depth so renderer traversal and dependency evaluation are safe for
// imported documents, even when nodes arrive in reverse order.
function ordered<T>(items: Map<string, T>, dependencies: (item: T) => string[], graph: string) {
  const depths = new Map<string, number>(),
    visiting = new Set<string>()
  const result: T[] = []
  function visit(id: string): number {
    const known = depths.get(id)
    if (known) return known
    if (visiting.has(id)) invalid(`${graph} cycle through "${id}".`)
    if (visiting.size >= MAX_DEPTH) invalid(`${graph} cannot exceed ${MAX_DEPTH} levels.`)
    const item = items.get(id)
    if (!item) invalid(`${graph} references missing node "${id}".`)
    visiting.add(id)
    let depth = 1
    for (const dep of dependencies(item)) depth = Math.max(depth, 1 + visit(dep))
    if (depth > MAX_DEPTH) invalid(`${graph} cannot exceed ${MAX_DEPTH} levels.`)
    visiting.delete(id)
    depths.set(id, depth)
    result.push(item)
    return depth
  }
  for (const id of items.keys()) visit(id)
  return result
}

export function dependencies(motion: Motion): string[] {
  if (!('sourceId' in motion)) return []
  return motion.kind === 'gear' && motion.carrierId ? [motion.sourceId, motion.carrierId] : [motion.sourceId]
}

function checkMotion(m: Motion, nodes: Map<string, SceneNode>, channels: Set<string>) {
  const camera = m.targetId === CAMERA_ID
  if (!camera && !nodes.has(m.targetId)) invalid(`Motion "${m.id}" targets missing node "${m.targetId}".`)
  for (const dep of dependencies(m)) {
    if (!nodes.has(dep)) invalid(`Motion "${m.id}" references missing node "${dep}".`)
  }
  if (m.kind === 'keys') {
    if (camera !== (m.property === 'cameraPosition' || m.property === 'cameraTarget'))
      invalid(`Track "${m.id}" needs a matching target. Use $camera for cameraPosition or cameraTarget.`)
    const channel = [m.targetId, m.property, m.axis ?? 'xyz'].join('/')
    if (channels.has(channel)) invalid(`Duplicate keyframe channel "${channel}". Edit the existing track.`)
    channels.add(channel)
    validateKeys(m)
  }
  if (m.kind === 'crank' && m.rodLength < m.radius)
    invalid(`Crank "${m.id}" needs a rod at least as long as its radius.`)
  if (m.kind === 'explode' && (m.start !== undefined || m.end !== undefined)) {
    if (m.start === undefined || m.end === undefined || m.end <= m.start)
      invalid(`Explode "${m.id}" needs both start and end, with end later than start.`)
  }
}

// Individual fields can all be finite while a chain of scale factors or
// ratios overflows. Bound the raw local inputs before sending a scene to the
// GPU. Include all key times, not just the current playhead.
function checkRanges(
  doc: SceneDocument,
  parentsFirst: SceneNode[],
  driversFirst: SceneNode[],
  tracks: Map<string, Motion[]>,
) {
  const scales = new Map<string, [number, number]>()
  for (const n of parentsFirst) {
    let lo = Math.min(...n.scale),
      hi = Math.max(...n.scale)
    for (const m of tracks.get(n.id) ?? [])
      if (m.enabled && m.kind === 'keys' && m.property === 'scale') {
        const range = keyRange(m.keys)
        lo = Math.min(lo, range.min)
        hi = Math.max(hi, range.max)
      }
    const parent = n.parentId ? scales.get(n.parentId)! : [1, 1]
    lo *= parent[0]
    hi *= parent[1]
    if (lo < 1e-18 || hi > 1e18)
      invalid(`Combined scale at "${n.id}" exceeds rendering precision. Reduce nested scaling.`)
    scales.set(n.id, [lo, hi])
  }
  const angle = new Map<string, number>()
  for (const n of driversFirst) {
    let bound = Math.max(...n.rotation.map(Math.abs))
    for (const m of tracks.get(n.id) ?? [])
      if (m.enabled) {
        if (m.kind === 'keys' && m.property === 'rotation') {
          const range = keyRange(m.keys)
          bound += Math.max(Math.abs(range.min), Math.abs(range.max))
        }
        if (m.kind === 'spin') bound += Math.abs(m.speed) * doc.timeline.duration + Math.abs(m.phase)
        if (m.kind === 'oscillate' && m.property === 'rotation') bound += Math.abs(m.amplitude)
        if (m.kind === 'link') bound += angle.get(m.sourceId)! * Math.abs(m.ratio) + Math.abs(m.phase)
        if (m.kind === 'gear') {
          const c = m.carrierId ? angle.get(m.carrierId)! : 0
          bound += c + ((angle.get(m.sourceId)! + c) * m.sourceTeeth) / m.teeth + Math.abs(m.phase)
        }
      }
    if (bound > Number.MAX_SAFE_INTEGER)
      invalid(`Driven rotation at "${n.id}" exceeds angular precision. Reduce ratios, speed or duration.`)
    angle.set(n.id, bound)
  }
}

function buildPlan(doc: SceneDocument) {
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  if (nodes.size !== doc.nodes.length) invalid('Duplicate node IDs in project.')
  for (const n of doc.nodes) {
    if (!n.sourceId) continue
    if (n.geometry || n.id === n.sourceId || !nodes.get(n.sourceId)?.geometry)
      invalid(
        `Linked part "${n.id}" needs geometry: null and sourceId referencing a different solid. Detach linked parts before deleting their source.`,
      )
  }
  const parentsFirst = ordered(nodes, (n) => (n.parentId ? [n.parentId] : []), 'Assembly')
  // An organizational group inserted between a gear and its carrier must
  // not change the kinematics. Resolve ancestry once, outside the frame loop.
  const carrierFrames = new Map<string, { source: boolean; target: boolean }>()
  function inherits(id: string, carrier: string) {
    let parent = nodes.get(id)!.parentId
    while (parent) {
      if (parent === carrier) return true
      parent = nodes.get(parent)!.parentId
    }
    return false
  }
  const byTarget = new Map<string, Motion[]>()
  const channels = new Set<string>(),
    ids = new Set<string>()
  for (const motion of doc.motions) {
    if (ids.has(motion.id)) invalid(`Duplicate motion ID "${motion.id}".`)
    ids.add(motion.id)
    checkMotion(motion, nodes, channels)
    if (motion.kind === 'gear' && motion.carrierId)
      carrierFrames.set(motion.id, {
        source: inherits(motion.sourceId, motion.carrierId),
        target: inherits(motion.targetId, motion.carrierId),
      })
    const tracks = byTarget.get(motion.targetId) ?? []
    // Vector channels supply the base. Scalar channels always win on
    // their own axis, independent of authoring order.
    if (motion.kind === 'keys' && !motion.axis) tracks.unshift(motion)
    else tracks.push(motion)
    byTarget.set(motion.targetId, tracks)
  }
  const driversFirst = ordered(nodes, (n) => byTarget.get(n.id)?.flatMap(dependencies) ?? [], 'Motion')
  checkRanges(doc, parentsFirst, driversFirst, byTarget)
  const mechanics = mechanicalPlan(doc, nodes, byTarget)
  return { nodes, byTarget, parentsFirst, driversFirst, carrierFrames, mechanics }
}

const cache = new WeakMap<
  SceneNode[],
  WeakMap<
    Motion[],
    ReturnType<typeof buildPlan> & Pick<SceneDocument, 'attachments' | 'constraints'> & { duration: number }
  >
>()

export function plan(doc: SceneDocument) {
  const plans = cache.get(doc.nodes)
  const old = plans?.get(doc.motions)
  if (
    old?.duration === doc.timeline.duration &&
    old.attachments === doc.attachments &&
    old.constraints === doc.constraints
  )
    return old
  const result = {
    ...buildPlan(doc),
    duration: doc.timeline.duration,
    attachments: doc.attachments,
    constraints: doc.constraints,
  }
  // A mutable import or a partial command draft must never memoize stale data.
  if (Object.isFrozen(doc.nodes) && Object.isFrozen(doc.motions)) {
    const entries = plans ?? new WeakMap()
    entries.set(doc.motions, result)
    if (!plans) cache.set(doc.nodes, entries)
  }
  return result
}

export function effectiveGeometry(doc: SceneDocument, node: SceneNode) {
  return node.sourceId ? (plan(doc).nodes.get(node.sourceId)?.geometry ?? null) : node.geometry
}
