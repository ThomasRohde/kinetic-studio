import type { Timing, Trs } from './format'

export function values(row: unknown, size: number): row is number[] {
  return (
    Array.isArray(row) &&
    row.length === size &&
    row.every((x) => typeof x === 'number' && Number.isFinite(Math.fround(x)))
  )
}
export function validTrs(t: Trs) {
  return !!t && values(t.position, 3) && values(t.rotation, 3) && values(t.pivot, 3) && values(t.scale, 3)
}
export function validateTiming(t: Timing) {
  if (
    !t ||
    !Number.isFinite(t.duration) ||
    t.duration <= 0 ||
    t.duration > 86400 ||
    !Number.isInteger(t.fps) ||
    t.fps < 1 ||
    t.fps > 240 ||
    typeof t.name !== 'string' ||
    !t.name.trim() ||
    t.name.length > 128 ||
    !Number.isFinite(t.aspect) ||
    t.aspect < 0.1 ||
    t.aspect > 10 ||
    !Array.isArray(t.lens) ||
    t.lens.length > 36001 ||
    !t.lens.length ||
    t.lens[0]?.[0] !== 0 ||
    typeof t.loop !== 'boolean' ||
    (t.loopRange != null &&
      (!values(t.loopRange, 2) ||
        t.loopRange[0] < 0 ||
        t.loopRange[1] > t.duration ||
        t.loopRange[1] <= t.loopRange[0]))
  )
    throw Error('This clip has invalid timing or camera settings.')
  let previous = -1
  for (const key of t.lens) {
    if (
      !Array.isArray(key) ||
      !values([key[0], key[2], key[3]], 3) ||
      key[0] <= previous ||
      key[0] > Math.fround(t.duration) ||
      !['perspective', 'orthographic'].includes(key[1]) ||
      key[2] <= 0 ||
      key[2] >= 180 ||
      key[3] <= 0
    )
      throw Error('The lens samples are invalid. Export the camera clip again.')
    previous = key[0]
  }
}
