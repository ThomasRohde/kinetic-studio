import * as T from 'three'
import { DEG, TAU, color, hash, mix, smooth, vec } from './mesh'
import { Coat, type Rig, type Skin } from './skeleton'
import type { WildlifePose } from './paths'

export function ravenGeometry(rig: Rig) {
  const s = new Coat(rig, 2)
  const coat = color(0x1e2331),
    black = color(0x0e1019),
    gloss = color(0x33465a)
  s.form(
    'breast',
    coat,
    [
      [0, -188, 153, 0],
      [0, -142, 183, 64, 0.78],
      [0, -74, 211, 91, 0.93],
      [0, 9, 230, 99, 1.08],
      [0, 76, 254, 88, 1.19],
      [0, 108, 285, 70, 1.03],
      [0, 133, 317, 44, 1],
      [0, 145, 346, 0],
    ],
    14,
    (_i, _j, p, c) => {
      c.lerp(gloss, smooth(190, 330, p.z) * 0.71)
    },
  )
  // Rounded crown under a swept cap of short overlapping hackles. Lateral
  // feathers follow the head yaw, including the last look before takeoff.
  const scalpStart = s.faces.length
  s.form(
    'head',
    coat,
    [
      [0, 107, 260, 0],
      [0, 105, 279, 48, 1.14],
      [0, 108, 322, 67, 1.21],
      [0, 105, 354, 65, 1.23],
      [0, 99, 375, 55, 1.22],
      [0, 91, 391, 37, 1.2],
      [0, 84, 397, 19, 1.21],
      [0, 81, 399, 0],
    ],
    17,
    (_i, _j, p, c) => c.lerp(gloss, 0.39 * smooth(327, 395, p.z)),
  )
  // Lay each hackle on the *swept* scalp, whose local axis tips back from
  // the brow. Sampling the nominal profile would bury the front rows.
  const scalpEnd = s.faces.length
  const ray = new T.Ray(vec(0, 0, 500), vec(0, 0, -1))
  const a = vec(),
    b = vec(),
    c = vec(),
    hit = vec()
  const height = (x: number, y: number) => {
    ray.origin.set(x, y, 500)
    let top = -Infinity
    for (let j = scalpStart; j < scalpEnd; j += 3) {
      a.fromArray(s.points, 3 * s.faces[j])
      b.fromArray(s.points, 3 * s.faces[j + 1])
      c.fromArray(s.points, 3 * s.faces[j + 2])
      if (ray.intersectTriangle(a, b, c, false, hit)) top = Math.max(top, hit.z)
    }
    return top
  }
  for (let i = 0; i < 42; i++) {
    const u = (Math.floor(i / 7) + 0.44 * hash(266, i, 1)) / 5.44
    const v = ((i % 7) - 3 + 0.58 * (hash(266, i, 2) - 0.5)) / 3.35
    const x = v * mix(36, 48, u)
    const y = 172 - u * 103 - 12 * v * v
    const z = height(x, y)
    if (!Number.isFinite(z)) continue
    const base = vec(x, y, z - 2.6)
    const endY = y - 29 - 13 * hash(266, i, 3)
    const endX = x * 1.14
    const roof = height(endX, endY)
    const midZ = height((x + endX) / 2, (y + endY) / 2)
    const peak = Number.isFinite(midZ) ? midZ : z - 4
    const tip = vec(
      endX,
      endY,
      Math.max(Number.isFinite(roof) ? roof : -Infinity, peak - 7) + 4.2 + 5.4 * hash(266, i, 5),
    )
    const rise = peak + 5.2 - (base.z + tip.z) / 2
    s.blade(
      base,
      tip,
      vec(10.5, v * 1.8, -v * 5.7),
      vec(0, 0, rise),
      coat.clone().lerp(gloss, 0.14 + 0.52 * hash(266, i, 4)),
      0,
      rig.weight('head'),
    )
  }
  s.form(
    'head',
    black,
    [
      [0, 147, 336, 42, 0.57],
      [0, 192, 338, 34, 0.68],
      [0, 247, 325, 20, 0.62],
      [0, 275, 312, 0],
    ],
    10,
  )
  s.form(
    'beak',
    color(0x2d303a),
    [
      [0, 167, 313, 28, 0.54],
      [0, 200, 309, 29, 0.4],
      [0, 265, 305, 0],
    ],
    8,
  )
  for (const side of [-1, 1]) {
    s.oval('head', color(0x080912), [55 * side, 146, 349], [9, 10, 9])
    s.oval('head', color(0xd0dacb), [62 * side, 150, 353], [2, 2, 2])
    const label = side < 0 ? 'left' : 'right'
    const wing = 'wing.' + label,
      wrist = 'wrist.' + label,
      foot = 'foot.' + label
    s.form(
      wing,
      gloss,
      [
        [side * 57, 42, 259, 46, 0.55],
        [side * 148, 25, 249, 89, 0.38],
        [side * 232, 15, 247, 108, 0.25],
        [side * 327, 43, 275, 63, 0.29, rig.weight(wing, wrist, 0.41)],
        [side * 427, 34, 270, 77, 0.23, rig.weight(wrist)],
        [side * 506, 17, 257, 0, 1, rig.weight(wrist)],
      ],
      10,
      undefined,
      vec(0, 1, 0),
    )
    // Layered secondaries and primaries. Their tips separate near full
    // extension while the wrists lag during the upstroke.
    for (let i = 0; i < 18; i++) {
      const t = i / 17,
        lift = Math.sin(Math.PI * t)
      const base = vec(side * (76 + t * 349), 35 + 28 * t, 253 + t * 31)
      const tip = vec(side * (112 + 462 * t + 53 * t * t), -149 - 78 * lift + 181 * t * t * t, 235 + 23 * t)
      const tint = black.clone().lerp(gloss, 0.33 + 0.5 * hash(339, i, 0))
      s.blade(
        base,
        tip,
        vec(side * 38, 36 * t, 0),
        vec(0, 0, 16),
        tint,
        0,
        rig.weight(wing, wrist, smooth(0.49, 0.74, t)),
      )
    }
    s.form(
      foot,
      black,
      [
        [side * 39, 0, 155, 17],
        [side * 44, -34, 86, 10],
        [side * 46, 7, 9, 7],
      ],
      6,
    )
    for (let i = -1; i <= 1; i++)
      s.form(
        foot,
        black,
        [
          [side * 46, 7, 8, 7],
          [side * 46 + 13 * i, 32, 12, 5],
          [side * 46 + 24 * i, 61, 0, 0],
        ],
        5,
      )
    s.form(
      foot,
      black,
      [
        [side * 46, 7, 8, 6],
        [side * 46, -19, 10, 5],
        [side * 46, -32, 0, 0],
      ],
      5,
    )
  }
  for (let i = -5; i <= 5; i++)
    s.blade(
      vec(i * 8, -80, 192),
      vec(i * 21, -426 + 17 * Math.abs(i), 127),
      vec(25, 0, 0),
      vec(0, 0, 17),
      i % 2 ? black : coat,
      0,
      rig.weight('fan'),
    )
  const geometry = s.finish('skin')
  geometry.name = 'Raven • spreading primaries'
  return geometry
}

