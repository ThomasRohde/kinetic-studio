import { digits, fingerLengths } from './hierarchy'
import { clamp, directions, rot, sideName, smooth, vec, type Measures, type Side } from './math'
import type { Rig } from './rig'
import type { Person, Point } from './schema'
import { power, shade, Surface, tint, type Row, type Skin } from './surface'

const signal = '#f3b441',
  carbon = '#282e30',
  trim = '#3a4349',
  leather = '#49362d'
type Kit = ReturnType<typeof layers>
function layers(rig: Rig) {
  return {
    fabric: new Surface(rig.index),
    leather: new Surface(rig.index),
    hard: new Surface(rig.index),
    tape: new Surface(rig.index),
    skin: new Surface(rig.index),
  }
}

function torsoWeight(z: number, m: Measures, field: boolean): Skin {
  const t = (z - m.hip) / (m.shoulder - m.hip)
  if (t < 0.27) return ['Hips', 'Spine', smooth(t, 0, 0.27)]
  if (field)
    return t < 0.44 ? ['Spine', 'Back', smooth(t, 0.27, 0.44)] : ['Back', 'Chest', smooth(t, 0.44, 0.72)]
  return ['Spine', 'Chest', smooth(t, 0.27, 0.72)]
}

function jacket(kit: Kit, p: Person, m: Measures) {
  const { fabric, leather: hide, tape, hard } = kit
  const strip = p.tape
  const w = m.width * p.fit,
    s = m.scale,
    h = m.shoulder - m.hip
  const paint = p.jacket ? p.suit : tint(p.suit, carbon, 0.56)
  const belt = m.hip + 0.16 * h
  const shape = (rows: Row[]) =>
    rows.map(([t, x, y, mid = 0]) => [m.hip + t * h, x * w, y * w, 0, mid * s, 0.87] as Row)
  // The coverall bib and its belt continue underneath the jacket.
  fabric.loft(
    shape([
      [-0.195, 84, 66],
      [-0.16, 148, 94],
      [-0.08, 178, 119, -8],
      [0.008, 181, 125, -8],
      [0.08, 170, 113, -4],
      [0.15, 156, 111],
      [0.26, 152, 106],
      [0.3, 148, 101],
      [0.31, 0, 0],
    ]),
    26,
    shade(p.trousers ?? p.suit, 0.7),
    undefined,
    (v) => {
      v.skin = torsoWeight(v.point.z, m, p.rig === 'field')
    },
  )
  hide.loft(
    shape([
      [0.091, 168, 119],
      [0.1, 172, 123],
      [0.18, 169, 121],
      [0.19, 168, 119],
    ]),
    32,
    carbon,
    'Hips',
  )
  hard.box([0, 124 * w, belt - 9], [72 * w, 12, 39 * s], '#92968c', 'Hips', 5)
  hide.box([0, 131 * w, belt - 9], [54 * w, 5, 21 * s], carbon, 'Hips')
  for (const side of directions) {
    hide.box(
      [side * 76 * w, 117 * w, belt - 13],
      [19 * w, 12, 59 * s],
      trim,
      'Hips',
      3,
      rot(0, 0, -side * 18),
    )
    hide.box(
      [side * 143 * w, 67 * w, belt - 26],
      [56 * w, 32, 71 * s],
      leather,
      'Hips',
      7,
      rot(0, 0, -side * 47),
    )
    hard.box(
      [side * 153 * w, 78 * w, belt - 15],
      [33 * w, 8, 7 * s],
      '#757872',
      'Hips',
      2,
      rot(0, 0, -side * 47),
    )
  }
  const shell = shape([
    [0.18, 162, 117],
    [0.19, 176, 129],
    [0.21, 174, 128],
    [0.23, 177, 128],
    [0.27, 168, 125],
    [0.32, 165, 122],
    [0.33, 169, 126],
    [0.36, 171, 126],
    [0.39, 168, 125],
    [0.44, 171, 126],
    [0.49, 178, 130],
    [0.54, 182, 133],
    [0.58, 187, 136],
    [0.63, 194, 139],
    [0.69, 195, 141],
    [0.74, 196, 141],
    [0.79, 196, 139],
    [0.84, 195, 135],
    [0.9, 194, 129],
    [0.95, 195, 123],
    [1, 193, 113],
    [1.04, 173, 104],
    [1.08, 137, 94],
    [1.11, 100, 82],
    [1.13, 71, 65],
  ])
  // Shoulder span influences only the upper section. Keep the arm socket
  // inside the cover while retaining a distinct waist under a wide build.
  for (const row of shell) {
    const t = (row[0] - m.hip) / h
    row[1] *= 1 + smooth(t, 0.62, 0.97) * (p.shoulders / p.build ** 0.52 - 1)
  }
  const ripple = (a: number, t: number) =>
    1 + 0.009 * Math.sin(a * 7 + t * 16 + 0.8) + 0.006 * Math.sin(a * 13 + t * 29)
  fabric.loft(shell, 40, paint, undefined, (v, a) => {
    const t = (v.point.z - m.hip) / h
    const wrinkle = ripple(a, t)
    v.point.x *= wrinkle
    v.point.y *= wrinkle
    v.point.z += s * (Math.sin(4 * a + t * 8) * 3 + Math.sin(7 * a - t * 15) * 2)
    v.skin = torsoWeight(v.point.z, m, p.rig === 'field')
    v.strength = 0.82 + 0.17 * smooth(t, 0.23, 0.74) + 0.05 * Math.cos(8 * a + t * 22)
    if (t > 0.94 && Math.abs(Math.sin(a)) < 0.82) v.color = trim
  })
  // Front panels match the jacket's changing radius. Offset only enough
  // to clear the folds, including the inside of a trunk flex.
  const at = (x: number, t: number, front: number, pad: number): Point => {
    const z = m.hip + t * h
    const i = clamp(
      shell.findIndex((r) => r[0] >= z),
      1,
      shell.length - 1,
    )
    const a = shell[i - 1],
      b = shell[i]
    const fraction = clamp((z - a[0]) / (b[0] - a[0]), 0, 1)
    const rx = a[1] + (b[1] - a[1]) * fraction
    const ry = a[2] + (b[2] - a[2]) * fraction
    const y = ry * Math.max(0.02, 1 - Math.abs(x / rx) ** (2 / 0.87)) ** (0.87 / 2)
    return [x, front * (y + pad), z]
  }
  const panel = (
    sheet: Surface,
    cx: number,
    width: number,
    low: number,
    high: number,
    pad: number,
    front: number,
    color: string,
  ) => {
    sheet.sheet(
      6,
      5,
      (u, v) => {
        const point = vec(...at((cx + width * (u - 0.5)) * w, low + (high - low) * v, front, pad))
        return {
          point,
          color,
          skin: torsoWeight(point.z, m, p.rig === 'field'),
          strength: 0.77 + 0.23 * Math.sin(Math.PI * u) ** 0.22,
        }
      },
      false,
      front === 1,
    )
  }
  for (const front of [-1, 1]) {
    panel(tape, 0, 294, 0.449, 0.519, 8, front, strip)
    panel(fabric, 0, 288, 0.452, 0.458, 9, front, trim)
    for (const side of directions) {
      if (p.jacket) {
        panel(tape, side * 92, 39, 0.516, 1.016, 6, front, strip)
        panel(fabric, side * 92, 14, 0.516, 1.027, 8, front, signal)
      }
    }
  }
  panel(hide, 0, 14, 0.192, 1.062, 8, 1, carbon)
  panel(hard, 0, 4, 0.196, 1.056, 10, 1, '#858983')
  panel(hard, 0, 12, 0.973, 1.011, 13, 1, '#b1b8b2')
  for (const side of directions) {
    const cx = side * 98
    panel(fabric, cx, 94, 0.6, 0.81, 12, 1, shade(p.suit, 0.87).getStyle())
    panel(hide, cx, 94, 0.782, 0.821, 15, 1, trim)
    panel(tape, cx, 14, 0.782, 0.815, 17, 1, strip)
    panel(fabric, cx, 86, 0.61, 0.618, 15, 1, trim)
    panel(hide, cx, 79, 0.304, 0.331, 9, 1, carbon)
    if (side === -1) {
      panel(hide, cx, 58, 0.65, 0.743, 17, 1, carbon)
      panel(tape, cx, 41, 0.671, 0.691, 19, 1, strip)
      panel(tape, cx - 7, 27, 0.704, 0.721, 19, 1, strip)
    }
  }
  // Standing collar with a dipped throat and a folded contrasting binding.
  const collar = shape([
    [1.003, 99, 76],
    [1.069, 107, 91],
    [1.155, 97, 82],
    [1.169, 92, 79],
    [1.161, 78, 67],
    [1.06, 78, 68],
  ])
  for (const row of collar) {
    row[1] *= m.skull / w
    row[2] *= m.skull / w
  }
  fabric.loft(collar, 32, paint, 'Chest', (v, a, i) => {
    if (!p.jacket) v.point.z = m.shoulder + (v.point.z - m.shoulder) * 0.64
    v.point.z -= smooth(Math.sin(a), 0.21, 1) * 45 * s
    if (i > 2) v.color = trim
  })
  if (p.tool) {
    // Flank holster and suspended 24 mm spanner. Its driver follows the
    // belt with a damped secondary swing from the pose evaluator.
    const x = 171 * w,
      y = -99 * w
    hide.box([x, y, belt - 78 * s], [62 * s, 48 * s, 152 * s], leather, 'Hips', 8, rot(0, 0, 46))
    hide.box([x, y, belt - 16 * s], [69 * s, 55 * s, 24 * s], carbon, 'Hips', 4, rot(0, 0, 46))
    const z = belt + 113 * s
    hard.rod([x, y, belt - 53 * s], [x, y, z], 13 * s, '#969b99', 'Spanner', 10, 11 * s)
    hard.torus([x, y, z], 23 * s, 9 * s, '#c7c9bd', 'Spanner', rot(90, 0, 30), 24, 7)
    hard.rod([x, y, belt + 35 * s], [x, y, belt + 62 * s], 14 * s, signal, 'Spanner', 12)
  }
}

