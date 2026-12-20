import type { Collider, EventQueue, RigidBody, World } from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import {
  ACOUSTIC_STRIDE,
  MAX_ACOUSTIC_FRAMES,
  MAX_ACOUSTIC_PAIRS,
  MAX_COLLIDERS,
  type AcousticRecording,
  type PhysicsBody,
} from './schema'

interface Shape {
  part: Part
  collider: Collider
  index: number
  order: number
  radius: number
}

class Part {
  readonly preLinear = new Vector3()
  readonly preAngular = new Vector3()
  readonly linear = new Vector3()
  readonly angular = new Vector3()
  readonly center = new Vector3()
  constructor(
    readonly spec: PhysicsBody,
    readonly body: RigidBody,
  ) {}
  beforeStep() {
    if (this.spec.type === 'dynamic') {
      this.body.linvel(this.preLinear)
      this.body.angvel(this.preAngular)
    }
  }
  afterStep() {
    if (this.spec.type === 'fixed') return
    this.body.worldCom(this.center)
    this.body.linvel(this.linear)
    this.body.angvel(this.angular)
    // Position-driven bodies get their prescribed velocity during step().
    // The velocity before step() would describe the previous target.
    if (this.spec.type === 'kinematic') {
      this.preLinear.copy(this.linear)
      this.preAngular.copy(this.angular)
    }
  }
}

interface Load {
  a: Shape
  b: Shape
  normal: Vector3
  force: number
  count: number
}

/** Reconstruct one representative contact patch. The manifold contains
 * impulses, even when CCD shortened a solver substep. A force event can
 * survive the manifold that created it, so also retain its direction/load. */
function patch(world: World, load: Load, hz: number) {
  const { a, b, normal } = load
  const point = new Vector3()
  let peak = -1,
    total = 0
  world.contactPair(a.collider, b.collider, (manifold, flipped) => {
    let impulse = 0
    for (let i = 0; i < manifold.numContacts(); i++) impulse += manifold.contactImpulse(i)
    total += impulse
    if (impulse <= peak || !manifold.numSolverContacts()) return
    point.setScalar(0)
    let count = 0
    for (let i = 0; i < manifold.numSolverContacts(); i++) {
      const p = manifold.solverContactPoint(i)
      if (p) {
        point.add(p)
        count++
      }
    }
    if (count) {
      peak = impulse
      point.divideScalar(count)
      normal.copy(manifold.normal()).multiplyScalar(flipped ? -1 : 1)
    }
  })
  if (peak < 0) {
    const near = a.collider.contactCollider(b.collider, 1e8)
    if (near) point.copy(near.point2)
    else point.copy(a.collider.translation())
  }
  normal.normalize()
  // Force events may include several CCD substeps. With no surviving
  // impulse, estimate the tick load from their mean normal force.
  const impulse = total > 0 && load.count === 1 ? total : load.force / (load.count * hz)
  return { point, impulse }
}

function arm(shape: Shape, point: Vector3, normal: Vector3, sign: number) {
  const offset = new Vector3()
  // The solver point may lag the centre on a rolling sphere. Its radial
  // lever arm is known exactly, including an off-centre compound child.
  if (shape.radius) {
    shape.collider.translation(offset)
    offset.addScaledVector(normal, sign * shape.radius)
  } else offset.copy(point)
  return offset.sub(shape.part.center)
}

function speeds({ a, b, normal }: Load, point: Vector3) {
  const ra = arm(a, point, normal, 1),
    rb = arm(b, point, normal, -1)
  const spinA = new Vector3().crossVectors(a.part.preAngular, ra)
  const spinB = new Vector3().crossVectors(b.part.preAngular, rb)
  const relative = new Vector3().subVectors(a.part.preLinear, b.part.preLinear)
  const approach = Math.max(0, relative.add(spinA).sub(spinB).dot(normal))
  // Sliding is relative surface velocity, including both rotations.
  // Rolling is tangential travel cancelled by rotation at the patch.
  relative.subVectors(a.part.linear, b.part.linear).projectOnPlane(normal)
  spinA.crossVectors(a.part.angular, ra).projectOnPlane(normal)
  spinB.crossVectors(b.part.angular, rb).projectOnPlane(normal)
  const travel = relative.length() + spinA.length() + spinB.length()
  const slip = relative.add(spinA).sub(spinB).length()
  return { approach, roll: Math.max(0, (travel - slip) / 2), slip }
}

