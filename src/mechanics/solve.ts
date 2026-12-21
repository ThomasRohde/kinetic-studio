import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Camera, SceneNode, Transform, Vec3 } from '../core/schema'
import { invalid } from '../core/errors'
import { linkCount, linkId } from './author'
import type { MechanicalPlan } from './graph'
import { routeCable, RoutingError, type PulleyContact, type Station } from './route'
import type { Aim, Anchor, Attachment, Cable, Constraint, IK, Pulley, Tether } from './schema'

const deg = Math.PI / 180
const epsilon = 1e-9
const xyz = { x: 0, y: 1, z: 2 }
const basisX = new Vector3(1, 0, 0)
const basisZ = new Vector3(0, 0, 1)

export interface Reading {
  id: string
  targetId: string
  kind: Constraint['kind']
  status: 'ok' | 'warning' | 'error'
  messages: string[]
  target?: Vec3
  achieved?: Vec3
  residual?: number
  angleError?: number
  reachable?: boolean
  flexion?: number
  stretch?: number
  length?: number
  stroke?: number
  extension?: number
  minBend?: number
  sampledLength?: number
  segments?: number
  contacts?: PulleyContact[]
  wound?: number
  drumAngle?: number
}

function warn(info: Reading, message: string) {
  if (info.status !== 'error') info.status = 'warning'
  info.messages.push(message)
}

function quat([x, y, z]: Vec3) {
  return new Quaternion().setFromEuler(new Euler(x * deg, y * deg, z * deg, 'XYZ'))
}

// Keep tiny off-axis rotations near the XYZ gimbal. Using asin with an
// early singularity cutoff costs millimeters on long industrial booms.
function xyzDegrees(q: Quaternion): Vec3 {
  const m = new Matrix4().makeRotationFromQuaternion(q).elements
  const cos = Math.hypot(m[0], m[4])
  const x = cos > 1e-10 ? Math.atan2(-m[9], m[10]) : Math.atan2(m[6], m[5])
  return [x / deg, Math.atan2(m[8], cos) / deg, cos > 1e-10 ? Math.atan2(-m[4], m[0]) / deg : 0]
}

function perpendicular(direction: Vector3) {
  return (Math.abs(direction.z) > 0.9 ? basisX : basisZ).clone().projectOnPlane(direction).normalize()
}

/** Smallest turn between two unit vectors, choosing a deterministic
 * perpendicular axis at exact opposition. No previous frame is consulted. */
function swing(from: Vector3, to: Vector3) {
  const axis = from.clone().cross(to)
  const sin = axis.length(),
    cos = from.dot(to)
  if (sin < 1e-12)
    return cos > 0 ? new Quaternion() : new Quaternion().setFromAxisAngle(perpendicular(from), Math.PI)
  return new Quaternion().setFromAxisAngle(axis.divideScalar(sin), Math.atan2(sin, cos))
}

function limit(start: Quaternion, end: Quaternion, max: number, mix = 1) {
  const travel = start.angleTo(end)
  return start
    .clone()
    .slerp(end, mix * Math.min(1, (max * deg) / Math.max(1e-15, travel)))
    .normalize()
}

const pivot = (pose: Transform) => new Vector3(...pose.position).add(new Vector3(...pose.pivot))
const asVector = (v: Vec3) => new Vector3(...v)
const localAxis = (pose: Transform, axis: Vec3) => asVector(axis).multiply(asVector(pose.scale)).normalize()

export function socketMatrix(a: Attachment, owner: Matrix4) {
  return new Matrix4()
    .compose(asVector(a.position), quat(a.rotation), new Vector3(1, 1, 1))
    .premultiply(owner)
}

/** Cache only within one graph operation. Parent matrices may change as
 * a result of the very next constraint, even when the child ID is stable. */
class Frames {
  private cache = new Map<string, Matrix4>()
  constructor(
    private nodes: Map<string, SceneNode>,
    private transforms: Map<string, Transform>,
    private attachments: Map<string, Attachment>,
    private localMatrix: (pose: Transform) => Matrix4,
  ) {}
  pose(id: string) {
    return this.transforms.get(id)!
  }
  reset() {
    this.cache.clear()
  }
  world(id: string): Matrix4 {
    const stored = this.cache.get(id)
    if (stored) return stored
    const matrix = this.localMatrix(this.pose(id)).premultiply(this.parent(id))
    this.cache.set(id, matrix)
    return matrix
  }
  parent(id: string): Matrix4 {
    const owner = this.nodes.get(id)?.parentId
    return owner ? this.world(owner) : new Matrix4()
  }
  anchor(a: Anchor, frame: Matrix4) {
    if (Array.isArray(a)) return { point: asVector(a), basis: new Matrix4(), axis: basisZ }
    if ('attachmentId' in a) {
      const socket = this.attachments.get(a.attachmentId)!
      const basis = socketMatrix(socket, this.world(socket.targetId))
      return { point: new Vector3().setFromMatrixPosition(basis), basis, axis: asVector(socket.axis) }
    }
    const basis = 'local' in a ? frame : this.world(a.nodeId)
    return {
      point: asVector('local' in a ? a.local : (a.point ?? [0, 0, 0])).applyMatrix4(basis),
      basis,
      axis: basisZ,
    }
  }
}

