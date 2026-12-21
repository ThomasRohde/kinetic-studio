import { baseRate as R, type Mix } from './schema'
import { clamp, db } from './materials'
import { lerp, type Hit, type Score, type Stream, type SurfacePoint } from './events'
import { Pickup, motor, sampleVoice, sampleIndex } from './sdt'
import type { Camera, Vec3 } from '../core/schema'

export const MAX_VOICES = 40
export const MAX_VOICE_SECONDS = 480
export const meterRate = 25
export type Bank = Map<string, Float32Array>
type Segment = { offset: number; data: Float32Array; id: string; point: Vec3; path?: SurfacePoint[] }
export type Stems = { parts: Segment[]; limited: number; seconds: number; maxVoices: number }
export type AudioResult = {
  energy?: ReturnType<typeof import('./metering').energy>
  left: Float32Array
  right: Float32Array
  rate: number
  peak: number
  rms: number
  inputPeak: number
  over: number
  limited: number
  maxVoices: number
  seconds: number
  channels: { id: string; peak: number; levels: Float32Array }[]
}
export function generate(
  score: Score,
  module: WebAssembly.Module,
  mix: Mix,
  bank: Bank = new Map(),
  progress?: (f: number) => void,
): Stems {
  const kernel = new Pickup(module)
  const parts: Segment[] = []
  let limited = 0,
    seconds = 0,
    maxVoices = 0,
    work = 0
  const active: number[] = []
  const cues: ({ time: number; hit: Hit } | { time: number; stream: Stream })[] = [
    ...score.hits.map((hit) => ({ time: hit.time, hit })),
    ...score.streams.map((stream) => ({ time: stream.time, stream })),
  ]
  cues.sort((a, b) => a.time - b.time)
  for (const cue of cues) {
    const { time } = cue
    if (work++ % 16 === 0) progress?.(work / cues.length)
    for (let i = active.length - 1; i >= 0; i--) if (active[i] <= time) active.splice(i, 1)
    const produce = (id: string, point: Vec3, render: () => Float32Array, path?: SurfacePoint[]) => {
      if (seconds >= MAX_VOICE_SECONDS || active.length >= MAX_VOICES) {
        limited++
        return
      }
      const data = render()
      if (!data.length) return
      if (seconds + data.length / R > MAX_VOICE_SECONDS) {
        limited++
        return
      }
      parts.push({ offset: sampleIndex(time), data, id, point, path })
      active.push(time + data.length / R)
      maxVoices = Math.max(maxVoices, active.length)
      seconds += data.length / R
    }
    const seed = (mix.seed ?? 45985) ^ Math.imul(Math.round(time * 1000000), 2654435761)
    if ('hit' in cue) {
      const { hit } = cue
      for (const v of hit.strikes) {
        const id = v.sourceId,
          inst = score.instruments.get(id)!,
          clip = inst.settings.clip
        if (clip)
          produce(id, hit.point, () =>
            sampleVoice(bank.get(clip.assetId)!, inst, v.strength, score.duration - time),
          )
        if (!clip || clip.layer) produce(id, hit.point, () => kernel.strike(hit, v, inst, seed))
      }
    } else {
      const { stream: s } = cue,
        inst = score.instruments.get(s.sourceId)!,
        clip = inst.settings.clip
      const put = (fn: () => Float32Array) => produce(s.sourceId, s.points[0].point, fn, s.points)
      const driven = s.kind === 'motor' || s.kind === 'travel'
      if (driven && !s.points.some((p) => p.speed > 1e-8)) continue
      if (clip && s.kind !== 'surface')
        put(() => sampleVoice(bank.get(clip.assetId)!, inst, s.gain, s.end - s.time, driven ? s : undefined))
      if (!clip || clip.layer || s.kind === 'surface') {
        if (s.kind === 'motor' || s.kind === 'bed') put(() => motor(s, seed))
        else put(() => kernel.surface(s, inst, seed))
      }
    }
  }
  return { parts, limited, seconds, maxVoices }
}

function cameraAt(views: Score['cameras'], t: number): Camera {
  if (views.length === 1) return views[0].view
  const i = Math.min(views.length - 2, Math.max(0, Math.floor(t * 40)))
  const a = views[i],
    b = views[i + 1],
    u = clamp((t - a.time) / Math.max(0.0000001, b.time - a.time))
  return {
    ...a.view,
    position: lerp(a.view.position, b.view.position, u),
    target: lerp(a.view.target, b.view.target, u),
  }
}
/** Horizontal basis of the Z-up viewport. The center gain changes slowly
 * with camera range. Keep a direct sound on both channels even at the edge. */
