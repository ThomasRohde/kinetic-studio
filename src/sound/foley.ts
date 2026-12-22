import { Matrix4, Vector3 } from 'three'
import { motionSource } from '../living/people/schema'
import { worldMatrices, evaluate } from '../core/motion'
import type { SceneDocument, Vec3 } from '../core/schema'
import { windAt } from '../living/schema'
import { actionWindows, stationTime } from '../living/people/clock'
import { evaluate as posture } from '../living/people/pose'
import { hoist, valve } from '../living/people/targets'
import { animalView, hoofEvents } from '../living/nature/paths'
import type { Hit, Score, SurfacePoint, Stream } from './events'
import { db, clamp } from './materials'
import { cursor } from './curves'
import { sampleIndex, jitter, type MonoReader } from './sdt'
import { baseRate as rate, MAX_CURVE_POINTS, MAX_STRIKES, MAX_SUSTAINS } from './schema'

export type Cue =
  | 'steelStep'
  | 'gravelStep'
  | 'grassStep'
  | 'hoof'
  | 'scuff'
  | 'grasp'
  | 'release'
  | 'ratchet'
  | 'hook'
  | 'latch'
  | 'wing'
  | 'call'
  | 'groan'
export type Layer = 'canopy' | 'meadow' | 'sleeve' | 'hoist' | 'spindle' | 'flow' | 'air'
const tau = 2 * Math.PI
const lerp = (a: number, b: number, u: number) => a + (b - a) * u
// Decay, fundamental, noise brightness, ringing fraction and grain.
const voices: Record<Cue, number[]> = {
  steelStep: [0.49, 104, 1010, 0.34, 0.29],
  gravelStep: [0.28, 84, 1280, 0.08, 0.54],
  grassStep: [0.24, 78, 3340, 0.05, 0.44],
  hoof: [0.27, 86, 625, 0.17, 0.21],
  scuff: [0.25, 94, 2480, 0.04, 0.57],
  grasp: [0.169, 183, 1200, 0.22, 0.33],
  release: [0.14, 250, 2210, 0.22, 0.21],
  ratchet: [0.26, 398, 2630, 0.64, 0.22],
  hook: [0.68, 182, 2850, 0.79, 0.19],
  latch: [0.42, 241, 2070, 0.77, 0.24],
  wing: [0.264, 103, 621, 0.021, 0.022],
  call: [1.35, 1810, 2460, 0.88, 0.08],
  groan: [1.79, 100, 620, 0.53, 0.2],
}
// Stamped steel floor. An initial heel excites two low plate modes. The
// delayed rubber forefoot has a distinct stick/slip transient. Its delay,
// high-frequency roll-off and loading vary per plant, with a fixed seed.
// The leading edge stays registered to the authored stance event.
function workBoot(hz: number, level: number, seed: number): MonoReader {
  const rand = jitter(seed ^ 0x2348f)
  const pause = 0.061 + 0.022 * rand(),
    load = 0.7 + 0.28 * rand(),
    flex = hz * (0.84 + 0.13 * rand())
  const duration = 0.46 + 0.034 * rand(),
    length = sampleIndex(duration)
  const highRate = 0.217 + 0.079 * rand(),
    midRate = 0.041 + 0.011 * rand()
  const plate = hz * (1.71 + 0.25 * rand()),
    surface = hz * (4.23 + 0.46 * rand())
  const shift = rand() * Math.PI,
    wear = 0.64 + 0.29 * rand()
  let high = 0,
    mid = 0,
    bass = 0,
    last = 0,
    i = 0
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        const t = i / rate,
          sole = t - pause,
          x = rand()
        high += (x - high) * highRate
        mid += (high - mid) * midRate
        bass += (mid - bass) * 0.013
        const rough = high - mid,
          body = mid - bass
        const contact = Math.min(1, t * 280)
        const flexion = Math.sin(tau * flex * (t + 0.0016 * (1 - Math.exp(-t * 190))))
        const heel =
          contact *
          (Math.exp(-t * 41) * (0.51 * flexion + 0.94 * body + 0.83 * bass) +
            Math.exp(-t * 77) * 0.28 * rough * wear)
        const tone = Math.sin(tau * t * plate + shift) * 0.12 + Math.sin(tau * t * surface) * 0.036
        const floor = contact * Math.exp(-t * 14) * (tone + 0.26 * body)
        const forefoot =
          sole > 0
            ? Math.min(1, sole * 165) *
              Math.exp(-sole * 29) *
              load *
              (0.36 * Math.sin(tau * sole * flex * 0.76) + 0.65 * body + 1.15 * bass + 0.47 * rough * wear)
            : 0
        const y = heel + floor + forefoot
        last += 0.62 * (y - last)
        out[n] = level * last * Math.min(1, (length - i) * 0.002)
      }
    },
  }
}
// Distinctive short contours with space for replies. Each note starts and
// ends at zero. A single phase accumulator survives every block boundary.
function woodlandCall(hz: number, level: number, seed: number): MonoReader {
  const rand = jitter(seed ^ 0x71affa)
  // onset, duration, first and last frequency, arc height and amplitude
  const phrase = [
    [
      [0, 0.143, 0.94, 1.3, 0.24, 0.8],
      [0.187, 0.084, 1.41, 1.09, 0.1, 0.76],
      [0.343, 0.206, 1.19, 0.86, 0.27, 0.54],
    ],
    [
      [0, 0.254, 0.71, 0.83, 0.14, 0.67],
      [0.42, 0.156, 0.66, 0.97, 0.18, 0.51],
    ],
    [
      [0, 0.08, 1.52, 1.32, 0.16, 0.63],
      [0.11, 0.087, 1.48, 1.34, 0.12, 0.6],
      [0.26, 0.152, 1.2, 1.51, 0.15, 0.69],
      [0.5, 0.105, 1.33, 1.03, 0.22, 0.48],
    ],
    [
      [0, 0.206, 1.15, 0.84, 0.21, 0.8],
      [0.3, 0.071, 1.18, 1.54, 0.09, 0.48],
      [0.531, 0.108, 1.31, 1.58, -0.12, 0.51],
      [0.69, 0.2, 1.71, 0.96, -0.24, 0.49],
    ],
  ][Math.floor((1 + rand()) * 2)]
  const pace = 1 + 0.13 * rand(),
    pitch = hz * (1 + 0.085 * rand())
  const notes = phrase.map(([start, duration, a, b, bend, load]) => ({
    start: sampleIndex(pace * start),
    size: sampleIndex(pace * duration),
    a: a + 0.041 * rand(),
    b: b + 0.041 * rand(),
    bend,
    load,
    tremolo: 19 + 12 * rand(),
  }))
  const length = notes.at(-1)!.start + notes.at(-1)!.size
  let i = 0,
    note = 0,
    phase = 0,
    air = 0
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        if (i >= notes[note].start + notes[note].size) note++
        const { start, size, a, b, bend, load, tremolo } = notes[note]
        if (i < start) {
          out[n] = 0
          continue
        }
        const u = (i - start) / (size - 1),
          t = (i - start) / rate
        air += 0.11 * (rand() - air)
        const trem = Math.sin(tau * t * tremolo)
        phase += (tau * pitch * (lerp(a, b, u) + bend * 4 * u * (1 - u) + 0.022 * trem + 0.016 * air)) / rate
        const envelope = Math.pow(Math.sin(Math.PI * u), 1.2) * load * (1.17 - 0.42 * u)
        out[n] =
          level *
          envelope *
          (0.426 * Math.sin(phase) + 0.064 * Math.sin(phase * 2) + 0.052 * air) *
          (0.904 + 0.096 * trem)
      }
    },
  }
}
// Slow loading and discontinuous slip. Short bursts excite inharmonic
// resonances of the support. Their tails can ring across several slips.
function beam(hz: number, level: number, seed: number): MonoReader {
  const rand = jitter(seed ^ 0x37b199c)
  const span = 0.69 + 0.28 * rand(),
    length = sampleIndex(span + 0.82)
  const modes = [0.53, 1.14, 2.52, 4.14, 6.54, 10.45, 17.07].map((r, k) => {
    const omega = ((hz * tau) / rate) * r * (1 + 0.07 * rand())
    const decay = Math.exp(-(7.25 + k * k * 0.92) / rate)
    return {
      gain: Math.sin(omega) * [0.0041, 0.0061, 0.0075, 0.0091, 0.0105, 0.0084, 0.0073][k],
      a: 2 * Math.cos(omega) * decay,
      b: decay * decay,
      prev: 0,
      now: 0,
    }
  })
  const contact = 13 + rand() * 5
  let i = 0,
    threshold = 0,
    gap = 0,
    grit = 0,
    drag = 0,
    air = 0
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        const t = i / rate,
          u = Math.min(1, t / span)
        const load = Math.pow(Math.sin(Math.PI * u), 1.24)
        const noise = rand()
        const v = load * (0.77 + 0.22 * Math.sin(35 * t) + 0.06 * Math.sin(106 * t) + 0.78 * u)
        threshold += (v * contact) / rate
        const strike = threshold > gap
        if (strike) {
          gap += 0.94 + 0.49 * rand()
          grit = load * (0.66 + 0.28 * rand())
        }
        air += 0.183 * (noise - air)
        drag += 0.016 * (air - drag)
        const impact = (strike ? 3.8 * grit : 0) + (air - 0.77 * drag) * (0.102 * load + 0.71 * grit)
        grit *= 0.9972
        let tone = 0
        for (const m of modes) {
          const next = m.a * m.now - m.b * m.prev + m.gain * impact
          m.prev = m.now
          m.now = next
          tone += next
        }
        out[n] =
          level *
          (tone + 0.74 * drag * load + 0.28 * grit * (noise - air)) *
          Math.min(1, (length - i) * 0.0004)
      }
    },
  }
}
export function foleyHit(kind: Cue, hz: number, level: number, seed: number): MonoReader {
  if (kind === 'groan') return beam(hz, level, seed)
  if (kind === 'call') return woodlandCall(hz, level, seed)
  if (kind === 'steelStep') return workBoot(hz, level, seed)
  if (kind === 'hook' || kind === 'latch' || kind === 'ratchet') return hardware(kind, hz, level, seed)
  const [seconds, base, tone, metal, grain] = voices[kind],
    random = jitter(seed),
    length = sampleIndex(seconds)
  const f = hz * (1 + 0.055 * random()),
    split = 1.89 + 0.31 * random(),
    body = f / base
  const hiss = Math.min(0.92, 1 - Math.exp((-tau * tone * body) / rate)),
    bass = 1 - Math.exp((-tau * f * 3) / rate)
  const boot = kind === 'gravelStep',
    hoof = kind === 'hoof' || kind === 'grassStep'
  const soft = kind === 'scuff' || kind === 'wing'
  let high = 0,
    low = 0,
    last = 0,
    phase = 0,
    grit = 0,
    i = 0
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        const t = i / rate,
          u = t / seconds,
          noise = random()
        if (noise > 0.996) grit = random()
        grit *= 0.974
        high += (noise - high) * hiss
        low += (high - low) * bass
        const pulse = kind === 'wing' ? Math.sin(Math.PI * u) ** 1.4 * 1.85 : 1
        const vibrato = 0.62 * Math.exp(-t * 143)
        phase += (tau / rate) * f * (1 + vibrato)
        const env =
          pulse *
          Math.min(1, t / (soft ? 0.057 : hoof ? 0.007 : 0.0025)) *
          Math.exp(-u * (soft ? 2.7 : 5.7)) *
          Math.min(1, (1 - u) * 24)
        const ring =
          0.47 * Math.sin(phase) +
          0.29 * Math.sin(split * phase) +
          0.14 * Math.sin(3.12 * phase) +
          0.08 * Math.sin(phase * body * 6.085)
        const thud = (0.7 * Math.sin(phase * 0.74) + low * 1.1) * Math.exp(-u * 16)
        const velvet = (high - low) * (1.3 + grain * grit * 6) + grain * (hoof ? 0.04 : 0.19) * (noise - last)
        last = noise
        const heel = (boot ? 1.13 : soft ? 0.06 : 0.63) * thud
        // Gravel shifts as the sole rolls on after the heel strike.
        const roll = boot ? 0.053 + 0.025 * (split - 1.6) : 0
        const late =
          t > roll && boot
            ? Math.exp(-(t - roll) * 21) * Math.min(1, (t - roll) * 160) * (0.48 * (high - low) + grit * 0.45)
            : 0
        out[n] =
          level *
          (env * (metal * ring + heel + velvet * (boot ? 0.51 : hoof ? 0.51 : 0.8)) +
            late * Math.min(1, (1 - u) * 30))
      }
    },
  }
}

