import { sampleKeys } from './motion'
import type { Command, Motion, SceneDocument, SceneNode, Transform, Vec3 } from './schema'

export type Channel = Exclude<keyof Transform, 'pivot'>
const axes = ['x', 'y', 'z'] as const
const index = { x: 0, y: 1, z: 2 }
function track(doc: SceneDocument, id: string, property: Channel, axis: (typeof axes)[number]) {
  return doc.motions.find(
    (m): m is Extract<Motion, { kind: 'keys' }> =>
      m.enabled && m.kind === 'keys' && m.targetId === id && m.property === property && m.axis === axis,
  )
}

/** The authored values are sampled before spin, link, orbit and explosion.
 * Editing a keyed axis inserts a sample. Unkeyed axes still edit the base pose. */
export function authored(doc: SceneDocument, node: SceneNode, property: Channel, time: number): Vec3 {
  const v: Vec3 = [...node[property]]
  axes.forEach((axis, i) => {
    const m = track(doc, node.id, property, axis)
    if (m) v[i] = sampleKeys(m.keys, time)
  })
  return v
}

export function changePose(
  doc: SceneDocument,
  node: SceneNode,
  property: Channel,
  time: number,
  next: Vec3,
): Command[] {
  const commands: Command[] = []
  const old = authored(doc, node, property, time)
  const base: Vec3 = [...node[property]]
  axes.forEach((axis, i) => {
    if (Math.abs(next[i] - old[i]) < 1e-7) return
    const m = track(doc, node.id, property, axis)
    if (!m) {
      base[i] = next[i]
      return
    }
    const previous = m.keys.find((k) => Math.abs(k.time - time) < 1e-6)
    const keys = m.keys.filter((k) => k !== previous)
    keys.push({ time, value: next[i], interpolation: previous?.interpolation ?? 'smooth' })
    commands.push({ op: 'motion', motion: { ...m, keys: keys.sort((a, b) => a.time - b.time) } })
  })
  if (base.some((v, i) => v !== node[property][i]))
    commands.push({ op: 'update', id: node.id, patch: { [property]: base } })
  return commands
}

/** Gizmos operate on the evaluated local transform. Remove additive drive
 * offsets by taking the delta, then undo any orbit rotations in reverse order. */
export function dragPose(
  doc: SceneDocument,
  node: SceneNode,
  property: Channel,
  time: number,
  from: Vec3,
  to: Vec3,
) {
  const delta = to.map((v, i) => v - from[i]) as Vec3
  if (property === 'position')
    for (let k = doc.motions.length - 1; k >= 0; k--) {
      const m = doc.motions[k]
      if (m.kind !== 'orbit' || m.targetId !== node.id || !m.enabled) continue
      const angle = (-(m.speed * time + m.phase) * Math.PI) / 180
      const i = (index[m.axis] + 1) % 3,
        j = (index[m.axis] + 2) % 3
      const x = delta[i],
        y = delta[j]
      delta[i] = x * Math.cos(angle) - y * Math.sin(angle)
      delta[j] = x * Math.sin(angle) + y * Math.cos(angle)
    }
  const v = authored(doc, node, property, time)
  for (let i = 0; i < 3; i++)
    v[i] += property === 'rotation' ? delta[i] - 360 * Math.round(delta[i] / 360) : delta[i]
  return changePose(doc, node, property, time, v)
}
