import * as T from 'three'
import type { GameAction, Model, Timing, Deformation } from '../../runtime/format'
import type { SceneDocument } from '../core/schema'
import type { Take } from './animation'
import type { Hierarchy } from './hierarchy'
import type { Settings } from './plan'
import type { Track } from './fit'

export function selectedActions(doc: SceneDocument, options: Settings): GameAction[] | undefined {
  const all = new Map(doc.timeline.actions?.map((a) => [a.id, a]))
  return options.actionIds?.map((id) => {
    const a = all.get(id)
    if (!a) throw Error('Missing action ' + id)
    return { ...a, animation: 'action_' + id, duration: a.rangeSeconds[1] - a.rangeSeconds[0] }
  })
}

// Sample the fitted output of the *whole* solver. Retain every interior key,
// including adjacent float32 keys either side of a cut and complete turns.
export function trimChannel(
  c: Pick<Track, 'times' | 'values'>,
  quaternion: boolean,
  offset: number,
  duration: number,
) {
  const { times, values } = c
  const width = values.length / times.length
  const start = Math.fround(offset),
    end = Math.fround(offset + duration),
    last = Math.fround(duration)
  if (start === 0 && end === times[times.length - 1]) return { times, values }
  const Interpolant = quaternion ? T.QuaternionLinearInterpolant : T.LinearInterpolant
  const sampler = new Interpolant(times, values, width, new Float32Array(width))
  const keys = [0],
    samples = [...sampler.evaluate(start)]
  for (let i = 0; i < times.length; i++) {
    const t = Math.fround(times[i] - start)
    if (times[i] <= start || times[i] >= end || t <= 0 || t >= last) continue
    if (t <= keys[keys.length - 1])
      throw Error('Action boundaries collapse keys. Shorten the take or shift its start.')
    keys.push(t)
    for (let j = 0; j < width; j++) samples.push(values[i * width + j])
  }
  keys.push(last)
  samples.push(...sampler.evaluate(end))
  return { times: Float32Array.from(keys), values: Float32Array.from(samples) }
}

function missing(a: GameAction, key: string): never {
  throw Error(
    'Action ' + a.id + ' has no changing ' + key + ' channel. Check the property, visibility and range.',
  )
}
function rangeTiming(t: Timing, a: GameAction): Timing {
  const [start, end] = a.rangeSeconds,
    offset = start - (t.sourceStart ?? 0)
  const camera = a.bindings.some((b) => b.partId === '$camera')
  if (camera && t.lens.length > 1)
    throw Error('Action ' + a.id + ' has animated lens data. Export the complete camera take.')
  return {
    ...t,
    name: a.animation,
    sourceStart: start,
    duration: end - start,
    loop: a.playback === 'loop',
    loopRange: null,
    lens: [t.lens[0]],
    events: t.events
      ?.filter(([s]) => s >= offset && s <= offset + a.duration)
      .map(([s, id, label]) => [s - offset, id, label]),
  }
}
export function standalone(take: Take, a?: GameAction, deformation?: Deformation) {
  if (!a) return { take, deformation }
  const timing = rangeTiming(take.timing, a)
  const offset = a.rangeSeconds[0] - (take.timing.sourceStart ?? 0)
  const tracks = new Map(take.channels.map((c) => [c.id + '/' + c.property, c]))
  const channels: Track[] = []
  const actors = new Set<string>()
  for (const b of a.bindings) {
    const key = b.partId + '/' + b.property
    if (b.property === 'deformation') {
      actors.add(b.partId)
      continue
    }
    const c = tracks.get(key)
    if (!c) missing(a, key)
    channels.push({ ...c, ...trimChannel(c, c.property === 'quaternion', offset, a.duration) })
  }
  let rig: Deformation | undefined
  if (actors.size) {
    if (!deformation) missing(a, 'deformation')
    const curves = deformation.curves.filter((c) => actors.has(c.key.split('/')[0]))
    for (const id of actors)
      if (!curves.some((c) => c.key.startsWith(id + '/'))) missing(a, id + '/deformation')
    rig = { ...deformation, curves }
  }
  return { take: { ...take, timing, channels }, deformation: rig }
}

export function addAnimations(h: Hierarchy, model: Model, signal: AbortSignal) {
  if (!model.actions?.length) return
  const full = h.animations[0]
  if (!full || !model.timing) throw Error('Named actions require sampled motion.')
  const labels = new Map<string, { id: string; actor: boolean }>()
  h.scene.traverse((o) => {
    const key = o.userData.kineticControl
    const id = o instanceof T.Camera ? '$camera' : (o.userData.kineticId ?? key?.split('/')[0])
    if (id) labels.set(o.uuid, { id, actor: !!key })
  })
  const tracks = new Map<string, T.KeyframeTrack[]>()
  for (const t of full.tracks) {
    const [uuid, field] = t.name.split('.')
    const label = labels.get(uuid)
    if (!label) continue
    const key = label.id + '/' + (label.actor ? 'deformation' : field)
    if (!tracks.has(key)) tracks.set(key, [])
    tracks.get(key)!.push(t)
  }
  let size = 0
  for (const a of model.actions) {
    signal.throwIfAborted()
    rangeTiming(model.timing, a)
    const offset = a.rangeSeconds[0] - (model.timing.sourceStart ?? 0)
    const selected: T.KeyframeTrack[] = []
    for (const { partId, property } of a.bindings) {
      const key = partId + '/' + property
      const list = tracks.get(key)
      if (!list) missing(a, key)
      for (const t of list) {
        size += t.times.byteLength + t.values.byteLength
        if (size > 128 * 1024 ** 2)
          throw Error('Action ' + a.id + ' exceeds 128 MiB of channels. Choose fewer actions or lower fps.')
        const data = trimChannel(t, t instanceof T.QuaternionKeyframeTrack, offset, a.duration)
        const copy = t.clone()
        copy.times = data.times
        copy.values = data.values
        selected.push(copy)
      }
    }
    h.animations.push(new T.AnimationClip(a.animation, a.duration, selected))
  }
}