function sleeve(kit: Kit, p: Person, m: Measures, side: Side) {
  const n = sideName(side),
    x = m.acromion * side,
    z = m.shoulder - m.upper,
    w = m.width * p.fit
  const { fabric, leather: hide } = kit
  const strip = p.tape
  const l = m.lower,
    u = m.upper
  // U and L are fractions of the shoulder and forearm rest lengths.
  const bands: Row[] = [
    [-1, 42, 45],
    [-0.94, 43, 47],
    [-0.9, 48, 49],
    [-0.86, 49, 53],
    [-0.81, 46, 53],
    [-0.76, 51, 54],
    [-0.7, 48, 55],
    [-0.65, 50, 53],
    [-0.642, 50, 53],
    [-0.636, 50, 53],
    [-0.56, 53, 56],
    [-0.49, 55, 59],
    [-0.482, 55, 59],
    [-0.476, 55, 59],
    [-0.45, 54, 60],
    [-0.4, 57, 62],
    [-0.3, 61, 65],
    [-0.23, 59, 61],
    [-0.175, 63, 64],
    [-0.13, 62, 62],
    [-0.08, 65, 68],
    [-0.04, 61, 65],
    [0, 62, 65],
    [0.055, 65, 67],
    [0.11, 60, 62],
    [0.16, 63, 65],
    [0.23, 63, 65],
    [0.32, 65, 67],
    [0.47, 66, 70],
    [0.484, 67, 71],
    [0.49, 67, 71],
    [0.54, 68, 72],
    [0.58, 69, 72],
    [0.634, 70, 72],
    [0.64, 70, 72],
    [0.71, 72, 76],
    [0.719, 72, 76],
    [0.725, 72, 76],
    [0.77, 75, 77],
    [0.83, 76, 80],
    [0.91, 77, 82],
    [1, 76, 83],
    [1.09, 71, 74],
    [1.096, 71, 74],
    [1.102, 70, 73],
    [1.155, 58, 66],
    [1.207, 38, 47],
    [1.232, 17, 30],
    [1.24, 0, 0],
  ]
  const rows = bands.map(([t, a, b]) => [z + (t < 0 ? t * l : t * u), a * w, b * w, x, 0, 0.91] as Row)
  const color = p.jacket ? p.suit : shade(p.suit, 0.5)
  fabric.loft(rows, 20, color, n + 'UpperArm', (v, a, i) => {
    const t = bands[i][0]
    const r = 1 + 0.016 * Math.sin(a * 7 + t * 11) + 0.012 * Math.sin(a * 3 - t * 37)
    v.point.x = x + (v.point.x - x) * r
    v.point.y *= r
    v.point.z += Math.sin(a * 3 - t * 16) * 3 * m.scale
    const inward = Math.max(0, -Math.cos(a) * side)
    if (t > 0.74) {
      const blend = smooth(t, 0.74, 1.05) * (0.45 + 0.5 * inward)
      v.skin = [n + 'UpperArm', n + 'ShoulderFold', blend]
    } else if (t > 0.22) v.skin = p.rig === 'field' ? [n + 'UpperArm', n + 'ArmRoll', 0.4] : n + 'UpperArm'
    else if (t > 0) v.skin = [n + 'ElbowFold', n + 'UpperArm', smooth(t, 0.005, 0.23)]
    else if (t > -0.22) v.skin = [n + 'ElbowFold', n + 'LowerArm', smooth(-t, 0, 0.22)]
    else if (t > -0.9)
      v.skin =
        p.rig === 'field' ? [n + 'LowerArm', n + 'WristRoll', smooth(-t, 0.3, 0.85) * 0.6] : n + 'LowerArm'
    else v.skin = [n + 'LowerArm', n + 'Cuff', smooth(-t, 0.9, 1)]
    v.strength = 0.92 + 0.08 * Math.sin(5 * a + 11 * t)
    if (t > 0.72 && t < 1.1 && Math.cos(a) * side > 0.6) v.color = trim
    if (Math.cos(a) * side < -0.95 || t < -0.88) v.color = carbon
    if ((t > -0.64 && t < -0.48) || (t >= 0.49 && t < 0.64)) v.color = strip
    if (t > -0.2 && t < 0.17 && Math.sin(a) < -0.3) v.color = carbon
  })
  if (p.jacket && side === 1) {
    // A sewn badge on the upper arm. Its edge and the short safety bars
    // use exactly the same shoulder corrective as the sleeve beneath it.
    const badge = (low: number, high: number, span: number, offset: number, color: string) => {
      kit.tape.sheet(12, 4, (a, b) => {
        const t = low + b * (high - low)
        const turn = (2 * a - 1) * span
        const i = bands.findIndex((row) => row[0] >= t)
        const from = bands[i - 1],
          to = bands[i]
        const k = (t - from[0]) / (to[0] - from[0])
        const wrinkle = 1 + 0.016 * Math.sin(turn * 7 + t * 11) + 0.012 * Math.sin(turn * 3 - t * 37)
        const width = ((from[1] + (to[1] - from[1]) * k) * wrinkle + 1.6 + offset) * w
        const depth = ((from[2] + (to[2] - from[2]) * k) * wrinkle + 1.6 + offset) * w
        const point = vec(
          x + width * power(Math.cos(turn), 0.91),
          depth * power(Math.sin(turn), 0.91),
          z + t * u + Math.sin(turn * 3 - t * 16) * 3 * m.scale,
        )
        return { point, color, skin: [n + 'UpperArm', n + 'ShoulderFold', smooth(t, 0.74, 1.05) * 0.45] }
      })
    }
    badge(0.762, 0.977, 0.59, 0, carbon)
    badge(0.795, 0.81, 0.45, 1.3, strip)
    badge(0.864, 0.933, 0.43, 1.5, signal)
    badge(0.874, 0.916, 0.17, 2.4, carbon)
  }
  hide.loft(
    [
      [z - l - 10, 16 * m.hand, 20 * m.hand, x],
      [z - l - 10, 39 * w, 38 * w, x],
      [z - l + 6, 44 * w, 44 * w, x],
      [z - l + 0.11 * l, 44 * w, 46 * w, x],
      [z - l + 0.15 * l, 46 * w, 49 * w, x],
    ],
    18,
    carbon,
    n + 'Cuff',
    (v, _a, j) => {
      if (j > 2) v.skin = n + 'LowerArm'
    },
  )
}

