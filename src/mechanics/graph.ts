import { invalid } from '../core/errors'
import type { Motion, SceneDocument, SceneNode } from '../core/schema'
import { cableLinks, constraintReferences, controlPoints } from './author'
import type { Attachment, Constraint } from './schema'

export type Channel = 'position' | 'rotation' | 'scale'
export type Operation = { constraint: Constraint } | { driver: SceneNode; channels: Set<Channel> }
export interface MechanicalPlan {
  attachments: Map<string, Attachment>
  operations: Operation[]
  dependencies: Map<Operation, Set<Operation>>
}

/** The graph owns local channels, never all descendants of a moving part. */
export function outputs(c: Constraint): [string, Channel[]][] {
  switch (c.kind) {
    case 'aim':
      return [[c.targetId, ['rotation']]]
    case 'ik2bone':
      return c.stretch > 1
        ? [
            [c.targetId, ['rotation']],
            [c.jointId, ['rotation', 'position']],
            [c.endId, ['position']],
          ]
        : [
            [c.targetId, ['rotation']],
            [c.jointId, ['rotation']],
          ]
    case 'tether': {
      const out: [string, Channel[]][] = [[c.targetId, ['rotation', 'position']]]
      if (c.rodId) out.push([c.rodId, ['rotation', 'position']])
      return out
    }
    case 'cable': {
      const out: [string, Channel[]][] = cableLinks(c).map((id) => [id, ['position', 'rotation', 'scale']])
      if (c.winch) out.push([c.winch.targetId, ['rotation']])
      for (const p of c.via) if ('center' in p && p.shaft) out.push([p.shaft.targetId, ['rotation']])
      return out
    }
  }
}

export function mechanicalChannels(doc: SceneDocument) {
  const result = new Map<string, Set<Channel>>()
  for (const c of doc.constraints ?? []) {
    if (!c.enabled) continue
    for (const [id, channels] of outputs(c)) {
      const entry = result.get(id) ?? new Set<Channel>()
      for (const channel of channels) entry.add(channel)
      result.set(id, entry)
    }
  }
  return result
}

export function mechanicalTargets(doc: SceneDocument) {
  return new Set(mechanicalChannels(doc).keys())
}

export function mechanicalTurns(doc: SceneDocument) {
  return (doc.constraints ?? []).flatMap((c) => {
    if (!c.enabled || c.kind !== 'cable') return []
    const shafts = c.via.flatMap((p) => ('center' in p && p.shaft ? [p.shaft] : []))
    return [...shafts, ...(c.winch ? [c.winch] : [])].map((s) => ({ id: s.targetId, axis: s.axis }))
  })
}

export function mechanicalReferences(doc: SceneDocument) {
  const refs = new Set((doc.attachments ?? []).map((a) => a.targetId))
  for (const c of doc.constraints ?? []) {
    for (const id of constraintReferences(c).nodes) refs.add(id)
    if (c.kind === 'cable') for (const id of cableLinks(c)) refs.add(id)
  }
  return refs
}

/** Expand a slim consumer's set over the *affected* outputs only. A sound
 * bound to the foot of an arm needs that arm's pole and its moving base,
 * but doesn't need unrelated scene geometry or a different arm's route. */
export function includeMechanics(
  doc: SceneDocument,
  keep: Set<string>,
  options: { camera?: boolean; sources?: boolean } = {},
): Pick<SceneDocument, 'attachments' | 'constraints'> {
  const empty = { constraints: undefined, attachments: undefined }
  if (!doc.constraints?.length) return empty
  const writers = new Map<string, Constraint[]>()
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const drives = new Map<string, string[]>()
  for (const m of doc.motions) {
    if (!m.enabled || !('sourceId' in m)) continue
    const list = drives.get(m.targetId) ?? []
    list.push(m.sourceId)
    if (m.kind === 'gear' && m.carrierId) list.push(m.carrierId)
    drives.set(m.targetId, list)
  }
  for (const c of doc.constraints) {
    if (!c.enabled) continue
    for (const [id] of outputs(c)) {
      const list = writers.get(id) ?? []
      list.push(c)
      writers.set(id, list)
    }
  }
  const owners = new Map(doc.attachments?.map((a) => [a.id, a.targetId]))
  const used = new Set<Constraint>()
  const attachments = new Set<string>()
  function collect(id: string) {
    for (const c of writers.get(id) ?? []) {
      if (used.has(c)) continue
      used.add(c)
      const refs = constraintReferences(c)
      for (const node of refs.nodes) keep.add(node)
      for (const a of refs.attachments) {
        attachments.add(a)
        const owner = owners.get(a)
        if (owner) keep.add(owner)
      }
      if (c.kind === 'cable') for (const link of cableLinks(c)) keep.add(link)
    }
  }
  if (options.camera !== false) collect('$camera')
  for (const id of keep) {
    const n = nodes.get(id)
    if (n?.parentId) keep.add(n.parentId)
    if (n?.sourceId && options.sources !== false) keep.add(n.sourceId)
    for (const driver of drives.get(id) ?? []) keep.add(driver)
    collect(id)
  }
  if (!used.size) return empty
  return {
    constraints: doc.constraints.filter((c) => used.has(c)),
    attachments: doc.attachments?.filter((a) => attachments.has(a.id)),
  }
}

