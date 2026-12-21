import { invalid } from '../core/errors'
import type { Camera, CameraShot, SceneDocument, Vec3 } from '../core/schema'

const subtract = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as Vec3
const dot = (a: Vec3, b: Vec3) => a.reduce((s, v, i) => s + v * b[i], 0)
const interpolate = (a: Vec3, b: Vec3, u: number) => a.map((v, i) => v + (b[i] - v) * u) as Vec3

/** Cuts use half-open intervals. At the very end include the final pose.
 * A gap always uses the existing camera rig. Editing the sheet never
 * rewrites keyframes or depends on the order frames were sampled in. */
export function shotCamera(doc: SceneDocument, time: number, base: Camera): Camera {
  const shot = doc.shots?.find(
    (s) => s.start <= time && (time < s.end || (time === s.end && time === doc.timeline.duration)),
  )
  if (!shot) return base
  const { start, end, from, to, transition } = shot
  if (!to || transition === 'cut') return from
  const t = (time - start) / (end - start)
  const u = transition === 'linear' ? t : t * t * (3 - 2 * t)
  return {
    projection: from.projection,
    fov: from.fov + (to.fov - from.fov) * u,
    position: interpolate(from.position, to.position, u),
    target: interpolate(from.target, to.target, u),
  }
}

export function checkShots(doc: SceneDocument) {
  const shots = doc.shots ?? [],
    bookmarks = doc.bookmarks ?? []
  if (shots.length > 256 || bookmarks.length > 128)
    invalid('Keep at most 256 shots and 128 camera bookmarks.')
  if (
    new Set(shots.map((s) => s.id)).size !== shots.length ||
    new Set(bookmarks.map((b) => b.id)).size !== bookmarks.length
  )
    invalid('Use unique shot and bookmark IDs.')
  let end = 0
  for (const s of shots) {
    if (s.start < end - 1e-9 || s.end - s.start < 0.001 || s.end > doc.timeline.duration + 1e-9)
      invalid(
        'Shot “' +
          s.name +
          '” needs a positive interval on the timeline. Sort shots by start time and trim overlaps first.',
      )
    end = s.end
    if (s.to && s.from.projection !== s.to.projection)
      invalid('Use a cut between perspective and orthographic shots.')
    const a = subtract(s.from.position, s.from.target)
    const b = s.to ? subtract(s.to.position, s.to.target) : a
    const v = subtract(b, a)
    const u = Math.max(0, Math.min(1, -dot(a, v) / (dot(v, v) || 1)))
    if (Math.hypot(...interpolate(a, b, u)) < 1e-7)
      invalid('Camera passes through its target in “' + s.name + '”. Offset the target or split this shot.')
  }
  for (const b of bookmarks)
    if (!Math.hypot(...subtract(b.camera.position, b.camera.target)))
      invalid('Bookmark “' + b.name + '” has a zero-length view.')
}

/** Swap adjacent take durations without accumulating a rounding drift at
 * the trailing boundary. Preserve the gap between the takes. */
export function swapShots(shots: CameraShot[], first: number) {
  const a = shots[first],
    b = shots[first + 1]
  if (!a || !b) invalid('Choose adjacent shots to reorder.')
  return [
    { ...b, start: a.start, end: a.start + (b.end - b.start) },
    { ...a, start: b.end - (a.end - a.start), end: b.end },
  ]
}
