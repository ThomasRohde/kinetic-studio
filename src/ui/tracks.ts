import { type Command, type Motion, type Vec3, type Axis } from '../core'
import { sampleTrack, writeKey, axisIndex } from '../core/keys'
import { uid, type Studio } from '../studio'
type Track = Extract<Motion, { kind: 'keys' }>
export type KeyProperty = Track['property']
export const axes = ['x', 'y', 'z'] as const
export const roundTime = (time: number, fps: number) => Math.round(time * fps) / fps

export async function insertKeys(
  s: Studio,
  targetId: string,
  property: KeyProperty,
  axis?: Axis,
  values?: Vec3,
  separate = false,
) {
  const doc = s.doc
  const t = Math.min(doc.timeline.duration, roundTime(s.view.timeline().time, doc.timeline.fps))
  s.view.control({ time: t, playing: false })
  const camera = s.view.rig.read()
  const v =
    values ??
    (property === 'cameraPosition'
      ? camera.position
      : property === 'cameraTarget'
        ? camera.target
        : doc.nodes.find((n) => n.id === targetId)?.[property])
  if (!v) return
  const commands: Command[] = []
  const existing = doc.motions.filter(
    (m): m is Track => m.kind === 'keys' && m.targetId === targetId && m.property === property,
  )
  const vector = existing.find((m) => !m.axis)
  const wanted = axis ? [axis] : separate || (!vector && existing.length) ? axes : [undefined]
  let id = ''
  for (const a of wanted) {
    const old = existing.find((m) => m.axis === a)
    id = old?.id ?? uid('keys')
    const track: Track = old ?? { id, kind: 'keys', targetId, property, axis: a, enabled: true, keys: [] }
    const value = !values && targetId !== '$camera' && old ? sampleTrack(old, t) : a ? v[axisIndex[a]] : v
    commands.push({ op: 'motion', motion: writeKey(track, t, value) })
  }
  if (await s.edit(commands, 'Set ' + property + ' keys')) s.selectMotion(id)
}
export function editKey(s: Studio, m: Track, index: number, patch: Partial<Track['keys'][number]> | null) {
  const keys = m.keys.slice()
  if (patch) keys[index] = { ...keys[index], ...patch }
  else keys.splice(index, 1)
  if (!keys.length) return s.edit([{ op: 'removeMotion', id: m.id }], 'Remove last key')
  return s.motion({ ...m, keys: keys.sort((a, b) => a.time - b.time) })
}