function trackChannel(m: Motion): Channel {
  if (m.kind === 'keys') {
    if (m.property === 'cameraPosition') return 'position'
    if (m.property === 'cameraTarget') return 'rotation'
    return m.property
  }
  if (m.kind === 'oscillate') return m.property
  return m.kind === 'orbit' || m.kind === 'explode' || m.kind === 'crank' ? 'position' : 'rotation'
}

function checkConstraint(c: Constraint, nodes: Map<string, SceneNode>, tracks: Map<string, Motion[]>) {
  if (c.kind === 'aim') {
    const [x, y, z] = c.forward,
      [u, v, w] = c.localUp
    if (
      Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) <
      1e-8 * Math.hypot(...c.forward) * Math.hypot(...c.localUp)
    )
      invalid(`Aim "${c.id}" needs independent forward and localUp directions.`)
    if (
      c.targetId === '$camera' &&
      (c.upFrame !== 'world' ||
        c.up.join() !== '0,0,1' ||
        c.localUp.join() !== '0,0,1' ||
        c.forward.join() !== '1,0,0')
    )
      invalid('The Studio camera uses world Z up. Omit local axes and up controls for a camera aim.')
  }
  if (c.kind === 'tether') {
    if (c.maximum !== undefined && c.maximum < c.minimum)
      invalid(`Tether "${c.id}" needs maximum at or above minimum.`)
    if (c.rodId === c.targetId) invalid(`Tether "${c.id}" needs a distinct rod and housing.`)
    let node = nodes.get(c.targetId)
    while (node?.parentId) {
      if (node.parentId === c.rodId) invalid(`Tether "${c.id}" housing cannot be below its rod.`)
      node = nodes.get(node.parentId)
    }
  }
  if (c.kind === 'ik2bone') {
    if (nodes.get(c.jointId)?.parentId !== c.targetId || nodes.get(c.endId)?.parentId !== c.jointId)
      invalid(`IK "${c.id}" needs a direct parent chain ${c.targetId} → ${c.jointId} → ${c.endId}.`)
    if (c.flex[0] > c.flex[1]) invalid(`IK "${c.id}" flex must run from low to high degrees.`)
    for (const [pivot, next] of [
      [c.targetId, c.jointId],
      [c.jointId, c.endId],
    ]) {
      const a = nodes.get(pivot)!,
        b = nodes.get(next)!
      const [x, y, z] = a.scale
      if (
        x !== y ||
        x !== z ||
        tracks.get(a.id)?.some((m) => m.enabled && m.kind === 'keys' && m.property === 'scale')
      )
        invalid(`IK "${c.id}" needs constant uniform scale at "${a.id}". Scale the mounting frame instead.`)
      if (Math.hypot(...a.pivot.map((v, i) => b.position[i] + b.pivot[i] - v)) < 1e-8)
        invalid(`IK "${c.id}" has coincident rest pivots at "${pivot}" and "${next}". Separate them first.`)
    }
  }
  if (c.kind === 'cable') {
    if (c.smooth && (c.sag || c.slack || c.via.some((p) => 'center' in p)))
      invalid(
        'Smooth hose "' +
          c.id +
          '" requires point guides only. Use separate routes for sag, slack or pulleys.',
      )
    if (c.sag && c.slack) invalid(`Cable "${c.id}" needs either sag or extra length (slack).`)
    for (const p of c.via) {
      if (!('center' in p)) continue
      if (c.sag || c.slack) invalid(`Cable "${c.id}" with pulleys must be taut. Route a separate slack span.`)
      if (p.radius <= c.radius) invalid(`Pulley on "${c.id}" must have a larger radius than its cable.`)
    }
    for (const id of cableLinks(c))
      if (nodes.get(id)?.parentId !== c.targetId)
        invalid(`Missing link "${id}" on cable "${c.id}". Restore or rebuild the constraint.`)
  }
}

const label = (op: Operation) => ('driver' in op ? op.driver.id : op.constraint.id)

/** Order world-space solvers and legacy local drivers together. Authored
 * keyframes, base transforms and bakes are sampled before this pass. A
 * legacy gear driven by a winch must be recomputed after the winch, and a
 * light looking at that gear must solve only after both operations. */
