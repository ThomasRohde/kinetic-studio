import type { Vector3 } from 'three'
import { stripAt } from './clock'
import { fitReview } from './wardrobe'
import { casePose } from './case'
import { layer, type Sample } from './layers'
import { addPose, fingers, helpers, restPose, type Poses } from './hierarchy'
import {
  anchor,
  child,
  clamp,
  deg,
  directions,
  frame,
  inFrame,
  localPoint,
  measure,
  mix,
  rot,
  sideName,
  smooth,
  tween,
  twoBones,
  vec,
  windowAt,
  zrot,
  type Frame,
  type Measures,
  type Side,
} from './math'
import type { Person, Point } from './schema'
import { pathAt, stance, type Stance } from './steps'
import { fallback, handle, hoist, stationAction, valve, type MechanismLink } from './targets'

type Cue = NonNullable<Person['cues']>[number]
type Channel = Exclude<keyof Cue, 'time'>

function sample<K extends Channel>(p: Person, t: number, key: K): Cue[K] {
  let prev: Cue | undefined
  for (const cue of p.cues ?? []) {
    if (cue[key] === undefined) continue
    if (cue.time >= t) {
      if (!prev) return cue[key]
      const a = prev[key],
        b = cue[key]
      const u = smooth(t, prev.time, cue.time)
      return (
        Array.isArray(a) && Array.isArray(b)
          ? a.map((v, i) => mix(v, b[i], u))
          : mix(a as number, b as number, u)
      ) as Cue[K]
    }
    prev = cue
  }
  return prev?.[key]
}
function reflect(point: Point, mirror: boolean) {
  return vec(mirror ? -point[0] : point[0], point[1], point[2])
}

export type Contact = {
  joint: string
  target: string
  active: boolean
  weight: number
  flexion: number
  requested: Point
  achieved: Point
  gap: number
  angle: number
  remedy?: string
}
function reading(
  joint: string,
  target: string,
  goal: Frame,
  achieved: Frame,
  weight: number,
  flexion: number,
): Contact {
  const active = weight > 1 - 1e-8
  const gap = goal.point.distanceTo(achieved.point)
  const angle = achieved.turn.angleTo(goal.turn) / deg
  const bad = active && (gap > 5 || angle > 5)
  return {
    joint,
    target,
    active,
    weight,
    flexion,
    gap,
    angle,
    requested: goal.point.toArray(),
    achieved: achieved.point.toArray(),
    ...(bad
      ? {
          remedy: joint.endsWith('Hand')
            ? 'Move the stance or the target closer. Clear a conflicting arm offset, then check the interval again.'
            : 'Lower the hips or shorten the step. Check support height and any leg offsets.',
        }
      : {}),
  }
}

function torso(body: Stance, m: Measures, p: Person, breathe: number) {
  const frames: Poses = Object.create(null)
  const hips = child(body.base, vec(0, 0, m.hip - body.crouch))
  const ankleTargets: Record<string, Frame> = Object.create(null)
  for (const side of directions) {
    const foot = side === 1 ? body.right : body.left
    const override = (p.mirror ? -side : side) === 1 ? p.rightFoot : p.leftFoot
    const ankleRotation = (p.mirror ? -side : side) === 1 ? p.rightAnkle : p.leftAnkle
    if (ankleRotation) {
      const [x, y, z] = ankleRotation
      foot.sole.turn = rot(x, p.mirror ? -y : y, p.mirror ? -z : z)
    }
    if (override) {
      foot.sole.point.copy(reflect(override, p.mirror))
      foot.planted = true
    }
    const ankle = child(foot.sole, vec(0, 0, m.ankle))
    ankleTargets[sideName(side)] = ankle
    // If a planted foot would need extra length, the pelvis descends.
    // The leg solver still reports a residual past the permitted flexion.
    const ball = localPoint(hips, vec(side * m.pelvis))
    const dx = ball.x - ankle.point.x,
      dy = ball.y - ankle.point.y
    const reserve = body.reserve ?? 0
    const clear = Math.sqrt(Math.max(0, (m.thigh + m.shin - reserve) ** 2 - dx * dx - dy * dy))
    const maxZ = ankle.point.z + clear - (ball.z - hips.point.z)
    const safe = Math.max(0, reserve * 2 - Math.abs(hips.point.z - maxZ))
    hips.point.z = Math.min(hips.point.z, maxZ) - (reserve ? (safe * safe) / (8 * reserve) : 0)
  }
  const span = m.shoulder - m.hip
  const orient = (part: number) =>
    body.base.turn.clone().multiply(rot(-body.lean * part, body.leanSide * part, body.twist * part))
  frames.Hips = hips
  frames.Spine = frame(localPoint(hips, vec(0, 0, span * 0.22)), orient(0.64))
  frames.Chest = frame(localPoint(frames.Spine, vec(0, 0, span * 0.35)), orient(1))
  const pivot = child(frames.Chest, vec(0, 0, span * 0.43 + breathe))
  frames.Neck = child(pivot, vec(0, 0, 31 * m.scale))
  frames.Head = child(pivot, vec(0, 0, m.chin - m.shoulder))
  return { frames, pivot, ankleTargets }
}