/** The pawl excites a light steel spring. A seated latch adds a second
 * low, delayed blow and a decaying housing resonance. Ring modes are
 * intentionally inharmonic and preserve their pitch through each blow. */
function hardware(kind: 'ratchet' | 'hook' | 'latch', hz: number, level: number, seed: number): MonoReader {
  const rand = jitter(seed ^ 0x3e17),
    click = kind === 'ratchet',
    bolt = kind === 'latch'
  const root = hz * (click ? 1.12 : bolt ? 0.61 : 0.57)
  const seconds = click ? 0.041 : bolt ? 0.217 : 0.392
  const body = (click ? [0.66, 1.67, 3.98, 7.23, 9.21] : [0.67, 1.17, 2.38, 4.27, 8.48, 15.8, 20.56]).map(
    (f, i) => {
      const omega = (tau * f * root * (1 + rand() * 0.015)) / rate
      const radius = Math.exp(-(5.3 + i * (click ? 0.81 : 1.04)) / (seconds * rate))
      const gain = (click ? [0.055, 0.09, 0.1, 0.13, 0.08] : [0.39, 0.24, 0.085, 0.1, 0.064, 0.055, 0.044])[i]
      return {
        gain: gain * Math.sin(omega),
        a: 2 * radius * Math.cos(omega),
        b: radius * radius,
        prev: 0,
        now: 0,
      }
    },
  )
  let i = 0,
    v = 0,
    w = 0
  const bounce = sampleIndex((click ? 0.0061 : bolt ? 0.028 : 0.041) * (1 + 0.17 * rand()))
  const length = sampleIndex(seconds)
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        const noise = rand()
        v += (noise - v) * 0.37
        w += (v - w) * 0.117
        const spring =
          i === 0 ? 1 : i === bounce ? (bolt ? 0.75 : 0.48) : i === Math.round(1.63 * bounce) ? 0.23 : 0
        const t = i / rate
        const snap =
          Math.exp(-t * (click ? 441 : 181)) +
          (i >= bounce ? 0.43 * Math.exp((-(i - bounce) / rate) * 431) : 0)
        let y = 0
        for (const m of body) {
          const next = m.a * m.now - m.b * m.prev + m.gain * spring
          m.prev = m.now
          m.now = next
          y += next
        }
        out[n] =
          level *
          (y * (click ? 0.71 : 0.62) + snap * ((v - w) * (click ? 2.16 : 1.3) + noise * 0.16)) *
          Math.min(1, (length - i) / 150)
      }
    },
  }
}

