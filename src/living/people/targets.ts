import type { Matrix4 } from 'three'
import type { Mechanism, Person } from './schema'
import { child, deg, frame, mix, rot, smooth, vec, windowAt, zrot, type Side } from './math'
import { operatorMechanism, stationMechanism } from './schema'

export type MechanismLink = { mechanism: Mechanism; matrix: Matrix4 }
export const stationAction = (action: Person['action']) =>
  action === 'carry' || action === 'hoist' || action === 'receive'
export const fallback = (action: Person['action']) =>
  stationAction(action) ? stationMechanism : operatorMechanism

/** The shaft owns the rim, downstream gate and gauge. The worker follows
 * its rotating socket. Both the scene node and the IK use these frames. */
export function valve(t: number, p: Mechanism) {
  const progress = 0.29 * smooth(t, 14, 16.3) + 0.13 * smooth(t, 16.75, 18.3) + 0.58 * smooth(t, 18.3, 21)
  const angle = -25 + p.angle * progress
  const wheel = frame(vec(120, 615 + p.valveOffset, 1820), rot(0, angle))
  const rail = frame(vec(-475, 160, 540 + p.railHeight), rot(0, 90))
  const rim = child(wheel, vec(170), rot(90))
  const gauge = frame(vec(465, 710, 2130))
  const opened = (progress * p.angle) / 85
  const pressure =
    opened * 0.67 + (0.33 * (0.42 * smooth(t, 15.2, 19.5) + 0.58 * smooth(t, 19.6, 23.2)) * p.angle) / 85
  return { wheel, rail, rim, gauge, progress, opened, pressure, angle }
}

import { stationPhase } from './clock'
export type Support = 'carrier' | 'receiver' | 'hoist' | 'base'

export function hoist(t: number, p: Mechanism, forceOwner?: Support) {
  // Retiming applies to all followers including trolley, guide, receiver
  // and latch. Keep the two invariant transfer stations in clock seconds.
  const phase = stationPhase(t, p.hoistTime)
  const lead = smooth(phase, 0, 8)
  const lift = windowAt(phase, 17, 21, 28, 31)
  const slide = smooth(phase, 21, 27)
  const socketZ = mix(1060, 820, smooth(phase, 28, 31)) + 200 * lift
  const guideY = -1050 * slide
  const carrier = frame(vec(mix(-2950, -625, lead), 0, 1060), zrot(-90))
  const receiver = frame(vec(625, 0, 1060), zrot(90))
  const fixture = frame(vec(0, -1050, 640))
  // Hook follows the same load eye when engaged. Travel is measured at
  // the lower hook, with a separate drum rotation for the resulting line.
  const hookZ = socketZ + 212 + 740 * (1 - windowAt(phase, 8.5, 13, 31.5, 35))
  const hook = frame(vec(0, guideY, hookZ))
  const capture = windowAt(phase, 13.05, 13.84, 31.04, 31.46)
  const pin = child(hook, vec(0, (1 - capture) * 64, -19))
  // Each receiver has a socket with a fixed mating transform. A hard
  // switch is valid because both parent frames agree at that instant.
  // forceOwner measures each side at *exactly* the transfer time.
  const owner =
    forceOwner ?? (phase < 11 ? 'carrier' : phase < 14 ? 'receiver' : phase < 31 ? 'hoist' : 'base')
  const load =
    owner === 'carrier'
      ? child(carrier, vec(0, 625, 0), zrot(90))
      : owner === 'receiver'
        ? child(receiver, vec(0, 625, 0), zrot(-90))
        : owner === 'hoist'
          ? child(hook, vec(0, 0, -212))
          : child(fixture, vec(0, 0, 180))
  const length = 2490 - hookZ
  const drum = (length - 478) / 94
  const lever =
    21 * windowAt(phase, 8.25, 8.8, 12.6, 13) -
    25 * windowAt(phase, 16, 17, 20.6, 21) -
    17 * windowAt(phase, 21, 22, 26, 27) +
    22 * windowAt(phase, 27.7, 28, 30.85, 31.2) -
    18 * windowAt(phase, 31.4, 32, 34.8, 35.2)
  const controller = frame(vec(-725, 1160, 980), rot(lever))
  const leverGrip = child(controller, vec(0, 0, 144), zrot(180).multiply(rot(90)))
  const first = smooth(phase, 34, 34.88)
  const second = smooth(phase, 35.4, 36.3)
  const latch = 0.5 * (first + second)
  const handleDegrees = 39 * (first - smooth(phase, 34.88, 35.4) + second - smooth(phase, 36.4, 37.22))
  const socket = frame(vec(251, -1140, 810), rot(handleDegrees))
  const lock = child(socket, vec(0, 0, 135), zrot(90).multiply(rot(90)))
  return {
    phase,
    load,
    lift,
    slide,
    hook,
    pin,
    capture,
    handleDegrees,
    length,
    drum,
    lever,
    controller,
    leverGrip,
    latch,
    socket,
    lock,
    owner,
  }
}

export function handle(t: ReturnType<typeof hoist>, role: 'carry' | 'receive', side: Side) {
  const dir = role === 'carry' ? 1 : -1
  // A vertical round handle for each glove. The receiver approaches the
  // opposite face. No channel jumps between the four ownership intervals.
  return child(t.load, vec(-dir * 145, -dir * side * 179, 0), zrot(-dir * 90).multiply(rot(90)))
}

export function valveInspection(t: number, options: Mechanism) {
  const v = valve(t, options)
  return {
    driver: 'spindle',
    angle: v.angle,
    lift: 105 * v.opened,
    gaugeDegrees: -92 + 192 * v.pressure,
    sockets: { rail: v.rail.point.toArray(), rim: v.rim.point.toArray() },
  }
}
export function hoistInspection(t: number, options: Mechanism) {
  const h = hoist(t, options)
  return {
    driver: h.owner,
    load: h.load.point.toArray(),
    hook: h.hook.point.toArray(),
    clevisPin: h.pin.point.toArray(),
    pinEngagement: h.capture,
    driveDegrees: h.handleDegrees,
    length: h.length,
    drumDegrees: h.drum / deg,
    latchDegrees: h.latch * 78,
    leverDegrees: h.lever,
  }
}