function leg(frames: Poses, body: Stance, m: Measures, side: Side, ankle: Frame) {
  const n = sideName(side)
  const origin = localPoint(frames.Hips, vec(side * m.pelvis))
  const pole = vec(side * 0.12, 1, 0).applyQuaternion(body.base.turn)
  const solve = twoBones(origin, ankle, pole, m.thigh, m.shin, 145, body.base.turn)
  frames[n + 'UpperLeg'] = solve.first
  frames[n + 'LowerLeg'] = solve.second
  frames[n + 'Foot'] = solve.end
  frames[n + 'Toe'] = child(solve.end, vec(0, 116 * m.scale, 36 * m.scale - m.ankle))
  return solve.flex
}

type Timing = {
  v: ReturnType<typeof valve>
  h: ReturnType<typeof hoist>
  context?: MechanismLink
  seconds: number
}
function attention(p: Person, t: number, b: Stance, m: Measures, state: Timing) {
  const { v, h, context } = state
  const explicit = sample(p, state.seconds, 'gaze') ?? p.gaze
  if (explicit) return reflect(explicit, p.mirror)
  const ahead = localPoint(b.base, vec(0, 1500, m.eye))
  const onMachine = (target: Frame) => inFrame(target, context?.matrix).point
  switch (p.action) {
    case 'operator': {
      const rail = onMachine(v.rail)
      const wheel = onMachine(v.rim)
      const gauge = onMachine(v.gauge)
      ahead.z -= 940 * windowAt(t, -2, 0, 4.2, 6)
      const look = rail.lerp(wheel, smooth(t, 7.9, 9.6))
      look.lerp(gauge, windowAt(t, 19.5, 21.6, 23.1, 24.3) + smooth(t, 25, 26.8))
      return ahead.lerp(look, windowAt(t, 4.8, 6.6, 29.3, 31.8))
    }
    case 'carry':
      return ahead
        .lerp(onMachine(h.load), windowAt(h.phase, 3, 7, 13, 16))
        .lerp(onMachine(h.hook), windowAt(h.phase, 17, 20, 30, 34))
    case 'receive':
      return ahead
        .lerp(onMachine(h.load), smooth(h.phase, 2, 7))
        .lerp(onMachine(h.lock), windowAt(h.phase, 29, 31, 37.5, 40))
    case 'hoist':
      return ahead
        .lerp(onMachine(h.hook), windowAt(h.phase, 4, 8, 33, 37))
        .lerp(onMachine(h.leverGrip), windowAt(h.phase, 5.5, 7, 8.5, 10))
    default:
      return ahead
  }
}

function gaze(frames: Poses, base: Frame, t: number, target: Vector3, m: Measures, noise: number) {
  const direction = target
    .clone()
    .sub(frames.Head.point)
    .sub(vec(0, 0, m.eye - m.chin))
    .applyQuaternion(base.turn.clone().invert())
  const yaw = clamp(-Math.atan2(direction.x, direction.y) / deg, -84, 84)
  const pitch = clamp(Math.atan2(direction.z, Math.hypot(direction.x, direction.y)) / deg, -59, 45)
  const head = base.turn
    .clone()
    .multiply(zrot(yaw * 0.72 + 1.5 * noise))
    .multiply(rot(pitch * 0.72 + noise, noise * 1.6))
  frames.Head.turn = head
  frames.Neck.turn = frames.Neck.turn.clone().slerp(head, 0.48)
  for (const side of directions) {
    const turn = zrot(yaw * 0.28 + side * 1.3 + noise * Math.sin(1.5 * t)).multiply(rot(pitch * 0.28))
    // The sclera follows the orbital surface. Offset each rotating iris
    // along that surface so an inward glance stays in front of the white.
    const arc = vec(0, 9, 0)
      .applyQuaternion(turn)
      .sub(vec(0, 9, 0))
    const depth = clamp(-0.57 * side * arc.x - arc.y - 0.06 * arc.z, -1.7, 3.8)
    frames[sideName(side) + 'Eye'] = child(
      frames.Head,
      vec(32 * side * m.face, 64 + depth, 109).multiplyScalar(m.skull),
      turn,
    )
  }
}

