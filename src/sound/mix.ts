import { baseRate as R, DEFAULT_REFERENCE, MAX_VOICES, type Mix } from './schema'
import { clamp, db } from './materials'
import { lerp, type Score } from './events'
import { sampleIndex, type MonoReader } from './sdt'
import type { Camera, Vec3 } from '../core/schema'
import type { Stems, Segment } from './voices'
import { cursor } from './curves'
import { delivery, type Block, type Range } from './resample'
import { spaceStage } from './space'
import { trackStage } from './tracks'

export { MAX_VOICES } from './schema'
export { generate, type Bank, type Stems } from './voices'
export { section } from './resample'
export const meterRate = 25
export type AudioResult = {
  energy?: ReturnType<typeof import('./metering').energy>
  left: Float32Array
  right: Float32Array
  rate: number
  peak: number
  rms: number
  inputPeak: number
  over: number
  /** Stereo sample frames above the linked soft knee. */
  compressedFrames?: number
  limited: number
  maxVoices: number
  seconds: number
  channels: { id: string; peak: number; levels: Float32Array }[]
}
type Statistics = Omit<AudioResult, 'energy' | 'left' | 'right' | 'rate'>
/** One layer of the mix. The direct sound, the room and the soundtrack add up
 * to the whole mix before the final soft limiter. */
export type Stem = 'machine' | 'direct' | 'room' | 'soundtrack'
type RenderControl = {
  stem?: Stem
  blockSize?: number
  strict?: boolean
  progress?: (value: number) => void
}