/** Continuous layers retain filter memory across mixer blocks. Drive pressure,
 * wind and orientation come from the same clock as the visible motion. */
export function foleyLayer(s: Stream, seed: number): MonoReader {
  const random = jitter(seed ^ 0x617c2),
    length = sampleIndex(s.end - s.time),
    clock = cursor(s.points)
  const leaves = s.kind === 'canopy',
    grass = s.kind === 'meadow',
    cloth = s.kind === 'sleeve',
    line = s.kind === 'spindle'
  const motor = s.kind === 'hoist',
    flow = s.kind === 'flow',
    air = s.kind === 'air'
  let low = 0,
    mid = 0,
    high = 0,
    swell = 0,
    phi = 0,
    spark = 0,
    rustle = 0,
    branch = 0,
    pressure = 0,
    rub = 0,
    rattle = 0,
    i = 0
  const band = cloth ? 0.084 : grass ? 0.32 : leaves ? 0.123 : flow ? 0.104 : line ? 0.185 : 0.038
  return {
    length,
    read(out) {
      for (let n = 0; n < out.length; n++, i++) {
        const t = i / rate,
          { a, b, u } = clock.seek(s.time + t)
        const speed = lerp(a.speed, b.speed, u),
          load = lerp(a.load, b.load, u),
          v = random()
        const fade = Math.min(1, i / 3600, (length - i) / 5600)
        high += (v - high) * band
        mid += (high - mid) * 0.045
        low += (mid - low) * 0.009
        swell += (low - swell) * 0.00067
        if (v > 0.99955) spark = 0.65 + random() * 0.45
        spark *= 0.9991
        // Smooth both sides of rustling transients. An instantaneous
        // noise gate makes a windy canopy sound like a chain of impacts.
        const landscape = grass || leaves
        if (landscape) {
          rustle += (spark - rustle) * 0.0017
          branch += (swell - branch) * 0.000141
          pressure += (mid - low - pressure) * 0.024
        }
        const shimmer = 0.65 + 0.24 * Math.cos(2.6 * t + 0.6 * speed) + 0.11 * Math.sin(13 * t)
        const grit = (high - mid) * (landscape ? 0.82 + rustle * 0.98 : 1 + spark * 3.1)
        const airPressure = (low - swell) * 3.2 + (mid - low) * 0.4
        phi +=
          (tau *
            s.hz *
            (1 +
              (motor ? 0.34 : line ? 0.018 : 0.001) * speed +
              0.009 * Math.sin(t * 7) +
              (line ? 0.11 * v : 0))) /
          rate
        // Dry threads chatter against the packing under load. Vary friction
        // from one catch to the next without changing the note of the pump.
        if (line) {
          rub += (v - rub) * 0.0023
          if (v > 0.99969) rattle = 0.51 + 0.42 * random()
          rattle *= 0.99942
        }
        const motion = Math.sin(phi) * 0.34 + Math.sin(phi * 2.018) * 0.185 + Math.sin(phi * 6.1) * 0.067
        const y = motor
          ? motion * 0.8 + high * 0.39
          : line
            ? airPressure * 0.59 +
              (mid * 1.35 + grit * 0.57 + motion * 0.17) * (0.41 + rattle + Math.abs(rub) * 14)
            : cloth
              ? (grit * 0.45 + mid * 0.46) * shimmer
              : flow
                ? mid * 0.94 + high * 0.29 + airPressure * 0.68 + motion * 0.074
                : air
                  ? airPressure * 1.42 + motion * 0.14
                  : grass
                    ? grit * 0.138 * shimmer + mid * 0.31 + pressure * 0.16
                    : airPressure * (0.84 + 0.16 * shimmer) +
                      shimmer * grit * 0.27 +
                      (swell - branch) * 2.7 +
                      pressure * 0.37
        out[n] = fade * s.gain * y * load
      }
    },
  }
}
export function livingScore(score: Score, doc: SceneDocument, active: Set<string>) {
  if (!doc.climate) return
  const d = score.duration,
    climate = doc.climate
  const placements = new Map(doc.nodes.map((n) => [n.id, n]))
  const animated = new Set(doc.motions.filter((m) => m.enabled).map((m) => m.targetId))
  for (const item of doc.constraints ?? []) if (item.enabled) animated.add(item.targetId)
  let rest: ReturnType<typeof worldMatrices> | undefined
  let knots = score.streams.reduce((sum, c) => sum + c.points.length, 0)
  const sourceSeed = doc.sound?.mix?.seed ?? 45985
  for (const id of active) {
    const node = placements.get(id),
      r = node?.living
    if (!node || !r) continue
    // Calibrated foreign rigs keep the source action's sole and grip markers.
    // Plain animation clips have no inferred material or contact schedule.
    const foreign = r.kind === 'model' ? r.options.retarget : undefined
    if (r.kind === 'model' && (!foreign?.sockets || foreign.weight === 0)) continue
    const heading = foreign && new Matrix4().makeRotationZ((foreign.heading * Math.PI) / 180)
    const voice = score.instruments.get(id)!,
      settings = voice.settings
    if (settings.foley === false) continue
    const changed = (target: string) => {
      let current = placements.get(target)
      while (current) {
        if (animated.has(current.id)) return true
        current = current.parentId ? placements.get(current.parentId) : undefined
      }
      return !!doc.physics?.bake
    }
    const moving = changed(id)
    const matrix = (t: number) =>
      moving ? worldMatrices(doc, evaluate(doc, t)).get(id)! : (rest ??= worldMatrices(doc)).get(id)!
    const transform = (t: number, p: Vec3) => {
      const point = new Vector3(...p)
      if (heading) point.applyMatrix4(heading)
      return point.applyMatrix4(matrix(t)).toArray()
    }
    const gain = db((settings.gain ?? 0) + 10.5) * (foreign?.weight ?? 1),
      pitch = 2 ** ((settings.pitch ?? 0) / 12)
    const seed = [...id].reduce((x, c) => Math.imul(x ^ c.charCodeAt(0), 16777619), sourceSeed)
    const random = jitter(seed)
    function trigger(kind: Cue, time: number, point: Vec3, level: number, marker: string = kind) {
      if (time < 0 || time >= d || level <= 0) return
      if (score.hits.length >= MAX_STRIKES) {
        score.dropped++
        return
      }
      const hz = voices[kind][1] * pitch * (1 + random() * 0.052)
      const hit: Hit = {
        time,
        kind,
        marker,
        point: transform(time, point),
        strikes: [
          {
            sourceId: id,
            hz,
            weight: 0.04,
            hardness: 0.42,
            pitched: false,
            strength: gain * level * (1 + random() * 0.087),
          },
        ],
      }
      score.hits.push(hit)
    }
    function layer(
      kind: Layer,
      hz: number,
      level: number,
      sample: (t: number) => [Vec3, number, number],
      perSec = 6,
    ) {
      if (d <= 0) return
      const count = Math.ceil(d * perSec)
      if (knots + count + 1 > MAX_CURVE_POINTS || score.streams.length >= MAX_SUSTAINS) {
        score.dropped++
        return
      }
      const points: SurfacePoint[] = []
      let maximum = 0
      for (let j = 0; j <= count; j++) {
        const time = Math.min(d, j / perSec),
          [p, speed, load] = sample(time)
        maximum = Math.max(maximum, load)
        points.push({ time, point: transform(time, p), speed, load, direction: 1, slip: 0 })
      }
      if (maximum < 1e-6) return
      score.streams.push({
        sourceId: id,
        kind,
        time: 0,
        end: d,
        points,
        hz: hz * pitch,
        gain: level * gain,
        rough: 0.4,
      })
      knots += points.length
    }
    if (r.kind === 'person' || r.kind === 'model') {
      const p = r.kind === 'person' ? r.options : motionSource(foreign!),
        linked = r.mechanismId ? placements.get(r.mechanismId)?.living : undefined
      const machine = linked?.kind === 'mechanism' ? linked.options : undefined
      const linkAt = (t: number) => {
        if (!machine || !r.mechanismId) return
        const frames =
          moving || changed(r.mechanismId)
            ? worldMatrices(doc, evaluate(doc, t))
            : (rest ??= worldMatrices(doc))
        const matrix = frames.get(id)!.clone().invert().multiply(frames.get(r.mechanismId)!)
        if (heading) matrix.premultiply(heading.clone().invert())
        return { mechanism: machine, matrix }
      }
      const feet = (t: number, side: number, steel = false) => {
        if (t < 0 || t >= d) return
        const joint = side > 0 ? 'RightFoot' : 'LeftFoot'
        const now = posture(p, t, linkAt(t))
        const pos = now.contacts.find((c) => c.joint === joint)?.achieved
        if (!pos) return
        const back = Math.max(0, t - 0.11)
        const lead = posture(p, back, linkAt(back)).frames[joint].point
        const delta = lead.clone().sub(now.frames[joint].point)
        const drop = clamp(Math.abs(delta.z) / 70)
        const scrape = clamp(Math.hypot(delta.x, delta.y) / 110)
        const pressure = (0.69 + drop * 0.29 + scrape * 0.13) * (1 + 0.12 * random() - 0.038 * side)
        const surface = settings.ground ?? (steel ? 'steel' : p.ground ? 'grass' : 'gravel')
        trigger(
          surface === 'steel' ? 'steelStep' : surface === 'grass' ? 'grassStep' : 'gravelStep',
          t,
          pos,
          (surface === 'steel' ? 0.51 : 0.42) * (p.height / 1780) * pressure,
          joint + ' · ' + surface,
        )
        trigger(
          'scuff',
          t - 0.055 - 0.056 * scrape,
          pos,
          0.029 + 0.072 * scrape + 0.015 * random(),
          joint + ' · roll',
        )
      }
      for (const window of actionWindows(p, d, machine)) {
        for (const { name, time, sourceTime } of window.events) {
          if (name === 'right-step' || name === 'left-step') {
            const steel =
              window.action === 'operator'
                ? sourceTime >= 3
                : window.action === 'carry' || window.action === 'receive'
            feet(time, name === 'right-step' ? 1 : -1, steel)
          } else if (/(^|-)(grip|release)$/.test(name)) {
            const release = name.endsWith('release') !== window.speed < 0
            const hand = name.startsWith('rail-') ? 'LeftHand' : 'RightHand'
            const pose = posture(p, time, linkAt(time))
            trigger(
              release ? 'release' : 'grasp',
              time,
              foreign
                ? (pose.contacts.find((c) => c.joint === hand)?.requested ??
                    pose.frames[hand].point.toArray())
                : pose.frames[hand].point.toArray(),
              release ? 0.17 : 0.21,
              name,
            )
          }
        }
      }
      if (p.jacket && !foreign) {
        let before: Vector3 | undefined
        layer(
          'sleeve',
          160,
          0.079,
          (t) => {
            const position = posture(p, t, linkAt(t)).frames.RightHand.point
            const movement = before ? clamp(position.distanceTo(before) / 82) : 0
            before = position
            return [position.toArray(), movement, 0.06 + 0.019 * windAt(climate, t) + movement * 0.84]
          },
          9,
        )
      }
    } else if (r.kind === 'mechanism') {
      const m = r.options
      if (m.kind === 'valve') {
        const center: Vec3 = [120, 615 + m.valveOffset, 1820]
        layer(
          'spindle',
          145,
          0.27,
          (t) => {
            const v = valve(t, m),
              speed = Math.abs(valve(t + 0.035, m).angle - valve(t - 0.035, m).angle) / 2
            return [v.rim.point.toArray(), speed, Math.sqrt(speed)]
          },
          16,
        )
        layer('flow', 48, 0.236, (t) => [center, 1, 0.05 + Math.abs(valve(t, m).pressure) * 0.9], 5)
        layer('air', 50, 0.161, (t) => [[-4000, 0, 3200], windAt(climate, t), 0.86], 3)
        for (const time of [14.08, 16.3, 16.78, 18.42, 20.98])
          if (m.angle) trigger('ratchet', time, center, time > 20 ? 0.42 : 0.16)
      } else {
        const map = (t: number) => stationTime(t, m.hoistTime)
        layer(
          'hoist',
          102,
          0.235,
          (t) => {
            const a = hoist(t - 0.03125, m),
              b = hoist(t + 0.03125, m)
            const speed = Math.min(2, a.hook.point.distanceTo(b.hook.point) / 14)
            return [a.hook.point.toArray(), speed, Math.sqrt(speed)]
          },
          16,
        )
        layer('air', 56, 0.135, (t) => [[1800, 2750, 2200], windAt(climate, t), 1], 4)
        for (const time of [8.8, 11, 13, 13.84, 14, 17, 21, 27, 31, 31.46, 34, 36.3]) {
          const t = map(time),
            h = hoist(t, m)
          trigger(
            time >= 34 ? 'latch' : time === 13 || time === 31 ? 'hook' : 'ratchet',
            t,
            (time >= 34 ? h.lock : h.load).point.toArray(),
            time === 36.3 ? 0.69 : time === 31 ? 0.68 : time === 13 ? 0.61 : 0.3,
            h.owner + (time >= 34 ? ' · lock' : ' · transfer'),
          )
        }
        // The pawl rides over the gear only on recovery. Use the same
        // eased reverse stroke and station clock as the animated wrench.
        for (const [from, to] of [
          [34.88, 35.4],
          [36.4, 37.22],
        ]) {
          for (let tooth = 0; tooth < 7; tooth++) {
            const u = Math.acos(1 - (2 * (tooth + 0.5)) / 7) / Math.PI
            const time = map(lerp(from, to, u))
            const h = hoist(time, m)
            trigger(
              'ratchet',
              time,
              h.lock.point.toArray(),
              (from > 36 ? 0.098 : 0.135) * (1 - 0.18 * u),
              'Return stroke · pawl ' + (tooth + 1),
            )
          }
        }
      }
    } else if (r.kind === 'tree' || r.kind === 'terrain') {
      const ground = r.kind === 'terrain'
      const span = ground ? Math.min(r.options.width * 0.22, 27000) : 300
      const leaves = ground ? r.options.trees > 0 : !['grass', 'rock'].includes(r.options.species)
      const air = (t: number) => Math.min(1.38, windAt(climate, t) * r.options.windResponse * 0.142)
      for (const side of [-1, 1])
        layer(
          leaves ? 'canopy' : 'meadow',
          66,
          ground ? 0.34 : 0.24,
          (t) => [
            [side * span, side * 6400, leaves ? 4850 : 160],
            windAt(climate, t),
            air(t) * (0.76 + 0.22 * Math.sin(t * 0.92 + side * 2.2)),
          ],
          8,
        )
      if (ground && r.options.groundCover > 0)
        layer('meadow', 180, 0.175, (t) => [[1200, -6600, 178], windAt(climate, t), air(t)], 8)
      if (ground)
        for (let t = 2.3; t < d; t += 12.8 + random() * 4.5)
          trigger(
            'call',
            t,
            [random() * span, random() * span, 6150],
            0.084 + random() * 0.024,
            'Distant woodland',
          )
      if (ground && r.options.preset === 'industrial')
        for (const t of [19.9, 37.3, 49.5, 65.2])
          trigger('groan', t, [27500, 4750, 37000], 0.23 + 0.025 * windAt(climate, t), 'Wind load')
    } else if (r.kind === 'animal' && r.options.species === 'raven') {
      const a = r.options
      // Inverse of the raven's piecewise cycle clock. Centre the
      // downstroke at phase 0.5. Wind noise peaks just after the onset.
      if (a.motion === 'fly')
        for (let phase = 0.5; phase < 21; phase++) {
          const age = phase <= 3.46 ? phase / 3.46 : (phase - 0.21) / 3.25
          const t = a.takeoff + age
          if (t >= d) break
          const bird = animalView(a, t)
          const u = clamp((0.5 + 0.5 * Math.cos(t * 1.33 + bird.variation) - 0.28) / 0.36)
          const effort = 0.21 + 0.79 * u * u * (3 - 2 * u)
          trigger(
            'wing',
            t,
            bird.position,
            (0.75 + 0.17 * random()) * Math.exp(-age * 0.47) * effort,
            'Wing downstroke',
          )
        }
    } else {
      const focus = r.kind === 'herd' ? 'member-' + r.options.hero : 'member-0'
      let last = -1,
        previous = -1
      for (const event of hoofEvents(r.options, 16384)) {
        const { time, position, id: member, intensity } = event
        if (time >= d) break
        const hero = member === focus
        // Keep every hero contact and a sparse, deterministic perspective layer.
        if (!hero && (time - last < 0.135 || random() < 0.63)) continue
        if (hero && time - previous < 0.027) continue
        if (hero) previous = time
        else last = time
        trigger('hoof', time, position, (hero ? 0.59 : 0.181) * intensity, member + ' · ' + event.foot)
        if (hero && random() > 0.32)
          trigger('grassStep', time + 0.014, position, 0.121 * intensity, member + ' · grass')
      }
    }
  }
}