function hand(kit: Kit, rig: Rig, p: Person, m: Measures, side: Side) {
  const n = sideName(side),
    w = m.hand
  const o = rig.rest[n + 'Hand'].point
  const palm = n + 'Hand'
  const layer = p.gloves ? kit.leather : kit.skin
  const color = p.gloves ? p.gloveColor : p.skin,
    dark = p.gloves ? carbon : shade(p.skin, 0.84)
  const shell: Row[] = [
    [-102, 6, 16],
    [-92, 14, 34],
    [-83, 20, 45],
    [-66, 23, 48],
    [-49, 24, 46],
    [-34, 23, 43],
    [-18, 23, 38],
    [0, 26, 34],
    [17, 28, 33],
    [33, 27, 32],
  ]
  layer.loft(shell, 20, color, palm, (v, a, i) => {
    v.point.multiplyScalar(w).add(o)
    if (i >= 6) v.skin = [palm, n + 'Cuff', smooth(i, 6, 9)]
    if (Math.cos(a) * side < -0.25) v.color = dark
  })
  if (p.gloves) {
    kit.leather.box([o.x + side * 22 * w, o.y, o.z - 56 * w], [8 * w, 63 * w, 49 * w], carbon, palm, 4)
    for (let i = 0; i < 3; i++)
      kit.leather.box(
        [o.x + side * 26 * w, o.y, o.z - (46 + i * 10) * w],
        [4 * w, (39 - i * 4) * w, 4 * w],
        trim,
        palm,
        1,
      )
    kit.tape.box([o.x + side * 26 * w, o.y, o.z - 25 * w], [4 * w, 46 * w, 8 * w], signal, palm)
  }
  for (const [i, digit] of digits.entries()) {
    const radius = (i === 3 ? 9.5 : i === 4 ? 12.3 : 10.8) * w * (p.gloves ? 1 : 0.86)
    for (let j = 0; j < 3; j++) {
      const id = n + digit + (j + 1),
        bind = rig.rest[id]
      const prev = j === 0 ? palm : n + digit + j
      const length = fingerLengths[i][j] * w
      const r = radius * (1 - j * 0.07)
      const rows: Row[] = [
        [-length - r * 0.48, 0, 0],
        [-length - r * 0.4, r * 0.61, r * 0.61],
        [-length, r * 0.93, r * 0.93],
        [-length * 0.74, r, r],
        [-length * 0.32, r, r],
        [0, r * 0.98, r * 0.98],
        [r * 0.3, r * 0.73, r * 0.73],
        [r * 0.5, 0, 0],
      ]
      layer.loft(rows, 9, color, id, (v, a, k) => {
        v.point.applyQuaternion(bind.turn).add(bind.point)
        if (k >= 4) v.skin = [id, prev, smooth(k, 4, 7) * 0.53]
        if ((j === 2 && k < 4 && i !== 4) || Math.cos(a) * side < -0.4) v.color = dark
        if (k < 3 && j < 2) v.skin = [id, n + digit + (j + 2), 0.5 * (1 - smooth(k, 0, 3))]
      })
    }
  }
}

