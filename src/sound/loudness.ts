import type { StereoPcm } from '../render/audio'

type Pair = Pick<StereoPcm, 'left' | 'right' | 'rate'>
const decibel = (power: number) => (power > 0 ? 10 * Math.log10(power) : -Infinity)
const lufs = (power: number) => decibel(power) - 0.691

/** The two K-weighting stages of ITU-R BS.1770, derived for any sample rate. */
function weighting(rate: number) {
  const shelf = () => {
    const k = Math.tan((Math.PI * 1681.974450955533) / rate),
      q = 0.7071752369554196
    const vh = 10 ** (3.999843853973347 / 20),
      vb = vh ** 0.4996667741545416
    const a = 1 + k / q + k * k
    return [
      (vh + (vb * k) / q + k * k) / a,
      (2 * (k * k - vh)) / a,
      (vh - (vb * k) / q + k * k) / a,
      (2 * (k * k - 1)) / a,
      (1 - k / q + k * k) / a,
    ]
  }
  const rumble = () => {
    const k = Math.tan((Math.PI * 38.13547087602444) / rate),
      q = 0.5003270373238773
    const a = 1 + k / q + k * k
    return [1, -2, 1, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a]
  }
  const stages = [shelf(), rumble()].map(([b0, b1, b2, a1, a2]) => {
    let x1 = 0,
      x2 = 0,
      y1 = 0,
      y2 = 0
    return (x: number) => {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      return y
    }
  })
  return (x: number) => stages[1](stages[0](x))
}

const phases = 4,
  taps = 24
/** Windowed-sinc interpolation at quarter samples, for peaks that a player
 * reconstructs between two stored samples. */
const interpolation = Array.from({ length: phases - 1 }, (_, p) => {
  const row = Float64Array.from({ length: taps }, (_, i) => {
    const d = i - (taps / 2 - 1) - (p + 1) / phases,
      x = Math.PI * d
    return (Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((2 * x) / taps))
  })
  const sum = row.reduce((a, b) => a + b)
  return row.map((v) => v / sum)
})
export function truePeak(data: Float32Array) {
  let peak = 0
  for (const v of data) peak = Math.max(peak, Math.abs(v))
  // Interpolation can only raise a peak near samples that are already loud.
  const near = peak * 0.5
  for (let i = 0; i < data.length - 1; i++) {
    if (Math.abs(data[i]) < near && Math.abs(data[i + 1]) < near) continue
    for (const row of interpolation) {
      let y = 0
      for (let k = 0; k < taps; k++) y += row[k] * (data[i + k - taps / 2 + 1] ?? 0)
      peak = Math.max(peak, Math.abs(y))
    }
  }
  return peak
}

/** Programme loudness with the BS.1770-4 gates, plus a short-term curve. */
export function loudness({ left, right, rate }: Pair) {
  const hop = Math.round(rate / 10),
    cells = Math.floor(left.length / hop)
  const l = weighting(rate),
    r = weighting(rate)
  const energy = new Float64Array(cells)
  for (let c = 0; c < cells; c++) {
    let sum = 0
    for (let i = c * hop; i < (c + 1) * hop; i++) sum += l(left[i]) ** 2 + r(right[i]) ** 2
    energy[c] = sum / hop
  }
  const mean = (rows: number[]) => rows.reduce((a, b) => a + b, 0) / rows.length
  const windows = (n: number) => {
    const out: number[] = []
    for (let i = 0; i + n <= cells; i++) out.push(mean(Array.from(energy.subarray(i, i + n))))
    return out
  }
  const blocks = windows(4).filter((v) => lufs(v) > -70)
  const gate = blocks.length ? lufs(mean(blocks)) - 10 : 0
  const loud = blocks.filter((v) => lufs(v) > gate)
  const short = windows(10).map(lufs)
  return {
    integrated: loud.length ? lufs(mean(loud)) : -Infinity,
    /** Loudness of each second, in steps of 0.1 s. */
    short,
    peak: 20 * Math.log10(Math.max(truePeak(left), truePeak(right))),
  }
}
