import * as T from 'three'
import { color, clamp, hash, mix, smooth, vec, type Ring } from './mesh'
import { Coat, type Rig } from './skeleton'
import { feet } from './paths'

function crown(s: Coat, side: number, elk: boolean) {
  const scale = elk ? 1.19 : 1
  const root = vec(64 * side, 835, 1691)
  const tint = color(elk ? 0xb49b7b : 0xc2a177)
  const n = s.detail === 0 ? 4 : s.detail === 1 ? 6 : 9
  const branch = (rows: number[][]) => {
    const path: Ring[] = rows.map(([x, y, z, r], i) => ({
      p: root.clone().add(vec(side * x * scale, y * scale, z * scale)),
      radius: r * scale,
      tint: tint.clone().multiplyScalar((i / (rows.length - 1)) * 0.64 + 0.49),
      weight: s.rig.weight('skull'),
    }))
    s.sweep(path, n, (i, j, _p, c) => {
      c.multiplyScalar(0.81 + 0.32 * hash(1275, i, j))
    })
  }
  branch([
    [0, 0, -12, 28],
    [19, -24, 87, 20],
    [88, -83, 175, 18],
    [207, -176, 269, 17],
    [279, -303, 391, 13],
    [285, -361, 464, 8],
    [255, -399, 522, 0],
  ])
  branch([
    [18, -20, 72, 16],
    [44, 56, 136, 11],
    [65, 135, 200, 7],
    [78, 155, 255, 0],
  ])
  branch([
    [111, -105, 191, 15],
    [134, -70, 270, 11],
    [138, 4, 345, 6],
    [129, 21, 393, 0],
  ])
  branch([
    [211, -188, 277, 14],
    [253, -156, 343, 10],
    [254, -126, 421, 5],
    [239, -114, 449, 0],
  ])
  branch([
    [270, -294, 379, 11],
    [325, -267, 426, 8],
    [330, -241, 496, 0],
  ])
  if (s.detail > 0)
    branch([
      [285, -360, 450, 7],
      [328, -345, 502, 4],
      [349, -341, 545, 0],
    ])
  if (elk) {
    branch([
      [68, -67, 164, 13],
      [31, -59, 220, 10],
      [17, -3, 290, 0],
    ])
    branch([
      [286, -329, 419, 11],
      [356, -391, 460, 7],
      [416, -397, 490, 0],
    ])
    branch([
      [267, -380, 492, 9],
      [270, -420, 561, 6],
      [263, -477, 620, 0],
    ])
  }
}

