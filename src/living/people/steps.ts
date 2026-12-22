import type { Person } from './schema'
import { GroundField } from '../nature/ground'
import {
  child,
  clamp,
  deg,
  frame,
  mix,
  rot,
  smooth,
  tween,
  vec,
  windowAt,
  zrot,
  type Frame,
  type Measures,
  type Side,
} from './math'
import type { hoist } from './targets'

import { ascent, stepTime } from './clock'
export { ascent } from './clock'
export type Foot = { sole: Frame; planted: boolean; phase: number }
export type Stance = {
  left: Foot
  right: Foot
  base: Frame
  lean: number
  leanSide: number
  twist: number
  crouch: number
  travel: number
  reserve?: number
}

function swing(a: Frame, b: Frame, phase: number, m: Measures): Foot {
  if (
    phase <= 0 ||
    phase >= 1 ||
    (a.point.distanceToSquared(b.point) < 1e-8 && a.turn.angleTo(b.turn) < 1e-6)
  )
    return { sole: phase >= 1 ? b : a, planted: true, phase: 0 }
  const up = b.point.z - a.point.z
  const lift = smooth(phase, 0, 0.37),
    land = smooth(phase, 0.68, 1)
  const d = Math.min(1, a.point.distanceTo(b.point) / 280)
  const sole = tween(a, b, smooth(phase, up > 0 ? 0.16 : 0, 0.93))
  const angle = d * (-13 * windowAt(phase, 0, 0.22, 0.33, 0.62) + 10 * windowAt(phase, 0.56, 0.78, 0.85, 1))
  const pad = (angle < 0 ? 190 : 75) * m.scale * Math.abs(Math.sin(angle * deg))
  sole.point.z =
    a.point.z +
    Math.max(0, up) * lift +
    Math.min(0, up) * land +
    (70 * d + Math.max(0, up) * 0.16) * lift * (1 - land) +
    pad
  sole.turn.multiply(rot(angle))
  return { sole, planted: false, phase }
}

function stair(t: number, p: Person, m: Measures, side: Side): Foot {
  const x = side * 124 * m.scale
  let last = frame(vec(x, -1870 - side * 64, 0), zrot(-side * 4))
  for (const [i, step] of ascent.entries()) {
    if (step.side !== side) continue
    const to = frame(vec(x, step.y + p.stance * smooth(i, 4, 6), step.z), zrot(-side * (i >= 6 ? 9 : 3)))
    if (t < step.time) return swing(last, to, (t - step.time + 0.85) / 0.85, m)
    last = to
  }
  return { sole: last, planted: true, phase: 0 }
}

function climb(t: number, p: Person, m: Measures): Stance {
  const left = stair(t, p, m, -1),
    right = stair(t, p, m, 1)
  const weight = Math.sin(t * 3.03) * windowAt(t, 0, 0.6, 7.4, 8.25)
  const raising = windowAt(t, 1.3, 2.4, 5.55, 7)
  const work = windowAt(t, 8, 11, 24.8, 27)
  const strain = windowAt(t, 13, 16.3, 18.3, 21)
  const check = windowAt(t, 20.8, 22.3, 23.5, 26) + windowAt(t, 27, 29, 30, 31.9)
  // The pelvis transfers its weight before the trailing boot leaves a
  // stair. Lifting a shoe over the riser should not lift the entire body.
  let y = -1870,
    prior = -1870
  const land = [-1934, -1806]
  for (const [i, step] of ascent.entries()) {
    land[step.side === 1 ? 0 : 1] = step.y + p.stance * smooth(i, 4, 6)
    const midpoint = (land[0] + land[1]) / 2
    y += (midpoint - prior) * smooth(t, step.time - 1.03, step.time + 0.31)
    prior = midpoint
  }
  y += 20 * raising + 15 * work
  const z = 180 * (smooth(t, 3.23, 4.12) + smooth(t, 4.31, 5.2) + smooth(t, 5.35, 6.23))
  return {
    left,
    right,
    base: frame(vec(-weight * 53 + 22 * work - 11 * strain, y, z)),
    lean: 2 + 11 * raising + 12 * work + 2.6 * strain + 3 * check,
    leanSide: -1.6 * weight + 2 * work,
    twist: -7 * check + 1.6 * weight + 5 * work,
    crouch: 12 + 28 * raising + 14 * work + 16 * strain,
    travel: weight,
    reserve: 15 * windowAt(t, 0, 0.6, 7.4, 8.3),
  }
}

