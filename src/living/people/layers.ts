import { hierarchy, restPose, type Poses } from './hierarchy'
import { child, frame, mix, rot, tween, type Frame, type Measures } from './math'
import type { Strip } from './schema'

export type Goal = { joint: string; name: string; target: Frame; weight: number; flex: number }
export type Sample = {
  frames: Poses
  goals: Goal[]
  issues: string[]
  look: Frame['point']
  blink: number
  smile: number
  mouth: number
  phase: number
  clock: number
}

const boneList = Object.entries(hierarchy)
const lower = /^Hips$|UpperLeg|LowerLeg|KneeFold|Foot|Toe/
const head = /^Head$|^Neck$|Eye/
const hand = /UpperArm|LowerArm|Shoulder|Elbow|Cuff|Hand|Index|Thumb|Middle|Ring|Little/

function includes(mask: Strip['mask'], bone: string) {
  switch (mask) {
    case 'body':
      return true
    case 'lower':
      return lower.test(bone)
    case 'upper':
      return !lower.test(bone)
    case 'face':
      return head.test(bone)
    case 'arms':
      return hand.test(bone)
  }
}

function relative(base: Frame | undefined, world: Frame) {
  if (!base) return world
  const inverse = base.turn.clone().invert()
  return frame(world.point.clone().sub(base.point).applyQuaternion(inverse), inverse.multiply(world.turn))
}

function rebase(raw: Frame, from: Frame, to: Frame) {
  const local = relative(from, raw)
  return child(to, local.point, local.turn)
}

/** Blend parent-space channels rather than world joints so an elbow keeps
 * the correct radius when the shoulder rotates. Additive channels contain
 * rotations measured from the destination bind pose. Root travel belongs
 * solely to the path or the topmost non-additive lower-body layer. */
export function layer(
  base: Sample,
  source: Sample,
  strip: Strip,
  weight: number,
  m: Measures,
  portable: boolean,
) {
  const mask = strip.mask
  const additive = strip.additive
  const frames: Poses = Object.create(null)
  const rest = additive ? restPose(m) : undefined
  for (const [name, parent] of boneList) {
    const from = relative(parent ? base.frames[parent] : undefined, base.frames[name])
    let output = from
    if (includes(mask, name)) {
      const sample = relative(parent ? source.frames[parent] : undefined, source.frames[name])
      if (rest) {
        const reference = relative(parent ? rest[parent] : undefined, rest[name])
        const delta = reference.turn.clone().invert().multiply(sample.turn)
        output = frame(from.point, from.turn.clone().multiply(rot().slerp(delta, weight)))
      } else output = tween(from, sample, weight)
    }
    frames[name] = parent ? child(frames[parent], output.point, output.turn) : output
  }
  const face = includes(mask, 'Head')
  const channel = (a: number, b: number) =>
    !face ? a : additive ? Math.min(1, a + weight * b) : mix(a, b, weight)
  const goals = base.goals.map((goal, i) => {
    if (!includes(mask, goal.joint) || additive) return goal
    const next = source.goals[i]
    const carry = portable && mask !== 'body' && next.name === 'Carrier handle'
    const target = carry ? rebase(next.target, source.frames.Chest, frames.Chest) : next.target
    const name = carry ? 'Portable carry' : next.name
    if (weight >= 1 - 1e-8) return { ...next, target, name }
    const same = name === goal.name && goal.target.point.distanceTo(target.point) < 1e-5
    // Crossfading between distinct constraints is an approach/release, not
    // an interval in which the limb is locked to both objects.
    const influence = same
      ? mix(goal.weight, next.weight, weight)
      : Math.max(goal.weight * (1 - weight), next.weight * weight)
    return {
      joint: goal.joint,
      name: same ? name : 'Blending',
      weight: influence,
      target: tween(goal.target, target, weight),
      flex: mix(goal.flex, next.flex, weight),
    }
  })
  return {
    frames,
    goals,
    issues: [...new Set([...base.issues, ...source.issues])],
    look: face ? base.look.clone().lerp(source.look, weight) : base.look,
    smile: channel(base.smile, source.smile),
    blink: channel(base.blink, source.blink),
    mouth: channel(base.mouth, source.mouth),
    phase: base.phase,
    clock: base.clock,
  }
}