function orient(forward: Vector3, up: Vector3) {
  const side = up.clone().cross(forward).normalize()
  const basis = new Matrix4().makeBasis(forward, side, forward.clone().cross(side))
  return new Quaternion().setFromRotationMatrix(basis).normalize()
}

function aimAt(c: Aim, frames: Frames, camera: Camera, info: Reading) {
  const parent = frames.parent(c.targetId)
  const aim = frames.anchor(c.aimAt, parent)
  info.target = aim.point.toArray()
  if (c.targetId === '$camera') {
    const eye = asVector(camera.position),
      before = asVector(camera.target).sub(eye)
    const to = aim.point.clone().sub(eye).applyQuaternion(quat(c.offset))
    const distance = to.length()
    if (distance < epsilon) return warn(info, 'Camera and target coincide. Keeping the authored view.')
    if (before.lengthSq() < 1e-18) before.copy(to)
    const focus = before.length()
    before.normalize()
    const direction = to.normalize()
    const requested = before.angleTo(direction)
    const rotation = limit(new Quaternion(), swing(before, direction), c.maxAngle, c.blend)
    const heading = before.applyQuaternion(rotation)
    // At zero influence the authored orbit centre must be preserved too.
    // Otherwise an invisible change of focus distance shifts the next orbit.
    if (c.blend && c.maxAngle)
      camera.target = eye.addScaledVector(heading, focus + (distance - focus) * c.blend).toArray()
    info.angleError = heading.angleTo(direction) / deg
    if (c.blend && requested > c.maxAngle * deg + epsilon)
      warn(info, 'Camera aim reached the rotation limit.')
    return
  }
  const pose = frames.pose(c.targetId)
  const inverse = parent.clone().invert()
  const origin = pivot(pose)
  const to = aim.point.clone().applyMatrix4(inverse).sub(origin)
  if (to.lengthSq() < 1e-18) return warn(info, 'Aim target coincides with the pivot. Keeping rest rotation.')
  to.normalize()
  const start = quat(pose.rotation)
  const forward = localAxis(pose, c.forward)
  const localUp = localAxis(pose, c.localUp)
  const up = asVector(c.up).normalize()
  if (c.upFrame === 'target') up.transformDirection(aim.basis)
  if (c.upFrame !== 'parent') up.transformDirection(inverse)
  let end: Quaternion
  if (up.clone().cross(to).lengthSq() < 1e-12) {
    end = swing(forward.clone().applyQuaternion(start), to).multiply(start)
    warn(info, 'Up and aim directions are parallel. Using the smallest rotation from rest.')
  } else end = orient(to, up).multiply(orient(forward, localUp).invert())
  end.multiply(quat(c.offset)).normalize()
  const result = limit(start, end, c.maxAngle, c.blend)
  if (c.blend && c.maxAngle) pose.rotation = xyzDegrees(result)
  info.angleError =
    forward
      .applyQuaternion(result)
      .transformDirection(parent)
      .angleTo(aim.point.clone().sub(origin.applyMatrix4(parent))) / deg
  if (c.blend && start.angleTo(end) > c.maxAngle * deg + epsilon)
    warn(info, 'Aim reached the rotation limit.')
}

/** Solve in the root parent frame. The two measured lengths are pivot
 * distances under the constant scale of each bone. Stretch moves only
 * the child pivots, leaving rigid bearings and fittings undistorted. */
