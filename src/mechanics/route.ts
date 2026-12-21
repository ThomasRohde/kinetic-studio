import { Vector3 } from 'three'
import type { Vec3 } from '../core/schema'
import type { Cable } from './schema'

const tau = Math.PI * 2
const epsilon = 1e-8

/** Points and axes are already resolved in the cable group's local frame.
 * A pulley radius is measured to the rope centerline, not the metal rim. */
export interface Station {
  position: Vector3
  wheel?: { normal: Vector3; radius: number; wrap: 'cw' | 'ccw' }
}
export interface PulleyContact {
  station: number
  entry: Vec3
  exit: Vec3
  angle: number
  length: number
  feed: number
  bearing?: number
  shaftAngle?: number
}
export interface Route {
  points: Vector3[]
  length: number
  sampledLength: number
  contacts: PulleyContact[]
  warnings: string[]
  bend?: number
}
export class RoutingError extends Error {}

function tangent(a: Station, b: Station, i: number) {
  const delta = b.position.clone().sub(a.position)
  const d = delta.length()
  const span = 'Span ' + (i + 1)
  if (d < epsilon) throw new RoutingError(span + ' has coincident guides. Move one endpoint.')
  const n = a.wheel?.normal ?? b.wheel?.normal
  if (!n) return { start: a.position, end: b.position }
  if (d <= (a.wheel?.radius ?? 0) + (b.wheel?.radius ?? 0) + epsilon)
    throw new RoutingError(
      span + ' has overlapping pitch circles or an anchor inside a pulley. Add clearance.',
    )
  if (Math.abs(delta.dot(n)) > Math.max(1e-6, d * 1e-8))
    throw new RoutingError(span + ' leaves its pulley plane. Align the cable lane or add a guide point.')
  if (a.wheel && b.wheel && Math.abs(a.wheel.normal.dot(b.wheel.normal)) < 1 - 1e-10)
    throw new RoutingError(span + ' has skew pulley axes. Use parallel axes for a shared tangent.')

  // For a positive wrap, radial direction = -(n × tangent).
  // Project the center difference on n × tangent. The signed radius
  // difference gives sin(theta), for open and crossed runs alike.
  const signed = ({ wheel: w }: Station) =>
    w ? (w.wrap === 'ccw' ? 1 : -1) * Math.sign(n.dot(w.normal)) * w.radius : 0
  const r0 = signed(a),
    r1 = signed(b)
  const sin = (r0 - r1) / d
  const x = delta.multiplyScalar(1 / d)
  const y = n.clone().cross(x).normalize()
  const radial = x.multiplyScalar(sin).addScaledVector(y, -Math.sqrt(Math.max(0, 1 - sin * sin)))
  return {
    start: a.position.clone().addScaledVector(radial, r0),
    end: b.position.clone().addScaledVector(radial, r1),
  }
}

type Span = { start: Vector3; end: Vector3 }

/** Test the actual shortest distance in 3D. A crossing in projection is
 * legal when a guide has led one run into a different plane. Two runs may
 * meet at a common endpoint, but they must not intersect in their interiors. */
function crosses(first: Span, second: Span) {
  const u = first.end.clone().sub(first.start),
    v = second.end.clone().sub(second.start)
  const w = second.start.clone().sub(first.start)
  const normal = u.clone().cross(v)
  const sq = normal.lengthSq()
  if (sq <= 1e-20 * u.lengthSq() * v.lengthSq()) {
    if (w.clone().cross(u).lengthSq() > epsilon * epsilon * u.lengthSq()) return false
    const a = w.dot(u) / u.lengthSq(),
      b = a + v.dot(u) / u.lengthSq()
    return Math.max(0, Math.min(a, b)) + 1e-9 < Math.min(1, Math.max(a, b))
  }
  if (Math.abs(w.dot(normal)) > epsilon * Math.sqrt(sq)) return false
  const s = w.clone().cross(v).dot(normal) / sq
  const t = w.cross(u).dot(normal) / sq
  return s > 1e-9 && s < 1 - 1e-9 && t > 1e-9 && t < 1 - 1e-9
}

