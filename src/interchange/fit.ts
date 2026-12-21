import { Quaternion } from 'three'
import type { Channel, Property } from '../../runtime/format'

export type Track = Channel<Float32Array>
export type Row = {
  t: number
  keyTime?: number
  data: Float64Array
  turns: Float64Array
  lens: ['perspective' | 'orthographic', number, number]
}
export const stride = 10
const alpha = new Float64Array(4)
const qa = new Quaternion(),
  qb = new Quaternion()
const degrees = 180 / Math.PI

export function vectorDelta(x: Float64Array, a: Float64Array, b: Float64Array, offset: number, u: number) {
  let sum = 0
  for (let i = offset; i < offset + 3; i++) {
    const d = x[i] - (a[i] + u * (b[i] - a[i]))
    sum += d * d
  }
  return Math.sqrt(sum)
}

function dot(a: Float64Array, b: Float64Array, i: number, j = i) {
  return a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3]
}

// Chord length is stable for very small angular differences, unlike acos
// of a dot product that can round to one.
export function angleDelta(x: Float64Array, a: Float64Array, b: Float64Array, offset: number, u: number) {
  qa.fromArray(a, offset).slerp(qb.fromArray(b, offset), u).toArray(alpha)
  const sign = dot(x, alpha, offset, 0) < 0 ? -1 : 1
  let sum = 0
  for (let i = 0; i < 4; i++) {
    const d = x[offset + i] - sign * alpha[i]
    sum += d * d
  }
  return 4 * degrees * Math.asin(Math.min(1, Math.sqrt(sum) * 0.5))
}

/** Ramer–Douglas–Peucker with time as parameter and geodesic orientation
 * error. Limit every candidate to 128 samples and 120° total travel. The
 * latter prevents a shortcut across one or more complete revolutions. */
export function fit(
  rows: Row[],
  id: string,
  property: Property,
  offset: number,
  tolerance: number,
): Track | undefined {
  const turn = property === 'quaternion'
  const width = turn ? 4 : 3
  const last = rows.length - 1
  const keep = new Uint8Array(rows.length)
  keep[0] = keep[last] = 1
  let changing = false
  let start = 0,
    travel = 0
  const refine = (left: number, right: number) => {
    if (right <= left + 1) return
    const a = rows[left],
      b = rows[right]
    const inv = 1 / (b.t - a.t)
    let split = 0,
      worst = tolerance
    for (let i = left + 1; i < right; i++) {
      const row = rows[i],
        u = (row.t - a.t) * inv
      const delta = turn
        ? angleDelta(row.data, a.data, b.data, offset, u)
        : vectorDelta(row.data, a.data, b.data, offset, u)
      if (delta > worst) {
        worst = delta
        split = i
      }
    }
    if (split) {
      keep[split] = 1
      refine(left, split)
      refine(split, right)
    }
  }
  for (let i = 1; i <= last; i++) {
    const a = rows[i - 1].data,
      b = rows[i].data
    let arc = 0
    if (turn) {
      let d = dot(a, b, offset)
      if (d < 0) {
        d = -d
        for (let j = offset; j < offset + 4; j++) b[j] = -b[j]
      }
      arc = 2 * degrees * Math.acos(Math.min(1, d))
    }
    for (let j = offset; !changing && j < offset + width; j++)
      if (Math.fround(a[j]) !== Math.fround(b[j])) changing = true
    if (!tolerance) {
      keep[i] = 1
      continue
    }
    if (i - start > 128 || travel + arc > 120) {
      keep[i - 1] = 1
      refine(start, i - 1)
      start = i - 1
      travel = 0
    }
    travel += arc
  }
  if (!changing) return
  if (tolerance) refine(start, last)
  const times = new Float32Array(keep.reduce((n, x) => n + x, 0))
  const values = new Float32Array(times.length * width)
  for (let i = 0, j = 0; i < rows.length; i++) {
    if (!keep[i]) continue
    const { t, keyTime, data } = rows[i]
    times[j] = keyTime ?? t
    if (j > 0 && times[j] <= times[j - 1])
      throw Error('Clip keys collapse at float32 precision. Increase the interval between keys.')
    for (let k = 0; k < width; k++) values[j * width + k] = data[offset + k]
    j++
  }
  return { id, property, times, values }
}