export function poseRaven(skin: Skin, pose: WildlifePose, takeoff: number) {
  const { frame, bone } = skin
  const { time: t, variation: v, air } = pose
  frame.position.fromArray(pose.position)
  frame.rotation.z = pose.heading * DEG
  frame.scale.setScalar(pose.scale)
  const age = Number.isFinite(takeoff) ? t - takeoff : -2
  const launch = smooth(-0.2, 0.22, age) * (1 - smooth(0.22, 1.46, age))
  const open = smooth(-0.22, 0.43, age)
  const cycle = TAU * (3.25 * age + 0.21 * Math.min(1, Math.max(0, age)))
  const effort = 0.21 + 0.79 * smooth(0.28, 0.64, 0.5 + 0.5 * Math.cos(t * 1.33 + v))
  const stroke = Math.sin(cycle) * effort
  bone('breast').rotation.x = air * (-0.24 + 0.075 * stroke) + 0.15 * launch
  bone('head').rotation.set(
    0.08 * Math.sin(t * 5) + 0.2 * air,
    0,
    (0.28 + 0.22 * Math.sin(t * 2.7 + v)) * Math.sin(1.59 * t) * (1 - air),
  )
  bone('beak').rotation.x = -0.19 * Math.max(0, Math.sin(t * 2.33)) ** 11
  bone('fan').rotation.x = air * (-0.33 + 0.18 * Math.sin(t * 8)) - 0.14 * launch
  for (const side of [-1, 1]) {
    const label = side < 0 ? 'left' : 'right'
    bone('wing.' + label).rotation.set(
      (1 - open) * 0.69,
      -side * open * (0.15 + 0.72 * stroke + 0.57 * launch),
      -side * mix(1.52, 0.16, open),
      'ZYX',
    )
    bone('wrist.' + label).rotation.set(
      0.14 * open,
      -side * open * 0.51 * Math.sin(cycle - 0.79) * effort,
      side * mix(0.14, -0.17, open),
      'ZYX',
    )
    bone('foot.' + label).rotation.x = -1.24 * air
  }
}
