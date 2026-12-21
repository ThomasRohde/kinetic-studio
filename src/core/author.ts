import { applyKeys, sampleTrack, writeKey } from './keys'
import { plan } from './graph'
import type { Command, Motion, SceneDocument, SceneNode, Transform, Vec3 } from './schema'

export type Channel = Exclude<keyof Transform, 'pivot'>
const axes = ['x', 'y', 'z'] as const
const index = { x: 0, y: 1, z: 2 }
function channels(doc: SceneDocument, id: string, property: Channel) {
  return (plan(doc).byTarget.get(id) ?? []).filter(
    (m): m is Extract<Motion, { kind: 'keys' }> => m.enabled && m.kind === 'keys' && m.property === property,
  )
}

/** The authored values are sampled before spin, link, orbit and explosion.
 * Editing a keyed axis inserts a sample. Unkeyed axes still edit the base pose. */
export function authored(doc: SceneDocument, node: SceneNode, property: Channel, time: number): Vec3 {
  const v: Vec3 = [...node[property]]
  for (const m of channels(doc, node.id, property)) applyKeys(v, m, time)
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
  const tracks = channels(doc, node.id, property)
  const vector = tracks.find((m) => !m.axis)
  let values: Vec3 | undefined
  axes.forEach((axis, i) => {
    if (Math.abs(next[i] - old[i]) < 1e-7) return
    const scalar = tracks.find((m) => m.axis === axis)
    if (scalar) commands.push({ op: 'motion', motion: writeKey(scalar, time, next[i]) })
    else if (vector) {
      values ??= [...(sampleTrack(vector, time) as Vec3)]
      values[i] = next[i]
    } else base[i] = next[i]
  })
  if (vector && values) commands.push({ op: 'motion', motion: writeKey(vector, time, values) })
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
