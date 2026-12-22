import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Person, Point } from './schema'

export const deg = Math.PI / 180
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (t: number, start = 0, end = 1) => {
  const x = clamp((t - start) / (end - start), 0, 1)
  return x * x * (3 - 2 * x)
}
export const windowAt = (t: number, a: number, b: number, c: number, d: number) =>
  smooth(t, a, b) * (1 - smooth(t, c, d))
export const vec = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
export const rot = (x = 0, y = 0, z = 0) =>
  new Quaternion().setFromEuler(new Euler(x * deg, y * deg, z * deg, 'XYZ'))
export const zrot = (a: number) => rot(0, 0, a)
export const down = vec(0, 0, -1)
export const directions = [-1, 1] as const
export type Side = (typeof directions)[number]
export const sideName = (s: Side) => (s === 1 ? 'Right' : 'Left')
export type Frame = { point: Vector3; turn: Quaternion }
export const frame = (point: Vector3, turn = rot()): Frame => ({ point, turn })
export const localPoint = (parent: Frame, offset: Vector3) =>
  offset.clone().applyQuaternion(parent.turn).add(parent.point)
export const child = (parent: Frame, offset: Vector3, turn = rot()): Frame =>
  frame(localPoint(parent, offset), parent.turn.clone().multiply(turn))
export const tween = (a: Frame, b: Frame, t: number) =>
  frame(a.point.clone().lerp(b.point, t), a.turn.clone().slerp(b.turn, t))

export function inFrame(target: Frame, transform?: Matrix4) {
  if (!transform) return frame(target.point.clone(), target.turn.clone())
  const p = vec(),
    q = rot(),
    s = vec()
  transform.decompose(p, q, s)
  return frame(target.point.clone().applyMatrix4(transform), q.normalize().multiply(target.turn))
}

/** A free root, fixed bone lengths and no reference to a previous sample.
 * As in Kinetic's two-segment solve, clamp the requested reach to the
 * flexion envelope and choose the bend from a projected pole. The goal
 * orientation is independent of swing, for shoes and gripped objects. */
export function twoBones(
  origin: Vector3,
  goal: Frame,
  pole: Vector3,
  a: number,
  b: number,
  maxFlex = 148,
  heading = rot(),
) {
  const direction = goal.point.clone().sub(origin)
  const requested = direction.length()
  if (requested < 1e-8) direction.copy(down)
  else direction.divideScalar(requested)
  const minReach = Math.hypot(a - b, 2 * Math.sqrt(a * b) * Math.cos((deg * maxFlex) / 2))
  const length = clamp(requested, minReach, a + b)
  const bend = pole.clone().projectOnPlane(direction)
  if (bend.lengthSq() < 1e-10)
    bend.copy(Math.abs(direction.x) < 0.9 ? vec(1) : vec(0, 1)).projectOnPlane(direction)
  const along = (length + ((a + b) * (a - b)) / length) / 2
  const width = Math.sqrt(Math.max(0, (a - along) * (a + along)))
  const upper = direction.clone().multiplyScalar(along).addScaledVector(bend.normalize(), width)
  const middle = origin.clone().add(upper)
  const lower = direction.clone().multiplyScalar(length).sub(upper)
  const flex = upper.angleTo(lower) / deg
  // Swing from the actor's current heading. A global down-vector swing
  // would undo a turn around Z, pinching the ankle to zero at a half turn.
  // A pitching platform changes the start vector, even for an ankle pin
  // exactly below its knee. Account for that tilt once before swinging.
  const axis = down.clone().applyQuaternion(heading).normalize()
  const turn = (dir: Vector3) => new Quaternion().setFromUnitVectors(axis, dir.normalize()).multiply(heading)
  const first = frame(origin, turn(upper))
  const second = frame(middle, turn(lower))
  const end = child(second, vec(0, 0, -b))
  end.turn.copy(goal.turn)
  return { first, second, end, flex, requested, length, gap: end.point.distanceTo(goal.point) }
}

export function eulerDegrees(q: Quaternion): Point {
  const e = new Euler().setFromQuaternion(q, 'XYZ')
  return [e.x / deg, e.y / deg, e.z / deg]
}

export function basisFromAxis(axis: Vector3) {
  const z = axis.clone().normalize()
  const x = (Math.abs(z.x) < 0.9 ? vec(1) : vec(0, 1)).projectOnPlane(z).normalize()
  return new Matrix4().makeBasis(x, z.clone().cross(x), z)
}

/** Cranial height changes more slowly than leg length. Leg and torso
 * controls share the space between the ankle and the base of the head. */
export function measure(p: Person) {
  const scale = p.height / 1780
  const skull = Math.sqrt(scale) * p.head,
    hand = Math.sqrt(scale)
  const ankle = (p.boots ? 85 : 72) * scale
  const chin = p.height - 230 * skull
  const hip = ankle + ((chin - ankle) * (p.legs * 866)) / (p.legs * 866 + p.torso * 599)
  const shoulder = chin - (chin - hip) * 0.17
  const width = scale * p.build
  const acromion = (169 + 15 * p.build) * scale * p.shoulders
  const pelvis = (70 + 24 * p.build) * scale
  const thigh = 0.506 * (hip - ankle),
    shin = hip - ankle - thigh
  const upper = 0.169 * 1780 * scale * p.arms
  const lower = 0.142 * 1780 * scale * p.arms
  const eye = chin + 109 * skull
  const span = 2 * (acromion + upper + lower + 178 * hand)
  const reach = upper + lower + Math.hypot(38, 95) * hand
  return {
    scale,
    skull,
    face: p.face,
    hand,
    ankle,
    chin,
    hip,
    shoulder,
    width,
    acromion,
    pelvis,
    thigh,
    shin,
    upper,
    lower,
    eye,
    span,
    reach,
    height: p.height,
  }
}
export type Measures = ReturnType<typeof measure>

/** Centre of a round handle enclosed by the gloved palm in bind space. */
export const anchor = (m: Measures, side: Side) => vec(-side * 38, 0, -95).multiplyScalar(m.hand)
