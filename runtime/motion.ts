import * as T from 'three'
import { actorTracks } from './deformation'
import { rotation, type Rig } from './kinetic'
import type { MotionFile, Property, Timing, Trs } from './format'

import { values, validTrs, validateTiming, capabilities } from './checks'

function same(a: Trs, b: Trs) {
  return (['position', 'rotation', 'pivot', 'scale'] as const).every((k) =>
    a[k].every((x, i) => x === b[k][i]),
  )
}
export async function readMotion(file: Blob): Promise<MotionFile> {
  if (file.size > 128 * 1024 * 1024) throw Error('Choose a motion file up to 128 MiB.')
  let motion
  try {
    motion = JSON.parse(await file.text())
  } catch {
    throw Error('Could not read the Kinetic motion file. Choose an intact JSON clip.')
  }
  if (
    motion?.format !== 'kinetic-clip' ||
    ![1, 2].includes(motion.version) ||
    !Array.isArray(motion.channels) ||
    !motion.channels.every(
      (ch: unknown) => typeof ch === 'object' && ch && 'values' in ch && Array.isArray(ch.values),
    )
  )
    throw Error('Choose a Kinetic motion file with the .kinetic.clip.json extension.')
  capabilities(motion.capabilities)
  return motion
}

export type Playable = { clip: T.AnimationClip; timing: Timing }

/** Never use an imported string as a PropertyBinding path. Resolve by ID,
 * then bind to an actual object UUID and one of three allowed properties. */