function inverseKinematics(c: IK, frames: Frames, info: Reading) {
  const mount = frames.parent(c.targetId)
  const inverse = mount.clone().invert()
  const root = frames.pose(c.targetId),
    middle = frames.pose(c.jointId),
    end = frames.pose(c.endId)
  const q1 = quat(root.rotation),
    q2 = quat(middle.rotation)
  const base = pivot(root)
  const upper = pivot(middle).sub(asVector(root.pivot))
  const lower = pivot(end).sub(asVector(middle.pivot))
  const a = upper.length() * root.scale[0]
  const b = lower.length() * root.scale[0] * middle.scale[0]
  const target = frames.anchor(c.goal, mount).point
  info.target = target.toArray()
  if (Math.min(a, b) < epsilon) {
    info.status = 'error'
    info.messages.push('A moving bone reached zero length. Keep the chain pivots separated.')
    return
  }
  const requested = target.clone().applyMatrix4(inverse).sub(base)
  const d = requested.length()
  const restUpper = upper.clone().normalize().applyQuaternion(q1)
  const heading = d > epsilon ? requested.divideScalar(d) : restUpper.clone()
  const reach = (angle: number) => Math.hypot(a - b, 2 * Math.sqrt(a * b) * Math.cos((angle * deg) / 2))
  const upperReach = reach(c.flex[0]),
    lowerReach = reach(c.flex[1])
  const stretch = upperReach > epsilon ? Math.min(c.stretch, Math.max(1, d / upperReach)) : 1
  const distance = Math.min(upperReach * stretch, Math.max(lowerReach * stretch, d))
  const l1 = a * stretch,
    l2 = b * stretch
  const along = distance < epsilon ? 0 : (distance + ((l1 - l2) * (l1 + l2)) / distance) * 0.5
  const off = Math.sqrt(Math.max(0, (l1 - along) * (l1 + along)))
  const pole = c.pole ? frames.anchor(c.pole, mount).point.applyMatrix4(inverse).sub(base) : basisZ.clone()
  const bend = pole.clone().normalize().projectOnPlane(heading)
  if (bend.lengthSq() < 1e-12) {
    bend.copy(perpendicular(heading))
    if (c.pole && off > epsilon)
      warn(info, 'Pole lies on the reach axis. Using a stable perpendicular in the mounting frame.')
  }
  if (d <= epsilon) warn(info, 'Target coincides with the root. Folding relative to the rest axis.')
  const elbow = heading
    .clone()
    .multiplyScalar(along)
    .addScaledVector(bend.normalize(), c.bend * off)
  const forearm = heading.clone().multiplyScalar(distance).sub(elbow)
  const aimed = swing(restUpper, elbow.clone().normalize()).multiply(q1).normalize()
  const limited = limit(q1, aimed, c.maxSwing)
  const goal = forearm.clone().normalize().applyQuaternion(aimed.clone().invert())
  const next = swing(lower.clone().normalize().applyQuaternion(q2), goal).multiply(q2).normalize()
  root.rotation = xyzDegrees(limited)
  middle.rotation = xyzDegrees(next)
  if (stretch > 1) {
    middle.position = asVector(middle.position)
      .addScaledVector(upper, stretch - 1)
      .toArray()
    end.position = asVector(end.position)
      .addScaledVector(lower, stretch - 1)
      .toArray()
  }
  info.flexion = elbow.angleTo(forearm) / deg
  info.stretch = stretch
  frames.reset()
  const reached = pivot(end).applyMatrix4(frames.parent(c.endId))
  info.achieved = reached.toArray()
  info.residual = reached.distanceTo(target)
  info.reachable = info.residual < Math.max(1e-6, (l1 + l2) * 1e-9)
  if (!info.reachable)
    warn(info, 'Target outside the permitted reach or swing. Showing the nearest allowed extension.')
}

function tether(c: Tether, frames: Frames, info: Reading) {
  const parent = frames.parent(c.targetId)
  const start = frames.anchor(c.from, parent).point,
    end = frames.anchor(c.to, parent).point
  const line = end.clone().sub(start),
    length = line.length()
  info.length = length
  info.target = end.toArray()
  const extension =
    c.rodId || c.restLength === undefined
      ? Math.max(c.minimum, Math.min(c.maximum ?? Infinity, length))
      : c.restLength
  info.stroke = length - (c.restLength ?? c.minimum)
  info.extension = extension
  if (length < epsilon) {
    info.status = 'error'
    info.messages.push('Tether endpoints coincide. Separate its attachment points.')
    return
  }
  line.normalize()
  const actual = start.clone().addScaledVector(line, extension)
  info.achieved = actual.toArray()
  info.residual = Math.abs(extension - length)
  if (info.residual > 1e-6)
    warn(
      info,
      c.rodId
        ? 'Requested travel exceeds the stops. The rod is clamped at the permitted length.'
        : 'Attachment separation is outside the rigid length tolerance.',
    )
  function align(id: string, origin: Vector3, axis: Vec3) {
    const pose = frames.pose(id),
      rest = quat(pose.rotation),
      inverse = frames.parent(id).clone().invert()
    const from = localAxis(pose, axis).applyQuaternion(rest)
    pose.rotation = xyzDegrees(
      swing(from, line.clone().transformDirection(inverse)).multiply(rest).normalize(),
    )
    pose.position = origin.clone().applyMatrix4(inverse).sub(asVector(pose.pivot)).toArray()
  }
  align(c.targetId, start, c.forward)
  if (c.rodId) {
    frames.reset()
    align(c.rodId, actual, c.rodForward ?? c.forward)
  }
}

