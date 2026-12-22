import * as T from 'three'
import { DEG, TAU, clamp, mix, smooth, vec } from './mesh'
import { feet, type WildlifePose } from './paths'
import type { Rig, Skin } from './skeleton'
import type { V3 } from './schema'

export type HoofReading = {
  name: string
  planted: boolean
  position: V3
  target: V3
  support: boolean
  gap: number
  residual: number
  angle: number
  flexion: number
}
const up = vec(0, 0, 1),
  xAxis = vec(1),
  yAxis = vec(0, 1)
const q = () => new T.Quaternion()
function anatomy(rig: Rig) {
  return feet.map((id) => {
    const ids = ['.upper', '.lower', '.cannon', '.hoof'].map((suffix) => rig.index(id + suffix))
    const [a, b, c, d] = ids.map((i) => rig.joints[i].p)
    const v1 = b.clone().sub(a),
      v2 = c.clone().sub(b),
      v3 = d.clone().sub(c)
    const l1 = v1.length(),
      l2 = v2.length(),
      l3 = v3.length()
    return {
      ids,
      a,
      b,
      c,
      d,
      l1,
      l2,
      l3,
      rest1: v1.normalize(),
      rest2: v2.normalize(),
      rest3: v3.normalize(),
      target: vec(),
      localUp: vec(),
      hoof: q(),
    }
  })
}
// Rig proportions are shared across the herd. Scratch transforms are private
// to one synchronous solve and never escape with an inspector measurement.
const limbs = new WeakMap<Rig, ReturnType<typeof anatomy>>()
function relative(parent: T.Quaternion, child: T.Quaternion) {
  return parent.clone().invert().multiply(child)
}