function armGoal(p: Person, t: number, m: Measures, b: Stance, side: Side, shoulder: Frame, state: Timing) {
  const { v, h, context } = state
  const ownSide = p.mirror ? -side : side
  const right = ownSide === 1
  const relaxed = 11 + 4 * (p.build - 1)
  const upper = b.base.turn.clone().multiply(rot(-6 - side * 21 * b.travel, -side * relaxed))
  const lower = b.base.turn.clone().multiply(rot(17 - side * 21 * b.travel, -side * 5))
  const rest = frame(
    shoulder.point
      .clone()
      .add(vec(0, 0, -m.upper).applyQuaternion(upper))
      .add(vec(0, 0, -m.lower).applyQuaternion(lower)),
    lower,
  )
  const palm = child(rest, anchor(m, side))
  let target = palm,
    weight = 0,
    grip = p.curl,
    name = 'Free'
  const pin = (goal: Frame, source: string, mix: number, curl = mix) => {
    target = inFrame(goal, context?.matrix)
    weight = mix
    name = source
    grip = p.curl + (1 - p.curl) * curl
  }
  if (p.action === 'operator') {
    if (side === -1)
      pin(v.rail, 'Hand rail', windowAt(t, 6.15, 8.4, 27.5, 29.6), windowAt(t, 8, 8.5, 27.25, 27.75))
    else pin(v.rim, 'Valve rim', windowAt(t, 10.4, 12.8, 24.8, 27), windowAt(t, 12.4, 12.82, 24.52, 25))
  } else if (p.action === 'carry') {
    pin(handle(h, 'carry', side), 'Carrier handle', 1 - smooth(t, 13, 14.4), 1 - smooth(t, 12.8, 13.3))
  } else if (p.action === 'receive') {
    pin(
      handle(h, 'receive', side),
      'Receiver handle',
      windowAt(t, 6.8, 10, 31.2, 32.4),
      windowAt(t, 9.55, 10, 31.02, 31.45),
    )
    if (side === 1 && t >= 32.4)
      pin(h.lock, 'Latch', windowAt(t, 32.4, 33.85, 38, 39.6), windowAt(t, 33.53, 33.94, 37.8, 38.2))
  } else if (p.action === 'hoist' && side === 1) {
    pin(h.leverGrip, 'Winch command', windowAt(t, 5.5, 8, 35.6, 37.8), windowAt(t, 7.6, 8, 35.5, 35.9))
  } else if (p.action === 'reach' && right) {
    name = 'Reach'
    target = child(b.base, vec(side * m.acromion, 525 * m.scale, m.shoulder - 125 * m.scale), rot(90))
    weight = windowAt(t, 0, 1.3, 3, 4.3)
    grip = mix(p.curl, 0.82, windowAt(t, 1.18, 1.5, 2.85, 3.2))
  }
  if (right ? p.rightFK : p.leftFK)
    return {
      goal: rest,
      target: palm,
      pole: vec(side * 0.48, -0.58, -1).applyQuaternion(b.base.turn),
      grip: p.curl,
      weight: 0,
      name: 'FK',
    }
  const custom = right
    ? (sample(p, state.seconds, 'rightGrip') ?? p.rightGrip)
    : (sample(p, state.seconds, 'leftGrip') ?? p.leftGrip)
  const wrist = right ? p.rightWrist : p.leftWrist
  if (custom) {
    target = frame(reflect(custom, p.mirror), b.base.turn.clone().multiply(rot(90)))
    weight = 1
    name = 'Grip pin'
    grip = 1
  }
  if (wrist) {
    const [x, y, z] = wrist
    const q = rot(x, p.mirror ? -y : y, p.mirror ? -z : z)
    if (!weight) {
      rest.turn = q
      target = child(rest, anchor(m, side))
    } else target = frame(target.point, q)
  }
  grip = sample(p, state.seconds, right ? 'rightCurl' : 'leftCurl') ?? grip
  weight *= sample(p, state.seconds, 'weight') ?? p.ik
  const desired = frame(target.point.clone().sub(anchor(m, side).applyQuaternion(target.turn)), target.turn)
  const goal = tween(rest, desired, weight)
  // Stage a short open-hand lead in local grip space. Fingers advance
  // past the tube before closing radially. The reverse path withdraws
  // the palm first. Both offsets are exactly zero on the locked interval.
  if ((name === 'Hand rail' || name === 'Valve rim') && weight > 0 && weight < 1) {
    const align = smooth(weight, 0.22, 0.71)
    goal.turn.slerp(desired.turn, align)
    goal.point.lerp(desired.point, align)
    const lead = smooth(weight, 0, 0.65)
    const clear = side * (42 * (1 - smooth(weight, 0.52, 0.78)) + 8 * (1 - smooth(weight, 0.84, 1)))
    const back = 124 * (1 - smooth(weight, 0.72, 0.95))
    goal.point.addScaledVector(vec(clear, 0, back).applyQuaternion(target.turn), lead * m.hand)
  }
  const polePos = right ? p.rightPole : p.leftPole
  const pole = polePos
    ? reflect(polePos, p.mirror).sub(shoulder.point)
    : vec(side * 0.48, -0.58, -1).applyQuaternion(b.base.turn)
  return { goal, target, pole, grip, weight, name }
}

