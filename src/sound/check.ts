import type { StereoPcm } from '../render/audio'
import { loudness } from './loudness'
import { hann, Spectrum } from './spectrum'

/** Measurements for an author who cannot listen. A fault names what a
 * listener would notice, where it is, and what usually helps. Thresholds
 * separate the sounds in tests/sound/check.test.ts. They describe a risk,
 * so an intended whistle can stay. */
export type Fault = {
  kind: 'piercing' | 'hollow' | 'repeated' | 'headroom' | 'clipping' | 'cutoff' | 'gap' | 'onesided' | 'phase'
  from?: number
  to?: number
  sourceId?: string
  value: number
  unit: string
  advice: string
}
export type Character = {
  hits: number
  /** Share of the first 43 ms in the strongest 234 Hz of the spectrum. */
  pitched: number
  brightness: number
  ring: number
  variation: number
}
type Pair = Pick<StereoPcm, 'left' | 'right' | 'rate'>
const round = (x: number, digits = 2) => (Number.isFinite(x) ? +x.toFixed(digits) : null)
const median = (rows: number[]) => {
  const s = [...rows].sort((a, b) => a - b),
    m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const octaves = [120, 250, 500, 1000, 2000, 4000, 8000, 18000]

/** Describe one hit. The attack leads, so take a window that starts at its
 * peak and falls to zero. */
export function describeHit(data: Float32Array, rate: number, tool = new Spectrum(8192)) {
  let top = 0,
    start = 0
  const head = Math.min(data.length, Math.round(rate * 0.09))
  for (let i = 0; i < head; i++)
    if (Math.abs(data[i]) > top) {
      top = Math.abs(data[i])
      start = i
    }
  if (top < 1e-5) return
  start = Math.max(0, start - Math.round(rate * 0.0008))
  const size = Math.min(4096, Math.round(rate * 0.0427))
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 + 0.5 * Math.cos((Math.PI * i) / size))
  const power = tool.measure((i) => data[start + i] ?? 0, window)
  const width = rate / tool.size
  const first = Math.ceil(octaves[0] / width),
    last = Math.min(power.length, Math.floor(octaves.at(-1)! / width))
  const rows = power.slice(first, last)
  let total = 0,
    moment = 0
  const bands = new Array<number>(octaves.length - 1).fill(0)
  for (let i = 0, band = 0; i < rows.length; i++) {
    const hz = (first + i) * width
    while (hz >= octaves[band + 1]) band++
    total += rows[i]
    moment += rows[i] * hz
    bands[band] += rows[i]
  }
  if (!total) return
  rows.sort()
  let strong = 0
  for (let i = 0; i < Math.round(234 / width); i++) strong += rows[rows.length - 1 - i]
  // Time until the level stays 20 dB below the loudest 2 ms.
  const cell = Math.round(rate * 0.002),
    levels: number[] = []
  for (let i = start; i < data.length && levels.length < 3500; i += cell) {
    let sum = 0
    for (let j = i; j < Math.min(data.length, i + cell); j++) sum += data[j] ** 2
    levels.push(sum)
  }
  const floor = Math.max(...levels) / 100
  const ring = levels.findLastIndex((v) => v > floor) + 1
  return {
    pitched: strong / total,
    brightness: moment / total,
    ring: ring * 2,
    bands: bands.map((v) => 10 * Math.log10(v / total + 1e-5)),
  }
}

/** Compare the hits of one source. Send isolated dry hits, not a mix. */
export function character(hits: Iterable<Float32Array>, rate: number): Character | undefined {
  const tool = new Spectrum(8192)
  const rows = Array.from(hits, (h) => describeHit(h, rate, tool)).filter((v) => !!v)
  if (!rows.length) return
  let change = 0
  for (let i = 1; i < rows.length; i++)
    change +=
      rows[i].bands.reduce((sum, v, k) => sum + Math.abs(v - rows[i - 1].bands[k]), 0) / rows[i].bands.length
  return {
    hits: rows.length,
    pitched: round(median(rows.map((r) => r.pitched)))!,
    brightness: Math.round(median(rows.map((r) => r.brightness))),
    ring: Math.round(median(rows.map((r) => r.ring))),
    variation: round(change / Math.max(1, rows.length - 1), 1)!,
  }
}
/** Only for hits that should sound like machinery. A tuned bar is pitched
 * on purpose, and its repeats should match. */
