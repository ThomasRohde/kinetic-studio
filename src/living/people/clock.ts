import type { Action, Mechanism, Person, Strip } from './schema'

export const actionLength: Record<Action, number> = {
  idle: 4,
  walk: 2,
  operator: 32,
  carry: 42,
  receive: 42,
  hoist: 42,
  reach: 4.3,
  crouch: 5.4,
  speak: 3.6,
  seated: 4,
  rest: 4,
}

export const ascent = [
  { time: 1.05, y: -1640, z: 0, side: 1 },
  { time: 2, y: -1400, z: 0, side: -1 },
  { time: 3.05, y: -1100, z: 180, side: 1 },
  { time: 4.12, y: -800, z: 360, side: -1 },
  { time: 5.2, y: -500, z: 540, side: 1 },
  { time: 6.24, y: -205, z: 540, side: -1 },
  { time: 7.3, y: 68, z: 540, side: 1 },
  { time: 8.3, y: -52, z: 540, side: -1 },
] as const

export function stationPhase(t: number, length: number) {
  return t <= 17 ? t : t < 17 + length ? 17 + ((t - 17) * 14) / length : t - (length - 14)
}
export function stationTime(t: number, length: number) {
  return t <= 17 ? t : t < 31 ? 17 + ((t - 17) * length) / 14 : t + (length - 14)
}

/** Match gait cadence to a path's fastest authored segment. Quantize
 * the number of steps over its complete duration so the final plant
 * lands at the destination, including when a path contains holds. */
export function stepTime(p: Person) {
  if (!p.path) return 0.5
  let speed = 0
  for (let i = 1; i < p.path.length; i++) {
    const a = p.path[i - 1],
      b = p.path[i]
    const distance = Math.hypot(...b.position.map((v, k) => v - a.position[k]))
    speed = Math.max(speed, distance / (b.time - a.time))
  }
  const stride = speed ? Math.min(0.9, Math.max(0.2, p.stride / speed)) : 0.5
  const duration = p.path.at(-1)!.time - p.path[0].time
  return Math.max(1e-6, duration / Math.max(2, Math.round(duration / stride)))
}

const envelope = (t: number, duration: number) => {
  if (duration <= 0 || t >= duration) return 1
  const u = Math.max(0, t / duration)
  return u * u * (3 - 2 * u)
}
export function stripAt(strip: Strip, seconds: number) {
  const elapsed = seconds - strip.start
  if (strip.muted || strip.weight === 0 || elapsed < -1e-8 || elapsed > strip.duration + 1e-8) return
  const phaseSpan = strip.trimOut - strip.trimIn
  const loopSpan = strip.rate === 0 ? Infinity : phaseSpan / Math.abs(strip.rate)
  if (!strip.loop && elapsed > loopSpan + 1e-8) return
  const end = elapsed >= strip.duration - 1e-8
  const cycle = strip.loop ? Math.max(0, Math.floor((elapsed + (end ? -1e-8 : 1e-8)) / loopSpan)) : 0
  const start = strip.start + (cycle ? cycle * loopSpan : 0)
  const offset = (strip.rate < 0 ? strip.trimOut : strip.trimIn) - strip.rate * start
  const weight =
    strip.weight *
    envelope(elapsed, strip.fadeIn) *
    envelope(Math.min(strip.duration, strip.loop ? Infinity : loopSpan) - elapsed, strip.fadeOut)
  const sourceTime = Math.max(strip.trimIn, Math.min(strip.trimOut, seconds * strip.rate + offset))
  return { weight, sourceTime, offset, cycle }
}

export type ActionEvent = { name: string; time: number; sourceTime: number }
export type ActionWindow = {
  id: string
  action: Action
  start: number
  end: number
  speed: number
  offset: number
  mask: Strip['mask']
  events: ActionEvent[]
}

