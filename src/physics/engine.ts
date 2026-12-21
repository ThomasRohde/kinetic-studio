import type RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { evaluate, worldMatrices } from '../core/motion'
import { requireMechanicalPose } from '../mechanics/solve'
import { ContactLog } from './contacts'
import { AcousticRecorder } from './acoustic-recorder'
import { bodyState, rad, recorder, rotation } from './record'
import type { CollisionMesh, SimulationRequest, SimulationResult } from './protocol'
import { MAX_CONTACTS, MAX_RUN_MS, type Collider, type PhysicsBody } from './schema'

type Rapier = typeof RAPIER
let initialized: Promise<Rapier> | undefined
function load() {
  return (initialized ??= import('@dimforge/rapier3d-compat').then(async ({ default: R }) => {
    await R.init()
    return R
  }))
}

function volume(shape: Collider) {
  switch (shape.kind) {
    case 'sphere':
      return (4 * Math.PI * shape.radius ** 3) / 3
    case 'box':
      return shape.size[0] * shape.size[1] * shape.size[2]
    case 'cylinder':
      return Math.PI * shape.radius ** 2 * shape.height
    case 'mesh':
      return 0
  }
}

function collider(R: Rapier, c: Collider, scale: number, mesh?: CollisionMesh) {
  if (c.kind === 'mesh') {
    if (!mesh) throw Error('Static collider needs the model’s triangles.')
    const vertices = scale === 1 ? mesh.vertices : mesh.vertices.map((x) => x * scale)
    return R.ColliderDesc.trimesh(
      vertices,
      mesh.indices,
      R.TriMeshFlags.FIX_INTERNAL_EDGES | R.TriMeshFlags.DELETE_DEGENERATE_TRIANGLES,
    )
  }
  const q = rotation(c.rotation)
  let shape: RAPIER.ColliderDesc
  if (c.kind === 'box') {
    const [x, y, z] = c.size.map((n) => (n * scale) / 2)
    shape = R.ColliderDesc.cuboid(x, y, z)
  } else if (c.kind === 'sphere') {
    shape = R.ColliderDesc.ball(c.radius * scale)
  } else {
    // Rapier's cylinder axis is Y. The authored cylinder and its wireframe
    // extend along local Z before any user rotation is applied.
    q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2))
    shape = R.ColliderDesc.cylinder((c.height * scale) / 2, c.radius * scale)
  }
  const [x, y, z] = c.offset.map((n) => n * scale)
  return shape.setTranslation(x, y, z).setRotation(q)
}

function addBody(
  R: Rapier,
  world: RAPIER.World,
  log: ContactLog,
  spec: PhysicsBody,
  matrix: Matrix4,
  mesh?: CollisionMesh,
) {
  const origin = new Vector3(),
    q = new Quaternion(),
    size = new Vector3()
  matrix.decompose(origin, q, size)
  const scale = size.x
  const dynamic = spec.type === 'dynamic'
  const desc = dynamic
    ? R.RigidBodyDesc.dynamic()
    : spec.type === 'fixed'
      ? R.RigidBodyDesc.fixed()
      : R.RigidBodyDesc.kinematicPositionBased()
  desc.setTranslation(origin.x, origin.y, origin.z).setRotation(q)
  if (dynamic) {
    desc
      .setLinvel(...spec.linearVelocity)
      .setAngvel(new Vector3(...spec.angularVelocity).multiplyScalar(rad))
      .setLinearDamping(spec.linearDamping)
      .setAngularDamping(spec.angularDamping)
      .setCcdEnabled(spec.ccd)
      // Avoid sleeping while rolling slowly down shallow desktop-scale slopes.
      .setCanSleep(false)
  }
  const body = world.createRigidBody(desc)
  const total = spec.colliders.reduce((sum, c) => sum + volume(c), 0)
  for (const [i, c] of spec.colliders.entries()) {
    const d = collider(R, c, scale, mesh).setFriction(spec.friction).setRestitution(spec.restitution)
    if (dynamic)
      d.setMass((spec.mass * volume(c)) / total)
        .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(0)
    log.add(world.createCollider(d, body), spec.targetId, i)
  }
  if (dynamic && spec.impulse.some((v) => v !== 0)) {
    body.recomputeMassPropertiesFromColliders()
    body.applyImpulse(new Vector3(...spec.impulse), true)
  }
  return { body, scale }
}