export function cameraAt(views: Score['cameras'], t: number): Camera {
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
export function stereo(view: Camera, at: Vec3, space: number, closeRange?: number) {
  const [x, y, z] = view.position,
    dx = view.target[0] - x,
    dy = view.target[1] - y
  const u = at[0] - x,
    v = at[1] - y,
    length = Math.hypot(u, v, at[2] - z)
  const right = (u * dy - v * dx) / Math.max(0.001, Math.hypot(dx, dy))
  const pan = 0.88 * Math.tanh((2.5 * right) / Math.max(28, length)) * space
  let gain = 1 + space * (clamp((820 / (350 + length)) ** 0.45, 0.42, 1.3) - 1)
  // Preserve the established machinery and room perspective. Soft footfalls
  // recede into the wind in an aerial shot, with no abrupt hearing radius.
  if (closeRange) {
    const excess = Math.max(0, length / closeRange - 1)
    gain *= 1 - space * (1 - 1 / (1 + excess * excess))
  }
  return [Math.sqrt(0.5 - 0.5 * pan) * gain, Math.sqrt(0.5 + 0.5 * pan) * gain]
}

/** Where the microphone is. A long lens far away sees, and should hear, the
 * same close-up as a short lens near the part. */
export interface Microphone {
  amount: number
  reference: number
}
const plain = Math.tan((18 * Math.PI) / 180)
/** Level and side of the direct sound, and how much treble the air keeps. */
export function perspective(view: Camera, at: Vec3, space: number, mic: Microphone, closeRange?: number) {
  const [x, y, z] = view.position
  const lens = view.projection === 'orthographic' ? 1 : Math.tan((view.fov * Math.PI) / 360) / plain
  const away = Math.max(1, Math.hypot(at[0] - x, at[1] - y, at[2] - z) * lens) / mic.reference
  const level = clamp(away ** -mic.amount, 0.06, 2.8)
  // Pan as before, without the fixed distance curve of stereo().
  const [l, r] = stereo(view, at, space, closeRange)
  const norm = Math.hypot(l, r)
  const treble = away > 1 ? clamp(away ** (-0.8 * mic.amount), 0.12, 1) : 1
  return { l: l / norm, r: r / norm, level, treble, away }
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

/** Each tap reads the input of that stage, before its own delayed copy.
 * A short circular buffer per tap reproduces the previous whole-take
 * reverse traversal, including cross-channel paths and their tails. */
function roomStage(room: number) {
  const taps = room
    ? reflections.map(([d, amp]) => {
        const lag = sampleIndex(d)
        return { lag, fac: amp * room * 1.75, l: new Float32Array(lag), r: new Float32Array(lag), cursor: 0 }
      })
    : []
  return (left: Float32Array, right: Float32Array) => {
    for (const tap of taps) {
      const { l, r, fac, lag } = tap
      let k = tap.cursor
      for (let i = 0; i < left.length; i++) {
        const a = left[i],
          b = right[i]
        left[i] += l[k] * fac
        right[i] += r[k] * fac
        l[k] = lag % 2 ? b : a
        r[k] = lag % 2 ? a : b
        if (++k === lag) k = 0
      }
      tap.cursor = k
    }
  }
}

type Wet = { left: Float32Array; right: Float32Array }
function spatialVoice(
  score: Score,
  segment: Segment,
  voice: MonoReader,
  length: number,
  envelope: Float32Array,
  first: number,
  last: number,
  space: number,
  view: Camera | undefined,
  wet: Wet | undefined,
  mic: Microphone | undefined,
) {
  const { offset, point, path } = segment
  const stationary = !path && (view || score.cameras.length === 1)
  const position = path && cursor(path)
  function gains(i: number) {
    const t = (offset + i) / R
    let at = point
    if (position) {
      const { a, b, u } = position.seek(t)
      at = a === b ? a.point : lerp(a.point, b.point, u)
    }
    const eye = view ?? cameraAt(score.cameras, t)
    if (!mic) {
      const [a, b] = stereo(eye, at, space, segment.closeRange)
      return [a, b, a * send, b * send]
    }
    const p = perspective(eye, at, space, mic, segment.closeRange)
    treble = p.treble
    // The room hears the source itself, however far the microphone is.
    return [p.l * p.level, p.r * p.level, p.l * send, p.r * send]
  }
  const send = wet ? db(score.instruments.get(segment.id)?.settings.send) : 0
  let treble = 1,
    soft = 0
  let [l, r, wl, wr] = gains(0)
  let i = 0,
    until = 0,
    dl = 0,
    dr = 0,
    dwl = 0,
    dwr = 0
  return (start: number, left: Float32Array, right: Float32Array, scratch: Float32Array) => {
    const stop = Math.min(length, start + left.length - offset)
    const begin = i
    voice.read(scratch.subarray(0, stop - begin))
    while (i < stop) {
      // Pan ramps stay anchored at this voice's original attack. A worker
      // request can end anywhere inside a ramp without moving its endpoints.
      if (i === until) {
        until = Math.min(length, i + 384)
        const [a, b, c, d] = stationary ? [l, r, wl, wr] : gains(until)
        const span = until - i
        dl = (a - l) / span
        dr = (b - r) / span
        dwl = (c - wl) / span
        dwr = (d - wr) / span
      }
      const end = Math.min(stop, until)
      for (; i < end; i++) {
        const j = offset + i
        let s = scratch[i - begin]
        if (wet) {
          wet.left[j - start] += wl * s
          wet.right[j - start] += wr * s
          wl += dwl
          wr += dwr
        }
        if (mic) {
          soft += treble * (s - soft)
          s = soft
        }
        left[j - start] += l * s
        right[j - start] += r * s
        if (j >= first && j < last) {
          const cell = Math.floor((j - first) / (R / meterRate))
          envelope[cell] = Math.max(envelope[cell], Math.abs(s) * Math.max(l, r))
        }
        l += dl
        r += dr
      }
    }
    return i < length
  }
}

/** Pull-based, deterministic stereo mixer. Work for the next block begins
 * only when its consumer asks for it. No timeline-length dry arrays and
 * no resets of oscillators, controls or spatial and room history. */
export function* mixBlocks(
  score: Score,
  stems: Stems,
  mix: Mix = {},
  view?: Camera,
  range?: Range,
  control: RenderControl = {},
): Generator<Block, Statistics> {
  const blockSize = control.blockSize ?? 12000
  if (!Number.isInteger(blockSize) || blockSize < 1 || blockSize > R)
    throw Error('Choose an audio block from one sample through one second.')
  const n = sampleIndex(score.duration)
  const { first, last, add } = delivery(n, range ?? { rate: R, start: 0, duration: score.duration })
  const room = roomStage(mix.space ? 0 : (mix.room ?? 0.22))
  const answer = mix.space && spaceStage(mix.space, mix.room ?? 0.22)
  const wet = answer && { left: new Float32Array(blockSize), right: new Float32Array(blockSize) }
  const mic = mix.perspective
    ? { amount: mix.perspective, reference: mix.reference ?? DEFAULT_REFERENCE }
    : undefined
  const gain = mix.mute ? 0 : db(mix.gain ?? -1.5)
  const { stem } = control
  const tracks = stems.tracks?.length ? trackStage(stems.tracks) : undefined
  const levels = new Map<string, Float32Array>()
  const scratch = new Float32Array(blockSize)
  const ends: number[] = []
  let playing: ReturnType<typeof spatialVoice>[] = []
  let next = 0,
    limited = 0,
    maxVoices = 0,
    seconds = 0,
    inputPeak = 0,
    over = 0,
    compressedFrames = 0,
    peak = 0,
    sum = 0,
    count = 0
  for (let base = 0; base < n; base += blockSize) {
    const stop = Math.min(n, base + blockSize)
    const left = new Float32Array(stop - base),
      right = new Float32Array(stop - base)
    playing = playing.filter((play) => play(base, left, right, scratch))
    // Same cue order and Float32 summation as in a one-shot render.
    while (next < stems.parts.length && stems.parts[next].offset < stop) {
      const part = stems.parts[next++]
      const { id, offset } = part
      for (let j = ends.length - 1; j >= 0; j--) if (ends[j] <= offset) ends.splice(j, 1)
      if (ends.length >= MAX_VOICES) {
        if (control.strict)
          throw Error(
            'More than ' +
              MAX_VOICES +
              ' simultaneous voices at ' +
              (offset / R).toFixed(3) +
              ' s. Shorten overlapping decays or separate the cues.',
          )
        limited++
        continue
      }
      const voice = part.open()
      const length = Math.min(n - offset, voice.length)
      if (length <= 0) continue
      ends.push(offset + length)
      const from = Math.max(first, offset),
        to = Math.min(last, offset + length)
      if (to > from) {
        seconds += (to - from) / R
        maxVoices = Math.max(maxVoices, ends.filter((t) => t > from).length)
      }
      let envelope = levels.get(id)
      if (!envelope) {
        envelope = new Float32Array(Math.ceil((last - first) / (R / meterRate)))
        levels.set(id, envelope)
      }
      const play = spatialVoice(
        score,
        part,
        voice,
        length,
        envelope,
        first,
        last,
        mix.spatial ?? 0.95,
        view,
        wet,
        mic,
      )
      if (play(base, left, right, scratch)) playing.push(play)
    }
    const direct = stem === 'direct' || stem === 'room' ? [left.slice(), right.slice()] : undefined
    if (answer && wet) {
      answer(left, right, wet.left, wet.right)
      wet.left.fill(0)
      wet.right.fill(0)
    } else room(left, right)
    if (direct && stem === 'direct') {
      left.set(direct[0])
      right.set(direct[1])
    } else if (direct)
      for (let i = 0; i < left.length; i++) {
        left[i] -= direct[0][i]
        right[i] -= direct[1][i]
      }
    if (tracks && (!stem || stem === 'soundtrack')) {
      const music = { left: new Float32Array(left.length), right: new Float32Array(left.length) }
      tracks(base, { left, right }, music)
      for (let i = 0; i < left.length; i++) {
        left[i] = stem ? music.left[i] : left[i] + music.left[i]
        right[i] = stem ? music.right[i] : right[i] + music.right[i]
      }
    } else if (stem === 'soundtrack') {
      left.fill(0)
      right.fill(0)
    }
    for (let i = 0; i < left.length; i++) {
      const frame = base + i
      const k = gain * Math.min(1, frame / 50, (n - 1 - frame) / 480)
      const l = left[i] * k,
        r = right[i] * k
      const raw = Math.max(Math.abs(l), Math.abs(r))
      if (!Number.isFinite(raw))
        throw Error('An unstable voice exceeded the audio range. Reduce the pitch or level.')
      if (frame >= first && frame < last) {
        inputPeak = Math.max(inputPeak, raw)
        if (raw > 1) over++
        if (raw > 0.56) compressedFrames++
      }
      // Layers stay linear, so that a mixer can add them again.
      const post = stem || raw <= 0.56 ? raw : 0.56 + 0.302 * Math.tanh((raw - 0.56) / 0.302)
      const factor = raw ? post / raw : 1
      left[i] = l * factor
      right[i] = r * factor
      if (!range) peak = Math.max(peak, post)
    }
    const block = add(base, left, right)
    control.progress?.(stop / n)
    if (!block) continue
    for (let i = 0; i < block.left.length; i++) {
      const l = block.left[i],
        r = block.right[i]
      if (range) peak = Math.max(peak, Math.abs(l), Math.abs(r))
      sum += l * l + r * r
    }
    count += block.left.length
    yield block
  }
  const channels = Array.from(levels, ([id, levels]) => ({ id, levels, peak: Math.max(...levels) })).filter(
    (c) => !range || c.peak > 0,
  )
  return {
    peak,
    rms: Math.sqrt(sum / (2 * count)),
    inputPeak,
    over,
    compressedFrames,
    limited,
    maxVoices,
    seconds,
    channels,
  }
}

/** Only short monitor buffers and inspection windows collect a PCM pair.
 * Movie and WAV exports consume mixBlocks directly. */
export function mixdown(
  score: Score,
  stems: Stems,
  mix: Mix = {},
  view?: Camera,
  range?: Range,
  control?: RenderControl,
): AudioResult {
  const rate = range?.rate ?? R
  const frames = Math.round((range?.duration ?? score.duration) * rate)
  const blocks = mixBlocks(score, stems, mix, view, range, control)
  let result = blocks.next()
  const left = new Float32Array(frames),
    right = new Float32Array(frames)
  while (!result.done) {
    const b = result.value
    left.set(b.left, b.offset)
    right.set(b.right, b.offset)
    result = blocks.next()
  }
  return { left, right, rate, ...result.value }
}