function checkLanes(stations: Station[], spans: Span[]) {
  for (let i = 0; i < spans.length; i++)
    for (let j = i + 1; j < spans.length; j++) {
      if (crosses(spans[i], spans[j]))
        throw new RoutingError(
          `Spans ${i + 1} and ${j + 1} intersect. Change wrap direction or use separate lanes.`,
        )
    }
  // Check all guides, not just neighbors. A formally correct tangent on
  // the wrong side can still drive the rope through another pitch circle.
  for (const [j, s] of stations.entries()) {
    if (!s.wheel) continue
    const { normal, radius } = s.wheel
    const inPlane = (p: Vector3) => Math.abs(p.clone().sub(s.position).dot(normal)) < 1e-5
    for (let k = j + 1; k < stations.length; k++) {
      const { position, wheel } = stations[k]
      if (
        wheel &&
        inPlane(position) &&
        Math.abs(wheel.normal.dot(normal)) > 1 - 1e-10 &&
        position.distanceTo(s.position) < radius + wheel.radius - epsilon
      )
        throw new RoutingError(
          `Pulley guides ${j} and ${k} overlap. Separate the centers or choose another lane.`,
        )
    }
    for (const [i, span] of spans.entries()) {
      const { start, end } = span
      if (i === j || i + 1 === j) continue
      const line = end.clone().sub(start)
      const offset = s.position.clone().sub(start)
      const slope = line.dot(normal)
      let along: number
      if (inPlane(start) && inPlane(end)) along = offset.dot(line) / line.lengthSq()
      else {
        if (Math.abs(slope) < epsilon) continue
        along = offset.dot(normal) / slope
        if (along < 0 || along > 1) continue
      }
      const closest = start.clone().addScaledVector(line, Math.max(0, Math.min(1, along)))
      if (closest.distanceTo(s.position) < radius - 1e-6)
        throw new RoutingError(
          `Span ${i + 1} cuts through pulley ${j}. Change wrap direction or route order.`,
        )
    }
  }
}

/** A taut route is analytic. Unsupported spans are prescribed parabolas,
 * not force equilibria. Solve slack against the displayed chord lengths
 * so a change of segment count cannot secretly consume rope. */
function freeSpan(start: Vector3, end: Vector3, segments: number, sag: number, slack: number, info: Route) {
  const delta = end.clone().sub(start)
  const length = delta.length()
  const along = delta.clone().normalize()
  const down = new Vector3(0, 0, -1).projectOnPlane(along)
  if (down.lengthSq() < 1e-10) {
    down.set(1, 0, 0).projectOnPlane(along)
    info.warnings.push('Vertical slack has no unique hanging plane. Using the local X direction.')
  }
  down.normalize()
  let drop = sag
  if (slack) {
    const steps = Array.from(
      { length: segments },
      (_, i) => (4 * (segments - 2 * i - 1)) / (segments * segments),
    )
    let lo = 0,
      hi = length + slack
    for (let i = 0; i < 43; i++) {
      drop = (lo + hi) / 2
      let total = 0
      for (const step of steps) total += Math.hypot(length / segments, step * drop)
      if (total < length + slack) lo = drop
      else hi = drop
    }
  }
  for (let i = 1; i <= segments; i++) {
    const u = i / segments
    const v = start
      .clone()
      .addScaledVector(delta, u)
      .addScaledVector(down, 4 * drop * u * (1 - u))
    info.length += v.distanceTo(info.points.at(-1)!)
    info.points.push(v)
  }
  // Smallest local radius of curvature of y = 4 d x(1-x).
  if (drop) info.bend = Math.min(info.bend ?? Infinity, (length * length) / (8 * drop))
}

function arc(station: Station, index: number, exit: Vector3, segments: number, info: Route) {
  const entry = info.points.at(-1)!
  const { position, wheel } = station
  const { normal, radius, wrap } = wheel!
  const a = entry.clone().sub(position),
    b = exit.clone().sub(position)
  const sign = wrap === 'ccw' ? 1 : -1
  let radians = Math.atan2(normal.dot(a.clone().cross(b)), a.dot(b))
  if (Math.abs(radians) < 1e-8)
    throw new RoutingError(`Pulley ${index} has zero wrap. Remove the idle guide or reposition the anchors.`)
  if (sign * radians < 0) radians += sign * tau
  const length = Math.abs(radians) * radius
  info.length += length
  info.bend = Math.min(info.bend ?? Infinity, radius)
  info.contacts.push({
    station: index,
    entry: entry.toArray(),
    exit: exit.toArray(),
    angle: (radians * 180) / Math.PI,
    length,
    feed: info.length - length,
  })
  for (let i = 1; i < segments; i++)
    info.points.push(
      a
        .clone()
        .applyAxisAngle(normal, (radians * i) / segments)
        .add(position),
    )
  info.points.push(exit)
}

