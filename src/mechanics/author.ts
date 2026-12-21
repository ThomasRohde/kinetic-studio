import { invalid, SceneError } from '../core/errors'
import { reflect } from '../core/handedness'
import { MAX_NODES, type Axis, type SceneDocument, type SceneNode, type Vec3 } from '../core/schema'
import {
  MAX_CABLE_LINKS,
  type Anchor,
  type Attachment,
  type Cable,
  type Constraint,
  type MechanicalCommand,
} from './schema'

/** The number of independent cylindrical links must be invariant under
 * seeking. Straight tangent spans need just one, each curved section gets
 * its own fixed resolution. Joint caps fill the outside of every bend. */
export function linkCount(c: Cable) {
  const wheels = c.via.filter((v) => 'center' in v).length
  const count = (c.via.length + 1) * (c.sag || c.slack || c.smooth ? c.segments : 1) + wheels * c.segments
  if (count > MAX_CABLE_LINKS)
    invalid(
      `Cable "${c.id}" needs ${count} links. Use fewer guides or reduce segments to fit ${MAX_CABLE_LINKS}.`,
    )
  return count
}

export function linkId(c: Cable, index: number, joint = false) {
  return c.targetId + (joint ? '.joint' : '.link') + String(index).padStart(3, '0')
}

export function cableLinks(c: Cable) {
  const count = linkCount(c)
  const ids = Array.from({ length: count }, (_, i) => linkId(c, i))
  for (let i = 0; i + 1 < count; i++) ids.push(linkId(c, i, true))
  return ids
}

/** Authored cable geometry is deliberately ordinary. The Sculta worker,
 * picking, silhouette, ground, interference and GLB all see the same closed
 * solids. Reusing an existing span on a routing edit preserves selections,
 * visibility and local finishes, and skips recompilation of unchanged solids. */
function addCable(c: Cable, nodes: Map<string, SceneNode>, prior?: Cable) {
  const count = linkCount(c)
  const links = cableLinks(c)
  let newNodes = 0
  for (const id of links) if (!nodes.has(id)) newNodes++
  if (nodes.size + newNodes > MAX_NODES)
    invalid(
      `Cable "${c.id}" would exceed ${MAX_NODES} project nodes. Reduce segments or remove another route first.`,
    )
  for (const [i, id] of links.entries()) {
    if (id.length > 96) invalid(`Use a shorter route group ID for "${c.id}" to leave room for link IDs.`)
    const previous = nodes.get(id)
    if (previous && !prior)
      throw new SceneError('conflict', `"${id}" is already in use. Choose another cable group.`)
    if (
      previous &&
      prior &&
      c.radius === prior.radius &&
      c.enabled === prior.enabled &&
      c.materialId === prior.materialId
    )
      continue
    const joint = i >= count
    nodes.set(id, {
      id,
      name: previous?.name ?? (joint ? 'Bend ' : 'Span ') + (joint ? i - count + 1 : i + 1),
      parentId: c.targetId,
      position: [0, 0, 0],
      pivot: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: previous && prior?.enabled === c.enabled ? previous.visible : c.enabled,
      geometry: joint
        ? { kind: 'sphere', radius: c.radius, segments: 12 }
        : { kind: 'cylinder', radius: c.radius, height: 2 * c.radius, segments: 16 },
      ...(previous && prior?.materialId === c.materialId && !previous.inheritMaterial
        ? { material: previous.material, ...(previous.materialId && { materialId: previous.materialId }) }
        : c.materialId
          ? { material: null, materialId: c.materialId }
          : { material: { color: '#25313a', metalness: 0.22, roughness: 0.58 } }),
    })
  }
}

/** Validate generated ownership on full documents. Slim physics snapshots
 * intentionally leave out solid recipes, so this is separate from plan(). */
export function checkMechanicalShapes(doc: SceneDocument, nodes: Map<string, SceneNode>) {
  if (!doc.constraints?.length) return
  const finishes = new Set(doc.materials?.map((m) => m.shared))
  for (const c of doc.constraints ?? []) {
    if (c.kind !== 'cable') continue
    if (c.materialId && !finishes.has(c.materialId))
      invalid(
        `Cable "${c.id}" needs material "${c.materialId}". Reassign the route before removing that finish.`,
      )
    const group = nodes.get(c.targetId)
    if (!group || group.geometry || group.sourceId)
      invalid(`Cable "${c.id}" needs a group target. Put shapes and fittings under that group.`)
    const count = linkCount(c)
    for (const [i, id] of cableLinks(c).entries()) {
      const n = nodes.get(id)
      const g = n?.sourceId ? nodes.get(n.sourceId)?.geometry : n?.geometry
      if (
        !n ||
        n.parentId !== c.targetId ||
        !g ||
        g.kind !== (i < count ? 'cylinder' : 'sphere') ||
        !('radius' in g) ||
        g.radius !== c.radius ||
        (g.kind === 'cylinder' && g.height !== c.radius * 2) ||
        ('operations' in g && g.operations?.length) ||
        n.pivot.some(Boolean) ||
        n.rotation.some(Boolean) ||
        n.position.some(Boolean) ||
        n.scale.some((x) => x !== 1) ||
        (!c.enabled && n.visible)
      )
        invalid(
          `Cable "${c.id}" owns "${id}". Edit the cable radius and route instead of its individual links.`,
        )
    }
  }
}

