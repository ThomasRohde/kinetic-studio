import { child, directions, frame, rot, sideName, vec, type Frame, type Measures, type Side } from './math'
import type { Person } from './schema'

export type Poses = Record<string, Frame>
export const digits = ['Index', 'Middle', 'Ring', 'Little', 'Thumb']
export const fingerLengths = [
  [39, 26, 21],
  [43, 27, 22],
  [39, 26, 21],
  [32, 21, 17],
  [30, 25, 18],
]

// Joint increments for a gloved cylindrical grip. A shorter little
// finger wraps around the outside, without reaching through the bar.
const serviceBends = [
  [12, 65, 33],
  [14, 75, 37],
  [12, 65, 33],
  [10, 40, 30],
]
// [arc gain at the nominal hand, slope against the relative tube size].
// The rail is cylindrical. The rim falls away at the outer digits.
const serviceGain = {
  rail: [
    [1.0483, 0.349],
    [1.029, 0.274],
    [1.0483, 0.349],
    [1.0588, 0.681],
    [0.8721, -0.677],
  ],
  rim: [
    [1.0717, 0.28],
    [1.0621, 0.24],
    [1.0923, 0.31],
    [1.1473, 0.557],
    [0.8419, -0.553],
  ],
}

export function fingers(
  pose: Poses,
  side: Side,
  m: Measures,
  curl: number,
  grip: Person['gripShape'] = 'round',
  service = 0,
  close = 1,
) {
  const name = sideName(side),
    wrist = pose[name + 'Hand']
  digits.forEach((finger, i) => {
    const thumb = i === 4
    const base = thumb
      ? vec(-side * 18, 32, -40)
      : vec(-side * 2, 31 - i * 20.8, -84 + (i === 3 ? 8 : i === 1 ? -4 : 0))
    let previous = wrist
    const raw =
      grip === 'point' && i === 0 ? 0 : grip === 'pinch' ? (i === 0 || thumb ? curl : 0.26 * curl) : curl
    // Oppose the thumb before advancing the fingertips past the tube.
    // Keep it opposed until the wrist clears on withdrawal.
    const [gain, slope] = serviceGain[side === 1 ? 'rim' : 'rail'][i]
    const fit = gain + slope * (1 - 1 / m.hand)
    const c = thumb ? raw + (1 + (fit - 1) * close - raw) * service : raw * (1 - service + service * close)
    for (let j = 0; j < 3; j++) {
      const offset = j === 0 ? base : vec(0, 0, -fingerLengths[i][j - 1])
      const standard = [7, 65, 58][j]
      const bend = thumb
        ? rot(j === 0 ? 11 - 22 * c : -13 * c, side * ([24, 5, -12][j] + [27, 16, -56][j] * c), 0)
        : rot(
            j === 0 ? (1 - c) * (1.3 - i) * 5 : 0,
            side * (3 + (standard + service * ((serviceBends[i][j] - 3) * fit - standard)) * c),
            0,
          )
      if (grip === 'pinch' && thumb && j === 0) bend.multiply(rot(-18 * c, -side * 10 * c))
      previous = child(previous, offset.multiplyScalar(m.hand), bend)
      pose[name + finger + (j + 1)] = previous
    }
  })
}

export function helpers(pose: Poses, side: Side) {
  const n = sideName(side)
  for (const [a, b, key] of [
    ['UpperLeg', 'LowerLeg', 'KneeFold'],
    ['UpperArm', 'LowerArm', 'ElbowFold'],
    ['Chest', 'UpperArm', 'ShoulderFold'],
    ['LowerArm', 'Hand', 'Cuff'],
  ]) {
    const first = pose[a === 'Chest' ? a : n + a],
      next = pose[n + b]
    pose[n + key] = frame(next.point.clone(), first.turn.clone().slerp(next.turn, 0.5))
  }
}

