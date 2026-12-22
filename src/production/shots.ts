import { invalid } from '../core/errors'
import { MAX_TIME, type Camera, type CameraShot, type SceneDocument, type Vec3 } from '../core/schema'

const subtract = (a: Vec3, b: Vec3) => a.map((v, i) => v - b[i]) as Vec3
const dot = (a: Vec3, b: Vec3) => a.reduce((s, v, i) => s + v * b[i], 0)
const interpolate = (a: Vec3, b: Vec3, u: number) => a.map((v, i) => v + (b[i] - v) * u) as Vec3
const minLength = 0.001
const tolerance = 1e-9
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

/** Cuts use half-open intervals. At the very end include the final pose.
 * A gap always uses the existing camera rig. Editing the sheet never
 * rewrites keyframes or depends on the order frames were sampled in. */
export function shotAt(doc: SceneDocument, time: number) {
  return doc.shots?.find(
    (s) => s.start <= time && (time < s.end || (time === s.end && time === doc.timeline.duration)),
  )
}

export function shotCamera(doc: SceneDocument, time: number, base: Camera): Camera {
  const shot = shotAt(doc, time)
  return shot ? shotPose(shot, time) : base
}

/** An explicit out-point preview must show this shot's final lens even if
 * the cut at that same time belongs to the next shot in playback. */
export function shotPose(shot: CameraShot, time: number): Camera {
  const { start, end, from, to, transition } = shot
  if (!to || transition === 'cut' || time <= start) return from
  if (time >= end) return to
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
  const subjects = shots.some((s) => s.follow) ? new Map(doc.nodes.map((n) => [n.id, n])) : undefined
  for (const s of shots) {
    if (s.follow) {
      const { ids, anchor } = s.follow
      if (new Set(ids).size !== ids.length) invalid('Choose each subject only once in “' + s.name + '”.')
      for (const id of ids) {
        const subject = subjects?.get(id)
        if (!subject) invalid('Missing subject ' + id + ' in “' + s.name + '”. Relink or remove tracking.')
        if (
          anchor &&
          anchor !== 'body' &&
          anchor !== 'origin' &&
          (anchor === 'load' ? subject.living?.kind !== 'mechanism' : subject.living?.kind !== 'person')
        )
          invalid(
            '“' +
              s.name +
              '” needs ' +
              (anchor === 'load' ? 'a mechanism' : 'a person') +
              ' to follow ' +
              anchor +
              '. Choose Body or Origin instead.',
          )
      }
    }
    if (
      s.start < end - tolerance ||
      s.end - s.start < minLength - tolerance ||
      s.end > doc.timeline.duration + tolerance
    )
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
  const cut = a.start + (b.end - b.start)
  return [
    { ...b, start: a.start, end: cut },
    { ...a, start: cut + (b.start - a.end), end: b.end },
  ]
}

/** A new shot uses up to four seconds of the first free interval at or
 * after the cursor. A duplicate needs its original duration. Never shift
 * existing shots or tracks. Surface an extension before committing it. */
export function nextShotWindow(doc: SceneDocument, cursor: number, length?: number) {
  const { duration } = doc.timeline
  let start = clamp(cursor, 0, duration)
  const required = length ?? minLength
  for (const shot of doc.shots ?? []) {
    if (shot.start - start >= required - tolerance) {
      return { start, end: Math.min(shot.start, start + (length ?? 4)), extend: false }
    }
    start = Math.max(start, shot.end)
  }
  const cap = duration - start >= required - tolerance ? duration : MAX_TIME
  if (cap - start < required - tolerance) return
  const end = Math.min(cap, start + (length ?? 4))
  return { start, end, extend: end > duration }
}

export function trimLimits(doc: SceneDocument, index: number, edge: 'start' | 'end') {
  const shots = doc.shots ?? []
  const shot = shots[index]
  if (!shot) invalid('Choose a shot to trim.')
  const min = edge === 'start' ? (shots[index - 1]?.end ?? 0) : shot.start + minLength
  const max = edge === 'end' ? (shots[index + 1]?.start ?? doc.timeline.duration) : shot.end - minLength
  return { min, max: Math.max(min, max) }
}

/** Drag handles snap to frames. Holding Shift permits millisecond trims,
 * including the last fraction of a frame immediately before another cut. */
export function trimShot(
  doc: SceneDocument,
  index: number,
  edge: 'start' | 'end',
  time: number,
  fine = false,
): CameraShot {
  const { min, max } = trimLimits(doc, index, edge)
  const resolution = fine ? 1000 : doc.timeline.fps
  return { ...doc.shots![index], [edge]: clamp(Math.round(time * resolution) / resolution, min, max) }
}

export function canSplit(shot: CameraShot | undefined, time: number) {
  return !!shot && time - shot.start >= minLength - tolerance && shot.end - time >= minLength - tolerance
}

/** Preserve the pose at the splice. Smooth moves ease into and out of
 * the newly created cut. Linear moves retain their original speed. */
export function splitShot(shot: CameraShot, time: number, id: string): [CameraShot, CameraShot] {
  if (!canSplit(shot, time)) invalid('Place the playhead inside the shot to split it.')
  const cut = shotPose(shot, time)
  const moving = shot.to && shot.transition !== 'cut'
  return [
    { ...shot, end: time, to: moving ? cut : undefined },
    {
      ...shot,
      id,
      name: shot.name.slice(0, 125) + ' B',
      start: time,
      from: cut,
      to: moving ? shot.to : undefined,
    },
  ]
}

/** Drag offsets are fractions of the shorter viewport side, matching
 * writeLens in landscape and portrait. Keep the scene in Z-up coordinates. */
export function dragCamera(camera: Camera, mode: 'orbit' | 'pan', dx: number, dy: number): Camera {
  const ray = subtract(camera.position, camera.target)
  const radius = Math.hypot(...ray)
  const azimuth = ray[0] || ray[1] ? Math.atan2(ray[1], ray[0]) : -Math.PI / 2
  if (mode === 'pan') {
    const right: Vec3 = [-Math.sin(azimuth), Math.cos(azimuth), 0]
    const up: Vec3 = [
      (-ray[2] * right[1]) / radius,
      (ray[2] * right[0]) / radius,
      Math.hypot(ray[0], ray[1]) / radius,
    ]
    const width = 2 * radius * Math.tan((camera.fov * Math.PI) / 360)
    const shift = (point: Vec3) => point.map((v, i) => v + width * (dy * up[i] - dx * right[i])) as Vec3
    return { ...camera, position: shift(camera.position), target: shift(camera.target) }
  }
  const bearing = azimuth - dx * Math.PI
  const tilt = Math.atan2(ray[2], Math.hypot(ray[0], ray[1]))
  const limit = Math.PI / 2 - 1e-5
  const elevation = clamp(tilt + dy * Math.PI, -limit, limit)
  const horizontal = radius * Math.cos(elevation)
  return {
    ...camera,
    position: [
      camera.target[0] + horizontal * Math.cos(bearing),
      camera.target[1] + horizontal * Math.sin(bearing),
      camera.target[2] + radius * Math.sin(elevation),
    ],
  }
}

export function dollyCamera(camera: Camera, factor: number): Camera {
  return { ...camera, position: interpolate(camera.target, camera.position, factor) }
}
