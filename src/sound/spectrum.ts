/** Small radix-2 transform for offline sound analysis. One instance owns its
 * tables and scratch buffers, so a long take allocates nothing per window. */
export class Spectrum {
  readonly bins: number
  readonly power: Float64Array
  private re: Float64Array
  private im: Float64Array
  private cos: Float64Array
  private sin: Float64Array
  private order: Uint32Array
  constructor(readonly size: number) {
    if (size < 4 || size & (size - 1)) throw Error('Use a power of two for the spectrum size.')
    this.bins = size / 2 + 1
    this.power = new Float64Array(this.bins)
    this.re = new Float64Array(size)
    this.im = new Float64Array(size)
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size))
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size))
    this.order = new Uint32Array(size)
    const bits = Math.log2(size)
    for (let i = 0; i < size; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b)
      this.order[i] = r
    }
  }
  /** Power of a real, windowed section. Samples outside the input count as
   * zero. The returned array is reused by the next call. */
  measure(at: (i: number) => number, window: Float64Array) {
    const { re, im, size, order, cos, sin, power } = this
    for (let i = 0; i < size; i++) {
      const j = order[i]
      re[i] = j < window.length ? at(j) * window[j] : 0
      im[i] = 0
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (2 * half)
      for (let start = 0; start < size; start += 2 * half)
        for (let k = 0; k < half; k++) {
          const c = cos[k * step],
            s = sin[k * step],
            a = start + k,
            b = a + half
          const x = re[b] * c - im[b] * s,
            y = re[b] * s + im[b] * c
          re[b] = re[a] - x
          im[b] = im[a] - y
          re[a] += x
          im[a] += y
        }
    }
    for (let i = 0; i < power.length; i++) power[i] = re[i] * re[i] + im[i] * im[i]
    return power
  }
}
export const hann = (n: number) =>
  Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n))