// Centripetal Catmull–Rom, expressed per span as a Hermite cubic. The
// endpoint derivatives follow the socket leads. Display resolution never
// changes the integral used to drive a reel or the sampled bend estimate.
function smoothHose(stations: Station[], segments: number, info: Route) {
  const points = stations.map((s) => s.position)
  const deltas = points.slice(1).map((p, i) => p.clone().sub(points[i]))
  const dt = deltas.map((d) => Math.sqrt(d.length()))
  const slopes = points.map((_, i) => {
    if (i === 0) return deltas[0].clone().divideScalar(dt[0])
    if (i === deltas.length) return deltas[i - 1].clone().divideScalar(dt[i - 1])
    const a = dt[i - 1],
      b = dt[i]
    const slope = deltas[i - 1]
      .clone()
      .multiplyScalar(b / a)
      .addScaledVector(deltas[i], a / b)
      .divideScalar(a + b)
    if (slope.length() <= epsilon * Math.min(a, b))
      throw new RoutingError('Hose reverses at guide ' + i + '. Offset the return path.')
    return slope
  })
  const v = new Vector3(),
    w = new Vector3()
  const steps = 32
  for (const [i, d] of deltas.entries()) {
    const v0 = slopes[i].clone().multiplyScalar(dt[i])
    const v1 = slopes[i + 1].clone().multiplyScalar(dt[i])
    const a = v0.clone().add(v1).addScaledVector(d, -2)
    const b = d.clone().multiplyScalar(3).addScaledVector(v0, -2).sub(v1)
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      v.copy(v0)
        .addScaledVector(b, 2 * t)
        .addScaledVector(a, 3 * t * t)
      const speed = v.length()
      if (speed <= 1e-12)
        throw new RoutingError('Collapsed smooth span ' + (i + 1) + '. Spread out the guide points.')
      const turn = w
        .copy(b)
        .multiplyScalar(2)
        .addScaledVector(a, 6 * t)
        .cross(v)
        .length()
      if (turn > 1e-12 * speed * speed) info.bend = Math.min(info.bend ?? Infinity, speed ** 3 / turn)
      info.length += (speed * (k === 0 || k === steps ? 1 : k % 2 ? 4 : 2)) / (3 * steps)
    }
    for (let k = 1; k < segments; k++) {
      const t = k / segments
      info.points.push(
        points[i]
          .clone()
          .addScaledVector(v0, t)
          .addScaledVector(b, t * t)
          .addScaledVector(a, t * t * t),
      )
    }
    info.points.push(points[i + 1])
  }
}

export function routeCable(c: Cable, stations: Station[]): Route {
  if (stations.length !== c.via.length + 2)
    throw new RoutingError('Every route station must resolve to one point.')
  const spans = stations.slice(0, -1).map((a, i) => tangent(a, stations[i + 1], i))
  if (!c.sag && !c.slack && !c.smooth) checkLanes(stations, spans)
  const straight = spans.reduce((sum, s) => sum + s.start.distanceTo(s.end), 0)
  const info: Route = {
    points: [spans[0].start],
    contacts: [],
    warnings: [],
    sampledLength: 0,
    length: 0,
  }
  if (c.smooth) smoothHose(stations, c.segments, info)
  else
    for (const [i, { start, end }] of spans.entries()) {
      const length = end.distanceTo(start)
      if (stations[i].wheel) arc(stations[i], i, start, c.segments, info)
      else if (i) {
        const a = info.points.at(-1)!.clone().sub(info.points.at(-2)!).normalize()
        const b = end.clone().sub(start).normalize()
        if (a.dot(b) < 1 - 1e-6) info.bend = 0
      }
      if (c.sag || c.slack) freeSpan(start, end, c.segments, c.sag, (c.slack * length) / straight, info)
      else {
        info.points.push(end)
        info.length += length
      }
    }
  for (let i = 1; i < info.points.length; i++)
    info.sampledLength += info.points[i].distanceTo(info.points[i - 1])
  if (c.minBend && info.bend !== undefined && info.bend < c.minBend)
    info.warnings.push(
      `Bend ${+info.bend.toFixed(3)} mm below ${c.minBend} mm. ` +
        (c.smooth ? 'Spread out the hose guides.' : 'Add a larger pulley or reduce sag.'),
    )
  if (c.smooth && info.bend !== undefined && info.bend <= c.radius)
    info.warnings.push('The bend is tighter than the hose radius. Move the guides apart.')
  if (info.length - info.sampledLength > 0.001 * info.length)
    info.warnings.push(
      'Arc chord error exceeds 0.1% of route length. Increase segments for a closer surface.',
    )
  if (![info.length, info.sampledLength].every(Number.isFinite) || info.length > 1e10)
    throw new RoutingError(
      'Cable length exceeds modeling precision. Check the mounting scale and route points.',
    )
  return info
}