export function mechanicalPlan(
  doc: SceneDocument,
  nodes: Map<string, SceneNode>,
  tracks: Map<string, Motion[]>,
): MechanicalPlan | undefined {
  if (!doc.constraints?.length && !doc.attachments?.length) return
  const attachments = new Map<string, Attachment>()
  if ((doc.attachments?.length ?? 0) > 4096 || (doc.constraints?.length ?? 0) > 1024)
    invalid('Use at most 4,096 attachments and 1,024 constraints.')
  for (const a of doc.attachments ?? []) {
    if (attachments.has(a.id)) invalid(`Duplicate attachment "${a.id}".`)
    if (!nodes.has(a.targetId))
      invalid(`Attachment "${a.id}" needs node "${a.targetId}". Reassign or remove it first.`)
    attachments.set(a.id, a)
  }
  const ids = new Set<string>()
  const groups = new Set<string>()
  const writers = new Map<string, Map<Channel, Operation>>()
  const edges = new Map<Operation, Set<Operation>>()
  for (const c of doc.constraints ?? []) {
    if (ids.has(c.id)) invalid(`Duplicate constraint "${c.id}".`)
    ids.add(c.id)
    const refs = constraintReferences(c)
    for (const id of refs.nodes)
      if (!nodes.has(id)) invalid(`Constraint "${c.id}" needs node "${id}". Reassign or remove it first.`)
    for (const id of refs.attachments)
      if (!attachments.has(id))
        invalid(`Constraint "${c.id}" needs attachment "${id}". Reassign or remove it first.`)
    if (c.kind === 'cable') {
      if (groups.has(c.targetId)) invalid(`Use a separate route group for each cable, including "${c.id}".`)
      groups.add(c.targetId)
    }
    checkConstraint(c, nodes, tracks)
    if (!c.enabled) continue
    const op = { constraint: c }
    edges.set(op, new Set())
    for (const [id, channels] of outputs(c)) {
      const write = writers.get(id) ?? new Map<Channel, Operation>()
      for (const channel of channels) {
        const owner = write.get(channel)
        const motion = tracks.get(id)?.find((m) => m.enabled && trackChannel(m) === channel)
        if (owner || motion)
          invalid(
            `"${c.id}" and "${owner ? label(owner) : motion!.id}" both drive ${id}.${channel}. Disable one driver first.`,
          )
        write.set(channel, op)
      }
      writers.set(id, write)
    }
  }
  if (!edges.size) return { attachments, operations: [], dependencies: edges }
  const drivers = new Map<string, Extract<Operation, { driver: SceneNode }>>()
  for (const [id, list] of tracks)
    if (list.some((m) => m.enabled && 'sourceId' in m)) {
      const channels = new Set(list.filter((m) => m.enabled && 'sourceId' in m).map(trackChannel))
      const op = { driver: nodes.get(id)!, channels }
      drivers.set(id, op)
      edges.set(op, new Set())
    }
  for (const [op, deps] of edges) {
    if ('driver' in op) {
      const rotation = (id: string) => {
        const driver = drivers.get(id)
        const owner =
          writers.get(id)?.get('rotation') ?? (driver?.channels.has('rotation') ? driver : undefined)
        if (owner) deps.add(owner)
      }
      for (const m of tracks.get(op.driver.id)!)
        if (m.enabled && 'sourceId' in m) {
          rotation(m.sourceId)
          if (m.kind === 'gear' && m.carrierId) rotation(m.carrierId)
        }
      continue
    }
    const c = op.constraint
    const depend = (start: string, owns = false, pivotOnly = false) => {
      for (let n = nodes.get(start); n; n = n.parentId ? nodes.get(n.parentId) : undefined) {
        const driver = drivers.get(n.id)
        if (driver && (!pivotOnly || n.id !== start || driver.channels.has('position'))) deps.add(driver)
        for (const [channel, owner] of writers.get(n.id) ?? []) {
          // A joint's pivot is independent of its own rotation and scale.
          // The end effector can look at a workpiece after its arm solves.
          if (pivotOnly && n.id === start && channel !== 'position') continue
          if (owner !== op || !owns) deps.add(owner)
        }
      }
    }
    for (const a of controlPoints(c)) {
      if ('attachmentId' in a) depend(attachments.get(a.attachmentId)!.targetId)
      if ('nodeId' in a) depend(a.nodeId)
    }
    depend(c.targetId, c.kind !== 'cable')
    if (c.kind === 'ik2bone') depend(c.endId, true, true)
    if (c.kind === 'tether' && c.rodId) depend(c.rodId, true)
    if (c.kind === 'cable')
      for (const p of c.via)
        if ('center' in p && p.shaft) {
          depend(p.shaft.targetId, true)
          const parent = nodes.get(p.shaft.targetId)?.parentId
          if (parent) depend(parent)
        }
  }

  const ordered: Operation[] = []
  const pending = new Set<Operation>()
  const done = new Map<Operation, number>()
  function visit(op: Operation): number {
    const known = done.get(op)
    if (known) return known
    if (pending.has(op))
      invalid(
        `Constraint cycle through ${[...pending, op].map(label).join(' → ')}. Use an independent target or mounting frame.`,
      )
    if (pending.size >= 128) invalid('Constraint plus driver depth exceeds 128. Split the dependent chain.')
    pending.add(op)
    let depth = 1
    for (const dep of edges.get(op)!) depth = Math.max(depth, 1 + visit(dep))
    if (depth > 128) invalid('Constraint plus driver depth exceeds 128. Split the dependent chain.')
    pending.delete(op)
    done.set(op, depth)
    ordered.push(op)
    return depth
  }
  for (const op of edges.keys()) visit(op)
  return { attachments, operations: ordered, dependencies: edges }
}