/** Material distance at entry is S. A point on a non-slipping wheel
 * carries the same rope label S + sign*r*(wheelAngle - entryBearing).
 * Measure bearing in its moving shaft frame before adding hub rotation. */
function pulleyDrive(
  guide: Pulley,
  station: Station,
  contact: PulleyContact,
  basis: Matrix4,
  frames: Frames,
  info: Reading,
) {
  const shaft = guide.shaft!
  const pose = frames.pose(shaft.targetId)
  const mount = frames.parent(shaft.targetId)
  const index = xyz[shaft.axis]
  // XYZ rotation is Rx Ry Rz. Only rotations to the left affect the
  // orientation of the chosen axis in the mounting frame.
  const prefix = quat(pose.rotation.map((d, i) => (i < index ? d : 0)) as Vec3)
  const axis = new Vector3().setComponent(index, 1).applyQuaternion(prefix).transformDirection(mount)
  const normal = station.wheel!.normal.clone().transformDirection(basis)
  const sign = axis.dot(normal)
  const origin = station.position.clone().applyMatrix4(basis)
  const offAxis = pivot(pose).applyMatrix4(mount).sub(origin).projectOnPlane(axis).length()
  if (Math.abs(sign) < 1 - 1e-8 || offAxis > 1e-3)
    throw new RoutingError(`Shaft "${shaft.targetId}" must turn on the guide axis through the pulley center.`)
  const radial = asVector(contact.entry)
    .sub(station.position)
    .transformDirection(basis)
    .transformDirection(mount.clone().invert())
    .applyQuaternion(prefix.invert())
  const bearing = Math.atan2(radial.getComponent((index + 2) % 3), radial.getComponent((index + 1) % 3)) / deg
  const swing = ((bearing - shaft.referenceAngle + 900) % 360) - 180
  const orientation = Math.sign(sign) * (guide.wrap === 'ccw' ? 1 : -1)
  const angle =
    pose.rotation[index] +
    shaft.phase +
    swing +
    (orientation * (shaft.referenceLength - contact.feed)) / (guide.radius * deg)
  if (Math.abs(angle) > Number.MAX_SAFE_INTEGER)
    throw new RoutingError(`Shaft "${shaft.targetId}" exceeds angle precision. Increase the guide radius.`)
  if (Math.abs(swing) > 175)
    warn(
      info,
      `Shaft "${shaft.targetId}" approaches the ±180° bearing boundary. Center referenceAngle on its working arc.`,
    )
  contact.bearing = bearing
  contact.shaftAngle = angle
  return () => {
    pose.rotation[index] = angle
  }
}

