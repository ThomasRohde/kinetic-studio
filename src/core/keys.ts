import { invalid } from './errors'
import type { Keyframe, KeysTrack, PingPong, Vec3 } from './schema'

export const axisIndex = { x: 0, y: 1, z: 2 } as const
const smooth = (t: number) => t * t * (3 - 2 * t)
const tension = 1.35
const back = (t: number) => t * t * ((tension + 1) * t - tension)
const anticipation = (2 * tension) / (3 * (tension + 1))
const cubic = (t: number, a: number, b: number) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t * t * t

type Slopes = Float64Array[]
const slopeCache = new WeakMap<readonly Keyframe[], Slopes>()
const component = (k: Keyframe, axis: number) => (typeof k.value === 'number' ? k.value : k.value[axis])

/** Slopes of one cubic curve through each run of spline segments. Speed and
 * acceleration are continuous at the inner keys. A run that meets a linear
 * segment takes its slope, so a dwell starts and ends without a jump in speed. */
function slopes(keys: readonly Keyframe[]): Slopes {
  const known = slopeCache.get(keys)
  if (known) return known
  const result = Array.from(
    { length: typeof keys[0].value === 'number' ? 1 : 3 },
    () => new Float64Array(keys.length),
  )
  const n = keys.length - 1
  for (let first = 0; first < n; first++) {
    if (keys[first].interpolation !== 'spline') continue
    let last = first + 1
    while (last < n && keys[last].interpolation === 'spline') last++
    for (const [axis, out] of result.entries()) {
      const h = (i: number) => keys[i + 1].time - keys[i].time
      const chord = (i: number) => (component(keys[i + 1], axis) - component(keys[i], axis)) / h(i)
      const size = last - first + 1
      // Rows of a tridiagonal system: lower, diagonal, upper, right side.
      const rows: [number, number, number, number][] = []
      for (let i = first; i <= last; i++) {
        const start = i === first
        if (!start && i !== last) {
          const [p, q] = [1 / h(i - 1), 1 / h(i)]
          rows.push([p, 2 * (p + q), q, 3 * (p * chord(i - 1) + q * chord(i))])
          continue
        }
        const outside = start ? i - 1 : i
        if (outside >= 0 && outside < n && keys[outside].interpolation === 'linear') {
          rows.push([0, 1, 0, chord(outside)])
          continue
        }
        const near = start ? i : i - 1,
          next = start ? i + 1 : i - 2
        if (size > 3) {
          // The first two segments share one cubic, and also the last two.
          const a = h(near),
            b = h(next),
            sum = a + b
          const right = ((a + 2 * sum) * b * chord(near) + a * a * chord(next)) / sum
          rows.push(start ? [0, b, sum, right] : [sum, b, 0, right])
        } else rows.push(start ? [0, 2, 1, 3 * chord(near)] : [1, 2, 0, 3 * chord(near)])
      }
      for (let i = 1; i < size; i++) {
        const f = rows[i][0] / rows[i - 1][1]
        rows[i][1] -= f * rows[i - 1][2]
        rows[i][3] -= f * rows[i - 1][3]
      }
      for (let i = size - 1; i >= 0; i--)
        out[first + i] = (rows[i][3] - (i < size - 1 ? rows[i][2] * out[first + i + 1] : 0)) / rows[i][1]
    }
    first = last - 1
  }
  slopeCache.set(keys, result)
  return result
}
function hermite(keys: readonly Keyframe[], i: number, axis: number, u: number) {
  const m = slopes(keys)[axis],
    h = keys[i + 1].time - keys[i].time
  const a = component(keys[i], axis),
    b = component(keys[i + 1], axis)
  const s = u * u * (3 - 2 * u)
  return a + (b - a) * s + h * u * (1 - u) * ((1 - u) * m[i] - u * m[i + 1])
}
/** Interior turning points of a spline segment. */
function turns(keys: readonly Keyframe[], i: number, visit: (u: number, axis: number) => void) {
  const h = keys[i + 1].time - keys[i].time
  for (const [axis, m] of slopes(keys).entries()) {
    const d = component(keys[i + 1], axis) - component(keys[i], axis)
    const c = h * m[i],
      b = 2 * (3 * d - h * (2 * m[i] + m[i + 1])),
      a = 3 * (h * (m[i] + m[i + 1]) - 2 * d)
    const discriminant = b * b - 4 * a * c
    if (discriminant < 0) continue
    const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant))
    for (const u of [q / a, c / q]) if (u > 0 && u < 1) visit(u, axis)
  }
}

/** The x control points lie in [0,1]. Invert the monotone time coordinate
 * by bisection, including curves with zero derivative near the middle. */
