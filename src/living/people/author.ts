import { actionLength, stripAt } from './clock'
import { hierarchy, type Poses } from './hierarchy'
import { eulerDegrees } from './math'
import { evaluate } from './pose'
import { stripSchema, type Action, type Person } from './schema'
import type { MechanismLink } from './targets'

type Pose = NonNullable<Person['pose']>
type Side = 'left' | 'right'
export const presets: { name: string; pose: Pose }[] = [
  {
    name: 'Look over shoulder',
    pose: [
      { bone: 'Chest', rotation: [0, 0, 21] },
      { bone: 'Head', rotation: [-7, 1, 39] },
    ],
  },
  {
    name: 'Signal ahead',
    pose: [
      { bone: 'RightUpperArm', rotation: [45, -14, 0] },
      { bone: 'RightLowerArm', rotation: [31, 0, 0] },
      { bone: 'RightHand', rotation: [33, 0, 0] },
    ],
  },
  {
    name: 'Hands ready',
    pose: [
      { bone: 'LeftLowerArm', rotation: [57, 0, 0] },
      { bone: 'RightLowerArm', rotation: [57, 0, 0] },
    ],
  },
  {
    name: 'Acknowledge',
    pose: [
      { bone: 'Head', rotation: [-18, 1, 0] },
      { bone: 'Spine', rotation: [-6, 0, 0] },
    ],
  },
]

function local(frames: Poses, bone: string) {
  return frames[hierarchy[bone]!].turn.clone().invert().multiply(frames[bone].turn)
}
const digit = /Index|Middle|Ring|Little|Thumb/
const moving = /UpperArm|LowerArm|Hand|Index|Middle|Ring|Little|Thumb/

/** Match the exact elbow plane, grip orientation and finger shapes, then
 * verify the result before offering the replacement to the caller. */
export function matchArm(p: Person, t: number, side: Side, mode: 'FK' | 'IK', link?: MechanismLink) {
  const name = side === 'right' ? 'Right' : 'Left'
  const owned = (bone: string) => bone.startsWith(name) && moving.test(bone)
  if (p.action === 'rest') throw Error('Choose a live action before matching a bind pose.')
  if (p.mirror) throw Error('Turn off Mirror before matching a single arm.')
  if (p.strips?.some((s) => s.mask !== 'face' && s.mask !== 'lower' && stripAt(s, t)))
    throw Error('Mute overlapping arm layers before matching this arm.')
  const before = evaluate(p, t, link)
  const hand = before.frames[name + 'Hand']
  const grip = before.contacts.find((c) => c.joint === name + 'Hand')!.achieved
  const pose = (p.pose ?? []).filter((offset) => !owned(offset.bone))
  const change: Person = { ...p, pose, [side + 'FK']: mode === 'FK' }
  if (mode === 'IK') {
    if (
      p.ik < 1 ||
      p.cues?.some(
        (c) => c.weight !== undefined || (side === 'right' ? c.rightGrip : c.leftGrip) !== undefined,
      )
    )
      throw Error('Set Grip IK to 1 and remove timed grip overrides before matching this hand.')
    if (p.pose?.some((e) => ['Hips', 'Spine', 'Chest', name + 'Shoulder'].includes(e.bone)))
      throw Error('Clear upstream torso and shoulder offsets before matching this hand.')
    change[side === 'right' ? 'rightGrip' : 'leftGrip'] = grip
    change[side === 'right' ? 'rightWrist' : 'leftWrist'] = eulerDegrees(hand.turn)
    change[side === 'right' ? 'rightPole' : 'leftPole'] = before.frames[name + 'LowerArm'].point.toArray()
  }
  const after = evaluate(change, t, link)
  for (const bone of Object.keys(hierarchy)) {
    if (!owned(bone) || (mode === 'IK' && !digit.test(bone))) continue
    const delta = local(after.frames, bone).invert().multiply(local(before.frames, bone))
    const rotation = eulerDegrees(delta)
    if (rotation.some((v) => Math.abs(v) > 1e-6)) pose.push({ bone, rotation })
  }
  const proof = evaluate(change, t, link)
  for (const bone of Object.keys(hierarchy)) {
    if (!owned(bone)) continue
    const a = before.frames[bone],
      b = proof.frames[bone]
    if (a.point.distanceTo(b.point) > 0.1 || a.turn.angleTo(b.turn) > 0.001)
      throw Error('Unable to match ' + bone + '. Check elbow limits, offsets and overlapping constraints.')
  }
  return change
}

export function clip(p: Person, action: Action, start: number) {
  const strips = p.strips ?? []
  let index = strips.length + 1
  while (strips.some((s) => s.id === 'clip-' + index)) index++
  const duration = actionLength[action]
  return stripSchema.parse({
    name: action[0].toUpperCase() + action.slice(1) + ' ' + index,
    action,
    id: 'clip-' + index,
    start: Math.min(3600, start),
    duration,
    trimOut: duration,
  })
}

export function carryLayers(p: Person, start: number) {
  const walk = {
    ...clip(p, 'walk', start),
    mask: 'lower' as const,
    name: 'Walk • legs',
    duration: 6,
    loop: true,
  }
  const carry = {
    ...clip({ ...p, strips: [...(p.strips ?? []), walk] }, 'carry', start),
    mask: 'upper' as const,
    name: 'Carry • torso',
    duration: 6,
    trimIn: 1,
    trimOut: 7,
  }
  return { ...p, handProp: true, strips: [...(p.strips ?? []), walk, carry] }
}
