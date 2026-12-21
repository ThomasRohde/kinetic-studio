import { baseRate as R } from './schema'
import { partials, clamp, type Instrument } from './materials'
import type { Hit, Stream, Strike } from './events'
import { controls, cursor } from './curves'

/** One stateful dry voice. The caller requests exactly the remaining
 * samples, or a smaller slice. Offsets and envelopes stay voice-relative. */
export interface MonoReader {
  length: number
  read(out: Float32Array): void
}

interface Kernel {
  memory: WebAssembly.Memory
  _initialize(): void
  output(): number
  init(
    type: number,
    n: number,
    speed: number,
    stiffness: number,
    damping: number,
    mass: number,
    seed: number,
  ): void
  start(): void
  drop(): void
  texture(rough: number, slip: number, load: number): void
  block(speed: number): void
  mode(i: number, hz: number, weight: number, tail: number): void
}
const tau = 2 * Math.PI
export const sampleIndex = (seconds: number) => Math.round(seconds * R)
export function jitter(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    return seed / 2147483648
  }
}
const rail = [
  [156, 0.54, 0.074],
  [229, 0.86, 0.093],
  [286, 0.87, 0.068],
  [409, 0.59, 0.041],
  [521, 0.54, 0.051],
  [748, 0.6, 0.046],
  [889, 0.5, 0.057],
  [1051, 0.58, 0.035],
  [1303, 0.5, 0.041],
  [1786, 0.38, 0.032],
  [2336, 0.47, 0.026],
  [2941, 0.28, 0.018],
  [4206, 0.27, 0.019],
  [6589, 0.21, 0.013],
]
export class Pickup {
  private w: Kernel
  private frame: Float32Array
  constructor(module: WebAssembly.Module) {
    if (WebAssembly.Module.imports(module).length) throw Error('Unexpected external audio dependencies.')
    const w = (this.w = new WebAssembly.Instance(module).exports as unknown as Kernel)
    w._initialize()
    this.frame = new Float32Array(w.memory.buffer, w.output(), 128)
  }
  strike(hit: Hit, v: Strike, inst: Instrument, seed: number) {
    const mechanical = hit.kind === 'gear' || hit.kind === 'tick' || hit.kind === 'turn'
    const { body, settings } = inst,
      { hardness: hard, pitched } = v
    const p = hit.point
    const rand = jitter(seed)
    const location =
      settings.strike ??
      clamp(0.42 + 0.185 * Math.sin(p[0] * 0.049 + p[1] * 0.031 + p[2] * 0.08) + rand() * 0.035, 0.07, 0.93)
    const f = mechanical && !pitched ? clamp(v.hz * 0.48, 185, 725) * (1 + rand() * 0.035) : v.hz
    const modes = partials(
      v.decay ? { settings, body: { ...body, decay: v.decay } } : inst,
      f,
      pitched,
      location,
      mechanical,
    )
    const stiffness = 1.2e8 * 2 ** (8.35 * hard)
    const w = this.w
    const velocity = hit.contact ? clamp(hit.contact.approach * 0.001, 0.07, 2.1) : mechanical ? 0.53 : 0.84
    const speed = velocity * (1 + 0.045 * rand())
    // The Rapier impulse sets the audible energy. SDT's contact velocity
    // controls the spectra separately so hard hits excite brighter modes.
    w.init(
      0,
      modes.length,
      speed,
      stiffness,
      0.32 + 1.04 * (1 - hard),
      mechanical ? 0.003 : clamp(0.004 + v.weight * 0.092, 0.002, 0.013),
      seed,
    )
    modes.forEach(([hz, level, d], i) => w.mode(i, hz, level, d))
    w.start()
    const seconds = Math.max(0.038, ...modes.map((m) => m[2])) + 0.014
    const out = new Float32Array(sampleIndex(seconds))
    let peak = 0
    for (let i = 0; i < out.length; i += 128) {
      w.block(speed)
      for (let j = 0; j < 128 && i + j < out.length; j++) {
        const x = this.frame[j]
        peak = Math.max(peak, Math.abs(x))
        out[i + j] = x
      }
    }
    w.drop()
    const level =
      ((mechanical && !pitched ? 0.268 : 0.498) * (0.62 + 0.43 * hard) * v.strength) / Math.max(0.00002, peak)
    let hp = 0
    for (let i = 0; i < out.length; i++) {
      const a = out[i]
      hp += 0.005 * (a - hp)
      const edge = Math.min(1, i / 2, (out.length - 1 - i) / 512)
      out[i] = level * (a - hp) * edge
    }
    return out
  }
  surface(stream: Stream, inst: Instrument, seed: number, release: () => void): MonoReader {
    const { rough } = stream
    const path = cursor(controls(stream))
    const w = this.w
    const f = clamp((inst.body.baseHz / 800) ** 0.21, 0.68, 1.77)
    const travel = stream.kind === 'travel'
    const scale = travel ? 0.35 : 0.001
    const length = sampleIndex(stream.end - stream.time)
    const speed = (v: number) => Math.min(v * scale, 2)
    w.init(1, rail.length, speed(path.a.speed), 0, 0, 0.012, seed)
    rail.forEach(([h, a, d], i) => w.mode(i, h * f, a, d * (0.86 + 0.25 * inst.body.hard)))
    w.start()
    let position = 0,
      low = 0,
      mid = 0,
      load = 0,
      grain = 0
    const noise = jitter(seed ^ 0xf61bc3)
    const frame = new Float32Array(128)
    const advance = (i: number) => {
      const t = stream.time + (i + 128) / R
      const { a, b, u } = path.seek(t)
      const speedMs = speed(a.speed + u * (b.speed - a.speed))
      const slip = clamp((a.slip + u * (b.slip - a.slip)) * 0.001, 0, 2)
      const force = clamp(a.load + u * (b.load - a.load), 0, 3)
      load += 0.245 * (force - load)
      w.texture(rough, slip, load)
      w.block(speedMs)
      const wind = Math.min(0.09, 0.062 * slip ** 0.8) * load * (0.31 + rough)
      const level = stream.gain * (0.77 + 0.34 * rough)
      for (let j = 0; j < 128 && i + j < length; j++) {
        const x = noise()
        grain += (x - grain) * (0.3 + 0.23 * rough)
        low += 0.056 * (grain - low)
        const raw = this.frame[j]
        mid += 0.024 * (raw - mid)
        if (Math.abs(mid) < 1e-95) mid = 0
        const ring = 0.089 * Math.tanh((raw - 0.41 * mid) * (6600 / (1 + speedMs * 0.98)))
        const hiss = wind * (grain - low)
        frame[j] =
          level *
          (hiss + ring + low * 0.047 * load * speedMs) *
          Math.min(1, (i + j) / 220, (length - 1 - i - j) / 275)
      }
    }
    return {
      length,
      read(out) {
        for (let j = 0; j < out.length;) {
          const k = position % 128
          if (!k) advance(position)
          const n = Math.min(128 - k, out.length - j)
          out.set(frame.subarray(k, k + n), j)
          j += n
          position += n
        }
        if (position === length) {
          w.drop()
          release()
        }
      },
    }
  }
}
// Rotor, casing and brushes share a velocity curve. Integration is sample
// continuous and has no dependency on the current viewport frame rate.
export function motor(stream: Stream, seed: number): MonoReader {
  const length = sampleIndex(stream.end - stream.time),
    noise = jitter(seed)
  const { gain, rough, hz } = stream
  const path = cursor(controls(stream))
  let phase = 0,
    i = 0,
    z = 0,
    fan = 0,
    voice = 0,
    body = 0
  return {
    length,
    read(out) {
      for (let j = 0; j < out.length; j++, i++) {
        const t = stream.time + i / R
        const { a, b, u } = path.seek(t)
        z += 0.0023 * (a.speed + (b.speed - a.speed) * u - z)
        const f = clamp(hz * (0.22 + 0.78 * z), 18, 2800)
        phase = (phase + (tau * f) / R) % tau
        const x = noise()
        fan += 0.241 * (x - fan)
        voice += 0.041 * (fan - voice)
        body += 0.006 * (voice - body)
        // A stopped drive can stay idle for most of a long score. Preserve
        // rotor phase and the seeded airflow filters. Below this velocity even
        // the maximum gain would round to silence in the Float32 output.
        if (z < 1e-110) {
          z = 0
          out[j] = 0
          continue
        }
        const sin = Math.sin(phase),
          drive = sin + 0.33 * Math.sin(2 * phase + 0.05 * sin) + 0.16 * Math.sin(3 * phase)
        const teeth =
          (0.184 * Math.cos(phase * 6 + 0.14 * sin) + 0.069 * Math.cos(phase * 12 + 0.11 * sin)) *
          (0.8 + 0.2 * sin)
        const air =
          (0.46 * (fan - voice) + 0.46 * (voice - body)) *
          (0.62 + rough) *
          (0.87 + 0.22 * Math.sin(7 * phase))
        out[j] =
          gain *
          0.072 *
          (drive + teeth + air) *
          Math.sqrt(Math.min(2, z)) *
          Math.min(1, i / 480, (length - 1 - i) / 650)
      }
    },
  }
}
export function sampleVoice(
  data: Float32Array,
  v: Instrument,
  strength: number,
  seconds: number,
  drive?: Stream,
): MonoReader {
  const { settings: s } = v,
    clip = s.clip!
  const a = clamp(sampleIndex(clip.start ?? 0), 0, data.length - 1),
    b = clamp(sampleIndex(clip.end ?? data.length / R), a + 1, data.length)
  const rate = (clip.rate ?? 1) * 2 ** ((s.pitch ?? 0) / 12)
  const length = clip.loop ? sampleIndex(seconds) : Math.min(sampleIndex(seconds), Math.ceil((b - a) / rate))
  const path = drive && cursor(controls(drive))
  let i = 0,
    speed = 0
  return {
    length,
    read(out) {
      for (let k = 0; k < out.length; k++, i++) {
        const p = (i * rate) % (b - a),
          j = Math.floor(a + p),
          u = p - Math.floor(p)
        const edge = Math.min(1, p / 40, (b - a - p) / 60, (length - 1 - i) / 100, i / 28)
        if (path && drive) {
          const { a: first, b: next, u: fraction } = path.seek(drive.time + i / R)
          speed += 0.0023 * (first.speed + fraction * (next.speed - first.speed) - speed)
        }
        if (speed < 1e-110) speed = 0
        const level = drive ? Math.sqrt(Math.min(2, speed)) : 1
        out[k] = strength * level * edge * (data[j] + u * (data[Math.min(j + 1, b - 1)] - data[j]))
      }
    },
  }
}