export function solve(rig: Rig, pose: WildlifePose, apply?: Skin, measure = true) {
  let legs = limbs.get(rig)
  if (!legs) limbs.set(rig, (legs = anatomy(rig)))
  const { time: t, variation: v, graze: g, alert, turn, phase, scale, bob, pitch } = pose
  const p = vec(...pose.position)
  const heading = q().setFromAxisAngle(up, pose.heading * DEG)
  const inverse = heading.clone().invert()
  const activity = smooth(0, 850, pose.speed)
  const body = q().setFromEuler(
    new T.Euler(
      pitch + 0.013 * activity * Math.sin(phase * TAU * 2),
      0.022 * activity * Math.sin(phase * TAU),
      -0.019 * activity * Math.cos(phase * TAU),
    ),
  )
  const center = rig.at('spine')
  const spine = center.clone().add(vec(0, 0, bob / scale - 16 * g))

  // Compress the trunk slightly over an extended plant on a steep descent.
  // Reserve a small angular margin so the elbow never hits a straight lock.
  let compression = 0
  for (let i = 0; i < 4; i++) {
    const { a, l1, l2, l3, target, localUp, hoof } = legs[i]
    const foot = pose.feet[i]
    const hip = a.clone().sub(center).applyQuaternion(body).add(spine)
    localUp.set(...foot.normal).applyQuaternion(inverse)
    hoof
      .setFromUnitVectors(up, localUp)
      .multiply(q().setFromAxisAngle(up, (foot.heading - pose.heading) * DEG))
    target
      .set(...foot.position)
      .sub(p)
      .applyQuaternion(inverse)
      .divideScalar(scale)
    const ankle = target.clone().sub(vec(0, 37, -87).applyQuaternion(hoof))
    const reach = l1 + l2 + l3 - 25
    const vertical = Math.sqrt(Math.max(0, reach ** 2 - (hip.x - ankle.x) ** 2 - (hip.y - ankle.y) ** 2))
    const deficit = hip.z - ankle.z - vertical
    compression = Math.max(compression, deficit * smooth(0, 18, deficit))
  }
  spine.z -= Math.min(105, compression)

  if (apply) {
    const { bone, frame } = apply
    frame.position.copy(p)
    frame.scale.setScalar(scale)
    frame.quaternion.copy(heading)
    const trunk = bone('spine')
    trunk.position.copy(spine)
    trunk.quaternion.copy(body)
    const nod = 0.028 * Math.sin((2.1 + v * 0.45) * t) + activity * 0.052 * Math.sin(phase * TAU * 2 + 0.7)
    const tilt = -2.034 * g + alert * 0.11 + nod * 0.55
    bone('neck').rotation.set(tilt, 0.022 * Math.cos(2 * t + v * 6), turn * 0.45, 'ZXY')
    bone('skull').rotation.set(1.09 * g + 0.13 * alert + nod * 0.73, turn * 0.1, turn * 0.72, 'ZXY')
    bone('tail').rotation.set(
      -0.19 - 0.65 * Math.max(0, Math.sin(t * 2.7 + v * 8)) ** 12,
      0,
      0.33 * Math.sin(t * 4.2 + v * 5),
    )
    bone('jaw').rotation.x = -0.028 - (0.028 + 0.045 * g) * (0.5 + 0.5 * Math.sin(t * 8.6 + v * 4))
    for (const sign of [-1, 1]) {
      const side = sign < 0 ? 'left' : 'right'
      const twitch = Math.max(0, Math.sin(2.07 * t + sign * 2.3 + v * 8)) ** 21
      bone('ear.' + side).rotation.set(
        0,
        sign * (-0.24 * alert - 0.17 * twitch),
        sign * (-0.21 + 0.18 * twitch + 0.2 * alert),
      )
      bone('eye.' + side).scale.z = 1 - 0.92 * Math.max(0, Math.sin(t * 1.72 + v * 7)) ** 214
    }
  }

  const readings: HoofReading[] = []
  for (let i = 0; i < 4; i++) {
    const id = feet[i],
      foot = pose.feet[i],
      front = i < 2
    const { ids, a, b, c, d, l1, l2, l3, rest1, rest2, rest3, target, localUp, hoof } = legs[i]
    // Tie the fetlock and toe roll to a scale-relative swing arc. Short
    // distance clamps made small animals kick faster than large ones.
    const rise = clamp(foot.lift / (185 * scale))
    const roll = Math.sin(Math.PI * 0.5 * rise)
    hoof.multiply(q().setFromAxisAngle(xAxis, -0.23 * Math.sin(foot.phase * TAU) * roll))
    const toe = vec(0, 37, -87).applyQuaternion(hoof)
    const ankle = target.clone().sub(toe)
    const hip = a.clone().sub(center).applyQuaternion(body).add(spine)
    const axis = hip.clone().sub(ankle)
    const length = axis.length()
    axis.normalize()
    // Reserve reach for the cannon first. If the preferred hock angle is
    // impossible, move it toward the hip, never increase a segment length.
    const maxReach = l1 + l2 + l3 - 0.2
    if (length > maxReach) ankle.copy(hip).addScaledVector(axis, -maxReach)
    const d0 = ankle.distanceTo(hip)
    const preferred = vec(0, front ? 24 : -67, 287)
      .applyAxisAngle(xAxis, (front ? -0.39 : 0.46) * rise)
      .normalize()
    // A hard hock clamp creates an angular velocity cusp as the elbow
    // approaches its limit. Compress the half-angle demand smoothly within
    // the available reach while leaving all three segment lengths intact.
    const cosMin = (d0 * d0 + l3 * l3 - (l1 + l2 - 4) ** 2) / Math.max(1e-8, 2 * d0 * l3)
    const room = Math.max(1e-10, 1 - cosMin)
    const demand = Math.max(0, 1 - axis.dot(preferred))
    const cos = clamp(1 - demand / Math.hypot(1, demand / room), -1, 1)
    const radial = preferred.clone().addScaledVector(axis, -preferred.dot(axis))
    if (radial.lengthSq() < 1e-12) radial.crossVectors(xAxis, axis)
    const hock = ankle
      .clone()
      .addScaledVector(axis, cos * l3)
      .addScaledVector(radial.normalize(), Math.sqrt(1 - cos * cos) * l3)
    const line = hock.clone().sub(hip)
    const span = line.length()
    line.normalize()
    const pole = yAxis.clone().multiplyScalar(front ? -1 : 1)
    pole.addScaledVector(line, -pole.dot(line))
    if (pole.lengthSq() < 1e-12) pole.crossVectors(xAxis, line)
    const along = clamp((l1 * l1 + span * span - l2 * l2) / Math.max(1e-8, 2 * span), -l1, l1)
    const knee = hip
      .clone()
      .addScaledVector(line, along)
      .addScaledVector(pole.normalize(), Math.sqrt(Math.max(0, l1 * l1 - along * along)))
    const upper = q().setFromUnitVectors(rest1, knee.clone().sub(hip).normalize())
    const lower = q().setFromUnitVectors(rest2, hock.clone().sub(knee).normalize())
    const cannon = q().setFromUnitVectors(rest3, ankle.clone().sub(hock).normalize())
    if (apply) {
      const bones = apply.body.skeleton.bones
      bones[ids[0]].quaternion.copy(relative(body, upper))
      bones[ids[1]].quaternion.copy(relative(upper, lower))
      bones[ids[2]].quaternion.copy(relative(lower, cannon))
      bones[ids[3]].quaternion.copy(relative(cannon, hoof))
    }
    if (!measure) continue
    // Forward composition of the actual non-stretched joints. Never report
    // the authored target as though it were a measurement of the solved pose.
    const actual = hip
      .clone()
      .add(b.clone().sub(a).applyQuaternion(upper))
      .add(c.clone().sub(b).applyQuaternion(lower))
      .add(d.clone().sub(c).applyQuaternion(cannon))
      .add(toe)
      .multiplyScalar(scale)
      .applyQuaternion(heading)
      .add(p)
    const residual = actual.distanceTo(vec(...foot.position))
    readings.push({
      name: id,
      planted: foot.planted,
      position: actual.toArray(),
      target: foot.position,
      support: foot.supported,
      gap: foot.clearance + actual.z - foot.position[2],
      residual,
      angle: up.clone().applyQuaternion(hoof).angleTo(localUp) / DEG,
      flexion: Math.acos(clamp((l1 * l1 + l2 * l2 - span * span) / (2 * l1 * l2), -1, 1)) / DEG,
    })
  }
  return readings
}