export function bindMotion(rig: Rig, file: MotionFile): Playable {
  capabilities(file?.capabilities)
  if (
    file?.format !== 'kinetic-clip' ||
    ![1, 2].includes(file.version) ||
    file.frame !== rig.model.frame ||
    file.camera !== rig.model.camera ||
    !Array.isArray(file.parts) ||
    !Array.isArray(file.channels) ||
    typeof file.source?.id !== 'string' ||
    !Number.isInteger(file.source.revision)
  )
    throw Error('Incompatible motion format or coordinates. Choose a Kinetic clip for this model.')
  // Shading, sound or a shot list can promote an unchanged rig. Both
  // companions still use the same frame and version-1 motion contract.
  if (![file.source.version, rig.model.source.version].every((v) => [2, 3, 4, 5].includes(v)))
    throw Error('Unsupported source document version. Re-export the model and clip in Kinetic Studio 2.3.')
  if (!file.fingerprint || file.fingerprint !== rig.model.fingerprint || file.parts.length !== rig.parts.size)
    throw Error(
      'Different model, hierarchy, visibility or rest pose. Re-export the GLB and clip from the same rig.',
    )
  validateTiming(file.timing)
  const seen = new Set<string>()
  const targets = new Set<string>()
  const tracks: T.KeyframeTrack[] = []
  const end = Math.fround(file.timing.duration)
  const target = (id: string) => {
    const anchor = id === '$camera' ? rig.camera : rig.anchors.get(id)
    if (!anchor)
      throw Error(
        'No independent frame for "' + id + '". Export the articulated model or keep that frame separate.',
      )
    return anchor
  }
  function bind(id: string, property: Property, times: number[], data: number[]) {
    const name = target(id).uuid + '.' + property
    targets.add(name)
    tracks.push(
      property === 'quaternion'
        ? new T.QuaternionKeyframeTrack(name, times, data)
        : new T.VectorKeyframeTrack(name, times, data),
    )
  }
  if ((!file.channels.length && file.version === 1) || file.channels.length > 36003)
    throw Error('Invalid number of motion channels.')
  let total = 0
  for (const row of file.channels) {
    if (!row || typeof row.id !== 'string' || !['position', 'quaternion', 'scale'].includes(row.property))
      throw Error('Unsupported motion target or property.')
    const { id, property, times, values: data } = row
    const width = property === 'quaternion' ? 4 : 3
    if (
      !Array.isArray(times) ||
      times.length < 2 ||
      times.length > 36001 ||
      (total += times.length) > 6000000 ||
      !values(times, times.length) ||
      !values(data, width * times.length) ||
      Math.fround(times.at(-1)!) !== end ||
      times[0] !== 0 ||
      !times.every((t, i) => !i || Math.fround(t) > Math.fround(times[i - 1]))
    )
      throw Error('Invalid or overlapping key samples on "' + id + '".')
    if (targets.has(target(id).uuid + '.' + property)) throw Error('Duplicate channels for "' + id + '".')
    if (property === 'quaternion')
      for (let i = 0; i < data.length; i += 4)
        if (Math.abs(Math.hypot(data[i], data[i + 1], data[i + 2], data[i + 3]) - 1) > 0.0001)
          throw Error('Expected unit quaternions on "' + id + '".')
    bind(id, property, times, data)
  }
  function hold(id: string, p: Property, data: number[]) {
    if (!targets.has(target(id).uuid + '.' + p)) bind(id, p, [0, end], [...data, ...data])
  }
  // An outgoing action restores the GLB's initial transforms. The next
  // take may have different constant channels even with the same rest rig.
  for (const p of file.parts) {
    const matched = rig.parts.get(p?.id)
    const pose = p?.baked ?? p?.rest
    if (
      !matched ||
      seen.has(p.id) ||
      matched.parentId !== p.parentId ||
      !validTrs(p.rest) ||
      !validTrs(pose) ||
      !same(matched.rest, p.rest) ||
      !pose.pivot.every((v, i) => v === p.rest.pivot[i])
    )
      throw Error('Incompatible hierarchy or rest pose at "' + (p?.id ?? '?') + '".')
    seen.add(p.id)
    if (!same(pose, matched.baked ?? matched.rest)) {
      hold(
        p.id,
        'position',
        pose.position.map((v, i) => v + pose.pivot[i]),
      )
      hold(p.id, 'quaternion', rotation(pose.rotation).toArray())
      hold(p.id, 'scale', pose.scale)
    }
  }
  if (file.view) {
    if (
      !values(file.view.position, 3) ||
      !values(file.view.quaternion, 4) ||
      Math.abs(Math.hypot(...file.view.quaternion) - 1) > 0.0001
    )
      throw Error('Invalid clip camera pose.')
    hold('$camera', 'position', file.view.position)
    hold('$camera', 'quaternion', file.view.quaternion)
  }
  if (file.version === 2) {
    if (!file.deformation) throw Error('Missing articulated animation.')
    for (const t of actorTracks(rig.asset.scene, file.deformation, end)) tracks.push(t)
  } else if (file.deformation) throw Error('Unexpected shape tracks in a rigid clip.')
  return { clip: new T.AnimationClip(file.timing.name, end, tracks), timing: file.timing }
}

