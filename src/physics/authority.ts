import { Euler, Quaternion } from 'three'
import { invalid } from '../core/errors'
import type { Motion, SceneDocument } from '../core/schema'
import { MAX_BODIES, MAX_COLLIDERS, MAX_JOINTS, MAX_POSES, MAX_STEPS, type PhysicsBody } from './schema'

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Rebuild the dependency set from the previous snapshot. A newly connected
 * parent or motion counts as a change at the attachment point itself. */
export function physicsChanged(previous: SceneDocument, next: SceneDocument) {
  const a = previous.physics,
    b = next.physics
  if (previous.id !== next.id) return true
  if (!a || !b) return a !== b
  if (previous.timeline.duration !== next.timeline.duration) return true
  if (
    a !== b &&
    (a.enabled !== b.enabled ||
      a.hz !== b.hz ||
      !same(a.gravity, b.gravity) ||
      !same(a.bodies, b.bodies) ||
      !same(a.joints, b.joints))
  )
    return true
  if (previous.nodes === next.nodes && previous.motions === next.motions) return false

  const before = new Map(previous.nodes.map((n) => [n.id, n]))
  const after = new Map(next.nodes.map((n) => [n.id, n]))
  const bodies = new Set(a.bodies.map((body) => body.targetId))
  const affected = physicsDependencies(previous, before)
  for (const id of affected) {
    const old = before.get(id),
      node = after.get(id)
    if (!old || !node) return true
    if (
      old !== node &&
      (old.parentId !== node.parentId ||
        !same(old.position, node.position) ||
        !same(old.rotation, node.rotation) ||
        !same(old.pivot, node.pivot) ||
        !same(old.scale, node.scale))
    )
      return true
    if (bodies.has(id)) {
      if (old.sourceId !== node.sourceId || !same(old.geometry, node.geometry)) return true
      if (old.sourceId && !same(before.get(old.sourceId)?.geometry, after.get(old.sourceId)?.geometry))
        return true
    }
  }
  const relevant = (m: Motion) => m.enabled && affected.has(m.targetId)
  return (
    previous.motions !== next.motions &&
    !same(previous.motions.filter(relevant), next.motions.filter(relevant))
  )
}

function activeMotions(doc: SceneDocument) {
  const map = new Map<string, Motion[]>()
  for (const m of doc.motions)
    if (m.enabled) {
      const list = map.get(m.targetId) ?? []
      list.push(m)
      map.set(m.targetId, list)
    }
  return map
}

/** A recording is invalidated by the same graph that drives the solver.
 * Iterating the growing set includes nested parents and linked drivers. */
export function physicsDependencies(doc: SceneDocument, nodes = new Map(doc.nodes.map((n) => [n.id, n]))) {
  const relevant = new Set(doc.physics?.bodies.map((b) => b.targetId))
  const byTarget = activeMotions(doc)
  for (const id of relevant) {
    const parent = nodes.get(id)?.parentId
    if (parent) relevant.add(parent)
    for (const track of byTarget.get(id) ?? []) {
      if ('sourceId' in track) relevant.add(track.sourceId)
      if (track.kind === 'gear' && track.carrierId) relevant.add(track.carrierId)
    }
  }
  return relevant
}

/** Called after core has verified hierarchy, reference integrity and cycles.
 * Simulation requests repeat these checks before allocating a world. */