function cable(c: Cable, frames: Frames, info: Reading) {
  const basis = frames.world(c.targetId),
    inverse = basis.clone().invert()
  const count = linkCount(c)
  try {
    const x = new Vector3().setFromMatrixColumn(basis, 0)
    const y = new Vector3().setFromMatrixColumn(basis, 1)
    const z = new Vector3().setFromMatrixColumn(basis, 2)
    const scale = x.length()
    if (
      scale < 1e-8 ||
      scale > 1e8 ||
      Math.max(
        Math.abs(y.length() / scale - 1),
        Math.abs(z.length() / scale - 1),
        Math.abs(x.dot(y)) / scale ** 2,
        Math.abs(y.dot(z)) / scale ** 2,
        Math.abs(z.dot(x)) / scale ** 2,
      ) > 1e-7
    )
      throw new RoutingError(
        'Use a uniformly scaled route group to preserve circular cable and pulley sections.',
      )
    const stations: Station[] = [c.from, ...c.via, c.to].map((p) => {
      const ref = frames.anchor('center' in p ? p.center : p, basis)
      const position = ref.point.applyMatrix4(inverse)
      if (!('center' in p)) return { position }
      const normal = (p.axis ? asVector(p.axis) : ref.axis.clone())
        .transformDirection(ref.basis)
        .transformDirection(inverse)
      return { position, wheel: { normal, radius: p.radius, wrap: p.wrap } }
    })
    const path = routeCable(c, stations)
    if (path.points.length !== count + 1)
      throw new RoutingError('Unexpected cable segmentation. Rebuild the route.')
    const drivers = path.contacts.flatMap((contact) => {
      const guide = c.via[contact.station - 1]
      return 'center' in guide && guide.shaft
        ? [pulleyDrive(guide, stations[contact.station], contact, basis, frames, info)]
        : []
    })
    const w = c.winch
    if (w) {
      const pose = frames.pose(w.targetId)
      const wound = w.referenceLength - path.length
      const angle = pose.rotation[xyz[w.axis]] + w.phase + (w.direction * wound) / (w.radius * deg)
      if (Math.abs(angle) > Number.MAX_SAFE_INTEGER)
        throw new RoutingError('Winch angle exceeds precision. Increase the winding radius or reduce travel.')
      pose.rotation[xyz[w.axis]] = angle
      info.wound = wound * scale
      info.drumAngle = angle
    }
    for (const drive of drivers) drive()
    info.length = path.length * scale
    info.sampledLength = path.sampledLength * scale
    info.segments = count
    if (path.bend !== undefined) info.minBend = path.bend * scale
    info.contacts = path.contacts.map((contact) => ({
      ...contact,
      length: contact.length * scale,
      feed: contact.feed * scale,
      entry: asVector(contact.entry).applyMatrix4(basis).toArray(),
      exit: asVector(contact.exit).applyMatrix4(basis).toArray(),
    }))
    for (const message of path.warnings) warn(info, message)
    // Parallel transport along each curve. Never use a Frenet binormal
    // that flips as the cable goes through an inflection or taut span.
    const orientation = new Quaternion()
    const axis = basisZ.clone()
    for (let i = 0; i < count; i++) {
      const a = path.points[i],
        b = path.points[i + 1]
      const pose = frames.pose(linkId(c, i))
      const direction = b.clone().sub(a)
      pose.position = a.clone().lerp(b, 0.5).toArray()
      pose.scale = [1, 1, direction.length() / (2 * c.radius)]
      orientation.premultiply(swing(axis, direction.normalize())).normalize()
      axis.copy(direction)
      pose.rotation = xyzDegrees(orientation)
      if (i + 1 < count) frames.pose(linkId(c, i, true)).position = b.toArray()
    }
  } catch (error) {
    if (!(error instanceof RoutingError)) throw error
    info.status = 'error'
    info.messages.push(error.message)
    // No false route through a pulley. Collapse generated links together
    // at the mount. Exporters can reject the invalid sample explicitly.
    for (let i = 0; i < count; i++) {
      frames.pose(linkId(c, i)).scale = [1e-5, 1e-5, 1e-5]
      if (i + 1 < count) frames.pose(linkId(c, i, true)).scale = [1e-5, 1e-5, 1e-5]
    }
  }
}

export function solveMechanics(
  plan: MechanicalPlan,
  nodes: Map<string, SceneNode>,
  transforms: Map<string, Transform>,
  camera: Camera,
  localMatrix: (pose: Transform) => Matrix4,
  replay: (n: SceneNode) => void,
): Reading[] {
  const frames = new Frames(nodes, transforms, plan.attachments, localMatrix)
  const readings: Reading[] = []
  for (const op of plan.operations) {
    if ('driver' in op) {
      // Recomputing a driven wrist's rotation cannot reset its position
      // when the IK operation already stretched the endpoint.
      const previous = frames.pose(op.driver.id)
      replay(op.driver)
      const sampled = frames.pose(op.driver.id)
      for (const channel of ['position', 'rotation', 'scale'] as const)
        if (!op.channels.has(channel)) sampled[channel] = previous[channel]
      if (sampled.rotation.some((d) => Math.abs(d) > Number.MAX_SAFE_INTEGER))
        invalid(`Driven rotation at "${op.driver.id}" exceeds precision. Reduce the ratio.`)
      continue
    }
    frames.reset()
    const c = op.constraint
    const info: Reading = { id: c.id, kind: c.kind, targetId: c.targetId, status: 'ok', messages: [] }
    switch (c.kind) {
      case 'aim':
        aimAt(c, frames, camera, info)
        break
      case 'ik2bone':
        inverseKinematics(c, frames, info)
        break
      case 'tether':
        tether(c, frames, info)
        break
      case 'cable':
        cable(c, frames, info)
        break
    }
    readings.push(info)
  }
  return readings
}

/** Export and validation paths must never certify a collapsed, invalid route. */
export function requireMechanicalPose(frame: { mechanics?: Reading[] }, time: number) {
  const error = frame.mechanics?.find((r) => r.status === 'error')
  if (error) invalid(`Constraint "${error.id}" at ${+time.toFixed(5)} s. ${error.messages.join(' ')}`)
}