export class Player {
  readonly mixer: T.AnimationMixer
  private action?: T.AnimationAction
  private outgoing?: { action: T.AnimationAction; start: number; duration: number }
  private initial?: Playable
  current?: Playable
  constructor(readonly rig: Rig) {
    this.mixer = new T.AnimationMixer(rig.asset.scene)
    // The source animations are shared across instances. Rebinding their
    // names in place would leave other players pointing at this rig's UUIDs.
    const clip = rig.asset.animations[0]?.clone(),
      timing = rig.model.timing
    if (clip && timing) {
      // Imported tracks use names and added clips use UUIDs. Normalize
      // once so two actions really share a binding during a crossfade.
      const entries = new Map<string, T.Object3D>()
      rig.asset.scene.traverse((o) => {
        if (o.name) entries.set(o.name, o)
      })
      for (const row of clip.tracks) {
        const i = row.name.lastIndexOf('.')
        const o = entries.get(row.name.slice(0, i))
        if (o) row.name = o.uuid + row.name.slice(i)
      }
      this.initial = { clip, timing }
    }
    this.use(this.base())
  }
  base(): Playable | undefined {
    return this.initial
  }
  private endBlend() {
    const out = this.outgoing
    if (out) {
      out.action.stop()
      this.mixer.uncacheClip(out.action.getClip())
      this.outgoing = undefined
      this.action?.setEffectiveWeight(1)
    }
  }
  blend(next: Playable, duration = 0.32) {
    this.endBlend()
    if (!this.action || this.current?.clip === next.clip || duration <= 0) return this.use(next)
    this.outgoing = {
      action: this.action,
      start: this.action.time,
      duration: Math.min(duration, next.timing.duration),
    }
    this.current = next
    this.action = this.mixer.clipAction(next.clip).reset().setLoop(T.LoopOnce, 1).setEffectiveWeight(0).play()
    this.action.clampWhenFinished = true
  }
  use(next?: Playable) {
    this.endBlend()
    if (this.current) {
      this.mixer.stopAllAction()
      this.mixer.uncacheClip(this.current.clip)
    }
    this.current = next
    this.action = next ? this.mixer.clipAction(next.clip).setLoop(T.LoopOnce, 1).play() : undefined
    if (this.action) this.action.clampWhenFinished = true
  }
  seek(time: number) {
    if (this.action) {
      this.action.paused = false
      this.action.time = T.MathUtils.clamp(time, 0, this.action.getClip().duration)
      if (this.outgoing) {
        const { action, start, duration } = this.outgoing
        const u = Math.min(1, this.action.time / duration)
        const alpha = u * u * (3 - 2 * u)
        action.time = Math.min(action.getClip().duration, start + this.action.time)
        action.setEffectiveWeight(1 - alpha)
        this.action.setEffectiveWeight(alpha)
        if (u >= 1) this.endBlend()
      }
      this.mixer.update(0)
    }
    this.rig.asset.scene.updateMatrixWorld(true)
  }
  dispose() {
    this.use()
    this.mixer.uncacheRoot(this.rig.asset.scene)
  }
}

/** Core glTF holds a single lens. Use the optional companion samples to
 * reproduce focal changes, orthographic distance and projection cuts. */
export function followCamera(
  target: T.PerspectiveCamera | T.OrthographicCamera,
  source: T.Camera,
  timing: Timing | undefined,
  time: number,
) {
  const keys = timing?.lens
  if (!keys?.length || !timing) return
  let i = 0,
    j = keys.length - 1
  while (j - i > 1) {
    const mid = (i + j) >>> 1
    if (keys[mid][0] <= time) i = mid
    else j = mid
  }
  const a = keys[i],
    b = keys[j]
  const u = a === b ? 0 : T.MathUtils.clamp((time - a[0]) / (b[0] - a[0]), 0, 1)
  const projection = u === 1 ? b[1] : a[1]
  if (target instanceof T.PerspectiveCamera !== (projection === 'perspective')) return
  const aspect = timing.aspect
  const fov = T.MathUtils.lerp(a[2], b[2], u)
  const tangent = Math.tan((fov * Math.PI) / 360) / Math.min(aspect, 1)
  const d = T.MathUtils.lerp(a[3], b[3], u)
  source.getWorldPosition(target.position)
  source.getWorldQuaternion(target.quaternion)
  target.near = d / 5000
  target.far = Math.max(0.5, d * 250)
  if (source instanceof T.PerspectiveCamera || source instanceof T.OrthographicCamera) {
    // A constant perspective lens omits redundant distance samples. Its
    // GLB near and far planes already cover the entire baked camera path.
    target.near = Math.min(target.near, source.near)
    target.far = Math.max(target.far, source.far)
  }
  if (target instanceof T.PerspectiveCamera) {
    target.aspect = aspect
    target.fov = 2 * T.MathUtils.radToDeg(Math.atan(tangent))
  } else {
    target.top = d * tangent
    target.bottom = -target.top
    target.right = target.top * aspect
    target.left = -target.right
  }
  target.updateProjectionMatrix()
  return target
}