/** Global visibility commands cannot turn disabled, unsolved geometry
 * into a stack of visible solids at the origin. Remove those temporary
 * visibility overrides before the assembly expansion or a disabled copy
 * could become permanently hidden when the master re-enables it. */
export function maskDisabledCables(doc: SceneDocument, nodes: Map<string, SceneNode>) {
  const hidden = new Set<string>()
  for (const c of doc.constraints ?? [])
    if (c.kind === 'cable' && !c.enabled) {
      for (const id of cableLinks(c)) {
        hidden.add(id)
        const n = nodes.get(id)
        if (n?.visible) nodes.set(id, { ...n, visible: false })
      }
    }
  if (!hidden.size || !doc.occurrences?.length) return
  const prefix = new Set(doc.occurrences.map((o) => o.id))
  const dormant = (id: string): boolean => {
    while (!hidden.has(id)) {
      const separator = id.indexOf(':')
      if (separator < 0 || !prefix.has(id.slice(0, separator))) return false
      id = id.slice(separator + 1)
    }
    return true
  }
  doc.occurrences = doc.occurrences.map((o) => {
    const keys = Object.keys(o.visibility ?? {}).filter(dormant)
    if (!keys.length) return o
    const visibility = { ...o.visibility }
    for (const key of keys) delete visibility[key]
    return { ...o, visibility }
  })
}

function replace<T extends { id: string }>(list: T[] | undefined, row: T) {
  if (!list?.some((x) => x.id === row.id)) return [...(list ?? []), row]
  return list.map((x) => (x.id === row.id ? row : x))
}

export function editMechanics(doc: SceneDocument, cmd: MechanicalCommand, nodes: Map<string, SceneNode>) {
  const removed = new Set<string>()
  switch (cmd.op) {
    case 'attachment':
      doc.attachments = replace(doc.attachments, cmd.attachment)
      break
    case 'removeAttachment':
      if (!doc.attachments?.some((a) => a.id === cmd.id))
        throw new SceneError('not_found', `No attachment "${cmd.id}". Refresh mechanics before editing.`)
      doc.attachments = doc.attachments.filter((a) => a.id !== cmd.id)
      break
    case 'constraint':
    case 'removeConstraint': {
      const id = cmd.op === 'constraint' ? cmd.constraint.id : cmd.id
      const old = doc.constraints?.find((c) => c.id === id)
      const incoming = cmd.op === 'constraint' && cmd.constraint.kind === 'cable' ? cmd.constraint : undefined
      const retain = incoming && old?.kind === 'cable' && old.targetId === incoming.targetId ? old : undefined
      const existing = new Set(retain && cableLinks(retain))
      const wanted = new Set(incoming && cableLinks(incoming))
      for (const link of wanted)
        if (!existing.has(link) && nodes.has(link))
          throw new SceneError('conflict', `"${link}" is already in use. Choose another cable group.`)
      if (old?.kind === 'cable') {
        for (const link of cableLinks(old)) {
          if (nodes.has(link) && nodes.get(link)?.parentId !== old.targetId)
            invalid(`Cable link "${link}" was reparented. Restore its route group first.`)
          if (!wanted.has(link)) {
            nodes.delete(link)
            removed.add(link)
          }
        }
      }
      if (cmd.op === 'constraint') {
        if (cmd.constraint.kind === 'cable') addCable(cmd.constraint, nodes, retain)
        doc.constraints = replace(doc.constraints, cmd.constraint)
      } else {
        if (!old)
          throw new SceneError('not_found', `No constraint "${id}". Refresh mechanics before editing.`)
        doc.constraints = doc.constraints!.filter((c) => c.id !== id)
      }
      break
    }
  }
  for (const id of removed) if (nodes.has(id)) removed.delete(id)
  return removed
}

export function controlPoints(c: Constraint): Anchor[] {
  switch (c.kind) {
    case 'aim':
      return [c.aimAt]
    case 'ik2bone':
      return c.pole ? [c.goal, c.pole] : [c.goal]
    case 'tether':
      return [c.from, c.to]
    case 'cable':
      return [c.from, ...c.via.map((v) => ('center' in v ? v.center : v)), c.to]
  }
}

