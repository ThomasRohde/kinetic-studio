import { sampleKeys, type Command, type Motion, type Vec3, type Axis } from '../core'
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
  let id = ''
  for (const [i, a] of axes.entries()) {
    if (axis && a !== axis) continue
    const old = doc.motions.find(
      (m) => m.kind === 'keys' && m.targetId === targetId && m.property === property && m.axis === a,
    )
    id = old?.id ?? uid('keys')
    const keys = (old?.kind === 'keys' ? old.keys : []).filter((k) => Math.abs(k.time - t) > 0.00001)
    const value = !values && targetId !== '$camera' && old?.kind === 'keys' ? sampleKeys(old.keys, t) : v[i]
    const prior = old?.kind === 'keys' ? old.keys.find((k) => Math.abs(k.time - t) < 0.00001) : undefined
    keys.push({ time: t, value, interpolation: prior?.interpolation ?? 'smooth' })
    commands.push({
      op: 'motion',
      motion: { kind: 'keys', id, targetId, axis: a, property, keys: keys.sort((l, r) => l.time - r.time) },
    })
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