export function restPose(m: Measures) {
  const points: Poses = Object.create(null)
  const torso = m.shoulder - m.hip
  points.Hips = frame(vec(0, 0, m.hip))
  points.Spine = frame(vec(0, 0, m.hip + torso * 0.22))
  points.Chest = frame(vec(0, 0, m.hip + torso * 0.57))
  points.Neck = frame(vec(0, 0, m.shoulder + 31 * m.scale))
  points.Head = frame(vec(0, 0, m.chin))
  for (const side of directions) {
    const n = sideName(side)
    points[n + 'Eye'] = frame(
      vec(32 * side * m.face, 64, 109)
        .multiplyScalar(m.skull)
        .add(points.Head.point),
    )
    points[n + 'Shoulder'] = frame(vec(m.acromion * side * 0.4, 0, m.shoulder))
    points[n + 'UpperArm'] = frame(vec(m.acromion * side, 0, m.shoulder))
    points[n + 'LowerArm'] = frame(vec(m.acromion * side, 0, m.shoulder - m.upper))
    points[n + 'Hand'] = frame(vec(m.acromion * side, 0, m.shoulder - m.upper - m.lower))
    points[n + 'UpperLeg'] = frame(vec(m.pelvis * side, 0, m.hip))
    points[n + 'LowerLeg'] = frame(vec(m.pelvis * side, 0, m.hip - m.thigh))
    points[n + 'Foot'] = frame(vec(m.pelvis * side, 0, m.ankle))
    points[n + 'Toe'] = frame(vec(m.pelvis * side, 116 * m.scale, 36 * m.scale))
    fingers(points, side, m, 0)
    helpers(points, side)
  }
  return points
}

export const hierarchy: Record<string, string | undefined> = {
  Hips: undefined,
  Spine: 'Hips',
  Chest: 'Spine',
  Neck: 'Chest',
  Head: 'Neck',
}
for (const side of directions) {
  const n = sideName(side)
  for (const [name, parent] of [
    ['Eye', 'Head'],
    ['Shoulder', 'Chest'],
    ['UpperArm', n + 'Shoulder'],
    ['LowerArm', n + 'UpperArm'],
    ['Hand', n + 'LowerArm'],
    ['UpperLeg', 'Hips'],
    ['LowerLeg', n + 'UpperLeg'],
    ['Foot', n + 'LowerLeg'],
    ['Toe', n + 'Foot'],
    ['ElbowFold', n + 'LowerArm'],
    ['Cuff', n + 'Hand'],
    ['KneeFold', n + 'LowerLeg'],
    ['ShoulderFold', n + 'UpperArm'],
  ])
    hierarchy[n + name] = parent
  for (const digit of digits)
    for (let j = 1; j <= 3; j++) hierarchy[n + digit + j] = j > 1 ? n + digit + (j - 1) : n + 'Hand'
}

export function alternate(name: string) {
  if (name.startsWith('Left')) return 'Right' + name.slice(4)
  if (name.startsWith('Right')) return 'Left' + name.slice(5)
  return name
}

/** Apply an offset once, in parent-before-child order. Avoid mutable
 * identity matrices in a recursive traversal across a seek. */
export function addPose(p: Person, frames: Poses) {
  if (!p.pose?.length) return []
  const issues: string[] = []
  const offsets = new Map<string, Frame['turn']>()
  for (const entry of p.pose) {
    const name = p.mirror ? alternate(entry.bone) : entry.bone
    if (!Object.hasOwn(hierarchy, name)) {
      issues.push('No joint ' + entry.bone + '. Choose a bone in the current rig.')
      continue
    }
    const [x, y, z] = entry.rotation
    offsets.set(name, rot(x, p.mirror ? -y : y, p.mirror ? -z : z))
  }
  const before = { ...frames }
  for (const [name, parent] of Object.entries(hierarchy)) {
    const rest = before[name],
      offset = offsets.get(name)
    let target = rest
    if (parent && frames[parent] !== before[parent]) {
      const delta = frames[parent].turn.clone().multiply(before[parent].turn.clone().invert())
      const point = rest.point
        .clone()
        .sub(before[parent].point)
        .applyQuaternion(delta)
        .add(frames[parent].point)
      target = frame(point, delta.multiply(rest.turn))
    }
    if (offset) target = frame(target.point, target.turn.clone().multiply(offset))
    frames[name] = target
  }
  return issues
}