export function easing(a: Keyframe, u: number) {
  if (u <= 0) return 0
  if (u >= 1) return 1
  switch (a.interpolation) {
    case 'step':
      return 0
    // sampleKeys follows the neighbouring keys of a spline.
    case 'spline':
    case 'linear':
      return u
    case 'smooth':
      return smooth(u)
    case 'easeIn':
      return u * u * u
    case 'easeOut':
      return 1 - (1 - u) ** 3
    case 'easeInOut':
      return u < 0.5 ? 4 * u ** 3 : 1 - 4 * (1 - u) ** 3
    case 'backIn':
      return back(u)
    case 'backOut':
      return 1 - back(1 - u)
    case 'settle':
      return u <= 0.68
        ? 1.055 * smooth(u / 0.68)
        : u <= 0.87
          ? 1.055 - 0.067 * smooth((u - 0.68) / 0.19)
          : 0.988 + 0.012 * smooth((u - 0.87) / 0.13)
    case 'bezier': {
      const [x0, y0, x1, y1] = a.bezier!
      let lo = 0,
        hi = 1
      for (let j = 0; j < 38; j++) {
        const mid = (lo + hi) * 0.5
        const x = cubic(mid, x0, x1)
        if (x === u) return cubic(mid, y0, y1)
        if (x < u) lo = mid
        else hi = mid
      }
      return cubic((lo + hi) * 0.5, y0, y1)
    }
  }
}

/** Internal extrema, including the overshoot of a custom cubic. Share
 * these with scale validation, acoustic event sampling and GLB sampling. */
function extrema(k: Keyframe, visit: (u: number, v: number) => void) {
  if (k.interpolation === 'backIn') visit(anticipation, back(anticipation))
  if (k.interpolation === 'backOut') visit(1 - anticipation, 1 - back(anticipation))
  if (k.interpolation === 'settle') {
    visit(0.68, 1.055)
    visit(0.87, 0.988)
  }
  if (k.interpolation !== 'bezier' || !k.bezier) return
  const [x0, y0, x1, y1] = k.bezier
  const a = 3 * y0 - 3 * y1 + 1,
    b = 2 * y1 - 4 * y0,
    c = y0
  const discriminant = b * b - 4 * a * c
  if (discriminant < 0) return
  const root = Math.sqrt(discriminant)
  const q = -0.5 * (b + (b < 0 ? -root : root))
  for (const t of a === 0 ? [-c / b] : [q / a, c / q])
    if (t > 0 && t < 1) visit(cubic(t, x0, x1), cubic(t, y0, y1))
}
export function keyRange(keys: Keyframe[]) {
  let min = Infinity,
    max = -Infinity
  const note = (v: number) => {
    min = Math.min(min, v)
    max = Math.max(max, v)
  }
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i],
      b = keys[i + 1]
    if (typeof a.value === 'number') note(a.value)
    else for (const n of a.value) note(n)
    if (b && a.interpolation === 'spline') turns(keys, i, (u, axis) => note(hermite(keys, i, axis, u)))
    else if (b)
      extrema(a, (_, v) => {
        if (typeof a.value === 'number') note(a.value + ((b.value as number) - a.value) * v)
        else for (const [j, n] of a.value.entries()) note(n + ((b.value as Vec3)[j] - n) * v)
      })
  }
  return { min, max }
}
export function validateKeys(m: KeysTrack) {
  let previous = -1
  for (const key of m.keys) {
    if (key.time <= previous) invalid('Key times on "' + m.id + '" must be strictly increasing.')
    if ((m.axis === undefined) !== Array.isArray(key.value))
      invalid(
        'Track "' +
          m.id +
          '" needs [x,y,z] on every key when axis is omitted, or a number and a single axis.',
      )
    if ((key.interpolation === 'bezier') !== !!key.bezier)
      invalid('Track "' + m.id + '" needs bezier: [x1,y1,x2,y2] only with bezier interpolation.')
    previous = key.time
  }
  if (m.pingPong) {
    const {
      start = 0,
      hold: [end, back],
      returnEnd,
    } = m.pingPong
    if (start >= end || back < end || returnEnd <= back || m.keys[0].time < start || previous > end)
      invalid(
        'Track "' +
          m.id +
          '" needs start < hold[0] ≤ hold[1] < returnEnd. Keep all keys in the forward interval.',
      )
  }
  if (m.property === 'scale') {
    const { min, max } = keyRange(m.keys)
    if (min < 0.00001 || max > 10000)
      invalid(
        'Scale keys and easing on "' + m.id + '" must stay between 0.00001 and 10000. Reduce overshoot.',
      )
  }
}

/** A timing interval may be wider than the keys. Staggered mechanisms
 * can reuse one interval and reverse in exactly the opposite order. */
export function sourceTime(time: number, p?: PingPong) {
  if (!p) return time
  const {
    start = 0,
    hold: [end, back],
    returnEnd,
  } = p
  if (time <= start || time >= returnEnd) return start
  if (time <= end) return time
  if (time <= back) return end
  return start + (end - start) * ((returnEnd - time) / (returnEnd - back))
}
export function returnTime(t: number, p: PingPong) {
  const {
    start = 0,
    hold: [end, back],
    returnEnd,
  } = p
  if (t === start) return returnEnd
  if (t === end) return back
  return back + (returnEnd - back) * ((end - t) / (end - start))
}