// Reject solver jitter below one mm/s while retaining small sustained loads.
const speed = (value: number) => (value < 1 ? 0 : Math.round(value * 10))
// JSON has no negative zero. Preserve exact equality after reopening a bake.
const signed = (value: number) => Math.round(value) + 0

/** Independent of the bounded diagnostic episode log. Only loaded pairs
 * produce force events. Free flight naturally leaves gaps in this stream. */
export class AcousticRecorder {
  readonly recording: AcousticRecording = { version: 1, pairs: [], values: [], overflow: 0 }
  private readonly shapes = new Map<number, Shape>()
  private readonly moving: Part[] = []
  private readonly pairs = new Map<number, number>()
  private readonly loads = new Map<number, Load>()
  constructor(private readonly hz: number) {}
  add(spec: PhysicsBody, body: RigidBody, scale: number) {
    const part = new Part(spec, body)
    if (spec.type !== 'fixed') this.moving.push(part)
    for (const [index, shape] of spec.colliders.entries()) {
      const collider = body.collider(index)
      const radius = shape.kind === 'sphere' ? shape.radius * scale : 0
      this.shapes.set(collider.handle, { part, collider, index, radius, order: this.shapes.size })
    }
  }
  beforeStep() {
    for (const part of this.moving) part.beforeStep()
  }
  afterStep(queue: EventQueue, world: World, tick: number) {
    const { values, pairs } = this.recording
    queue.drainContactForceEvents((event) => {
      const first = this.shapes.get(event.collider1())!,
        second = this.shapes.get(event.collider2())!
      const swap =
        first.part.spec.type !== 'dynamic' ||
        (second.part.spec.type === 'dynamic' && second.order < first.order)
      const a = swap ? second : first,
        b = swap ? first : second
      const key = a.order * MAX_COLLIDERS + b.order
      const force = event.totalForceMagnitude()
      const current = this.loads.get(key)
      if (current) {
        current.force += force
        current.count++
      } else {
        const normal = new Vector3().copy(event.maxForceDirection()).multiplyScalar(swap ? -1 : 1)
        this.loads.set(key, { a, b, normal, force, count: 1 })
      }
    })
    if (!this.loads.size) return
    for (const part of this.moving) part.afterStep()
    for (const [key, load] of this.loads) {
      let pair = this.pairs.get(key)
      if (
        values.length >= MAX_ACOUSTIC_FRAMES * ACOUSTIC_STRIDE ||
        (pair === undefined && pairs.length >= MAX_ACOUSTIC_PAIRS)
      ) {
        this.recording.overflow++
        continue
      }
      const { point, impulse } = patch(world, load, this.hz)
      const { a, b, normal } = load
      const pressure = Math.round(impulse * 1e5)
      if (!pressure || !normal.lengthSq()) continue
      const { approach, roll, slip } = speeds(load, point)
      if (pair === undefined) {
        pair = pairs.length
        this.pairs.set(key, pair)
        pairs.push({
          a: a.part.spec.targetId,
          b: b.part.spec.targetId,
          colliderA: a.index,
          colliderB: b.index,
        })
      }
      values.push(
        tick,
        pair,
        signed(point.x * 100),
        signed(point.y * 100),
        signed(point.z * 100),
        signed(normal.x * 1e4),
        signed(normal.y * 1e4),
        signed(normal.z * 1e4),
        speed(approach),
        pressure,
        speed(roll),
        speed(slip),
      )
    }
    this.loads.clear()
  }
}