export function reviewCharacter(sourceId: string, c: Character): Fault[] {
  const out: Fault[] = []
  if (c.pitched > 0.5)
    out.push({
      kind: 'hollow',
      sourceId,
      value: c.pitched,
      unit: 'pitch share',
      advice: 'These hits sound like tuned percussion. Choose a mechanical voice or a recording.',
    })
  if (c.hits >= 5 && c.variation < 0.8)
    out.push({
      kind: 'repeated',
      sourceId,
      value: c.variation,
      unit: 'dB between hits',
      advice: 'The hits are almost identical. Use more variation or several recordings.',
    })
  return out
}

/** Join measured instants into ranges that a person would hear as one. */
function ranges(times: number[], step: number, gap = 0.6) {
  const out: { from: number; to: number; count: number }[] = []
  for (const t of times) {
    const last = out.at(-1)
    if (last && t - last.to <= gap) {
      last.to = t + step
      last.count++
    } else out.push({ from: t, to: t + step, count: 1 })
  }
  return out
}
function piercing({ left, right, rate }: Pair, programme: number): Fault[] {
  const tool = new Spectrum(2048),
    window = hann(2048),
    hop = 1024,
    width = rate / 2048
  const low = Math.ceil(200 / width),
    a = Math.ceil(2000 / width),
    b = Math.floor(5500 / width)
  // A full-scale sine has a peak power of (sum of window / 2)² here.
  const scale = (1024 / 2) ** 2
  const times: number[] = []
  let worst = -Infinity
  const strengths = new Map<number, number>()
  for (let at = 0; at + 2048 <= left.length; at += hop) {
    const power = tool.measure((i) => (left[at + i] + right[at + i]) / 2, window)
    let all = 0
    for (let i = low; i < power.length; i++) all += power[i]
    const tone = power
      .slice(a, b)
      .sort()
      .slice(-5)
      .reduce((x, y) => x + y, 0)
    const level = 10 * Math.log10(tone / scale / 3 + 1e-12)
    if (tone < 0.55 * all || level < programme - 6) continue
    const t = (at + hop) / rate
    times.push(t)
    strengths.set(t, level - programme)
    worst = Math.max(worst, level)
  }
  return ranges(times, hop / rate)
    .filter((r) => r.count >= 6)
    .map((r) => ({
      kind: 'piercing',
      from: round(r.from, 1)!,
      to: round(r.to, 1)!,
      value: round(
        Math.max(...[...strengths].filter(([t]) => t >= r.from && t <= r.to).map(([, v]) => v)),
        1,
      )!,
      unit: 'dB above the programme',
      advice: 'A clear tone between 2 and 5.5 kHz leads the mix. Lower it, soften it or add breath to it.',
    }))
}
/** Level of four pitch ranges against the whole take. An author who cannot
 * hear can compare a thin mix with a full one. */