export function stereo(view: Camera, at: Vec3, space: number) {
  const [x, y, z] = view.position,
    dx = view.target[0] - x,
    dy = view.target[1] - y
  const u = at[0] - x,
    v = at[1] - y,
    length = Math.hypot(u, v, at[2] - z)
  const right = (u * dy - v * dx) / Math.max(0.001, Math.hypot(dx, dy))
  const pan = 0.88 * Math.tanh((2.5 * right) / Math.max(28, length)) * space
  const gain = 1 + space * (clamp((820 / (350 + length)) ** 0.45, 0.42, 1.3) - 1)
  return [Math.sqrt(0.5 - 0.5 * pan) * gain, Math.sqrt(0.5 + 0.5 * pan) * gain]
}

const reflections = [
  [0.0063, 0.162],
  [0.0117, -0.14],
  [0.0191, 0.105],
  [0.0231, 0.101],
  [0.0319, 0.074],
  [0.0485, -0.076],
  [0.0627, 0.061],
  [0.0789, 0.047],
  [0.0924, -0.038],
  [0.1131, 0.026],
  [0.1467, 0.022],
  [0.177, 0.016],
  [0.2167, -0.013],
  [0.2911, 0.009],
  [0.363, 0.006],
]
function finish(left: Float32Array, right: Float32Array, mix: Mix, first: number, last: number) {
  const count = left.length
  const room = mix.room ?? 0.22
  if (room) {
    // Causal early reflections. Reverse iteration preserves dry inputs and
    // requires no second stereo pair. No feedback into the start of the movie.
    for (const [d, amp] of reflections) {
      const lag = sampleIndex(d),
        fac = amp * room * 1.75
      if (lag % 2) {
        for (let i = count - 1; i >= lag; i--) {
          left[i] += right[i - lag] * fac
          right[i] += left[i - lag] * fac
        }
      } else {
        for (let i = count - 1; i >= lag; i--) {
          left[i] += left[i - lag] * fac
          right[i] += right[i - lag] * fac
        }
      }
    }
  }
  const gain = mix.mute ? 0 : db(mix.gain ?? -1.5)
  let peak = 0,
    inputPeak = 0,
    over = 0,
    sum = 0
  for (let i = 0; i < count; i++) {
    const k = gain * Math.min(1, i / 50, (count - 1 - i) / 480)
    const l = left[i] * k,
      r = right[i] * k
    const raw = Math.max(Math.abs(l), Math.abs(r))
    if (!Number.isFinite(raw))
      throw Error('An unstable voice exceeded the audio range. Reduce the pitch or level.')
    if (i >= first && i < last) {
      inputPeak = Math.max(inputPeak, raw)
      if (raw > 1) over++
    }
    // Linked stereo soft knee, flat below -5 dB. The reconstructed movie
    // gets additional headroom for intersample peaks and lossy encoding.
    const post = raw <= 0.56 ? raw : 0.56 + 0.302 * Math.tanh((raw - 0.56) / 0.302)
    const factor = raw ? post / raw : 1
    left[i] = l * factor
    right[i] = r * factor
    peak = Math.max(peak, post)
    sum += left[i] * left[i] + right[i] * right[i]
  }
  return { peak, inputPeak, over, rms: Math.sqrt(sum / (2 * count)) }
}
export function mixdown(
  score: Score,
  stems: Stems,
  mix: Mix = {},
  view?: Camera,
  range?: { start: number; duration: number; rate: number },
): AudioResult {
  const n = sampleIndex(score.duration)
  // The renderer generates the prefix through the requested out point to
  // retain tails. Meter only the requested section, including active voices
  // sustained across the in point.
  const first = sampleIndex(range?.start ?? 0)
  const last = range ? Math.min(n, first + sampleIndex(range.duration)) : n
  if (first < 0 || last <= first || !Number.isSafeInteger(last))
    throw Error('Choose a non-empty sound range inside the timeline.')
  const ends: number[] = []
  let maxVoices = 0,
    seconds = 0
  const left = new Float32Array(n),
    right = new Float32Array(n)
  const levels = new Map<string, Float32Array>()
  const space = mix.spatial ?? 0.95,
    levelWidth = R / meterRate
  for (const { data, offset, id, point, path } of stems.parts) {
    let envelope = levels.get(id)
    if (!envelope) {
      envelope = new Float32Array(Math.ceil((last - first) / levelWidth))
      levels.set(id, envelope)
    }
    const end = Math.min(n - offset, data.length)
    const from = Math.max(first, offset)
    const to = Math.min(last, offset + end)
    if (to > from) {
      for (let j = ends.length - 1; j >= 0; j--) if (ends[j] <= from) ends.splice(j, 1)
      ends.push(to)
      seconds += (to - from) / R
      maxVoices = Math.max(maxVoices, ends.length)
    }
    const stationary = !path && (view || score.cameras.length === 1)
    let k = 0
    function gains(i: number) {
      const t = (offset + i) / R
      let pos = point
      if (path) {
        while (k + 1 < path.length && path[k + 1].time <= t) k++
        const a = path[k],
          b = path[k + 1]
        pos = b ? lerp(a.point, b.point, clamp((t - a.time) / (b.time - a.time))) : a.point
      }
      return stereo(view ?? cameraAt(score.cameras, t), pos, space)
    }
    let [l, r] = gains(0)
    for (let i = 0; i < end;) {
      const until = Math.min(end, i + 384)
      const [a, b] = stationary ? [l, r] : gains(until)
      const dl = (a - l) / (until - i),
        dr = (b - r) / (until - i)
      for (; i < until; i++) {
        const j = offset + i,
          s = data[i],
          cell = Math.floor((j - first) / levelWidth)
        left[j] += l * s
        right[j] += r * s
        if (cell >= 0 && j < last) envelope[cell] = Math.max(envelope[cell], Math.abs(s) * Math.max(l, r))
        l += dl
        r += dr
      }
    }
  }
  const channels = Array.from(levels, ([id, levels]) => ({ id, levels, peak: Math.max(...levels) })).filter(
    (c) => !range || c.peak > 0,
  )
  const result = {
    left,
    right,
    rate: R,
    ...finish(left, right, mix, first, last),
    limited: stems.limited,
    maxVoices,
    seconds,
    channels,
  }
  return range ? { ...result, ...section(result, range.rate, range.start, range.duration) } : result
}
// Output sample clocks other than 48 kHz use band-limited interpolation.
// Always render from t=0 before cropping, preserving excitation and tails.
export function section(
  audio: AudioResult,
  rate: number,
  start: number,
  duration: number,
): Pick<AudioResult, 'left' | 'right' | 'rate' | 'peak' | 'rms'> {
  const size = Math.round(duration * rate),
    first = sampleIndex(start)
  if (rate === R && first === 0 && size === audio.left.length) return audio
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    first < 0 ||
    first + sampleIndex(duration) > audio.left.length + 1
  )
    throw Error('Choose a non-empty sound range inside the timeline.')
  const left = new Float32Array(size),
    right = new Float32Array(size)
  if (rate === R) {
    left.set(audio.left.subarray(first, first + size))
    right.set(audio.right.subarray(first, first + size))
  } else {
    const filters = Array.from({ length: 512 }, (_, p) => {
      const weights = new Float32Array(24)
      let sum = 0
      for (let i = 0; i < 24; i++) {
        const delta = i - 11 - p / 512,
          x = ((Math.PI * delta * rate) / R) * 0.96
        const w = (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * delta) / 12))
        weights[i] = w
        sum += w
      }
      return weights.map((w) => w / sum)
    })
    for (let i = 0; i < size; i++) {
      const p = first + (i * R) / rate,
        j = Math.floor(p),
        w = filters[Math.min(511, Math.floor(512 * (p - j)))]
      let l = 0,
        r = 0
      for (let u = 0; u < 24; u++) {
        const index = j + u - 11
        if (index < 0 || index >= audio.left.length) continue
        l += audio.left[index] * w[u]
        r += audio.right[index] * w[u]
      }
      left[i] = clamp(l, -0.96, 0.96)
      right[i] = clamp(r, -0.96, 0.96)
    }
  }
  let peak = 0,
    sum = 0
  for (let i = 0; i < size; i++) {
    const l = left[i],
      r = right[i]
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    sum += l * l + r * r
  }
  return { rate, left, right, peak, rms: Math.sqrt(sum / (2 * size)) }
}