function prepareAction(
  p: Person,
  seconds: number,
  context: MechanismLink | undefined,
  m: Measures,
  clock: number,
) {
  const machine = context?.mechanism ?? fallback(p.action)
  const equipmentTime = context ? seconds : clock
  const h = hoist(equipmentTime, machine),
    v = valve(equipmentTime, machine)
  const state = { seconds, context, v, h }
  const actions = stationAction(p.action)
  const moment = clock === equipmentTime ? h : hoist(clock, machine)
  const t = actions ? moment.phase : clock
  const b = stance(clock, p, m, moment)
  const phase = p.seed * 1.791
  const noise = p.variation ? Math.sin(1.11 * t + phase) * 0.71 + 0.28 * Math.sin(2.81 * t + phase) : 0
  const breathe = p.variation ? Math.sin(t * 1.66 + phase) * 2.2 : 0
  const { frames, pivot, ankleTargets } = torso(b, m, p, breathe)
  return { machine, state, actions, t, b, noise, frames, pivot, ankleTargets }
}

function solveArm(p: Person, t: number, m: Measures, b: Stance, side: Side, pivot: Frame, state: Timing) {
  const shoulder = child(pivot, vec(side * m.acromion))
  const { goal, target, pole, grip, weight, name } = armGoal(p, t, m, b, side, shoulder, state)
  const ik = twoBones(shoulder.point, goal, pole, m.upper, m.lower, 148, b.base.turn)
  return { target, grip, weight, name, ik }
}

/** During deterministic replay we need only transforms that drive fabric.
 * Use the same torso and IK code as the full evaluator. An action stack
 * or authored FK offset can couple branches, so keep its full evaluation. */
export function fabricMounts(p: Person, seconds: number, context: MechanismLink | undefined, m: Measures) {
  if (p.action === 'rest' || p.pose?.length || p.strips?.length)
    return { frames: evaluate(p, seconds, context, m).frames, full: true, left: true }
  const { state, t, b, noise, frames, pivot } = prepareAction(
    p,
    seconds,
    context,
    m,
    seconds * p.speed + p.offset,
  )
  if (p.hairstyle === 'ponytail') gaze(frames, b.base, t, attention(p, t, b, m, state), m, noise)
  if (!p.jacket) return { frames, full: false, left: false }
  const { ik, weight } = solveArm(p, t, m, b, -1, pivot, state)
  frames.LeftUpperArm = ik.first
  return { frames, full: false, left: weight !== 0 }
}

function arm(
  p: Person,
  t: number,
  m: Measures,
  b: Stance,
  side: Side,
  frames: Poses,
  pivot: Frame,
  state: Timing,
) {
  const n = sideName(side)
  frames[n + 'Shoulder'] = child(pivot, vec(side * m.acromion * 0.4))
  const { target, grip, weight, name, ik } = solveArm(p, t, m, b, side, pivot, state)
  frames[n + 'UpperArm'] = ik.first
  frames[n + 'LowerArm'] = ik.second
  frames[n + 'Hand'] = ik.end
  const service =
    (name === 'Hand rail' || name === 'Valve rim') && p.gripShape === 'round' ? smooth(weight, 0.22, 0.62) : 0
  fingers(frames, side, m, grip, p.gripShape, service, smooth(weight, 0.933, 1))
  helpers(frames, side)
  return { target, name, weight, flex: ik.flex }
}