function setup(R: Rapier, world: RAPIER.World, request: SimulationRequest, log: ContactLog) {
  const { doc, steps, meshes } = request
  const { bodies, joints, hz } = doc.physics!
  const first = evaluate(doc, 0)
  requireMechanicalPose(first, 0)
  const initial = worldMatrices(doc, first)
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const objects = new Map<string, ReturnType<typeof addBody>>()
  const kinematic = new Map<string, RAPIER.RigidBody>()
  const recordings: ReturnType<typeof recorder>[] = []
  const audio = new AcousticRecorder(hz)
  for (const spec of bodies) {
    const id = spec.targetId
    const entry = addBody(R, world, log, spec, initial.get(id)!, meshes.get(id))
    objects.set(id, entry)
    audio.add(spec, entry.body, entry.scale)
    if (spec.type === 'kinematic') kinematic.set(id, entry.body)
    if (spec.type === 'dynamic') {
      const node = nodes.get(id)!
      const parent = node.parentId ? initial.get(node.parentId)! : new Matrix4()
      recordings.push(recorder(node, parent, entry.body, steps, hz))
    }
  }
  for (const j of joints) {
    const a = objects.get(j.a)!,
      b = objects.get(j.b)!
    const anchorA = new Vector3(...j.anchorA).multiplyScalar(a.scale)
    const anchorB = new Vector3(...j.anchorB).multiplyScalar(b.scale)
    const axis = new Vector3(...j.axis).normalize()
    const desc =
      j.kind === 'hinge'
        ? R.JointData.revolute(anchorA, anchorB, axis)
        : R.JointData.prismatic(anchorA, anchorB, axis)
    const joint = world.createImpulseJoint(desc, a.body, b.body, true) as RAPIER.UnitImpulseJoint
    joint.setContactsEnabled(false)
    if (j.limits) {
      const factor = j.kind === 'hinge' ? rad : 1
      joint.setLimits(j.limits[0] * factor, j.limits[1] * factor)
    }
  }
  return { objects, recordings, kinematic, audio }
}

/** Rebuild from authored time zero on every run. Display refresh and the
 * current playhead are deliberately absent from the integration loop. */
export async function simulate(
  request: SimulationRequest,
  progress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<SimulationResult> {
  const started = performance.now()
  signal?.throwIfAborted()
  progress?.(0)
  const R = await load()
  signal?.throwIfAborted()
  const { doc, steps } = request
  // Structured clone removes object freezing. Restore the evaluator's
  // dependency-plan cache only on these private worker-owned arrays.
  Object.freeze(doc.nodes)
  Object.freeze(doc.motions)
  const { gravity, hz } = doc.physics!
  const world = new R.World(new Vector3(...gravity))
  const queue = new R.EventQueue(true)
  try {
    // Positions, velocities, gravity and impulses all stay in mm-based units.
    // Tune the solver's internal thresholds for ~10 mm objects. Human-scale
    // thresholds can retain a gate contact even after the gate has risen.
    world.lengthUnit = 10
    world.timestep = 1 / hz
    world.numSolverIterations = 8
    world.maxCcdSubsteps = 4
    world.integrationParameters.normalizedAllowedLinearError = 0.0025
    world.integrationParameters.normalizedPredictionDistance = 0.05
    const log = new ContactLog(steps / hz)
    const { objects, recordings, kinematic, audio } = setup(R, world, request, log)
    const p = new Vector3(),
      q = new Quaternion(),
      size = new Vector3()
    let lastYield = performance.now(),
      lastProgress = started
    for (let i = 1; i <= steps; i++) {
      signal?.throwIfAborted()
      const time = i / hz
      if (kinematic.size) {
        const frame = evaluate(doc, time)
        requireMechanicalPose(frame, time)
        const matrices = worldMatrices(doc, frame)
        for (const [id, body] of kinematic) {
          matrices.get(id)!.decompose(p, q, size)
          body.setNextKinematicTranslation(p)
          body.setNextKinematicRotation(q)
        }
      }
      audio.beforeStep()
      world.step(queue)
      log.drain(queue, world, time)
      audio.afterStep(queue, world, i)
      for (const entry of recordings) entry.record(i)
      const now = performance.now()
      if (now - lastProgress >= 50 || i === steps) {
        progress?.(i / steps)
        lastProgress = now
      }
      if (now - started > MAX_RUN_MS)
        throw Error('Simulation took over 30 seconds. Reduce colliders or steps.')
      if (signal && now - lastYield > 16) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        lastYield = performance.now()
      }
    }
    signal?.throwIfAborted()
    const warnings: string[] = []
    const truncated = log.count > MAX_CONTACTS
    if (truncated) warnings.push(`Showing the first ${MAX_CONTACTS} contacts out of ${log.count}.`)
    if (audio.recording.overflow)
      warnings.push(
        `Acoustic recording omitted ${audio.recording.overflow} contact frames. Shorten the run or simplify collision shapes.`,
      )
    const fast = recordings.filter((r) => r.fastRotation)
    if (fast.length) {
      const ids = fast
        .slice(0, 3)
        .map((r) => r.track.targetId)
        .join(', ')
      const tip = hz < 240 ? 'Increase the simulation rate or reduce spin.' : 'Reduce spin.'
      warnings.push(
        `Rotation on ${ids}${fast.length > 3 ? ' and others' : ''} reached 180° per tick. Playback may reverse direction. ${tip}`,
      )
    }
    const states = Array.from(objects, ([id, entry]) => bodyState(id, entry.body))
    return {
      bake: { hz, steps, tracks: recordings.map((r) => r.track), acoustic: audio.recording },
      ms: performance.now() - started,
      contacts: log.contacts,
      contactCount: log.count,
      truncated,
      states,
      warnings,
    }
  } finally {
    queue.free()
    world.free()
  }
}