export function deerGeometry(rig: Rig, detail: number, elk: boolean, antlers: boolean) {
  const s = new Coat(rig, detail)
  const n = [8, 13, 22][detail]
  const legs = [6, 8, 12][detail]
  const pelt = color(elk ? 0x9e7954 : antlers ? 0x955934 : 0xb77a58)
  const flank = color(elk ? 0xb79770 : 0xbf8352)
  const dark = color(elk ? 0x3e2d25 : 0x5b3424)
  const light = color(0xe4c49c)
  const tuft = pelt.clone().lerp(light, 0.68)
  const black = color(0x241914)
  const dew = color(0x61463a)
  const collar = elk ? dark : pelt.clone().lerp(dark, 0.38)
  const chest = elk ? 44 : 0

  // A continuous loft from the root of the tail through the withers to
  // the nape. Each section explicitly places its dorsal and ventral edges
  // so the chest can turn upwards without cutting across the shoulder.
  function dyeCoat(p: T.Vector3, c: T.Color) {
    const neck = smooth(340, 665, p.y + Math.max(0, p.z - 1120) * 0.45)
    const belly = smooth(855, 668, p.z) * smooth(220, 62, Math.abs(p.x))
    const bib = smooth(1140, 1550, p.z) * smooth(-32, 112, p.y - 427 - (p.z - 996) * 0.63)
    const saddle = 0.45 * smooth(1020, 1240, p.z)
    const tail = smooth(-540, -716, p.y) * smooth(1140, 920, p.z) * smooth(163, 36, Math.abs(p.x))
    c.copy(pelt)
      .lerp(flank, 0.5 * smooth(998, 744, p.z))
      .lerp(dark, saddle)
      .lerp(collar, neck)
      .lerp(light, 0.49 * belly + 0.31 * bib)
      .lerp(light, 0.76 * tail)
  }
  const profile: [number, number, number, number, number, number?, number?][] = [
    [-719, 955, -719, 955, 0],
    [-675, 1118, -675, 796, 132],
    [-574, 1203, -574, 737, 212],
    [-457, 1211, -457, 723, 233],
    [-274, 1176, -274, 758, 205],
    [-87, 1172, -87, 704, 202],
    [91, 1177, 135, 655, 228],
    [162, 1188, 236, 644, 235],
    [219, 1212 + chest * 0.14, 388, 684, 230, 0.015],
    [287, 1221 + chest * 0.52, 518, 730, 223, 0.09],
    [344, 1222 + chest, 611, 821, 208, 0.19],
    [395, 1229 + chest, 661, 980, 189, 0.4],
    [434, 1247 + chest * 0.75, 706, 1108, 169, 0.68],
    [484, 1322 + chest * 0.29, 764, 1234, 149, 0.9],
    [550, 1427, 792, 1338, 120, 1],
    [634, 1517, 826, 1444, 105, 1],
    [714, 1596, 849, 1500, 92, 1, 0.12],
    [776, 1635, 904, 1562, 76, 1, 0.5],
  ]
  const path: Ring[] = profile.map(([y, z, underside, base, radius, neck = 0, skull = 0]) => ({
    p: vec(0, (y + underside) * 0.5, (z + base) * 0.5),
    radius,
    axis: vec(0, z - base, underside - y),
    aspect: radius ? (0.5 * Math.hypot(z - base, underside - y)) / radius : 1,
    tint: pelt,
    weight: skull ? rig.weight('neck', 'skull', skull) : rig.weight('spine', 'neck', neck),
  }))
  s.sweep(path, n, (i, j, p, c) => {
    dyeCoat(p, c)
    c.multiplyScalar(0.916 + 0.16 * hash(79, i, j))
  })

  const trunkEnd = s.points.length / 3
  // Coarse hairs hug the throat in rest position. Blend their anchors to
  // the same bones as the neckline through a full grazing bow.
  if (detail > 0 && antlers) {
    for (let i = 0; i < 24; i++) {
      const t = hash(826, i, 5),
        x = 132 * (hash(826, i, 4) - 0.5)
      const p = vec(x, mix(622, 773, t), mix(952, 1320, t))
      const q = p.clone().add(vec(x * 0.16, 20, -69 + 20 * hash(826, i, 6)))
      s.blade(
        p,
        q,
        vec(10, 0, 0),
        vec(0, 3, 0),
        collar.clone().multiplyScalar(0.7 + 0.44 * t),
        0,
        rig.weight('spine', 'neck', mix(0.38, 1, t)),
      )
    }
  }

  s.form(
    'tail',
    tuft,
    [
      [0, -578, 1042, 31],
      [0, -689, 1027, 61, 0.68],
      [0, -750, 976, 48, 0.66],
      [0, -764, 912, 21, 0.78],
      [0, -762, 875, 0],
    ],
    legs,
    (_i, _j, p, c) => {
      c.lerp(pelt, 0.85 * smooth(946, 1037, p.z))
    },
  )
  // A sculpted wedge skull, cheek, jaw and muzzle. The jaw moves as its own
  // hinge so a grazing bite survives an independent animation bake.
  s.form(
    'skull',
    pelt,
    [
      [0, 720, 1610, 0],
      [0, 769, 1616, 83, 1.04],
      [0, 843, 1614, 105, 1.08],
      [0, 925, 1599, 100, 1.12],
      [0, 992, 1576, 82, 1.24],
      [0, 1057, 1547, 61, 1.12],
      [0, 1124, 1523, 52, 0.97],
      [0, 1153, 1511, 40, 0.76],
      [0, 1164, 1508, 0],
    ],
    n,
    (i, j, p, c) => {
      c.lerp(dark, smooth(1055, 1150, p.y) + smooth(1620, 1700, p.z) * 0.45)
      c.lerp(light, 0.63 * smooth(1550, 1476, p.z))
      c.multiplyScalar(0.87 + 0.22 * hash(813, i, j))
    },
  )
  s.form(
    'jaw',
    light,
    [
      [0, 876, 1545, 62, 0.64],
      [0, 987, 1494, 63, 0.56],
      [0, 1081, 1471, 47, 0.57],
      [0, 1146, 1474, 34, 0.5],
      [0, 1150, 1481, 0],
    ],
    legs,
    (_i, _j, p, c) => c.lerp(dark, 0.48 * smooth(990, 1140, p.y) * smooth(1460, 1480, p.z)),
  )
  // Profile the bridge into a slightly squared graphite nose pad. The
  // nostrils face outward at the end of the taper, clear of the jaw hinge.
  s.form(
    'skull',
    black,
    [
      [0, 1117, 1536, 0],
      [0, 1138, 1527, 44, 0.84],
      [0, 1158, 1524, 48, 0.71],
      [0, 1177, 1516, 39, 0.63],
      [0, 1181, 1514, 0],
    ],
    n,
    (_i, _j, p, c) => {
      c.lerp(dew, 0.34 * smooth(1514, 1552, p.z))
      p.z += Math.sign(p.z - 1520) * Math.abs(p.x) * 0.09
    },
  )
  for (const side of [-1, 1]) {
    const eye = side < 0 ? 'eye.left' : 'eye.right'
    const ear = side < 0 ? 'ear.left' : 'ear.right'
    s.oval('skull', pelt.clone().lerp(dark, 0.35), [side * 90, 942, 1608], [13, 34, 20], legs)
    s.oval(eye, color(0x221812), [side * 99, 947, 1610], [12, 21, 14], legs)
    s.oval(eye, color(0xb19474), [side * 110, 953, 1614], [1.5, 3, 2.2], 4)
    s.oval('skull', color(0x0d0a08), [side * 38, 1170, 1525], [8, 9, 5], 5)
    s.form(
      ear,
      pelt,
      [
        [side * 55, 834, 1641, 23],
        [side * 114, 794, 1699, 42, 0.66],
        [side * 177, 741, 1746, 51, 0.55],
        [side * 215, 708, 1783, 31, 0.51],
        [side * 240, 689, 1810, 0],
      ],
      legs,
      (_i, _j, p, c) => {
        c.lerp(dark, smooth(1730, 1780, p.z))
        c.lerp(light, 0.56 * smooth(-9, 26, p.y - 834 + (p.z - 1641) * 0.91))
      },
      vec(0, 0, 1),
    )
    if (antlers) crown(s, side, elk)
  }

  const joins: [number, number][] = []
  for (const [i, id] of feet.entries()) {
    const front = i < 2,
      x = i % 2 === 0 ? -137 : 137,
      side = Math.sign(x)
    const upper = id + '.upper',
      lower = id + '.lower',
      cannon = id + '.cannon',
      hoof = id + '.hoof'
    const a = rig.at(upper),
      b = rig.at(lower),
      c = rig.at(cannon),
      d = rig.at(hoof)
    const w = (name: string, other: string, f: number) => rig.weight(name, other, f)
    const r = front ? 103 : 121
    const begin = s.points.length / 3
    // Continuous section stack and two influences at the knee, hock and
    // fetlock avoid gaps in profile when the leg folds in swing.
    s.form(
      upper,
      pelt,
      [
        [x * 0.51, a.y - (front ? 9 : 30), 1110, 0, 1, rig.weight('spine')],
        [x * 0.57, a.y, 1059, r * 0.82, 1.36, w('spine', upper, 0.08)],
        [x * 0.71, a.y, a.z - 19, r * 0.98, 1.42, w(upper, 'spine', 0.7)],
        [x * 0.91, mix(a.y, b.y, 0.51), mix(a.z, b.z, 0.51), r * 0.9, 1.41, w(upper, 'spine', 0.45)],
        [x, mix(a.y, b.y, 0.89), mix(a.z, b.z, 0.89), r * 0.78, 1.26],
        [x, b.y, b.z, front ? 77 : 85, 1.2, w(upper, lower, 0.51)],
        [x, mix(b.y, c.y, 0.18), mix(b.z, c.z, 0.18), front ? 65 : 74, 1.17, w(lower, upper, 0.12)],
        [x, mix(b.y, c.y, 0.38), mix(b.z, c.z, 0.38), front ? 49 : 56, 1.24, rig.weight(lower)],
        [x, mix(b.y, c.y, 0.72), mix(b.z, c.z, 0.72), 31, 1.15, rig.weight(lower)],
        [x, mix(b.y, c.y, 0.93), mix(b.z, c.z, 0.93), 32, 1.24, w(lower, cannon, 0.13)],
        [x, c.y, c.z, 34, 1.35, w(lower, cannon, 0.51)],
        [x, mix(c.y, d.y, 0.09), mix(c.z, d.z, 0.09), 33, 1.22, w(cannon, lower, 0.13)],
        [x, mix(c.y, d.y, 0.27), mix(c.z, d.z, 0.27), 23, 1.16, rig.weight(cannon)],
        [x, mix(c.y, d.y, 0.72), mix(c.z, d.z, 0.72), 17, 1.21, rig.weight(cannon)],
        [x, mix(c.y, d.y, 0.94), mix(c.z, d.z, 0.94), 23, 1.18, w(cannon, hoof, 0.14)],
        [x, d.y, d.z, 26, 1.39, w(cannon, hoof, 0.4)],
        [x, d.y + 18, 57, 24, 1.15, rig.weight(hoof)],
        [x, d.y + 29, 41, 20, 1.12, rig.weight(hoof)],
      ],
      legs,
      (j, _k, p, tint) => {
        tint.lerp(dark, 0.73 * smooth(805, 112, p.z))
        if (front) tint.lerp(collar, 0.53 * smooth(661, 960, p.z))
        else tint.lerp(flank, 0.38 * smooth(712, 965, p.z))
        tint.lerp(light, 0.33 * smooth(129, 69, p.z))
        tint.lerp(light, 0.21 * smooth(0, -95, side * (p.x - x)))
        if (j <= 6) {
          const base = pelt.clone()
          dyeCoat(p, base)
          tint.lerp(base, smooth(594, 764, p.z))
        }
      },
    )
    joins.push([begin, s.points.length / 3])
    for (const dir of [-1, 1]) {
      const y = d.y
      s.form(
        hoof,
        black,
        [
          [x + dir * 11, y + 17, 62, 14, 1.6],
          [x + dir * 15, y + 27, 39, 19, 1.9],
          [x + dir * 16, y + 39, 8, 18, 2.52],
          [x + dir * 15, y + 39, 1, 16, 2.41],
          [x + dir * 15, y + 39, 0, 0],
        ],
        legs,
        (_i, _j, p, c) => c.lerp(dew, 0.62 * smooth(12, 68, p.z)),
      )
      if (detail > 0) s.oval(hoof, dew, [x + dir * 14, y - 14, 59], [7, 10, 14], 5)
    }
  }
  const g = s.finish('skin')
  // Continue the broad flank normals onto the tops of the animated limbs.
  // Lower joints keep the true tubular normals through the whole stride.
  const normals = g.getAttribute('normal'),
    positions = g.getAttribute('position')
  const point = vec(),
    normal = vec(),
    flankNormal = vec()
  const dyes = g.getAttribute('color'),
    flankColor = vec(),
    sample = vec()
  for (const [start, end] of joins) {
    for (let i = start; i < end; i++) {
      point.fromBufferAttribute(positions, i)
      if (point.z < 614 || Math.abs(point.x) < 56) continue
      // Fit a smooth local normal and tint to the neighbouring samples of
      // the actual loft in bind space. This is paid once per shared shape.
      let sum = 0,
        nearest = Infinity
      flankNormal.set(0, 0, 0)
      flankColor.set(0, 0, 0)
      for (let j = 0; j < trunkEnd; j++) {
        const d = point.distanceToSquared(sample.fromBufferAttribute(positions, j))
        if (d > 64000) continue
        nearest = Math.min(nearest, d)
        const weight = 1 / ((3600 + d) * (3600 + d))
        sum += weight
        flankNormal.addScaledVector(sample.fromBufferAttribute(normals, j), weight)
        flankColor.addScaledVector(sample.fromBufferAttribute(dyes, j), weight)
      }
      if (!sum) continue
      const w =
        smooth(614, 725, point.z) * smooth(56, 134, Math.abs(point.x)) * smooth(180, 65, Math.sqrt(nearest))
      normal.fromBufferAttribute(normals, i).lerp(flankNormal.normalize(), w).normalize()
      normals.setXYZ(i, normal.x, normal.y, normal.z)
      sample.fromBufferAttribute(dyes, i).lerp(flankColor.divideScalar(sum), w)
      dyes.setXYZ(i, sample.x, sample.y, sample.z)
    }
  }
  g.name = (elk ? 'Elk' : 'Red deer') + (antlers ? ' • stag' : ' • hind') + ' • L' + detail
  return g
}