/** User-authored path owns horizontal displacement when present. Input
 * waypoints are in actor-local millimetres. Vertical root translation
 * also drives the alternating support snapshots. */
export function pathAt(p: Person, time: number) {
  const path = p.path
  if (!path) return frame(vec(0, p.action === 'walk' ? time * p.stride * 2 : 0))
  const end = path.findIndex((k) => k.time >= time)
  const to = clamp(end < 0 ? path.length - 1 : end, 1, path.length - 1)
  const a = path[to - 1],
    b = path[to]
  const u = clamp((time - a.time) / (b.time - a.time), 0, 1)
  const heading = (i: number) => {
    const direction = (k: number) => {
      const d = vec(...path[k].position).sub(vec(...path[k - 1].position))
      return d.x * d.x + d.y * d.y > 1e-8 ? zrot(Math.atan2(-d.x, d.y) / deg) : undefined
    }
    // A repeated waypoint means hold facing through the stop. Explicit
    // yaw keys remain available for an intentional turn on that spot.
    for (let k = i; k > 0; k--) {
      const q = direction(k)
      if (q) return q
    }
    for (let k = i + 1; k < path.length; k++) {
      const q = direction(k)
      if (q) return q
    }
    return zrot(0)
  }
  const mid = heading(to)
  const start = a.yaw !== undefined ? zrot(a.yaw) : to > 1 ? heading(to - 1).slerp(mid, 0.5) : mid.clone()
  const finish =
    b.yaw !== undefined ? zrot(b.yaw) : to + 1 < path.length ? heading(to + 1).slerp(mid, 0.5) : mid.clone()
  const turn =
    a.yaw !== undefined || b.yaw !== undefined
      ? start.slerp(finish, smooth(u))
      : u < 0.5
        ? start.slerp(mid, smooth(u, 0, 0.35))
        : mid.slerp(finish, smooth(u, 0.65, 1))
  return frame(vec(...a.position).lerp(vec(...b.position), u), turn)
}

function stride(
  t: number,
  p: Person,
  m: Measures,
  center: (t: number) => Frame,
  start: number,
  finish: number,
  step: number,
  width: number,
  spread: number,
) {
  const base = center(t)
  const continuous = p.action === 'walk' && !p.path
  if (finish > start)
    step = Math.max(1e-6, (finish - start) / Math.max(2, Math.round((finish - start) / step)))
  const foot = (side: Side): Foot => {
    const target = (time: number) =>
      child(
        center(continuous ? time : clamp(time, start, finish)),
        vec(side * width * m.scale, side * spread * m.scale),
        zrot(-side * 6),
      )
    if (!continuous && (t <= start || t >= finish)) return { sole: target(t), planted: true, phase: 0 }
    const clock = (t - start) / (2 * step) + (side === 1 ? 0.5 : 0)
    const phase = clock - Math.floor(clock)
    const contact = t - phase * step * 2
    const snapshot = (time: number) =>
      target(
        continuous
          ? time + step * 0.52
          : time <= start + 1e-7
            ? start
            : time >= finish - step - 1e-7
              ? finish
              : time + step * 0.46,
      )
    const a = snapshot(contact),
      b = snapshot(contact + 2 * step)
    const release = contact + step * 1.08
    return swing(a, b, (t - release) / (0.92 * step), m)
  }
  const left = foot(-1),
    right = foot(1)
  const distance = center(t - 0.25).point.distanceTo(center(t + 0.25).point)
  const weight = clamp(distance / 240, 0, 1)
  const travel = weight * Math.sin((Math.PI * (t - start)) / step)
  const shift = vec(-32 * travel, 0, -13 * Math.abs(travel)).applyQuaternion(base.turn)
  base.point.add(shift)
  if (p.inPlace && !p.path && p.action === 'walk') {
    const d = center(t).point
    left.sole.point.sub(d)
    right.sole.point.sub(d)
    base.point.sub(d)
  }
  return { left, right, base, travel, reserve: weight * 18 }
}