function evaluateAction(
  p: Person,
  seconds: number,
  context: MechanismLink | undefined,
  m: Measures,
  clock: number,
): Sample {
  if (p.action === 'rest') {
    const frames = restPose(m)
    const goals = directions.flatMap((side) => {
      const n = sideName(side)
      return [
        {
          joint: n + 'Hand',
          name: 'Rest',
          target: child(frames[n + 'Hand'], anchor(m, side)),
          weight: 0,
          flex: 0,
        },
        {
          joint: n + 'Foot',
          name: 'Sole',
          target: child(frames[n + 'Foot'], vec(0, 0, -m.ankle)),
          weight: 1,
          flex: 0,
        },
      ]
    })
    return {
      frames,
      goals,
      issues: [],
      look: vec(0, 1500, m.eye),
      blink: 0,
      smile: 0,
      mouth: 0,
      phase: clock,
      clock,
    }
  }
  const { machine, state, actions, t, b, noise, frames, pivot, ankleTargets } = prepareAction(
    p,
    seconds,
    context,
    m,
    clock,
  )
  const look = attention(p, t, b, m, state)
  gaze(frames, b.base, t, look, m, noise)
  const targets = directions.map((side) => {
    const n = sideName(side)
    const foot = side === 1 ? b.right : b.left
    const flex = leg(frames, b, m, side, ankleTargets[n])
    const hand = arm(p, t, m, b, side, frames, pivot, state)
    return { n, side, foot, flex, hand }
  })
  const issues: string[] = []
  if (context && (p.action === 'operator' || actions) && machine.kind !== fallback(p.action).kind)
    issues.push(
      'The selected mechanism is incompatible. Bind the action to a ' + fallback(p.action).kind + '.',
    )
  const goals = targets.flatMap(({ n, foot, flex, hand }) => [
    { joint: n + 'Hand', ...hand },
    { joint: n + 'Foot', name: 'Sole', target: foot.sole, weight: foot.planted ? 1 : 0, flex },
  ])
  const period = 3.4 + (p.seed % 7) * 0.18
  const time = (((t + p.seed * 0.713) % period) + period) % period
  const blink = sample(p, seconds, 'blink') ?? (p.variation ? windowAt(time, 0.1, 0.18, 0.195, 0.32) : 0)
  const smile =
    sample(p, seconds, 'expression') ??
    clamp(p.expression + (p.action === 'operator' ? 0.45 * smooth(t, 25, 29) : 0), 0, 1)
  const mouth =
    sample(p, seconds, 'mouth') ??
    (p.action === 'speak' || p.action === 'hoist'
      ? windowAt(
          t,
          p.action === 'speak' ? 0 : 13,
          0.3 + (p.action === 'speak' ? 0 : 13),
          p.action === 'speak' ? 3.3 : 15.5,
          p.action === 'speak' ? 3.6 : 16,
        ) *
        (0.48 + 0.24 * Math.cos(t * 18) + 0.21 * Math.sin(t * 25))
      : 0)
  return { frames, goals, issues, look, blink, smile, mouth, phase: t, clock }
}