export function* keyTimes(m: KeysTrack) {
  const p = m.pingPong
  if (p) {
    yield p.start ?? 0
    yield p.hold[0]
    yield p.hold[1]
    yield p.returnEnd
  }
  for (let i = 0; i < m.keys.length; i++) {
    const a = m.keys[i],
      b = m.keys[i + 1]
    yield a.time
    if (p) yield returnTime(a.time, p)
    if (!b) continue
    const points: number[] = []
    const add = (u: number) => points.push(a.time + u * (b.time - a.time))
    if (a.interpolation === 'spline') turns(m.keys, i, add)
    else extrema(a, add)
    for (const t of points) {
      yield t
      if (p) yield returnTime(t, p)
    }
  }
}

function segment(keys: readonly Keyframe[], time: number) {
  let low = 0,
    high = keys.length - 1
  while (high - low > 1) {
    const mid = (low + high) >>> 1
    if (keys[mid].time <= time) low = mid
    else high = mid
  }
  return low
}

/** Travel between adjacent sample times within one monotone easing segment.
 * keyTimes supplies all forward and return knots and internal extrema. A
 * step changes pose instantly, so its angular jump needs no subdivisions. */
export function rotationTravel(out: Vec3, m: KeysTrack, start: number, end: number) {
  const x = keyTime(m, start),
    y = keyTime(m, end)
  const i = segment(m.keys, Math.min(x, y))
  const a = m.keys[i],
    b = m.keys[i + 1]
  if (b && a.interpolation === 'spline') {
    const from = sampleKeys(m.keys, x),
      to = sampleKeys(m.keys, y)
    if (typeof from === 'number') out[axisIndex[m.axis!]] = Math.abs((to as number) - from)
    else for (let j = 0; j < 3; j++) out[j] = Math.abs((to as Vec3)[j] - from[j])
    return
  }
  const u =
    !b || a.interpolation === 'step' || x === y
      ? 0
      : Math.abs(easing(a, (x - a.time) / (b.time - a.time)) - easing(a, (y - a.time) / (b.time - a.time)))
  if (typeof a.value === 'number')
    out[axisIndex[m.axis!]] = u ? Math.abs((b.value as number) - a.value) * u : 0
  else for (let j = 0; j < 3; j++) out[j] = u ? Math.abs((b.value as Vec3)[j] - a.value[j]) * u : 0
}

/** Binary search plus an absolute sample. Rotation remains unwrapped XYZ,
 * so [0,0,1080] means three turns even when endpoint poses coincide. */
export function sampleKeys(keys: readonly Keyframe[], time: number) {
  if (!keys.length) invalid('A keyframe track needs at least one key.')
  if (time <= keys[0].time) return keys[0].value
  if (time >= keys[keys.length - 1].time) return keys[keys.length - 1].value
  const i = segment(keys, time)
  const a = keys[i],
    b = keys[i + 1]
  if (a.interpolation === 'spline') {
    const u = (time - a.time) / (b.time - a.time)
    if (typeof a.value === 'number') return hermite(keys, i, 0, u)
    return [0, 1, 2].map((axis) => hermite(keys, i, axis, u)) as Vec3
  }
  const u = easing(a, (time - a.time) / (b.time - a.time))
  if (typeof a.value === 'number') return a.value + ((b.value as number) - a.value) * u
  return a.value.map((x, i) => x + ((b.value as Vec3)[i] - x) * u) as Vec3
}

/** Round-trip an exact return knot without rounding a nearby step up. */
export function keyTime(m: KeysTrack, t: number) {
  const time = sourceTime(t, m.pingPong)
  if (!m.pingPong || t <= m.pingPong.hold[1]) return time
  let lo = 0,
    hi = m.keys.length
  while (lo < hi) {
    const i = (lo + hi) >>> 1
    if (m.keys[i].time < time) lo = i + 1
    else hi = i
  }
  for (const i of [lo, lo - 1]) {
    const k = m.keys[i]
    if (k && Math.abs(returnTime(k.time, m.pingPong) - t) <= Number.EPSILON * Math.max(t, 1) * 4)
      return k.time
  }
  return time
}
export function sampleTrack(m: KeysTrack, time: number) {
  return sampleKeys(m.keys, keyTime(m, time))
}
export function applyKeys(value: Vec3, m: KeysTrack, t: number) {
  const v = sampleTrack(m, t)
  if (typeof v === 'number') value[axisIndex[m.axis!]] = v
  else {
    value[0] = v[0]
    value[1] = v[1]
    value[2] = v[2]
  }
}
export function writeKey(m: KeysTrack, t: number, value: number | Vec3): KeysTrack {
  const time = keyTime(m, t)
  const previous = m.keys.find((k) => Math.abs(k.time - time) < 1e-6)
  const keys = m.keys.filter((k) => k !== previous)
  keys.push({ ...previous, time, value, interpolation: previous?.interpolation ?? 'smooth' })
  return { ...m, keys: keys.sort((a, b) => a.time - b.time) }
}
