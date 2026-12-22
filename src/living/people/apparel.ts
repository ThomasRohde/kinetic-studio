import { digits, fingerLengths } from './hierarchy'
import { textile, weavePeriod } from './textile'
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
    fabric: new Surface(rig.index, weavePeriod),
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
  // The trousers extend under the belt and outer jacket.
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
  const fall = (a: number, t: number) => s * (Math.sin(4 * a + t * 8) * 3 + Math.sin(7 * a - t * 15) * 2)
  fabric.loft(shell, 56, paint, undefined, (v, a) => {
    const t = (v.point.z - m.hip) / h
    const wrinkle = ripple(a, t)
    v.point.x *= wrinkle
    v.point.y *= wrinkle
    v.point.z += fall(a, t)
    v.skin = torsoWeight(v.point.z, m, p.rig === 'field')
    v.strength = 0.82 + 0.17 * smooth(t, 0.23, 0.74) + 0.05 * Math.cos(8 * a + t * 22)
  })
  const radii = (t: number) => {
    const z = m.hip + t * h
    const i = clamp(
      shell.findIndex((r) => r[0] >= z),
      1,
      shell.length - 1,
    )
    const a = shell[i - 1],
      b = shell[i]
    const fraction = clamp((z - a[0]) / (b[0] - a[0]), 0, 1)
    return [a[1] + (b[1] - a[1]) * fraction, a[2] + (b[2] - a[2]) * fraction]
  }
  if (p.jacket)
    for (const side of directions) {
      // The top seam slopes inwards from the shoulder to the collar.
      // A folded edge sits above the jacket so the two dyes meet cleanly.
      const yoke = (u: number, v: number, offset: number) => {
        const end = 2 * u - 1
        const low = 0.81 + 0.124 * end * end
        const t = low + (1.097 - low) * v
        const a = (side === 1 ? 0 : Math.PI) + end * (0.91 - 0.17 * v)
        const [rx, ry] = radii(t)
        const r = ripple(a, t)
        const point = vec(
          (rx * r + offset * w) * power(Math.cos(a), 0.87),
          (ry * r + offset * w) * power(Math.sin(a), 0.87),
          m.hip + t * h + fall(a, t),
        )
        return { point, skin: torsoWeight(point.z, m, p.rig === 'field') }
      }
      fabric.sheet(20, 12, (u, v) => {
        const border = u === 0 || u === 1 || v === 0
        return { ...yoke(u, v, border ? 2.45 : 3.85), color: border ? carbon : trim }
      })
      for (const dir of [0, 1]) {
        const d = dir === 0 ? 1 : -1
        hide.sheet(
          1,
          14,
          (u, v) => ({ ...yoke(dir + d * (0.012 + u * 0.012), v, 4.22), color: carbon }),
          false,
          dir === 1,
        )
        for (let j = 0; j < 14; j++) {
          tape.sheet(
            1,
            1,
            (u, v) => ({
              ...yoke(dir + d * (0.043 + u * 0.005), (j + 0.13 + 0.59 * v) / 14, 5.25),
              color: '#a59983',
            }),
            false,
            dir === 1,
          )
        }
      }
    }
  // Front panels match the jacket's changing radius. Offset only enough
  // to clear the folds, including the inside of a trunk flex.
  const at = (x: number, t: number, front: number, pad: number): Point => {
    const z = m.hip + t * h
    const [rx, ry] = radii(t)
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
      8,
      Math.max(2, Math.ceil((high - low) * 35)),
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
  panel(hide, 0, 17, 0.192, 1.097, 8, 1, carbon)
  panel(hard, 0, 4, 0.196, 1.086, 10, 1, '#858983')
  for (let i = 0; i < 71; i++) {
    const t = 0.204 + i * 0.012
    hard.sheet(
      1,
      1,
      (u, v) => {
        const point = vec(...at(((u - 0.5) * 6.8 + v - 0.5) * w, t + v * 0.0037, 1, 11))
        return { point, color: '#bac3bc', skin: torsoWeight(point.z, m, p.rig === 'field') }
      },
      false,
      true,
    )
  }
  const metal = at(0, 1.015, 1, 14)
  hard.box(metal, [11 * w, 9, 16 * s], '#c1c6be', 'Chest', 2)
  hard.torus([metal[0], metal[1] + 7, metal[2] - 8 * s], 5 * s, 1.8 * s, '#858983', 'Chest', rot(90), 16, 5)
  hide.box([0, metal[1] + 15, metal[2] - 25 * s], [9 * w, 6, 25 * s], carbon, 'Chest', 2, rot(18))
  tape.box([0, metal[1] + 21, metal[2] - 32 * s], [8 * w, 1.5, 4 * s], strip, 'Chest', 1, rot(18))
  for (const side of directions) {
    panel(fabric, side * 13, 8, 0.192, 1.096, 8, 1, shade(p.suit, 0.73).getStyle())
    for (let i = 0; i < 58; i++) {
      const t = 0.208 + i * 0.015
      tape.sheet(
        1,
        1,
        (u, v) => {
          const point = vec(...at((13 * side + u - 0.5) * w, t + v * 0.009, 1, 10))
          return { point, color: '#cfa782', skin: torsoWeight(point.z, m, p.rig === 'field') }
        },
        false,
        true,
      )
    }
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
  const color = p.jacket ? p.suit : shade(p.suit, 0.5)
  function sleeveAt(t: number, a: number, relief = 0) {
    const j = Math.max(
      1,
      bands.findIndex((row) => row[0] >= t),
    )
    const [from, xx, yy] = bands[j - 1]
    const [to, x1, y1] = bands[j]
    const k = clamp((t - from) / (to - from), 0, 1)
    const outer = side * Math.cos(a)
    const cap = smooth(t, 0.972, 1.24)
    const folds = 1 - smooth(t, 1.04, 1.24)
    const crease = Math.sin(6 * a + 8 * t + 2 * Math.cos(a * 2)) + Math.cos(11 * a - 5 * t) * 0.46
    const wrinkle =
      1 +
      folds *
        (0.016 * Math.sin(a * 7 + t * 11) +
          0.012 * Math.sin(a * 3 - t * 37) +
          0.016 * crease * smooth(t, 0.47, 0.86))
    const width = ((xx + (x1 - xx) * k) * wrinkle + relief) * w
    const depth = ((yy + (y1 - yy) * k) * wrinkle + relief) * w
    // At the shoulder the sleeve turns sharply inwards to meet the
    // sloping chest panel. Folds die away before the cap closes.
    const point = vec(
      x + width * power(Math.cos(a), 0.91) - side * cap * 50 * m.scale,
      depth * power(Math.sin(a), 0.91),
      z +
        t * (t < 0 ? l : u) +
        m.scale *
          (folds * Math.sin(a * 3 - t * 16) * 3 -
            cap * 20 -
            Math.max(0, outer) * smooth(t, 0.985, 1.1) * folds * 4.5),
    )
    let skin: Skin
    if (t > 0.74) {
      const blend = smooth(t, 0.74, 1.05) * (0.45 + 0.5 * Math.max(0, -outer))
      skin = [n + 'UpperArm', n + 'ShoulderFold', blend]
    } else if (t > 0.22) skin = p.rig === 'field' ? [n + 'UpperArm', n + 'ArmRoll', 0.4] : n + 'UpperArm'
    else if (t > 0) skin = [n + 'ElbowFold', n + 'UpperArm', smooth(t, 0.005, 0.23)]
    else if (t > -0.22) skin = [n + 'ElbowFold', n + 'LowerArm', smooth(-t, 0, 0.22)]
    else if (t > -0.9)
      skin =
        p.rig === 'field' ? [n + 'LowerArm', n + 'WristRoll', smooth(-t, 0.3, 0.85) * 0.6] : n + 'LowerArm'
    else skin = [n + 'LowerArm', n + 'Cuff', smooth(-t, 0.9, 1)]
    return { point, skin, strength: 0.94 + folds * (0.044 * Math.sin(5 * a + 11 * t) + 0.028 * crease) }
  }
  fabric.sheet(
    32,
    bands.length - 1,
    (turn, _b, _i, j) => {
      const t = bands[j][0]
      const a = turn * 2 * Math.PI
      let dye = color
      if ((Math.cos(a) * side < -0.95 && t < 0.69) || t < -0.88) dye = carbon
      if ((t > -0.64 && t < -0.48) || (t >= 0.49 && t < 0.64)) dye = strip
      if (t > -0.2 && t < 0.17 && Math.sin(a) < -0.3) dye = carbon
      return { ...sleeveAt(t, a), color: dye }
    },
    true,
  )
  if (p.jacket) {
    const meridian = side === 1 ? 0 : Math.PI
    // Raised abrasion panel. Both doubled edge and stitches follow the
    // same placement and skin weights as the sleeve under them.
    const patch = (a: number, b: number, relief: number) => {
      const end = 2 * a - 1
      const t = 0.706 + b * 0.368 + end * end * (0.028 - 0.098 * b)
      const span = 0.98 - 0.115 * b
      return sleeveAt(t, meridian + end * span, relief)
    }
    fabric.sheet(18, 12, (a, b) => {
      const corner = Math.min(18 * Math.min(a, 1 - a), 12 * Math.min(b, 1 - b))
      return { ...patch(a, b, corner < 0.4 ? 2 : 3.4), color: corner < 0.4 ? carbon : trim }
    })
    for (const edge of [0, 1]) {
      const inset = edge === 1 ? -1 : 1
      for (const longitudinal of [true, false]) {
        const place = (length: number, across: number) =>
          longitudinal
            ? patch(edge + inset * across, length, 4.35)
            : patch(length, edge + inset * across, 4.35)
        const flip = longitudinal === (edge === 0)
        for (let i = 0; i < 18; i++) {
          kit.tape.sheet(
            1,
            1,
            (a, b) => ({ ...place((i + 0.12 + a * 0.66) / 18, 0.045 + b * 0.009), color: '#a59983' }),
            false,
            flip,
          )
        }
      }
    }
    if (side === 1) {
      // A sewn badge on the upper arm. Its edge and the short safety bars
      // use exactly the same shoulder corrective as the sleeve beneath it.
      const badge = (low: number, high: number, span: number, offset: number, color: string) => {
        kit.tape.sheet(14, 6, (a, b) => ({
          ...sleeveAt(low + b * (high - low), meridian + (2 * a - 1) * span, 5.6 + offset),
          color,
        }))
      }
      badge(0.762, 0.977, 0.59, 0, carbon)
      badge(0.795, 0.81, 0.45, 1.3, strip)
      badge(0.864, 0.933, 0.43, 1.5, signal)
      badge(0.874, 0.916, 0.17, 2.4, carbon)
    } else if (p.cloth !== 'off') {
      hide.box(
        [x - 81 * w, 0, m.shoulder - 17 * m.scale],
        [11 * w, 49 * w, 22 * m.scale],
        carbon,
        n + 'UpperArm',
        3,
      )
    }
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
    if (p.gloves && i >= 8) v.coveredBy = 'gloves'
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
    [p.boots ? -0.848 : -0.918, 28, 30],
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
    [0.56, 87, 100],
    [0.63, 90, 106],
    [0.7, 92, 111],
    [0.76, 92, 115],
    [0.8, 92, 117],
    // The following half-rings meet at the fly and centre back.
    [0.84, 182, 117, -5],
    [0.88, 184, 120, -6],
    [0.92, 184, 122, -7],
    [0.96, 182, 123, -7],
    [1, 180, 122, -6],
    [1.035, 176, 120, -5],
    [1.078, 170, 116, -3],
    [1.11, 165, 114, -1],
    [1.17, 156, 110],
    [1.27, 152, 106],
    [1.34, 147, 101],
    [1.35, 0, 0],
  ]
  const join = 0.84
  const cols = 32
  const alpha = 0.75 * Math.PI
  const colour = p.trousers ?? shade(p.suit, 0.83)
  const phi = (a: number) => Math.atan2(Math.sin(a), side * Math.cos(a))

  // The medial quarters of each tube terminate in the same curved,
  // hip-weighted seam. Above it the other three quarters open out into
  // a half-waist. There is no separate pelvis volume pushing between legs.
  const legAt = (t: number, a: number, offset = 0) => {
    const upper = t >= join
    const j = Math.max(
      1,
      rows.findIndex((row) => row[0] >= t),
    )
    const [t0, x0, y0, mid0 = 0] = rows[j - 1]
    const [t1, x1, y1, mid1 = 0] = rows[j]
    const k = clamp((t - t0) / (t1 - t0), 0, 1)
    const rx = x0 + (x1 - x0) * k,
      ry = y0 + (y1 - y0) * k
    const angle = phi(a)
    const inner = Math.abs(angle)
    const front = Math.sign(angle)
    const waist = (clamp(angle, -alpha, alpha) * 2) / 3
    const stitch = clamp((inner - alpha) / (Math.PI - alpha), 0, 1)
    const converge = smooth(t, 0.54, join)
    const rise = (t > 0 ? m.thigh : m.shin) * t
    const ripple = 1 + 0.014 * Math.sin(5 * a + t * 15) + 0.009 * Math.sin(8 * a - 23 * t)
    const cos = Math.cos(a),
      sin = Math.sin(a)
    const thighX = cos * side < 0 ? Math.min(rx * w, m.pelvis - 4 * s) : rx * w
    const limb = vec(
      x + (thighX * ripple + offset * w) * power(cos, 0.89),
      (ry * ripple + offset) * w * power(sin, 0.89) - (t < -0.25 ? 8 * s : t > 0.6 ? 4 * s : 0),
      knee + rise + s * Math.sin(2 * a + t * 17) * 3.8,
    )
    const mx = upper ? rx : 182,
      my = upper ? ry : 117,
      mid = upper ? mid0 + (mid1 - mid0) * k : -5
    const across = inner >= alpha - 1e-6 ? 0 : power(Math.cos(waist), 0.84)
    const pleat = smooth(t, 0.58, 0.84) * (1 - smooth(t, 1.05, 1.16))
    const centre = Math.exp(-((across / 0.134) ** 2))
    const drape = 0.55 * Math.sin(waist * 6 + t * 13) + 0.67 * Math.cos(waist * 11 - t * 16)
    const panel = vec(
      side * (mx + offset + 2.3 * pleat * drape * across) * w * across,
      mid * s +
        (my + offset + pleat * (3.7 * across * drape + centre * (front > 0 ? -4 : -5))) *
          w *
          power(Math.sin(waist), 0.83) *
          (1 - stitch),
      knee + rise - s * (19 * stitch * (2 - stitch) + 3.3 * pleat * Math.sin(across * 6 + t * 12) * across),
    )
    const point = limb.lerp(panel, converge)
    let skin: Skin = n + 'UpperLeg'
    if (t < 0) skin = [n + 'KneeFold', n + 'LowerLeg', smooth(-t, 0.01, 0.23)]
    else if (t < 0.24) skin = [n + 'KneeFold', n + 'UpperLeg', smooth(t, 0.01, 0.23)]
    else if (t > 1.045) skin = torsoWeight(point.z, m, p.rig === 'field')
    else if (t > 0.62) {
      const centre = smooth(t, 0.62, join) * (1 - smooth(across, 0, 0.62))
      skin = [n + 'UpperLeg', 'Hips', Math.max(centre, smooth(t, 0.63, 1.045))]
    }
    const strength =
      0.94 +
      0.055 * Math.cos(5 * a + 21 * t) * (1 - converge) +
      converge * (0.048 * across * drape - 0.14 * centre * pleat)
    return { point, skin, strength }
  }
  kit.fabric.sheet(
    cols,
    rows.length - 1,
    (u, _v, _i, j) => {
      const t = rows[j][0],
        a = u * 2 * Math.PI
      let color = colour
      if (t > 0.17 && t < 0.84 && Math.cos(a) * side > 0.956) color = trim
      if ((t > -0.75 && t < -0.55) || t < -0.77) color = trim
      if (t >= -0.68 && t <= -0.56) color = strip
      const coveredBy =
        p.jacket && knee + t * m.thigh >= m.hip + 0.222 * (m.shoulder - m.hip)
          ? ('jacket' as const)
          : undefined
      return { ...legAt(t, a), color, coveredBy }
    },
    true,
    false,
    (i, j) => rows[j][0] >= join && Math.abs(phi(((i + 0.5) * Math.PI * 2) / cols)) > alpha,
  )

  // A double-stitched diagonal pocket. Its lining and bartacks follow the
  // same skinned panel, including the rise of the exercising thigh.
  const hip = (u: number, v: number, offset: number) => {
    const a = 0.5 + 0.78 * v + 0.09 * (u - 0.5)
    return legAt(0.842 + v * 0.262, side === 1 ? a : Math.PI - a, offset)
  }
  kit.fabric.sheet(
    4,
    11,
    (u, v) => ({ ...hip(u, v, 4), color: u > 0.2 && u < 0.79 ? shade(colour, 0.54) : shade(colour, 0.86) }),
    false,
    side === -1,
  )
  for (let i = 0; i < 15; i++)
    kit.tape.sheet(
      1,
      1,
      (u, v) => ({
        ...hip(0.17 + u * 0.07, (i + 0.11 + v * 0.55) / 15, 5.5),
        color: '#a59b85',
      }),
      false,
      side === -1,
    )

  // Abrasion guards wrap over the knee corrective. Curved hems and
  // recessed horizontal flex channels retain their shape when crouched.
  const pad = (u: number, v: number, loft: number) => {
    const across = 2 * u - 1
    const t = (v - 0.5) * (0.386 - across * across * 0.065)
    const a = Math.PI * 0.5 + across * (1.09 - 0.12 * (2 * v - 1) ** 2)
    return legAt(t, a, loft)
  }
  kit.fabric.sheet(16, 16, (u, v) => {
    const edge = u === 0 || u === 1 || v === 0 || v === 1
    const channel = v === 0.375 || v === 0.625
    const notch = channel ? 0.7 : 0
    return { ...pad(u, v, edge ? 3.2 : 5.1 - notch), color: edge || channel ? carbon : trim }
  })
  for (const end of [0, 1]) {
    const sign = end === 1 ? -1 : 1
    for (let i = 0; i < 20; i++)
      kit.tape.sheet(
        1,
        1,
        (u, v) => ({
          ...pad((i + 0.09 + u * 0.65) / 20, end + sign * (0.056 + v * 0.007), 6.2),
          color: '#938d7d',
        }),
        false,
        end === 1,
      )
  }
  const cargo = n + 'UpperLeg'
  const mid = { x: x + side * 87 * w, z: knee + m.thigh * 0.57 }
  kit.fabric.box([mid.x, 6 * s, mid.z], [34 * w, 138 * w, 157 * s], shade(colour, 0.91), cargo, 11)
  kit.fabric.box([mid.x + side * 15 * w, 6 * s, mid.z + 57 * s], [17 * w, 141 * w, 39 * s], trim, cargo, 5)
  kit.leather.box([mid.x + side * 24 * w, 6 * s, mid.z + 55 * s], [5 * w, 55 * w, 21 * s], carbon, cargo, 2)
  kit.tape.box([mid.x + side * 28 * w, 6 * s, mid.z + 54 * s], [5 * w, 42 * w, 10 * s], strip, cargo, 1)
  for (const dir of directions)
    for (let i = 0; i < 13; i++)
      kit.tape.sheet(
        1,
        1,
        (u, v) => ({
          point: vec(
            mid.x + side * 18 * w,
            6 * s + (dir * 56 + u * 1.1) * w,
            mid.z + (-64 + 7.5 * i + 5 * v) * s,
          ),
          skin: cargo,
          color: '#a69c85',
        }),
        false,
        side === -1,
      )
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
  const map = textile(p.textile)
  rig.dress(p.jacket ? 'Storm jacket and coveralls' : 'Utility coveralls', kit.fabric, { roughness, map })
  rig.dress('Work leather and reinforcements', kit.leather, { roughness: 0.63 })
  rig.dress('Closures and hardware', kit.hard, { metalness: 0.63, roughness: 0.44 })
  rig.dress('Safety markings', kit.tape, { metalness: 0.11, roughness: 0.36 })
  rig.dress('Hands', kit.skin, { roughness: 0.61 })
  return map
}