export function evaluate(p: Person, seconds: number, context?: MechanismLink, m = measure(p)) {
  let state = evaluateAction(p, seconds, context, m, seconds * p.speed + p.offset)
  const layers: { id: string; action: Person['action']; time: number; weight: number; cycle: number }[] = []
  for (const strip of p.strips ?? []) {
    const active = stripAt(strip, seconds)
    if (!active || active.weight <= 1e-8) continue
    const { sourceTime, weight, cycle } = active
    const inPlace = strip.inPlace ?? p.inPlace
    // Keep an unwrapped gait clock when the moving root is extracted.
    // The path, if present, is sampled once on the same actor clock.
    const extra =
      strip.action === 'walk' && !inPlace && !p.path
        ? cycle * (strip.trimOut - strip.trimIn) * Math.sign(strip.rate)
        : 0
    const action = { ...p, action: strip.action, inPlace }
    const source = evaluateAction(action, seconds, context, m, sourceTime + extra)
    state = layer(state, source, strip, weight, m, !context)
    layers.push({ id: strip.id, action: strip.action, time: sourceTime, weight, cycle })
  }
  const { frames, goals, issues, ...channels } = state
  const explicit = sample(p, seconds, 'gaze') ?? p.gaze
  if (layers.length && explicit) {
    channels.look = reflect(explicit, p.mirror)
    const noise = p.variation ? Math.sin(1.11 * seconds + p.seed * 1.791) * 0.71 : 0
    gaze(frames, frames.Hips, seconds, channels.look, m, noise)
  }
  issues.push(...addPose(p, frames))
  // Keep the eye patch on a single line when the lids meet. Apply the
  // blink amount only to the ocular driver, never to the head or body.
  if (channels.blink > 0)
    for (const side of directions) {
      const key = sideName(side) + 'Eye'
      const neutral = child(frames.Head, vec(32 * side * m.face, 64, 109).multiplyScalar(m.skull))
      frames[key] = tween(frames[key], neutral, channels.blink)
    }
  const contacts = goals.map(({ joint, name, target, weight }) => {
    const hand = joint.endsWith('Hand')
    const left = joint.startsWith('Left')
    const n = left ? 'Left' : 'Right'
    const limb = hand ? 'Arm' : 'Leg'
    const upper = frames[n + 'Upper' + limb].point
    const lower = frames[n + 'Lower' + limb].point
    const flex = lower.clone().sub(upper).angleTo(frames[joint].point.clone().sub(lower)) / deg
    if (flex > (hand ? 148 : 145) + 1e-5)
      issues.push(n + limb + ' exceeds its bend limit. Reduce the joint offset.')
    const offset = hand ? anchor(m, left ? -1 : 1) : vec(0, 0, -m.ankle)
    return reading(joint, name, target, child(frames[joint], offset), weight, flex)
  })
  return { frames, contacts, goals, issues, layers, ...channels }
}

export type Evaluation = ReturnType<typeof evaluate>

/** Separate path or unwrapped stride travel from torso sway and pelvis
 * compensation. An in-place walk exposes its removed displacement here. */
export function extractRoot(p: Person, seconds: number) {
  function read(action: Person['action'], time: number, inPlace: boolean) {
    const procedural = ['operator', 'carry', 'hoist', 'receive', 'rest', 'seated'].includes(action)
    const owner = procedural ? 'action' : p.path ? 'path' : action === 'walk' ? 'stride' : 'stationary'
    const f = procedural ? frame(vec()) : pathAt({ ...p, action }, time)
    const removed = owner === 'stride' && inPlace
    return { owner, travel: f, removed }
  }
  let base = read(p.action, seconds * p.speed + p.offset, p.inPlace)
  for (const strip of p.strips ?? []) {
    if ((strip.mask !== 'body' && strip.mask !== 'lower') || strip.additive) continue
    const at = stripAt(strip, seconds)
    if (!at || at.weight <= 1e-8) continue
    const extra = p.path ? 0 : at.cycle * (strip.trimOut - strip.trimIn) * Math.sign(strip.rate)
    const source = read(strip.action, at.sourceTime + extra, strip.inPlace ?? p.inPlace)
    base =
      at.weight >= 1 - 1e-8
        ? source
        : {
            owner: 'blend',
            travel: tween(base.travel, source.travel, at.weight),
            removed: base.removed && source.removed,
          }
  }
  const { travel, owner, removed } = base
  return { owner, removed, position: travel.point.toArray(), quaternion: travel.turn.toArray() }
}

export function inspectPose(p: Person, seconds: number, context?: MechanismLink) {
  const m = measure(p),
    pose = evaluate(p, seconds, context, m)
  const f = pose.frames
  const eye = f.LeftEye.point.clone().lerp(f.RightEye.point, 0.5)
  return {
    time: seconds,
    units: 'mm',
    action: p.action,
    rig: p.rig,
    phase: pose.phase,
    measurements: { stature: m.height, eyeHeight: m.eye, armSpan: m.span, gripReach: m.reach },
    landmarks: { eyes: eye.toArray(), pelvis: f.Hips.point.toArray(), gaze: pose.look.toArray() },
    ...(p.action === 'seated'
      ? {
          seat: {
            socket: child(f.Hips, vec(0, 0, -85 * m.scale)).point.toArray(),
            target: p.seat ?? [0, 0, 450],
          },
        }
      : {}),
    contacts: pose.contacts,
    issues: pose.issues,
    layers: pose.layers,
    rootMotion: extractRoot(p, seconds),
    wardrobe: fitReview(p),
    ...(p.handProp ? { instrumentCase: casePose(f, m).grip } : {}),
    face: { smile: pose.smile, blink: pose.blink, mouth: pose.mouth },
    method: 'Analytic grip and sole markers in the actor frame. Flexion and orientation in degrees.',
  }
}
