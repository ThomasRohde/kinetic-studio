import type { Axis, Camera, Command, Material, NodeInput, Vec3 } from '../core'
import type { Geometry } from '../geometry/schema'
import type { ConstraintInput } from '../mechanics/schema'

type Point = [number, number]
const pi = Math.PI
const zero: Vec3 = [0, 0, 0]
const front: Vec3 = [90, 0, 0],
  along: Vec3 = [0, 90, 0]
const enamel = (color: string, roughness = 0.32, metalness = 0.17): Material => ({
  color,
  roughness,
  metalness,
  clearcoat: 0.32,
})
const finishes = {
  signal: enamel('#fa5924'),
  porcelain: enamel('#e8e7dd'),
  navy: enamel('#23364a'),
  aqua: enamel('#008c9d'),
  carbon: { color: '#131d29', roughness: 0.48, metalness: 0.18 },
  seal: { color: '#111720', roughness: 0.78, metalness: 0 },
  alloy: { color: '#c6d3db', roughness: 0.28, metalness: 0.78 },
  chrome: { color: '#e4ebee', roughness: 0.19, metalness: 0.94 },
  gunmetal: { color: '#546575', roughness: 0.31, metalness: 0.79 },
  honey: { color: '#ffb943', roughness: 0.29, metalness: 0.36 },
  glow: { color: '#85fcff', metalness: 0.1, roughness: 0.28, emissive: '#5cf2ff', emissiveIntensity: 2 },
}
type Finish = keyof typeof finishes
const box = (width: number, depth: number, height: number, bevel = 0): Geometry => ({
  kind: 'box',
  width,
  depth,
  height,
  ...(bevel ? { operations: [{ kind: 'bevel', width: bevel, segments: 2 }] } : {}),
})
const cyl = (radius: number, height: number, segments = 40): Geometry => ({
  kind: 'cylinder',
  radius,
  height,
  segments,
})
const pipe = (outerRadius: number, innerRadius: number, height: number, segments = 48): Geometry => ({
  kind: 'pipe',
  outerRadius,
  innerRadius,
  height,
  segments,
})
const turn = (points: Point[], segments = 56): Geometry => ({ kind: 'revolve', points, segments })
const seal = (radius: number, tube: number): Geometry => ({ kind: 'torus', radius, tube, segments: 48 })
const on = (x: number, y: number, r: number, a: number): Point => [x + r * Math.cos(a), y + r * Math.sin(a)]
const circle = (x: number, y: number, r: number, n = 24): Point[] =>
  Array.from({ length: n }, (_, i) => on(x, y, r, (2 * pi * i) / n))
function slot(x1: number, z1: number, x2: number, z2: number, r: number): Point[] {
  const a = Math.atan2(z2 - z1, x2 - x1)
  const half = (x: number, z: number, b: number) =>
    Array.from({ length: 11 }, (_, i) => on(x, z, r, a + b + pi * (i / 10 - 0.5)))
  return [...half(x2, z2, 0), ...half(x1, z1, pi)]
}

function profile(outline: Point[], holes: Point[][], depth: number, bevel = 0): Geometry {
  const ring = (path: Point[]) =>
    '[' + path.map(([x, y]) => '(' + Number(x.toFixed(5)) + ',' + Number(y.toFixed(5)) + ')').join(',') + ']'
  const rims = bevel ? '\n  | bevel(top_rim, ' + bevel + ', segs=2)' : ''
  return {
    kind: 'source',
    source:
      'smooth(35)\nplate = extrude2d(' +
      ring(outline) +
      ', z0=' +
      -depth / 2 +
      ', z1=' +
      depth / 2 +
      (holes.length ? ',\n  holes=[' + holes.map(ring).join(',\n         ') + ']' : '') +
      ')' +
      rims,
  }
}

// Raised, milled nameplates. Outlines are dimensioned in a 7 × 10 grid.
const glyphs: Record<string, Point[][]> = {
  R: [
    [
      [0, 0],
      [2, 0],
      [2, 3.8],
      [3.1, 3.8],
      [5.3, 0],
      [7.6, 0],
      [5.3, 4],
      [7, 5.4],
      [7, 8.5],
      [5.5, 10],
      [0, 10],
    ],
    [
      [2, 5.8],
      [4.5, 5.8],
      [5, 6.3],
      [5, 7.6],
      [4.6, 8],
      [2, 8],
    ],
  ],
  I: [
    [
      [0, 0],
      [2, 0],
      [2, 10],
      [0, 10],
    ],
  ],
  G: [
    [
      [0, 1.8],
      [1.8, 0],
      [7, 0],
      [7, 5.8],
      [3.6, 5.8],
      [3.6, 4],
      [5, 4],
      [5, 2],
      [2.5, 2],
      [2, 2.5],
      [2, 7.5],
      [2.5, 8],
      [7, 8],
      [7, 10],
      [1.8, 10],
      [0, 8.2],
    ],
  ],
  E: [
    [
      [0, 0],
      [7, 0],
      [7, 2],
      [2, 2],
      [2, 4.1],
      [6, 4.1],
      [6, 5.9],
      [2, 5.9],
      [2, 8],
      [7, 8],
      [7, 10],
      [0, 10],
    ],
  ],
  '0': [
    [
      [0, 1.7],
      [1.7, 0],
      [5.3, 0],
      [7, 1.7],
      [7, 8.3],
      [5.3, 10],
      [1.7, 10],
      [0, 8.3],
    ],
    [
      [2, 2.6],
      [2.6, 2],
      [4.4, 2],
      [5, 2.6],
      [5, 7.4],
      [4.4, 8],
      [2.6, 8],
      [2, 7.4],
    ],
  ],
  '7': [
    [
      [1, 0],
      [3.3, 0],
      [7, 8.3],
      [7, 10],
      [0, 10],
      [0, 8],
      [4.7, 8],
    ],
  ],
}