function stepPlan(t: number, p: Person, m: Measures, station: ReturnType<typeof hoist>): Stance {
  if (p.action === 'operator') return climb(t, p, m)
  const u = station.phase,
    pose = p.action
  if (pose === 'seated') {
    const [x, y, z] = p.seat ?? [0, 0, 450]
    const seat = frame(vec(x, y + p.stance))
    const body = stride(t, p, m, () => seat, 0, 0, 1, 111, 30)
    for (const foot of [body.left, body.right]) foot.sole.point.y += m.thigh + 43 * m.scale
    return { ...body, lean: 6, leanSide: 0, twist: 0, crouch: m.hip - z - 85 * m.scale }
  }
  if (pose === 'carry') {
    const center = (s: number) =>
      frame(vec(-2950 + 2325 * smooth(s, 0, 8) - 710 * smooth(s, 14.4, 17.4) + p.stance, 0, 0), zrot(-90))
    const body = stride(u, p, m, center, 0, 18, 0.5, 119, 30)
    const release = smooth(u, 13, 15.2)
    return {
      ...body,
      lean: 11 - 8 * release,
      leanSide: body.travel * 1.6,
      twist: 0,
      crouch: 34 + 45 * windowAt(u, 7, 9, 13, 15),
    }
  }
  if (pose === 'receive') {
    const center = (s: number) =>
      frame(vec(625 - p.stance - 44 * windowAt(s, 28, 30.5, 38, 41), -1050 * smooth(s, 21, 27), 0), zrot(90))
    const body = stride(u, p, m, center, 21, 27, 0.5, 143, 45)
    const hands = windowAt(u, 6, 9, 37.5, 41)
    const low = windowAt(u, 27.7, 30.9, 38, 41)
    return {
      ...body,
      lean: 4 + 10 * hands + 7 * low,
      leanSide: body.travel * 1.7,
      twist: -7 * windowAt(u, 31, 34, 38, 41),
      crouch: 22 + 28 * hands + 201 * low,
    }
  }
  if (pose === 'hoist') {
    const body = stride(u, p, m, () => frame(vec(-550, 1600 - p.stance, 0), zrot(180)), 0, 0, 1, 118, 46)
    return {
      ...body,
      lean: 2 + 7 * windowAt(u, 5, 8, 35, 38),
      leanSide: 2,
      twist: 2.4 * Math.sin(u * 0.64),
      crouch: 10,
    }
  }
  const path = p.path
  const moving = !!path || pose === 'walk'
  const center = (s: number) => {
    const where = pathAt(p, s)
    where.point.y += p.stance
    return where
  }
  const body = stride(
    t,
    p,
    m,
    center,
    path?.[0].time ?? 0,
    path?.at(-1)?.time ?? 3600,
    stepTime(p),
    moving ? 92 : 119,
    moving ? 0 : 38,
  )
  const low = pose === 'crouch' ? windowAt(t, 0, 1.1, 4, 5.4) : 0
  const reach = pose === 'reach' ? windowAt(t, 0, 1.2, 3.1, 4.2) : 0
  return {
    ...body,
    lean: 22 * low + 12 * reach + (moving ? 4 : 0),
    leanSide: body.travel,
    twist: 5 * body.travel,
    crouch: 240 * low + 16 * reach + (moving ? 20 : 1),
  }
}

const surfaces = new WeakMap<NonNullable<Person['ground']>, GroundField>()
export function supportAt(p: Person, t: number) {
  const keys = p.support
  if (!keys) return frame(vec())
  const found = keys.findIndex((k) => k.time >= t)
  const i = found < 0 ? keys.length - 1 : Math.max(1, found)
  const a = keys[i - 1],
    b = keys[i]
  return tween(
    frame(vec(...a.position), rot(...a.rotation)),
    frame(vec(...b.position), rot(...b.rotation)),
    smooth(t, a.time, b.time),
  )
}

export function stance(t: number, p: Person, m: Measures, station: ReturnType<typeof hoist>) {
  const plan = stepPlan(t, p, m, station)
  if (p.ground) {
    let field = surfaces.get(p.ground)
    if (!field) {
      field = new GroundField(p.ground)
      surfaces.set(p.ground, field)
    }
    for (const { sole } of [plan.left, plan.right]) {
      const normal = vec(),
        up = vec(0, 0, 1)
      sole.point.z += field.sample(sole.point.x, sole.point.y, normal)
      sole.turn.premultiply(rot().setFromUnitVectors(up, normal))
    }
    plan.base.point.z += field.sample(plan.base.point.x, plan.base.point.y)
  }
  if (p.support) {
    const mount = supportAt(p, t)
    for (const pin of [plan.left.sole, plan.right.sole, plan.base]) {
      pin.point.applyQuaternion(mount.turn).add(mount.point)
      pin.turn.premultiply(mount.turn)
    }
  }
  return plan
}
