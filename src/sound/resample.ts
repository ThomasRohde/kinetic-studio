import type { StereoPcm } from '../render/audio'
import { baseRate as R } from './schema'
import { sampleIndex } from './sdt'
import { clamp } from './materials'

export type Range = { start: number; duration: number; rate: number }
export type Block = StereoPcm & { offset: number }

function filters(rate: number) {
  return Array.from({ length: 512 }, (_, p) => {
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
}

/** Crop after synthesis. The destination clock is absolute, even when the
 * source block is shorter than one 24-tap filter. Keep twelve look-ahead
 * samples and their preceding history across worker transfers. */
export function delivery(total: number, { rate, start, duration }: Range) {
  const size = Math.round(duration * rate)
  const first = sampleIndex(start)
  const last = Math.min(total, first + sampleIndex(duration))
  if (
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    first < 0 ||
    !(last > first) ||
    !Number.isSafeInteger(last) ||
    first + sampleIndex(duration) > total + 1
  )
    throw Error('Choose a non-empty sound range inside the timeline.')
  const bank = rate === R ? undefined : filters(rate)
  let written = 0,
    history = 0
  const priorL = new Float32Array(24),
    priorR = new Float32Array(24)
  function add(at: number, l: Float32Array, r: Float32Array): Block | undefined {
    const end = at + l.length,
      offset = written
    const limit =
      end === total ? size : Math.min(size, Math.ceil(((end - first - (bank ? 12 : 0)) * rate) / R))
    const count = Math.max(0, limit - offset)
    if (!bank) {
      if (!count) return
      const pos = first + offset - at
      written += count
      if (pos === 0 && count === l.length) return { rate, offset, left: l, right: r }
      const left = new Float32Array(count),
        right = new Float32Array(count)
      left.set(l.subarray(pos, pos + count))
      right.set(r.subarray(pos, pos + count))
      return { rate, offset, left, right }
    }
    const left = new Float32Array(count),
      right = new Float32Array(count)
    for (let i = 0; i < count; i++, written++) {
      const p = first + (written * R) / rate,
        j = Math.floor(p)
      const w = bank[Math.min(511, Math.floor(512 * (p - j)))]
      let a = 0,
        b = 0
      for (let u = 0; u < 24; u++) {
        const index = j + u - 11
        if (index < 0 || index >= total) continue
        const local = index - at
        a += (local < 0 ? priorL[history + local] : l[local]) * w[u]
        b += (local < 0 ? priorR[history + local] : r[local]) * w[u]
      }
      left[i] = clamp(a, -0.96, 0.96)
      right[i] = clamp(b, -0.96, 0.96)
    }
    const keep = Math.max(0, Math.min(history, 24 - l.length))
    for (const [prior, current] of [
      [priorL, l],
      [priorR, r],
    ]) {
      if (keep) prior.copyWithin(0, history - keep, history)
      prior.set(current.subarray(-24), keep)
    }
    history = Math.min(24, history + l.length)
    if (count) return { rate, offset, left, right }
  }
  return { first, last, size, add }
}

export function section(audio: StereoPcm, rate: number, start: number, duration: number) {
  const { left, right } = delivery(audio.left.length, { rate, start, duration }).add(
    0,
    audio.left,
    audio.right,
  )!
  let peak = 0,
    sum = 0
  for (let i = 0; i < left.length; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
    sum += left[i] * left[i] + right[i] * right[i]
  }
  return { left, right, rate, peak, rms: Math.sqrt(sum / (2 * left.length)) }
}