export function validatePhysics(doc: SceneDocument) {
  const world = doc.physics
  if (!world) return
  if (world.bodies.length > MAX_BODIES || world.joints.length > MAX_JOINTS)
    invalid(`Limit physics worlds to ${MAX_BODIES} bodies and ${MAX_JOINTS} joints.`)
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  const bodies = new Map(world.bodies.map((body) => [body.targetId, body]))
  if (bodies.size !== world.bodies.length) invalid('Define only one physics body per node.')
  const active = activeMotions(doc)
  let colliders = 0
  for (const b of world.bodies) {
    const target = nodes.get(b.targetId)
    if (!target) invalid(`Physics body refers to missing node "${b.targetId}".`)
    const meshes = b.colliders.filter((c) => c.kind === 'mesh').length
    if (meshes && (b.type !== 'fixed' || meshes > 1 || !(target.geometry || target.sourceId)))
      invalid(
        `Mesh collision on "${b.targetId}" requires a fixed solid and a single mesh. Use primitive proxies for moving parts.`,
      )
    colliders += b.colliders.length
    if (
      b.type !== 'dynamic' &&
      [...b.linearVelocity, ...b.angularVelocity, ...b.impulse].some((v) => v !== 0)
    )
      invalid(`Velocities and impulses require a dynamic body. Clear them on "${b.targetId}".`)
    for (let i = 0; i < 3; i++)
      if (Math.abs(b.linearVelocity[i] + b.impulse[i] / b.mass) > 100_000)
        invalid(
          `Initial speed exceeds 100,000 mm/s on "${b.targetId}". Reduce its impulse or increase its mass.`,
        )
    if (!world.enabled) continue
    let node: typeof target | undefined = target
    let depth = 0,
      scale = 1
    while (node) {
      if (++depth > 64) invalid('Invalid physics hierarchy.')
      if (node !== target && bodies.get(node.id)?.type === 'dynamic')
        invalid(`"${b.targetId}" descends from a dynamic body. Use a compound collider on the moving parent.`)
      const tracks = active.get(node.id)
      if (tracks?.length && b.type !== 'kinematic')
        invalid(
          `Motion on "${node.id}" would move ${b.type} body "${b.targetId}". Use kinematic or disable the motion.`,
        )
      if (tracks?.some((m) => m.kind === 'keys' && m.property === 'scale'))
        invalid(`Body "${b.targetId}" needs a constant scale. Disable the scale animation on "${node.id}".`)
      const [x, y, z] = node.scale
      if (x !== y || x !== z)
        invalid(
          `Body "${b.targetId}" needs uniform scale on "${node.id}". Set dimensions in its geometry and collider.`,
        )
      scale *= x
      node = node.parentId ? nodes.get(node.parentId) : undefined
    }
    if (scale < 0.0001 || scale > 10_000)
      invalid(`Unsupported cumulative scale on physics body "${b.targetId}".`)
  }
  if (colliders > MAX_COLLIDERS) invalid(`Use at most ${MAX_COLLIDERS} colliders per world.`)
  for (const m of doc.motions)
    if (world.enabled && m.enabled && 'sourceId' in m) {
      if (
        bodies.get(m.sourceId)?.type === 'dynamic' ||
        (m.kind === 'gear' && m.carrierId && bodies.get(m.carrierId)?.type === 'dynamic')
      )
        invalid(
          `Motion "${m.id}" needs an authored driver. Use a joint or a kinematic driver instead of a dynamic body.`,
        )
    }
  const ids = new Set<string>()
  for (const j of world.joints) {
    if (ids.has(j.id)) invalid(`Duplicate joint "${j.id}".`)
    ids.add(j.id)
    const a = bodies.get(j.a),
      b = bodies.get(j.b)
    if (!a || !b || a === b) invalid(`Joint "${j.id}" needs two distinct existing bodies.`)
    if (a.type !== 'dynamic' && b.type !== 'dynamic') invalid(`Joint "${j.id}" needs a dynamic body.`)
    if (Math.hypot(...j.axis) < 1e-8) invalid(`Joint "${j.id}" requires a nonzero axis.`)
    if (
      j.limits &&
      (j.limits[0] >= j.limits[1] || (j.kind === 'hinge' && (j.limits[0] < -180 || j.limits[1] > 180)))
    )
      invalid(`Order limits on "${j.id}" from low to high. Hinge limits must be between −180° and 180°.`)
  }
  if (world.bake)
    validateRecording(
      doc,
      world.bodies.filter((b) => b.type === 'dynamic'),
    )
}

const validatedValues = new WeakSet<number[]>()
function validateRecording(doc: SceneDocument, dynamic: PhysicsBody[]) {
  const world = doc.physics!,
    bake = world.bake!
  const targets = new Set(dynamic.map((b) => b.targetId))
  if (bake.hz !== world.hz || bake.steps > Math.ceil(doc.timeline.duration * world.hz))
    invalid('Recording rate or duration does not match the physics world.')
  if (bake.tracks.length !== dynamic.length || (bake.steps + 1) * dynamic.length > MAX_POSES)
    invalid('A physics recording must cover each dynamic body within the recording budget.')
  for (const { targetId, values } of bake.tracks) {
    if (!targets.delete(targetId) || values.length !== 7 * (bake.steps + 1))
      invalid(`Unexpected or incomplete physics track "${targetId}".`)
    if (!validatedValues.has(values)) {
      for (let i = 3; i < values.length; i += 7) {
        if (Math.abs(Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]) - 1) > 0.0001)
          invalid(`Invalid orientation in the recording for "${targetId}".`)
      }
      if (Object.isFrozen(values)) validatedValues.add(values)
    }
    const original = doc.nodes.find((n) => n.id === targetId)!
    const [x, y, z] = original.rotation.map((v) => (v * Math.PI) / 180)
    const rotation = new Quaternion().setFromEuler(new Euler(x, y, z, 'XYZ'))
    if (
      original.position.some((v, i) => Math.abs(values[i] - v) > 0.0001) ||
      rotation.angleTo(new Quaternion().fromArray(values, 3).normalize()) > 0.0001
    )
      invalid(`Recording for "${targetId}" must start at the authored pose.`)
  }
}

export function simulationSteps(doc: SceneDocument, requested?: number) {
  const world = doc.physics
  if (!world?.enabled) invalid('Enable the physics world before running a simulation.')
  const dynamic = world.bodies.filter((b) => b.type === 'dynamic').length
  if (!dynamic) invalid('Add a dynamic body before running a simulation.')
  const duration = Math.ceil(doc.timeline.duration * world.hz)
  const steps = requested ?? duration
  const max = Math.min(duration, MAX_STEPS, Math.floor(MAX_POSES / dynamic) - 1)
  if (!Number.isSafeInteger(steps) || steps < 1 || steps > max)
    invalid(`Request 1–${max} fixed steps at ${world.hz} Hz, or reduce duration, rate or dynamic body count.`)
  return steps
}