function leg(kit: Kit, p: Person, m: Measures, side: Side) {
  const n = sideName(side),
    w = m.width * p.fit,
    s = m.scale,
    x = side * m.pelvis
  const knee = m.hip - m.thigh
  const strip = p.tape
  const rows: Row[] = [
    [p.boots ? -0.84 : -0.91, 28, 30],
    [p.boots ? -0.84 : -0.91, 53, 55],
    [-0.8, 61, 62],
    [-0.77, 66, 65],
    [-0.74, 63, 67],
    [-0.684, 65, 68],
    [-0.68, 65, 68],
    [-0.6, 66, 67],
    [-0.56, 64, 69],
    [-0.556, 64, 69],
    [-0.5, 65, 69],
    [-0.45, 72, 74],
    [-0.42, 71, 77],
    [-0.38, 74, 78],
    [-0.3, 72, 74],
    [-0.24, 71, 69],
    [-0.18, 73, 71],
    [-0.12, 71, 74],
    [-0.04, 72, 76],
    [0.02, 76, 76],
    [0.07, 72, 77],
    [0.115, 74, 78],
    [0.16, 70, 76],
    [0.24, 77, 85],
    [0.34, 80, 92],
    [0.42, 82, 94],
    [0.6, 89, 102],
    [0.75, 92, 114],
    [0.89, 92, 120],
    [0.98, 92, 120],
    [1.055, 85, 110],
    [1.11, 47, 63],
  ]
  const shell = rows.map(
    ([t, a, b]) =>
      [
        knee + (t > 0 ? m.thigh : m.shin) * t,
        a * w,
        b * w,
        x,
        t < -0.25 ? -8 * s : t > 0.6 ? -4 * s : 0,
        0.89,
      ] as Row,
  )
  kit.fabric.loft(shell, 20, p.trousers ?? shade(p.suit, 0.83), n + 'UpperLeg', (v, a, j) => {
    const t = rows[j][0]
    const ripple = 1 + 0.012 * Math.sin(5 * a + t * 15) + 0.008 * Math.sin(8 * a - 23 * t)
    v.point.x = x + (v.point.x - x) * ripple
    v.point.y *= ripple
    v.point.z += s * Math.sin(2 * a + t * 17) * 3.8
    if (t < 0) v.skin = [n + 'KneeFold', n + 'LowerLeg', smooth(-t, 0.01, 0.23)]
    else if (t < 0.24) v.skin = [n + 'KneeFold', n + 'UpperLeg', smooth(t, 0.01, 0.23)]
    else if (t > 0.69) v.skin = [n + 'UpperLeg', 'Hips', smooth(t, 0.69, 1.12)]
    if (t > 0.17 && Math.cos(a) * side > 0.943) v.color = trim
    if (t > -0.24 && t < 0.23 && Math.sin(a) > 0.28) v.color = carbon
    if ((t > -0.75 && t < -0.55) || t < -0.77) v.color = trim
    if (t >= -0.68 && t <= -0.56) v.color = strip
    if (t > -0.15 && t < 0.14 && Math.sin(a) > 0.66) v.color = trim
    v.strength = 0.91 + 0.08 * Math.cos(5 * a + 21 * t)
  })
  const cargo = n + 'UpperLeg'
  const mid = { x: x + side * 79 * w, z: knee + m.thigh * 0.57 }
  kit.fabric.box(
    [mid.x, 6 * s, mid.z],
    [34 * w, 138 * w, 157 * s],
    shade(p.trousers ?? p.suit, 0.75),
    cargo,
    11,
  )
  kit.fabric.box([mid.x + side * 15 * w, 6 * s, mid.z + 57 * s], [17 * w, 141 * w, 39 * s], trim, cargo, 5)
  kit.tape.box([mid.x + side * 23 * w, 6 * s, mid.z + 54 * s], [5 * w, 46 * w, 13 * s], strip, cargo, 1)
}