export function constraintReferences(c: Constraint) {
  const nodes = new Set<string>()
  const attachments = new Set<string>()
  if (c.targetId !== '$camera') nodes.add(c.targetId)
  if (c.kind === 'ik2bone') {
    nodes.add(c.jointId)
    nodes.add(c.endId)
  }
  if (c.kind === 'tether' && c.rodId) nodes.add(c.rodId)
  if (c.kind === 'cable' && c.winch) nodes.add(c.winch.targetId)
  if (c.kind === 'cable') for (const p of c.via) if ('center' in p && p.shaft) nodes.add(p.shaft.targetId)
  for (const a of controlPoints(c)) {
    if ('attachmentId' in a) attachments.add(a.attachmentId)
    if ('nodeId' in a) nodes.add(a.nodeId)
  }
  return { nodes: [...nodes], attachments: [...attachments] }
}

type MapId = (id: string) => string
const axisIndex = { x: 0, y: 1, z: 2 }

export function remapAttachment(
  a: Attachment,
  nodeId: MapId,
  attachmentId: MapId,
  mirror?: Axis,
): Attachment {
  return {
    ...a,
    id: attachmentId(a.id),
    targetId: nodeId(a.targetId),
    position: reflect(a.position, mirror),
    rotation: reflect(a.rotation, mirror, true),
    axis: reflect(a.axis, mirror),
  }
}

export function remapConstraint(
  c: Constraint,
  nodeId: MapId,
  attachmentId: MapId,
  constraintId: MapId,
  mirror?: Axis,
): Constraint {
  const base = { id: constraintId(c.id), targetId: c.targetId === '$camera' ? '$camera' : nodeId(c.targetId) }
  const local = (v: Vec3) => reflect(v, mirror)
  // Coordinates on an external moving target use that target's original
  // frame. Reflect the point, axis and winding only for a copied frame.
  const copied = (p: Anchor) =>
    !Array.isArray(p) &&
    ('local' in p ||
      ('attachmentId' in p ? attachmentId(p.attachmentId) !== p.attachmentId : nodeId(p.nodeId) !== p.nodeId))
  const anchor = (p: Anchor): Anchor => {
    if (Array.isArray(p) || !copied(p)) return p
    if ('attachmentId' in p) return { attachmentId: attachmentId(p.attachmentId) }
    if ('local' in p) return { local: local(p.local) }
    return { nodeId: nodeId(p.nodeId), ...(p.point && { point: local(p.point) }) }
  }
  switch (c.kind) {
    case 'aim':
      return {
        ...c,
        ...base,
        aimAt: anchor(c.aimAt),
        forward: local(c.forward),
        localUp: local(c.localUp),
        up: c.upFrame === 'parent' || (c.upFrame === 'target' && copied(c.aimAt)) ? local(c.up) : c.up,
        offset: reflect(c.offset, mirror, true),
      }
    case 'ik2bone':
      return {
        ...c,
        ...base,
        jointId: nodeId(c.jointId),
        endId: nodeId(c.endId),
        goal: anchor(c.goal),
        ...(c.pole && { pole: anchor(c.pole) }),
      }
    case 'tether':
      return {
        ...c,
        ...base,
        from: anchor(c.from),
        to: anchor(c.to),
        forward: local(c.forward),
        ...(c.rodForward && { rodForward: local(c.rodForward) }),
        ...(c.rodId && { rodId: nodeId(c.rodId) }),
      }
    case 'cable': {
      const w = c.winch
      const reverse = !!w && !!mirror && mirror !== w.axis
      return {
        ...c,
        ...base,
        from: anchor(c.from),
        to: anchor(c.to),
        via: c.via.map((p) => {
          if (!('center' in p)) return anchor(p)
          const s = p.shaft
          const reverse = !!s && !!mirror && s.axis !== mirror
          const shaft = s && {
            ...s,
            targetId: nodeId(s.targetId),
            phase: reverse && s.phase ? -s.phase : s.phase,
            referenceAngle: reverse
              ? (((axisIndex[s.axis] + 1) % 3 === axisIndex[mirror!] ? 180 : 0) - s.referenceAngle) % 360 || 0
              : s.referenceAngle,
          }
          if (!mirror || !copied(p.center)) return { ...p, center: anchor(p.center), ...(shaft && { shaft }) }
          const axis = p.axis ?? ('attachmentId' in p.center ? undefined : ([0, 0, 1] as Vec3))
          return {
            ...p,
            center: anchor(p.center),
            wrap: p.wrap === 'cw' ? 'ccw' : 'cw',
            ...(axis && { axis: local(axis) }),
            ...(shaft && { shaft }),
          }
        }),
        ...(w && {
          winch: {
            ...w,
            targetId: nodeId(w.targetId),
            direction: reverse ? (w.direction === -1 ? 1 : -1) : w.direction,
            phase: reverse && w.phase ? -w.phase : w.phase,
          },
        }),
      }
    }
  }
}