/** A maintenance cell tightening one full turn. Only Cartesian process
 * inputs, hoist extension, jaw opening and spindle angle have keyframes.
 * Arm, return link, rams, winding and rolling sheaves are solved at seek. */
export function rigger() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  const batch = (label: string) => {
    commands = []
    batches.push({ label, commands })
  }
  const add = (node: NodeInput) => commands.push({ op: 'create', node })
  const group = (
    id: string,
    name: string,
    parentId: string | null,
    position: Vec3 = zero,
    role?: string,
    jointAxis?: Vec3,
  ) =>
    add({ id, name, parentId, position, ...(role && { semantic: { role, independent: true, jointAxis } }) })
  const part = (
    id: string,
    name: string,
    parentId: string,
    position: Vec3,
    materialId: Finish,
    geometry: Geometry | string,
    rotation: Vec3 = zero,
  ) =>
    add({
      id,
      name,
      parentId,
      position,
      rotation,
      materialId,
      ...(typeof geometry === 'string' ? { sourceId: geometry } : { geometry }),
    })
  const plate = (
    id: string,
    name: string,
    parentId: string,
    position: Vec3,
    materialId: Finish,
    outline: Point[],
    holes: Point[][],
    depth: number,
    bevel = 0,
  ) => part(id, name, parentId, position, materialId, profile(outline, holes, depth, bevel), front)
  const stamp = (id: string, word: string, parent: string, [x, y, z]: Vec3, s: number, finish: Finish) => {
    for (const [i, c] of [...word].entries()) {
      const [outline, ...holes] = glyphs[c].map((ring) => ring.map(([u, v]): Point => [s * u, s * v]))
      plate(id + i, 'Raised ' + c, parent, [x, y, z], finish, outline, holes, 0.45)
      x += s * (c === 'I' ? 4 : 9)
    }
  }
  const pin = (
    id: string,
    name: string,
    targetId: string,
    position: Vec3,
    role: string,
    axis: Vec3 = [0, -1, 0],
  ) => commands.push({ op: 'attachment', attachment: { id, name, targetId, position, role, axis } })
  const constrain = (constraint: ConstraintInput) => commands.push({ op: 'constraint', constraint })
  const master = (id: string, rootId: string) => commands.push({ op: 'defineAssembly', id, rootId })
  const use = (
    id: string,
    name: string,
    definitionId: string,
    parentId: string,
    position: Vec3,
    mirror?: Axis,
  ) => commands.push({ op: 'instantiate', id, name, definitionId, parentId, position, mirror })
  const keys = (
    targetId: string,
    property: 'position' | 'rotation',
    axis: Axis,
    samples: [number, number][],
  ) =>
    commands.push({
      op: 'motion',
      motion: {
        kind: 'keys',
        targetId,
        id: targetId + '.' + axis,
        property,
        axis,
        keys: samples.map(([time, value]) => ({ time, value, interpolation: 'smooth' })),
      },
    })
  const a = 158,
    b = 155,
    shoulder = 114,
    toolX = 238,
    drumZ = 56
  const toPin = (attachmentId: string) => ({ attachmentId })
  const yAxis: Vec3 = [0, 1, 0],
    zAxis: Vec3 = [0, 0, 1]

  const lens = (position: Vec3, target: Vec3, fov = 30): Camera => ({
    position,
    target,
    projection: 'perspective',
    fov,
  })
  const bench = lens([397, -645, 286], [113, 0, 132])
  batch('Bolt the robot to the service bed')
  commands.push(
    { op: 'rename', name: 'RIGGER 07 · Valve service' },
    { op: 'camera', patch: bench },
    {
      op: 'lighting',
      patch: {
        intensity: 1.28,
        environment: 'showroom',
        envIntensity: 1.13,
        elevation: 47,
        exposure: 1.06,
        background: '#253040',
        azimuth: 35,
        shadows: true,
        rendering: {
          quality: 'high',
          toneMapping: 'aces',
          occlusion: 0.49,
          contactShadows: 0.53,
          radiusMm: 14,
        },
      },
    },
    { op: 'timeline', patch: { duration: 14, fps: 30, loop: true } },
  )
  for (const [id, material] of Object.entries(finishes)) commands.push({ op: 'material', id, material })
  group('cell', 'RIGGER 07', null)
  group('stand', '01 · Ground station', 'cell')
  const foot = (id: string, x: number, z: number, r: number, h: number, m: Finish) =>
    part(
      id,
      id[0].toUpperCase() +
        id
          .slice(1)
          .replace(/([A-Z])/g, ' $1')
          .toLowerCase(),
      'stand',
      [x, 0, z],
      m,
      cyl(r, h, 72),
    )
  foot('isolator', 0, 2, 64, 4, 'seal')
  foot('plinth', 0, 7.5, 66, 7, 'gunmetal')
  foot('reveal', 0, 11.8, 65, 1.6, 'alloy')
  foot('loadRing', 0, 14.4, 53, 3.6, 'navy')
  foot('slewBrake', 0, 17.1, 52, 1.8, 'signal')
  foot('slew', 0, 22, 50, 8, 'navy')
  part('knurl', 'Slew bearing', 'stand', [0, 0, 26], 'alloy', pipe(46, 39, 2))
  for (let i = 0; i < 8; i++) {
    const [x, y] = on(0, 0, 59, (pi * (i + 0.5)) / 4)
    if (i === 0) {
      group('stud', 'Hold-down bolt', 'stand', [x, y, 12.6])
      part('washer', 'Hardened washer', 'stud', [0, 0, 0.65], 'carbon', cyl(4.4, 1.3, 20))
      part('hex', 'Hex head', 'stud', [0, 0, 2.7], 'alloy', cyl(3.35, 2.8, 6))
      part('socket', 'Black oxide socket', 'stud', [0, 0, 4.14], 'carbon', cyl(1.75, 0.15, 6))
      master('M8', 'stud')
    } else use('stud.' + i, 'Hold-down bolt ' + (i + 1), 'M8', 'stand', [x, y, 12.6])
  }
  for (const side of [-1, 1]) {
    const id = side < 0 ? 'nearBed' : 'farBed'
    part(id, 'Tie channel', 'stand', [127, side * 27, 10], 'navy', box(150, 16, 19, 1.6))
    part(
      id + '.land',
      'Ground wear strip',
      'stand',
      [127, side * 27, 19.5],
      'gunmetal',
      box(144, 11, 1.2, 0.3),
    )
    part(id + '.rail', 'Keyway', 'stand', [127, side * 27, 20.15], 'carbon', box(134, 3, 0.4))
    for (const x of [70, 183])
      part(id + '.stop' + x, 'Rail stop', 'stand', [x, side * 27, 21], 'alloy', box(8, 15, 3, 0.65))
  }
  part('tag', 'Enameled nameplate', 'stand', [125, -35.4, 10], 'signal', box(87, 2, 16, 0.85))
  stamp('tag.', 'RIGGER', 'stand', [99, -36.57, 4.9], 1.02, 'porcelain')
  for (const x of [88, 162])
    part('tagBolt' + x, 'Nameplate rivet', 'stand', [x, -36.8, 10], 'chrome', cyl(1.25, 1.1, 16), front)
  for (const side of [-1, 1]) {
    const id = side < 0 ? 'frontCheek' : 'rearCheek'
    plate(
      id,
      'Bearing cheek',
      'stand',
      [0, side * 20, 0],
      'porcelain',
      [
        [-43, 26],
        [43, 26],
        [43, 48],
        [38, 70],
        [25, 117],
        [19, 128],
        [11, 134],
        [-11, 134],
        [-22, 124],
        [-39, 63],
        [-43, 49],
      ],
      [circle(0, 114, 11), slot(-13, 82, -17, 63, 5.5)],
      10,
      1.35,
    )
    part(id + '.hub', 'Sleeve bearing', 'stand', [0, side * 26, 114], 'navy', pipe(21, 8, 7), front)
    part(id + '.axle', 'Shoulder axle', 'stand', [0, side * 31, 114], 'gunmetal', cyl(9, 15), front)
    part(id + '.heel', 'Pedestal trim', 'stand', [0, side * 25.5, 33], 'signal', box(78, 2, 9, 0.65))
  }
  part('chassis', 'Drive enclosure', 'stand', [0, 0, 48], 'navy', box(81, 30, 44, 4))
  part('counterweight', 'Counterweight shell', 'stand', [-35, 0, 65], 'signal', box(23, 34, 49, 4))
  for (let i = 0; i < 5; i++)
    part('vent.' + i, 'Cooling fin', 'stand', [-47.3, 0, 49 + i * 6], 'carbon', box(1.8, 23, 2.5, 0.75))
  part('pilot', 'Service indicator', 'stand', [37, -26, 45], 'glow', box(8, 1, 2.4, 0.4))

  batch('Machine the articulated spars and fit two hydraulic rams')
  group('boom', '02 · Upper spar', 'cell', [0, 0, shoulder], 'shoulder', yAxis)
  group('elbow', '03 · Dipper', 'boom', [a, 0, 0], 'elbow', yAxis)
  group('wrist', '04 · Level head', 'elbow', [b, 0, 0], 'wrist', yAxis)
  group('task', 'Tool path · move this target', 'cell', [205, 0, 190], 'Cartesian target')
  pin('workPoint', 'Head target', 'task', zero, 'IK goal')
  pin('levelPoint', 'Horizon', 'task', [80, 0, 0], 'sightline')
  constrain({
    id: 'arm',
    name: 'Reach',
    kind: 'ik2bone',
    targetId: 'boom',
    jointId: 'elbow',
    endId: 'wrist',
    goal: toPin('workPoint'),
    pole: { local: [0, 0, 350] },
    flex: [40, 120],
  })
  constrain({
    id: 'keepLevel',
    name: 'Level head',
    kind: 'aim',
    targetId: 'wrist',
    aimAt: toPin('levelPoint'),
  })
  const upper: Point[] = [
    [-19, -10],
    [-10, -19],
    [16, -23],
    [52, -23],
    [59, -29],
    [70, -29],
    [81, -21],
    [95, -21],
    [99, -26],
    [107, -26],
    [114, -17],
    [149, -18],
    [158, -19],
    [167, -17],
    [175, -9],
    [177, 2],
    [173, 13],
    [165, 18],
    [125, 20],
    [94, 22],
    [22, 25],
    [1, 22],
    [-13, 17],
    [-20, 8],
  ]
  const lower: Point[] = [
    [-18, -8],
    [-9, -17],
    [4, -19],
    [47, -17],
    [60, -23],
    [65, -27],
    [72, -27],
    [82, -18],
    [133, -14],
    [154, -16],
    [165, -12],
    [171, -5],
    [171, 6],
    [165, 13],
    [153, 16],
    [118, 17],
    [72, 20],
    [15, 21],
    [-7, 19],
    [-16, 11],
    [-19, 3],
  ]
  for (const s of [-1, 1]) {
    const face = s < 0 ? 'A' : 'B'
    plate(
      'spar' + face,
      'Ported upper web',
      'boom',
      [0, s * 11.5, 0],
      'porcelain',
      upper,
      [circle(0, 0, 10), circle(a, 0, 9), slot(28, 1, 77, 1, 10), slot(123, 1, 131, 1, 7)],
      6,
      1.05,
    )
    plate(
      'dipper' + face,
      'Tapered lower web',
      'elbow',
      [0, s * 5, 0],
      'signal',
      lower,
      [
        circle(0, 0, 9),
        circle(b, 0, 8),
        slot(27, 0, 40, 0, 7),
        [
          [88, -9],
          [96, -11],
          [131, -8],
          [134, -4],
          [134, 4],
          [131, 8],
          [96, 10],
          [88, 7],
        ],
      ],
      6,
      1,
    )
    part('knuckleCap' + face, 'Elbow boss', 'boom', [a, s * 16, 0], 'gunmetal', pipe(17, 8, 4), front)
    part('knuckleRing' + face, 'End float shim', 'boom', [a, s * 18.6, 0], 'honey', pipe(14, 11, 1.2), front)
    part('noseCap' + face, 'Head boss', 'elbow', [b, s * 12, 0], 'navy', pipe(16, 6, 8), front)
    for (const x of [19, 87, 143])
      part('tieNut' + face + x, 'Tie bolt', 'boom', [x, s * 15, -11], 'gunmetal', cyl(2.4, 1.6, 6), front)
    for (const x of [17, 80, 138])
      part('webNut' + face + x, 'Spacer bolt', 'elbow', [x, s * 8.6, 10], 'alloy', cyl(2, 1.4, 6), front)
  }
  part('sparSpine', 'Lift box cap', 'boom', [79, 0, 17], 'navy', box(121, 17, 5, 0.9))
  part('sparWear', 'Upper wear shoe', 'boom', [46, 0, 22.5], 'signal', box(62, 17, 6, 1))
  part('dipperSpine', 'Flanged stringer', 'elbow', [81, 0, 14], 'navy', box(112, 6, 5, 0.7))
  for (const x of [22, 59, 96, 134])
    part('crosspin' + x, 'Cross tube', 'boom', [x, 0, -13], 'gunmetal', cyl(3.2, 21, 24), front)
  for (const x of [25, 75, 129])
    part('liner' + x, 'Dipper standoff', 'elbow', [x, 0, 11], 'alloy', cyl(2.6, 11, 20), front)
  part('identity', 'Fleet number panel', 'boom', [101, -14.8, 1], 'navy', box(27, 1.4, 21, 0.5))
  stamp('fleet.', '07', 'boom', [91.5, -15.65, -5.5], 1.22, 'porcelain')
  for (let i = 0; i < 3; i++)
    plate(
      'slash.' + i,
      'Travel warning',
      'elbow',
      [51 + 8 * i, -8.25, 0],
      'navy',
      [
        [-2, -10],
        [2, -10],
        [9, 11],
        [5, 11],
      ],
      [],
      0.55,
    )
  for (const [id, parent, x] of [
    ['elbowHub', 'boom', a],
    ['headHub', 'elbow', b],
  ] as const) {
    part(id, 'Ground pivot shaft', parent, [x, -8, 0], 'alloy', cyl(8, 66), front)
    part(id + '.nut', 'Locknut', parent, [x, 25, 0], 'gunmetal', cyl(10, 4, 8), front)
    part(id + '.spacer', 'Shouldered spacer', parent, [x, -28, 0], 'gunmetal', cyl(10, 17), front)
  }
  // Pin-to-pin length varies with the solved shoulder and elbow angles.
  // Piston rods slide into hollow barrels without any housing scale.
  function actuator(
    id: string,
    label: string,
    start: string,
    base: Vec3,
    end: string,
    tip: Vec3,
    h: number,
    r: number,
    min: number,
    max: number,
  ) {
    const ram = id + '.rod'
    pin(id + '.heel', label + ' · base', start, base, 'ram base')
    pin(id + '.eye', label + ' · eye', end, tip, 'rod eye')
    group(id, label + ' · barrel', 'cell', zero, 'housing')
    group(ram, label + ' · piston', 'cell', zero, 'rod')
    const lug = (key: string, owner: string) => {
      part(key, 'Clevis bearing', owner, zero, 'navy', pipe(r + 1.6, 3.8, 14), front)
      part(key + '.pin', 'Ground pin', owner, [0, 0, 0], 'alloy', cyl(3.8, 19, 24), front)
      part(key + '.bolt', 'Clevis cap', owner, [0, -10, 0], 'gunmetal', cyl(3.3, 1.6, 6), front)
    }
    lug(id + '.rear', id)
    lug(id + '.front', ram)
    part(id + '.jacket', 'Pressure tube', id, [h / 2 + 7, 0, 0], 'signal', pipe(r, r * 0.6, h), along)
    part(id + '.seal', 'Piston seal', id, [h + 7, 0, 0], 'seal', pipe(r + 0.65, r * 0.51, 4), along)
    part(id + '.gland', 'Gland nut', id, [h + 3, 0, 0], 'gunmetal', pipe(r + 1.3, r * 0.6, 7), along)
    part(id + '.back', 'End cover', id, [10, 0, 0], 'gunmetal', cyl(r + 1, 7), along)
    part(id + '.band', 'Serial band', id, [17, 0, 0], 'porcelain', pipe(r + 0.2, r - 0.2, 4), along)
    part(id + '.shaft', 'Honed piston rod', ram, [-h / 2 - 4, 0, 0], 'chrome', cyl(r * 0.5, h), along)
    part(id + '.lock', 'Rod lock', ram, [-8, 0, 0], 'alloy', cyl(r * 0.66, 7, 8), along)
    constrain({
      kind: 'tether',
      id: id + '.travel',
      name: label,
      targetId: id,
      rodId: ram,
      from: toPin(id + '.heel'),
      to: toPin(id + '.eye'),
      minimum: min,
      maximum: max,
      restLength: min,
    })
  }
  actuator('lift', 'Lift ram', 'stand', [30, -27, 60], 'boom', [100, -27, -21], 76, 7.9, 122, 153)
  actuator('crowd', 'Reach ram', 'boom', [64, 0, -22], 'elbow', [68, 0, -20], 57, 6.6, 75, 119)
  part('liftBoss', 'Outboard lift trunnion', 'boom', [100, -20, -21], 'gunmetal', cyl(6, 15, 28), front)
  for (const [i, finish] of (['aqua', 'carbon'] as const).entries()) {
    const id = 'hose' + i,
      y = -25 - i * 4.4
    group(id, 'Pressure loop ' + (i + 1), 'cell')
    const left: Vec3 = [122, y, -13],
      right: Vec3 = [41, y, -12]
    pin(id + '.in', 'Pressure outlet ' + (i + 1), 'boom', left, 'hose barb')
    pin(id + '.out', 'Dipper manifold ' + (i + 1), 'elbow', right, 'hose barb')
    if (!i) {
      part('lineIn', 'Supply block', 'boom', [122, -21, -13], 'gunmetal', box(9, 17, 8, 0.8))
      part('lineOut', 'Valve body', 'elbow', [41, -18, -12], 'gunmetal', box(9, 23, 8, 0.8))
    }
    constrain({
      id: id + '.bend',
      name: i ? 'Return loop' : 'Pressure loop',
      kind: 'cable',
      targetId: id,
      materialId: finish,
      from: toPin(id + '.in'),
      to: toPin(id + '.out'),
      radius: 1.75,
      segments: 12,
      sag: 11 + 4 * i,
    })
  }

  batch('Fit the travelling tool head and linked gripping jaws')
  group('sled', '05 · Hoist carriage', 'wrist', [0, 0, -72], 'linear guide', zAxis)
  group('chuck', 'Rotary tool drive', 'sled', zero, 'torque spindle', zAxis)
  part('crosshead', 'Head casting', 'wrist', [0, 18, -23], 'navy', box(57, 29, 14, 2.7))
  part('crossheadBoss', 'Wrist trunnion', 'wrist', [0, 17, -11], 'gunmetal', box(21, 13, 16, 2))
  part('carriage', 'Carriage casting', 'sled', [0, 8, 20], 'signal', box(54, 50, 11, 2.4))
  part('suspension', 'Outboard cable yoke', 'sled', [16, -28, 20], 'signal', box(10, 36, 9, 1.8))
  part('ferrule', 'Rope ferrule', 'sled', [16, -43, 26], 'gunmetal', cyl(2.9, 10, 20))
  part('yokeCap', 'Yoke pin', 'sled', [16, -46, 20], 'alloy', cyl(3.1, 3, 6), front)
  for (const s of [-1, 1]) {
    const id = s < 0 ? 'innerGuide' : 'outerGuide'
    // Both rising rods pass behind the dipper and clear the wrist axle.
    part(id + '.sleeve', 'Hollow slide bushing', 'wrist', [s * 19, 24, -20], 'porcelain', pipe(6.6, 3.8, 43))
    part(id + '.nut', 'Slide seal', 'wrist', [s * 19, 24, -41], 'gunmetal', pipe(7, 3.8, 5))
    part(id + '.ring', 'Stop ring', 'wrist', [s * 19, 24, -37], 'aqua', pipe(6.81, 6.51, 3))
    part(id + '.rod', 'Polished guide rod', 'sled', [s * 19, 24, 56], 'chrome', cyl(3.6, 66, 32))
    part(id + '.end', 'Lock collar', 'sled', [s * 19, 24, 27], 'gunmetal', cyl(5.3, 4, 8))
    part(id + '.plug', 'Rod plug', 'sled', [s * 19, 24, 89], 'gunmetal', cyl(3.6, 2.5, 32))
  }
  part('beacon', 'Task beacon', 'sled', [0, -17.4, 20], 'glow', box(11, 1.1, 2.5, 0.4))
  part('neck', 'Rotary coupling', 'sled', [0, 0, 12], 'navy', cyl(17, 7))
  part('slipRing', 'Collector ring', 'chuck', [0, 0, 8], 'alloy', cyl(16, 3))
  part('driveBar', 'Gripper bridge', 'chuck', [0, 0, 1.5], 'navy', box(22, 14, 10, 1.6))
  for (const s of [-1, 1])
    part(
      s < 0 ? 'forkFront' : 'forkBack',
      'Chuck clevis',
      'chuck',
      [0, s * 8.5, 1.5],
      'navy',
      box(50, 3, 10, 1.3),
    )
  part('motorEye', 'Chuck drive indicator', 'chuck', [0, -10.3, 1.5], 'honey', box(9, 1, 3, 0.4))
  group('jaw', 'Left jaw', 'chuck', [-20, 0, 0], 'gripper finger', yAxis)
  plate(
    'jawPlate',
    'Forked jaw',
    'jaw',
    zero,
    'porcelain',
    [
      [-4, -34],
      [-9, -26],
      [-9, -18],
      [-6, -3],
      [-5, 4],
      [-1, 6],
      [4, 5],
      [6, 1],
      [5, -7],
      [1, -19],
      [3, -24],
      [3, -34],
    ],
    [circle(0, 0, 3.2), slot(-3.6, -18, -2, -10, 1.5)],
    13,
    0.8,
  )
  part('pad', 'Holding pad', 'jaw', [4.5, 0, -27], 'seal', box(3, 14, 14, 0.55))
  part('jawPin', 'Finger axle', 'jaw', zero, 'alloy', cyl(3.2, 22, 24), front)
  part('jawNut', 'Pin clamp', 'jaw', [0, -11, 0], 'gunmetal', cyl(3.8, 2, 6), front)
  part('jawTip', 'Wear strip', 'jaw', [-0.7, -6.8, -28], 'signal', box(6, 0.9, 5, 0.3))
  pin('contact', 'Left grip', 'jaw', [6, 0, -27], 'gripping face', [1, 0, 0])
  keys('jaw', 'rotation', 'y', [
    [0, 18],
    [1.6, 25],
    [4.9, 25],
    [5.4, 0],
    [8.6, 0],
    [9.1, 25],
    [12, 25],
    [14, 18],
  ])
  master('finger', 'jaw')
  use('rightJaw', 'Right jaw', 'finger', 'chuck', [20, 0, 0], 'x')

  batch('Reeve the three running sheaves and connect the powered drum')
  const lane = -43,
    r = 16,
    drumRadius = 7.5
  const support: [string, string, string, Vec3][] = [
    ['nose', 'Head sheave', 'wrist', [0, lane, 0]],
    ['knuckle', 'Elbow sheave', 'boom', [a, lane, 0]],
    ['heel', 'Shoulder sheave', 'stand', [0, lane, shoulder]],
  ]
  for (const [id, name, parent, point] of support) {
    pin(id + '.axis', name + ' · axis', parent, point, 'pitch circle')
    if (id === 'nose') {
      group(id, name, parent, point, 'running sheave', yAxis)
      part(
        'groove',
        'Turned cable groove',
        id,
        zero,
        'alloy',
        turn([
          [10, -4],
          [16.4, -4],
          [16.95, -3.45],
          [16.95, -2.35],
          [14.65, -1.15],
          [14.5, 0],
          [14.65, 1.15],
          [16.95, 2.35],
          [16.95, 3.45],
          [16.4, 4],
          [10, 4],
          [10, -4],
        ]),
        front,
      )
      const holes = [circle(0, 0, 4.4)]
      for (let i = 0; i < 5; i++) {
        const [x, z] = on(0, 0, 8.5, (2 * pi * i) / 5)
        holes.push(circle(x, z, 2.2, 14))
      }
      plate('spider', 'Five-port spider', id, [0, -3.8, 0], 'navy', circle(0, 0, 12.4, 48), holes, 2.25, 0.25)
      part('bush', 'Bronze bushing', id, [0, -1.5, 0], 'honey', pipe(5.65, 3, 9.5, 36), front)
      part('keeper', 'Retaining bolt', id, [0, -6, 0], 'chrome', cyl(3.35, 3.5, 6), front)
      part('index', 'Sheave index', id, [0, -5.1, 9.2], 'signal', box(2.2, 0.65, 6, 0.25))
      master('runningBlock', id)
    } else use(id, name, 'runningBlock', parent, point)
  }
  group('drum', '06 · Winding drum', 'stand', [-r + drumRadius, lane, drumZ], 'hoist drum', yAxis)
  part('gearbox', 'Winch reduction', 'stand', [-8.5, -28, drumZ], 'gunmetal', cyl(23, 10), front)
  part('motorHousing', 'Torque motor', 'stand', [-8.5, 33, drumZ], 'aqua', cyl(19, 31), front)
  part('motorCap', 'Motor cap', 'stand', [-8.5, 50, drumZ], 'alloy', cyl(16, 4), front)
  part('drumBarrel', 'Drum core', 'drum', zero, 'carbon', cyl(6.1, 19), front)
  for (let i = 0; i < 3; i++)
    part('wrap.' + i, 'Wound layer ' + (i + 1), 'drum', [0, i * 2.8, 0], 'honey', seal(7.5, 1.37), front)
  part('endFlange', 'Inner flange', 'drum', [0, 8, 0], 'navy', cyl(14, 3), front)
  plate(
    'spool',
    'Milled winch flange',
    'drum',
    [0, -9, 0],
    'signal',
    circle(0, 0, 15, 48),
    [circle(0, 0, 4), ...circle(0, 0, 10, 6).map(([x, y]) => circle(x, y, 2.3, 16))],
    3,
    0.5,
  )
  part('brakeBand', 'Brake band', 'drum', [0, -10, 0], 'alloy', pipe(15.7, 14, 2), front)
  part('drumNut', 'End cap', 'drum', [0, -11, 0], 'gunmetal', cyl(5.5, 2.8, 6), front)
  part('drumIndex', 'Drum index', 'drum', [0, -12.6, 0], 'honey', box(7, 0.5, 1.75, 0.2))
  group('fall', '07 · Load line', 'cell', zero, 'hoist cable')
  pin('deadEnd', 'Rope eye', 'sled', [r, lane, 20], 'dead end', zAxis)
  pin('fairlead', 'Drum entry', 'stand', [-r, lane, drumZ], 'fairlead', zAxis)
  // All pitch radii are equal. With vertical lead and return the three
  // wraps total pi. Each shaft also accounts for its changing entry bearing.
  const rise = 72 - 20
  const feeds = [rise, rise + b + (16 * 64.084 * pi) / 180, rise + a + b + (16 * 155.474 * pi) / 180]
  const bearings = [90, 91.39, -65.47]
  constrain({
    id: 'reeving',
    name: 'Three-sheave hoist',
    kind: 'cable',
    targetId: 'fall',
    materialId: 'honey',
    radius: 1.4,
    segments: 16,
    minBend: 12,
    from: toPin('deadEnd'),
    to: toPin('fairlead'),
    via: support.map(([id], i) => ({
      center: toPin(id + '.axis'),
      radius: r,
      wrap: 'ccw',
      shaft: { targetId: id, axis: 'y', referenceLength: feeds[i], referenceAngle: bearings[i] },
    })),
    winch: {
      targetId: 'drum',
      axis: 'y',
      radius: drumRadius,
      direction: -1,
      referenceLength: rise + a + b + shoulder - drumZ + pi * r,
    },
  })

  batch('Install and time the rotary valve fixture')
  group('fixture', '08 · Test valve', 'stand', [toolX, 0, 0], 'service fixture')
  group('valve', 'Valve spindle', 'fixture', zero, 'valve spindle', zAxis)
  const disc = (id: string, z: number, m: Finish, g: Geometry, owner = 'fixture') =>
    part(id, id.replaceAll('.', ' '), owner, [0, 0, z], m, g)
  disc('Isolation.pad', 2, 'seal', cyl(55, 4, 64))
  disc('Lower.flange', 7, 'gunmetal', cyl(56, 6, 64))
  disc('Polished.rim', 11, 'alloy', cyl(55, 2, 64))
  disc('Lock.ring', 14, 'navy', cyl(45, 5))
  disc(
    'Valve.body',
    21,
    'aqua',
    turn([
      [6, -6],
      [43, -6],
      [43, -2],
      [39, 1],
      [39, 6],
      [36, 9],
      [6, 9],
      [6, -6],
    ]),
  )
  disc('Face.seal', 30, 'seal', pipe(35, 21, 2.4))
  disc('Stem.packing', 32, 'alloy', pipe(30, 18, 4))
  for (let i = 0; i < 8; i++) {
    const [x, y] = on(0, 0, 50, (pi * (i + 0.5)) / 4)
    use('valveBolt.' + i, 'Hold-down bolt ' + (i + 1), 'M8', 'fixture', [x, y, 12])
  }
  for (const s of [-1, 1]) {
    part('flange' + s, 'Blind pipe stub', 'fixture', [0, s * 43, 24], 'aqua', cyl(13, 20, 36), front)
    part('collar' + s, 'Pipe flange', 'fixture', [0, s * 54, 24], 'gunmetal', cyl(17, 5, 36), front)
    part('stop' + s, 'Service cap', 'fixture', [0, s * 57, 24], 'chrome', cyl(11.5, 2.5), front)
    part('lock' + s, 'Bleed screw', 'fixture', [0, s * 59, 24], 'honey', cyl(5.5, 2.4, 6), front)
  }
  disc('Spindle', 37, 'gunmetal', cyl(17, 14), 'valve')
  disc('Graduated.dial', 40, 'navy', pipe(35, 13, 6), 'valve')
  disc('Dial.rim', 42, 'chrome', pipe(35.5, 33.5, 3), 'valve')
  for (let i = 0; i < 16; i++) {
    const theta = (i * pi) / 8,
      [x, y] = on(0, 0, i % 4 ? 30.7 : 29, theta)
    part(
      'tick.' + i,
      'Timing scale',
      'valve',
      [x, y, 43.25],
      i ? 'porcelain' : 'signal',
      box(i % 4 ? 3.5 : 7, i % 4 ? 1 : 2, 0.7),
      [0, 0, i * 22.5],
    )
  }
  part('key', 'Square stem', 'valve', [0, 0, 55], 'alloy', box(28, 27, 24, 1.4))
  disc('Torque.boss', 67, 'gunmetal', cyl(9, 3, 8), 'valve')
  disc('Stem.lock', 69, 'honey', cyl(5, 2.2, 6), 'valve')
  pin('keyCenter', 'Valve datum', 'valve', [0, 0, 55], 'tool engagement', zAxis)

  // At the dwell, the pads meet a 28 mm square. The spindle is coupled
  // only during that full turn. It returns to the same visible index.
  keys('task', 'position', 'x', [
    [0, 205],
    [1.6, 178],
    [3.5, 238],
    [10.6, 238],
    [11.9, 244],
    [14, 205],
  ])
  keys('task', 'position', 'z', [
    [0, 190],
    [1.6, 215],
    [3.5, 221],
    [4.9, 200],
    [9.1, 200],
    [10.6, 218],
    [11.9, 209],
    [14, 190],
  ])
  keys('sled', 'position', 'z', [
    [0, -72],
    [1.6, -70],
    [3.5, -80],
    [4.9, -118],
    [9.1, -118],
    [10.6, -68],
    [11.9, -78],
    [14, -72],
  ])
  keys('chuck', 'rotation', 'z', [
    [0, 0],
    [5.6, 0],
    [8.4, 360],
    [14, 360],
  ])
  commands.push({
    op: 'motion',
    motion: { id: 'torque', kind: 'link', sourceId: 'chuck', targetId: 'valve', axis: 'z', ratio: 1 },
  })
  batch('Bind sound to lift travel, winding, grip and torque')
  commands.push(
    {
      op: 'sound',
      ids: ['spool'],
      patch: {
        preset: 'steel',
        note: 114,
        gain: -2,
        roughness: 0.48,
        bindings: [
          { kind: 'motor', axis: 'y', driveId: 'drum', reference: 250 },
          {
            kind: 'friction',
            material: 'cable',
            pressure: 1,
            driveId: 'drum',
            axis: 'y',
            property: 'rotation',
            reference: 160,
            gain: -5,
          },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['lift.shaft'],
      patch: {
        preset: 'aluminum',
        note: 220,
        gain: 1,
        roughness: 0.27,
        bindings: [
          {
            kind: 'friction',
            material: 'slidingMetal',
            driveId: 'boom',
            axis: 'y',
            property: 'rotation',
            reference: 14,
          },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['crowd.shaft'],
      patch: {
        preset: 'steel',
        note: 153,
        gain: -5,
        bindings: [{ kind: 'motor', driveId: 'elbow', axis: 'y', reference: 23 }],
      },
    },
    {
      op: 'sound',
      ids: ['driveBar'],
      patch: {
        preset: 'castIron',
        gain: 3,
        decay: 0.15,
        note: 'B2',
        hardness: 0.82,
        bindings: [
          { kind: 'cross', property: 'rotation', axis: 'y', phase: 1.5, driveId: 'jaw', direction: 'down' },
          {
            kind: 'cross',
            property: 'rotation',
            axis: 'y',
            phase: 3,
            driveId: 'jaw',
            direction: 'up',
            gain: -4,
            note: 'D3',
          },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['key'],
      patch: {
        preset: 'steel',
        note: 95,
        gain: -5,
        roughness: 0.56,
        bindings: [
          { kind: 'motor', axis: 'z', driveId: 'valve', reference: 175 },
          { kind: 'tick', axis: 'z', driveId: 'valve', interval: 30, gain: -10, decay: 0.08, note: 240 },
        ],
      },
    },
    { op: 'mix', patch: { gain: 11.5, room: 0.24, spatial: 0.82 } },
  )
  const takes: [string, string, number, number, Camera, Camera][] = [
    ['overview', '01 · Pick up', 0, 2.7, bench, lens([298, -656, 263], [107, 0, 131], 31)],
    [
      'reeve',
      '02 · Across the sheaves',
      2.7,
      4.32,
      lens([-25, -425, 256], [155, -23, 222], 33),
      lens([161, -415, 222], [160, -23, 211], 35),
    ],
    [
      'lock',
      '03 · Register the flats',
      4.32,
      5.86,
      lens([355, -302, 91], [238, 0, 75], 27),
      lens([302, -283, 80], [238, 0, 65], 26),
    ],
    [
      'turn',
      '04 · One turn',
      5.86,
      8.7,
      lens([466, -189, 195], [238, 0, 61], 29),
      lens([398, -255, 173], [238, 0, 67], 29),
    ],
    [
      'recover',
      '05 · Wind the return',
      8.7,
      10.72,
      lens([-119, -262, 113], [0, -25, 82], 31),
      lens([-56, -276, 104], [0, -25, 89], 33),
    ],
    ['rest', '06 · Stand by', 10.72, 14, lens([85, -686, 240], [115, 0, 131], 32), bench],
  ]
  for (const [id, name, start, end, from, to] of takes)
    commands.push(
      { op: 'shot', shot: { id, name, start, end, from, to, transition: 'smooth' } },
      { op: 'bookmark', bookmark: { id, name, camera: from } },
    )
  for (const [id, name, ids] of [
    ['routing', 'Cable route', ['fall', 'drum', 'nose', 'knuckle', 'heel']],
    ['torqueTool', 'Drive and spindle', ['sled', 'valve']],
    ['engagement', 'Contact faces', ['jaw', 'rightJaw', 'key']],
    ['armSolve', 'Arm and goal', ['boom', 'elbow', 'wrist', 'task']],
  ] as [string, string, string[]][])
    commands.push({ op: 'selectionSet', set: { id, name, ids } })
  return batches
}