function appendEvents(w: ActionWindow, p: Person, length: number, strip?: Strip) {
  const { action, mask, speed, start, end, offset } = w
  if (speed === 0) return
  const lower = mask === 'lower' || mask === 'body'
  const arms = mask === 'arms' || mask === 'upper' || mask === 'body'
  const station = action === 'carry' || action === 'hoist' || action === 'receive'
  const place = (name: string, sourceTime: number, channel: 'arms' | 'lower' | 'face' | 'event') => {
    const time = (sourceTime - offset) / speed
    if (time < start - 1e-8 || time > end + 1e-8) return
    if (strip?.loop && time >= end - 1e-8 && time < strip.start + strip.duration - 1e-8) return
    if (strip && (stripAt(strip, time)?.weight ?? 0) < 1e-6) return
    if (
      channel !== 'event' &&
      p.strips?.some(
        (s, i) =>
          i > (strip ? p.strips!.indexOf(strip) : -1) &&
          !s.additive &&
          (s.mask === 'body' || s.mask === channel || (s.mask === 'upper' && channel !== 'lower')) &&
          (stripAt(s, time)?.weight ?? 0) > 0.5,
      )
    )
      return
    w.events.push({ name, time, sourceTime })
  }
  const actionTime = (t: number) => (station ? stationTime(t, length) : t)
  const step = (t: number, right: boolean) =>
    place(right ? 'right-step' : 'left-step', actionTime(t), 'lower')
  const event = (name: string, t: number) => place(name, actionTime(t), 'arms')
  const path = p.path
  if (lower) {
    if (action === 'operator') for (const s of ascent) step(s.time, s.side === 1)
    else if (action === 'carry') {
      for (let i = 1; i <= 16; i++) step(i / 2, i % 2 === 1)
      for (let i = 29; i <= 35; i++) step(i / 2, i % 2 === 1)
    } else if (action === 'receive') {
      for (let i = 1; i <= 12; i++) step(21 + i / 2, i % 2 === 1)
    } else if (!station && (action === 'walk' || path)) {
      const a = speed * start + offset,
        b = speed * end + offset
      const first = path?.[0].time ?? 0,
        last = path?.at(-1)?.time
      const delta = stepTime(p)
      const minimum = path ? Math.max(first, Math.min(a, b)) : Math.min(a, b)
      const maximum = last === undefined ? Math.max(a, b) : Math.min(last, Math.max(a, b))
      const from = Math.ceil((minimum - first) / delta - 1e-8)
      const to = Math.floor((maximum - first) / delta + 1e-8)
      for (let i = from; i <= to; i++) {
        const t = first + i * delta
        if (last !== undefined && (t <= first || t > last + 1e-8)) continue
        if (
          path &&
          path.some(
            (k, j) =>
              j > 0 &&
              path[j - 1].time < t &&
              k.time >= t &&
              k.position.every((v, n) => v === path[j - 1].position[n]) &&
              k.yaw === path[j - 1].yaw,
          )
        )
          continue
        step(t, Math.abs(i) % 2 === 1)
      }
    }
  }
  if (arms) {
    if (action === 'operator') {
      event('rail-grip', 8.4)
      event('rim-grip', 12.8)
      event('turn', 14)
      event('resistance', 16.3)
      event('stop', 21)
      event('rim-release', 24.8)
      event('rail-release', 27.5)
    } else if (action === 'carry') {
      event('arrive', 8)
      event('handoff', 11)
      event('release', 13)
    } else if (action === 'receive') {
      event('component-grip', 10)
      event('land', 31)
      event('component-release', 31.2)
      event('latch-grip', 33.85)
      event('ratchet-start', 34)
      event('ratchet-stroke', 34.88)
      event('ratchet-reset', 35.4)
      event('latch', 36.3)
      event('ratchet-return', 37.22)
      event('release', 38)
    } else if (action === 'hoist') {
      event('control-grip', 8)
      event('hook', 13)
      event('pin-engaged', 13.84)
      event('take-load', 14)
      event('lift', 17)
      event('traverse', 21)
      event('lower', 28)
      event('pin-open', 31.46)
      event('control-release', 35.6)
    } else if (action === 'reach') {
      event('grip', 1.3)
      event('release', 3)
    }
  }
  if ((action === 'speak' || action === 'hoist') && (mask === 'face' || mask === 'upper' || mask === 'body'))
    place('speak', action === 'speak' ? 0 : 13, 'face')
  for (const custom of strip?.events ?? []) place(custom.name, custom.time, 'event')
  w.events.sort((a, b) => a.time - b.time)
}

/** The base action and each active strip cycle in layer order. Source
 * seconds = scene seconds × speed + offset, even in reverse. Events carry
 * both times. The schedule uses the same phase map as the hoist solver. */
export function actionWindows(p: Person, duration: number, mechanism?: Mechanism): ActionWindow[] {
  if (!Number.isFinite(duration) || duration < 0 || duration > 86400)
    throw new Error('Choose a finite duration up to 24 hours.')
  const windows: ActionWindow[] = []
  const add = (w: ActionWindow, strip?: Strip) => {
    appendEvents(w, p, mechanism?.hoistTime ?? 14, strip)
    windows.push(w)
  }
  add({
    id: 'base',
    action: p.action,
    start: 0,
    end: duration,
    speed: p.speed,
    offset: p.offset,
    mask: 'body',
    events: [],
  })
  for (const strip of p.strips ?? []) {
    if (strip.muted || strip.weight === 0 || strip.start > duration) continue
    const length = strip.rate === 0 ? Infinity : (strip.trimOut - strip.trimIn) / Math.abs(strip.rate)
    const stop = Math.min(strip.start + strip.duration, duration)
    const cycles = strip.loop
      ? Math.min(256, Math.max(1, Math.ceil((stop - strip.start) / length - 1e-9)))
      : 1
    for (let i = 0; i < cycles; i++) {
      const start = strip.start + (i === 0 ? 0 : i * length)
      const offset = (strip.rate < 0 ? strip.trimOut : strip.trimIn) - strip.rate * start
      add(
        {
          id: strip.id,
          action: strip.action,
          start,
          end: Math.min(stop, start + length),
          speed: strip.rate,
          offset,
          mask: strip.mask,
          events: [],
        },
        strip,
      )
    }
  }
  return windows
}