function tone({ left, right, rate }: Pair) {
  const tool = new Spectrum(4096),
    window = hann(4096),
    width = rate / 4096
  const limits = [40, 200, 1000, 5000, 18000]
  const sums = [0, 0, 0, 0]
  let total = 0
  for (const side of [left, right])
    for (let at = 0; at < side.length; at += 4096) {
      const power = tool.measure((i) => side[at + i] ?? 0, window)
      for (let i = 1; i < power.length; i++) {
        const band = limits.findLastIndex((hz) => i * width >= hz)
        total += power[i]
        if (band >= 0 && band < 4) sums[band] += power[i]
      }
    }
  const [bass, body, presence, air] = sums.map((v) =>
    total ? round(10 * Math.log10(v / total + 1e-8), 1) : null,
  )
  return { bass, body, presence, air }
}
function edges({ left, right, rate }: Pair): Fault[] {
  const out: Fault[] = []
  const n = left.length,
    cell = Math.round(rate * 0.02)
  const top = (from: number, to: number) => {
    let m = 0
    for (let i = Math.max(0, from); i < Math.min(n, to); i++)
      m = Math.max(m, Math.abs(left[i]), Math.abs(right[i]))
    return m
  }
  // Studio fades the last 10 ms, so read just before that. A finished fade
  // is far below the level of the previous third of a second.
  const ms = rate / 1000
  const end = top(Math.round(n - 30 * ms), Math.round(n - 12 * ms)),
    before = top(Math.round(n - 330 * ms), Math.round(n - 230 * ms))
  if (end > 0.02 && end > 0.25 * before)
    out.push({
      kind: 'cutoff',
      from: round(n / rate - 0.03, 2)!,
      to: round(n / rate, 2)!,
      value: round(20 * Math.log10(end), 1)!,
      unit: 'dBFS at the end',
      advice: 'The sound is still ringing when the take ends. Add time or a longer fade.',
    })
  let quiet = -1
  const stop = (i: number) => {
    // Silence before the first sound and after the last one is normal.
    if (quiet > 0 && i < n && i - quiet > rate * 0.5)
      out.push({
        kind: 'gap',
        from: round(quiet / rate, 2)!,
        to: round(i / rate, 2)!,
        value: round((i - quiet) / rate, 2)!,
        unit: 's of silence',
        advice: 'The sound stops completely here. Add room tone, or check that a source is missing.',
      })
    quiet = -1
  }
  for (let i = 0; i < n; i += cell) {
    if (top(i, i + cell) < 0.0004) quiet = quiet < 0 ? i : quiet
    else stop(i)
  }
  return out
}

/** Check a finished stereo take from Studio or from any other tool. */
export function checkMix(pcm: Pair) {
  const { left, right, rate } = pcm
  if (left.length !== right.length || !left.length) throw Error('Check a stereo take that has samples.')
  const level = loudness(pcm)
  const faults: Fault[] = []
  let flat = 0,
    l = 0,
    r = 0,
    both = 0
  for (let i = 0; i < left.length; i++) {
    l += left[i] ** 2
    r += right[i] ** 2
    both += left[i] * right[i]
    if (i && Math.abs(left[i]) > 0.985 && Math.abs(left[i] - left[i - 1]) < 1e-5) flat++
    if (i && Math.abs(right[i]) > 0.985 && Math.abs(right[i] - right[i - 1]) < 1e-5) flat++
  }
  if (flat > 8)
    faults.push({
      kind: 'clipping',
      value: flat,
      unit: 'flat samples',
      advice: 'Peaks are cut off. Lower the source before the limiter.',
    })
  if (level.peak > -1)
    faults.push({
      kind: 'headroom',
      value: round(level.peak, 1)!,
      unit: 'dBTP',
      advice: 'Keep the true peak below -1 dBTP, or an encoder can distort it.',
    })
  const balance = l && r ? 10 * Math.log10(r / l) : l === r ? 0 : r ? 99 : -99
  if (Math.abs(balance) > 4)
    faults.push({
      kind: 'onesided',
      value: round(balance, 1)!,
      unit: 'dB, right minus left',
      advice: 'One side carries most of the sound. Center the main sources or balance them.',
    })
  const correlation = l && r ? both / Math.sqrt(l * r) : 1
  if (correlation < -0.2)
    faults.push({
      kind: 'phase',
      value: round(correlation)!,
      unit: 'correlation',
      advice: 'The two channels cancel each other. Sound disappears on a mono speaker.',
    })
  if (Number.isFinite(level.integrated)) faults.push(...piercing(pcm, level.integrated), ...edges(pcm))
  return {
    duration: round(left.length / rate, 3)!,
    loudness: round(level.integrated, 1),
    truePeak: round(level.peak, 1),
    balance: round(balance, 1)!,
    correlation: round(correlation)!,
    /** dB of 40-200, 200-1000, 1000-5000 and 5000-18000 Hz against the whole. */
    tone: tone(pcm),
    /** One loudness value per second, null for silence. */
    curve: level.short.filter((_, i) => i % 10 === 0).map((v) => (v > -70 ? round(v, 0) : null)),
    /** Loudness of each second in steps of 0.1 s, for the picture. */
    trace: level.short,
    faults,
  }
}