function boot(kit: Kit, p: Person, m: Measures, side: Side) {
  const n = sideName(side),
    s = m.scale,
    x = side * m.pelvis,
    id = n + 'Foot'
  const sole: Row[] = [
    [0, 54, 126, 0, 51, 0.55],
    [4, 58, 132, 0, 51, 0.52],
    [11, 61, 134, 0, 52, 0.51],
    [25, 61, 134, 0, 53, 0.54],
    [31, 60, 133, 0, 53, 0.54],
    [34, 58, 130, 0, 52, 0.6],
  ]
  const upper: Row[] = [
    [30, 57, 131, 0, 52, 0.56],
    [41, 59, 131, 0, 52, 0.57],
    [56, 56, 126, 0, 49, 0.62],
    [68, 55, 116, 0, 40, 0.63],
    [76, 54, 106, 0, 35, 0.68],
    [83, 53, 78, 0, 10, 0.78],
    [91, 53, 66],
    [108, 55, 65],
    [113, 56, 65],
    [135, 55, 61],
    [154, 53, 57],
    [171, 58, 57],
    [186, 57, 57],
    [194, 50, 54],
  ]
  kit.leather.loft(sole, 24, carbon, id, (v, _a, j) => {
    v.point.multiplyScalar(s)
    v.point.x += x
    if (j === 4) v.color = trim
  })
  kit.leather.loft(upper, 24, p.boots ? p.bootColor : trim, id, (v, a, j) => {
    if (!p.boots && v.point.z > 108) v.point.z = 108 + 0.5 * (v.point.z - 108)
    v.point.multiplyScalar(s)
    v.point.x += x
    if (j >= 6) v.skin = [id, n + 'LowerLeg', smooth(j, 6, 11)]
    if ((j <= 4 && Math.sin(a) > 0.63) || j >= 10 || Math.sin(a) < -0.6) v.color = carbon
    if (Math.sin(a) > 0.8 && j >= 5 && j < 11) v.color = trim
  })
  for (let i = 0; i < (p.boots ? 4 : 2); i++) {
    const z = (96 + i * 12) * s,
      y = (69 - 2 * i) * s
    for (const q of [-1, 1]) {
      const weight: Skin = [id, n + 'LowerLeg', smooth(i, 0, 4)]
      const a: Point = [x + q * 29 * s, y - 9 * s, z],
        b: Point = [x - q * 29 * s, y - 9 * s, z + 9 * s]
      kit.hard.rod(a, [a[0], y - 4 * s, z], 4 * s, '#989486', weight, 7)
      kit.leather.tube([a, [x, y + 1, z + 4 * s], b], 2 * s, '#b38b55', weight, 5)
    }
  }
  kit.leather.box([x, 47 * s, 4 * s], [100 * s, 244 * s, 8 * s], carbon, id, 4)
}

export function apparel(rig: Rig, p: Person, m: Measures) {
  const kit = layers(rig)
  jacket(kit, p, m)
  for (const s of directions) {
    sleeve(kit, p, m, s)
    hand(kit, rig, p, m, s)
    leg(kit, p, m, s)
    boot(kit, p, m, s)
  }
  const roughness = p.textile === 'waxed' ? 0.46 : p.textile === 'knit' ? 0.94 : 0.79
  rig.dress(p.jacket ? 'Storm jacket and coveralls' : 'Utility coveralls', kit.fabric, { roughness })
  rig.dress('Work leather and reinforcements', kit.leather, { roughness: 0.63 })
  rig.dress('Closures and hardware', kit.hard, { metalness: 0.63, roughness: 0.44 })
  rig.dress('Safety markings', kit.tape, { metalness: 0.11, roughness: 0.36 })
  rig.dress('Hands', kit.skin, { roughness: 0.61 })
}
