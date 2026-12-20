import type { Command, Material, MotionInput, NodeInput, Vec3 } from '../core'
import type { Geometry } from '../geometry/schema'

type Point = [number, number]
const rad = Math.PI / 180
const profile = (pts: Point[]) =>
  '[' + pts.map(([x, y]) => '(' + +x.toFixed(5) + ',' + +y.toFixed(5) + ')').join(',') + ']'
function sector(r: number, inner: number, start: number, end: number, thickness: number) {
  const strip = (radius: number, from: number, to: number) =>
    Array.from({ length: 113 }, (_, i): Point => {
      const theta = (from + ((to - from) * i) / 112) * rad
      return [radius * Math.cos(theta), radius * Math.sin(theta)]
    })
  return (
    'extrude2d(' +
    profile([...strip(r, start, end), ...strip(inner, end, start)]) +
    ', z0=' +
    -thickness / 2 +
    ',z1=' +
    thickness / 2 +
    ')'
  )
}

/** A tabletop astronomical instrument. These are deliberately theatrical
 * periods and radii, chosen for a closed 24 second mechanical cycle. */
export function orrery() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  function batch(label: string) {
    commands = []
    batches.push({ label, commands })
  }
  const add = (node: NodeInput) => commands.push({ op: 'create', node })
  const motion = (m: MotionInput) => commands.push({ op: 'motion', motion: m })
  const spin = (targetId: string, speed: number) =>
    motion({ kind: 'spin', id: targetId + '-turn', targetId, speed })
  const lift = (targetId: string, z: number) =>
    motion({ kind: 'explode', id: targetId + '-lift', targetId, offset: [0, 0, z] })
  const finish = (color: string, roughness = 0.27, metalness = 0.85): Material => ({
    color,
    roughness,
    metalness,
  })
  const brass = finish('#d6994f'),
    gilt = finish('#f9c778', 0.21),
    bronze = finish('#944920', 0.31)
  const cream = finish('#ffdf9e', 0.38, 0.22),
    lapis = finish('#102943', 0.28, 0.49),
    obsidian = finish('#101824', 0.34, 0.66)
  const jade = finish('#1ac997', 0.27, 0.32),
    ruby = finish('#b41a39', 0.16, 0.22),
    steel = finish('#c1d9e8', 0.22, 0.91)
  const source = (body: string): Geometry => ({ kind: 'source', source: 'smooth(34)\nsolid = ' + body })
  const ball = (radius: number, segments = 48): Geometry => ({ kind: 'sphere', radius, segments })
  const ring = (outerRadius: number, innerRadius: number, height: number, segments = 128): Geometry => ({
    kind: 'pipe',
    outerRadius,
    innerRadius,
    height,
    segments,
  })
  const tube = (radius: number, height: number, segments = 40): Geometry => ({
    kind: 'cylinder',
    radius,
    height,
    segments,
  })
  const turned = (points: Point[], segments = 96): Geometry => ({
    kind: 'revolve',
    points: [[0, points[0][1]], ...points, [0, points[points.length - 1][1]]],
    segments,
  })
  const group = (
    id: string,
    name: string,
    parentId: string | null = null,
    position: Vec3 = [0, 0, 0],
    rotation: Vec3 = [0, 0, 0],
  ) => add({ id, name, parentId, position, rotation })
  const part = (
    parentId: string,
    id: string,
    name: string,
    material: Material,
    geometry: Geometry,
    position: Vec3 = [0, 0, 0],
    rotation: Vec3 = [0, 0, 0],
  ) => add({ id, name, parentId, position, rotation, material, geometry })

  batch('Turn the midnight enamel plinth')
  commands.push(
    { op: 'rename', name: 'Meridian · Astronomical orrery' },
    { op: 'camera', patch: { position: [156, -474, 318], target: [0, 0, 112], fov: 38 } },
    { op: 'lighting', patch: { intensity: 0.89, background: '#1c2a42', azimuth: 24, shadows: true } },
    { op: 'timeline', patch: { duration: 24, fps: 30, loop: true } },
  )
  group('plinth', 'Astronomical dial')
  const base = (id: string, name: string, m: Material, g: Geometry, z = 0) =>
    part('plinth', id, name, m, g, [0, 0, z])
  base(
    'foot',
    'Stepped foot',
    brass,
    turned(
      [
        [80, 0],
        [83, 0.8],
        [85, 2],
        [85, 4],
        [84, 5],
        [81, 6],
        [80, 7],
        [79, 8],
      ],
      128,
    ),
  )
  base('sole', 'Lower highlight', gilt, ring(85.1, 84, 1), 2.6)
  base(
    'waist',
    'Midnight enamel',
    lapis,
    turned(
      [
        [80, 6.6],
        [81, 7],
        [81, 8],
        [79, 9],
        [78.4, 11],
        [78.4, 15],
        [80, 16.9],
        [80, 18],
      ],
      128,
    ),
  )
  base('flutes', 'Chased edge', bronze, source('cyl(.82,6,segs=10) | pattern_radial(96,r=78.1)'), 12.6)
  base('band', 'Gilt edge', gilt, ring(80.65, 79, 0.87), 17.45)
  base(
    'plate',
    'Horizon plate',
    brass,
    turned(
      [
        [80, 18],
        [84, 19.5],
        [84.3, 20.75],
        [83.3, 22],
        [82, 22.4],
      ],
      128,
    ),
  )
  base('plate-face', 'Lapis chapter ring', lapis, tube(81.25, 1.05, 128), 22.92)
  base('mark-outer', 'Outer bead', gilt, ring(81.3, 80.8, 0.58), 23.67)
  base('mark-inner', 'Inner bead', gilt, ring(70.2, 69.45, 0.49), 23.64)
  base(
    'mark-major',
    'Twelve hour batons',
    gilt,
    source('box(7.5,1.23,.56) | bevel(all,.12) | pattern_radial(12,r=75.5)'),
    23.72,
  )
  base(
    'mark-minor',
    'Minute graduations',
    cream,
    source('box(3.9,.45,.26) | pattern_radial(60,r=78) | rot(0,0,3)'),
    23.57,
  )
  base(
    'mark-dots',
    'Enamel indices',
    jade,
    source('cyl(1.09,.45,segs=14) | pattern_radial(12,r=74.3) | rot(0,0,15)'),
    23.66,
  )
  base(
    'rose',
    'Compass rose',
    brass,
    source('extrude2d([(25,0),(38,-3.02),(68,0),(38,3.02)],z0=0,z1=.33) | pattern_radial(16,r=0)'),
    23.45,
  )
  base(
    'rose-tip',
    'Sunburst points',
    gilt,
    source('extrude2d([(24,0),(36,-2),(54,0),(36,2)],z0=0,z1=.35) | pattern_radial(16,r=0) | rot(0,0,11.25)'),
    23.45,
  )
  base(
    'mount',
    'Turned spindle foot',
    brass,
    turned([
      [24, 23],
      [25, 24],
      [25, 25],
      [22, 27],
      [21.5, 29],
      [17.6, 31],
      [15, 34],
      [15, 36],
      [16, 37],
      [16, 39],
      [14, 40],
      [12, 41],
    ]),
  )
  base('collar', 'Column collar', obsidian, ring(17.3, 14, 2), 37.9)
  base(
    'fasteners',
    'Dial bolts',
    steel,
    source(
      'cyl(1.6,.68,segs=24) | bevel(all,.14) | cut(box(4,.48,.62,at=(0,0,.33))) | pattern_radial(8,r=59) | rot(0,0,11.25)',
    ),
    23.79,
  )
  lift('plinth', -28)

  batch('Engrave the meridian and outer ecliptic')
  // A pair of inclined sectors span the moving spheres. No backplate.
  group('meridian', 'Celestial frame', null, [0, 0, 103], [0, 0, 18])
  const sky = (id: string, name: string, m: Material, g: Geometry, y = 0, z = 0, tilt = 90) =>
    part('meridian', id, name, m, g, [0, y, z], [tilt, 0, 0])
  sky('arc', 'Meridian circle', brass, source(sector(144, 136.4, -32, 212, 4.2) + ' | bevel(top_rim,.43)'))
  sky('arc-blue', 'Lapis scale', lapis, source(sector(142.6, 137.8, -31.6, 211.6, 0.58)), -2.16)
  sky(
    'arc-beads',
    'Celestial degrees',
    gilt,
    source('cyl(.61,.39,segs=10,at=[(140.22*cos(i*pi/60),140.22*sin(i*pi/60),0) for i in range(-10,71)])'),
    -2.6,
  )
  sky('arc-far', 'Inclined meridian', gilt, source(sector(140.94, 139.31, 0, 180, 1.66)), 0, 0, 37)
  sky('rail', 'Ecliptic hoop', brass, ring(142, 138.9, 2.1), 0, 0, 0)
  sky('rail-edge', 'Ecliptic fillet', gilt, ring(142.16, 141.9, 0.67), 0, 0, 0)
  sky(
    'rail-ticks',
    'Ecliptic marks',
    steel,
    source('box(2.49,.62,.47) | pattern_radial(72,r=140.36)'),
    0,
    1.24,
    0,
  )
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? 'west' : 'east'
    const x = sign * 140.3
    part('meridian', side + '-axis', 'Equatorial pivot', brass, tube(6.7, 7), [x, 0, 0], [90, 0, 0])
    part('meridian', side + '-boss', 'Polished boss', gilt, tube(5.41, 1.5), [x, -4.18, 0], [90, 0, 0])
    part('meridian', side + '-stone', 'Garnet jewel', ruby, ball(3.9, 28), [x, -4.3, 0])
    const brace: Point[] = [
      [66, -83],
      [89, -82],
      [106, -81],
      [123, -75],
      [118, -70],
      [97, -75],
      [79, -78],
      [66, -78],
    ]
    part(
      'meridian',
      side + '-brace',
      'Cradle arm',
      brass,
      source('extrude2d(' + profile(brace.map(([a, b]) => [a * sign, b])) + ',z0=-3,z1=3) | bevel(all,.29)'),
      [0, 0, 0],
      [90, 0, 0],
    )
    part(
      'meridian',
      side + '-heel',
      'Cradle rivet',
      steel,
      tube(2.1, 7.2, 24),
      [90 * sign, 0, -78.5],
      [90, 0, 0],
    )
  }
  const star = Array.from({ length: 16 }, (_, i): Point => {
    const r = i % 2 ? 3.78 : i % 4 ? 8.6 : 13
    return [r * Math.cos((i * Math.PI) / 8), r * Math.sin((i * Math.PI) / 8)]
  })
  sky(
    'pole',
    'Pole star',
    gilt,
    source('extrude2d(' + profile(star) + ',z0=-1.05,z1=1.05) | bevel(top_rim,.27)'),
    -3.4,
    140.25,
  )
  sky('pole-seat', 'Star bezel', bronze, tube(4.2, 1.19), -4.9, 140.25)
  sky('pole-stone', 'Sapphire', finish('#287af5', 0.13, 0.53), ball(3.21, 28), -5.01, 140.25)
  lift('meridian', 20)

  batch('Fit the solar axle and four brass trains')
  group('solar', 'Sun · central spindle')
  part('solar', 'axle', 'Axle', brass, tube(6, 51), [0, 0, 61.5])
  part(
    'solar',
    'crown',
    'Crown',
    gilt,
    turned([
      [10, 77],
      [11, 77.4],
      [11, 79.18],
      [9.33, 80.14],
      [7.2, 82],
      [7, 83.5],
      [8.8, 84.82],
      [8.8, 86],
    ]),
  )
  part('solar', 'sun', 'Sun', finish('#ff981b', 0.28, 0.5), ball(19.8, 72), [0, 0, 103])
  part('solar', 'equator', 'Solar equator', gilt, ring(20.24, 19.65, 1.1), [0, 0, 103])
  part(
    'solar',
    'sun-pole',
    'North cap',
    brass,
    turned([
      [4.3, 122.38],
      [4.3, 123.23],
      [3.1, 124.61],
      [2, 125.5],
      [2, 128],
    ]),
  )
  part('solar', 'finial', 'Heliacal finial', gilt, ball(3.4, 32), [0, 0, 129])
  part('solar', 'sun-rail', 'Solar meridian', gilt, ring(20.22, 19.72, 0.72), [0, 0, 103], [90, 0, 0])
  spin('solar', 15)
  lift('solar', 56)

  const routes = [
    {
      id: 'saturn',
      name: 'Saturn',
      r: 115,
      h: 45,
      z: 105,
      angle: 13,
      speed: 15,
      radius: 10.45,
      metal: cream,
    },
    {
      id: 'mars',
      name: 'Mars',
      r: 87,
      h: 54,
      z: 90,
      angle: -51,
      speed: 30,
      radius: 6.5,
      metal: finish('#ed5433', 0.31, 0.39),
    },
    {
      id: 'earth',
      name: 'Earth',
      r: 60,
      h: 63,
      z: 102,
      angle: 204,
      speed: 45,
      radius: 8.55,
      metal: finish('#256cc7', 0.23, 0.43),
    },
    {
      id: 'mercury',
      name: 'Mercury',
      r: 34,
      h: 72,
      z: 102,
      angle: 153,
      speed: 75,
      radius: 5.48,
      metal: finish('#fff1cd', 0.27, 0.5),
    },
  ]
  for (const [i, { id, name, r, h, z, angle, speed, radius, metal }] of routes.entries()) {
    batch('Balance the ' + name + ' arm')
    group(id, name + ' · arm', null, [0, 0, h], [0, 0, angle + 18])
    const mount = (suffix: string, n: string, m: Material, g: Geometry, x = 0, height = 0) =>
      part(id, id + '-' + suffix, n, m, g, [x, 0, height])
    mount(
      'wheel',
      'Wheel',
      brass,
      { kind: 'gear', teeth: 32, module: 0.91, height: 2.43, bore: 6.06 },
      0,
      -2.81,
    )
    mount('hub', 'Blued hub', lapis, ring(12.32, 6.06, 5.87, 64), 0, 1.21)
    mount('bush', 'Bearing', gilt, ring(11.13, 6.05, 1.32, 64), 0, 4.78)
    const arm: Point[] = [
      [-15.72, -2.66],
      [0, -4.1],
      [r - 6, -1.36],
      [r, -2.64],
      [r, 2.64],
      [r - 6, 1.36],
      [0, 4.1],
      [-15.72, 2.66],
    ]
    mount(
      'arm',
      'Tapered arm',
      brass,
      source('extrude2d(' + profile(arm) + ',z0=-1.18,z1=1.18) | bevel(top_rim,.3)'),
    )
    mount('weight', 'Counterweight', bronze, tube(4.74, 4.23, 32), -19.51)
    mount('weight-cap', 'Turning screw', steel, tube(2.4, 0.74, 24), -19.51, 2.44)
    mount('orbit', 'Orbit rail', gilt, ring(r + 0.51, r - 0.51, 1.04), 0, -0.17)
    mount(
      'socket',
      'Socket',
      gilt,
      turned(
        [
          [3.97, -1.81],
          [3.97, 1.9],
          [2.14, 3.77],
          [1.82, 5],
        ],
        32,
      ),
      r,
    )
    mount('pin', 'Pivot', steel, tube(1.05, z - h - radius - 3.9, 20), r, (z - h - radius + 3.9) / 2)
    mount('seat', 'Globe seat', brass, tube(2.42, 2.53, 28), r, z - h - radius - 0.41)
    group(id + '-axis', name + ' · axial rotation', id, [r, 0, z - h], [0, 0, -angle])
    part(id + '-axis', id + '-globe', name, metal, ball(radius))
    part(id + '-axis', id + '-cap', 'Finial', gilt, ball(1.28, 24), [0, 0, radius - 0.07])
    spin(id, speed)
    spin(id + '-axis', 60)
    lift(id, [-22, -5, 13, 37][i])
  }

  batch('Set the ivory rings and lunar satellite')
  group('rings', 'Saturn · tilted rings', 'saturn-axis', [0, 0, 0], [18, -21, 0])
  part('rings', 'saturn-a', 'Outer ring', gilt, ring(19.04, 17.39, 0.69))
  part('rings', 'saturn-b', 'Ivory ring', cream, ring(16.66, 13.83, 0.61))
  part('rings', 'saturn-c', 'Inner wire', brass, ring(13.44, 12.76, 0.49))
  part('rings', 'saturn-strut', 'Support', brass, { kind: 'box', width: 37.5, depth: 0.43, height: 0.39 })
  part('rings', 'saturn-belt', 'Cloud belt', bronze, ring(10.47, 10.06, 1.37), [0, 0, 1.14])
  part('rings', 'saturn-stripe', 'Cloud stripe', brass, ring(10.29, 10.03, 0.47), [0, 0, -2.03])
  part('mars-axis', 'mars-ice', 'Polar ice', cream, tube(2.51, 0.59, 32), [0, 0, 6.16])
  // Raised enamel islands. Intersect silhouettes with the globe to follow its curvature.
  const coast: Point[] = [
    [-6, 3.8],
    [-4.8, 5.5],
    [-3.4, 4.75],
    [-1.4, 6.84],
    [2.65, 6.13],
    [4.3, 4.92],
    [6.68, 4.36],
    [5.3, 2.82],
    [4.63, 0.43],
    [3.84, 1.73],
    [2.92, 1.2],
    [1.85, 2.86],
    [0.94, 2.31],
    [2.12, 0.06],
    [0.32, -1.68],
    [-0.65, -4.75],
    [-2.65, -5.7],
    [-3.61, -2.8],
    [-3.43, -0.65],
    [-6.3, 0.24],
    [-6.92, 1.96],
    [-5.65, 2.56],
    [-3.96, 2.68],
  ]
  const enamel = (p: Point[]) =>
    source('extrude2d(' + profile(p) + ',z0=.06,z1=9) | rot(90,0,0) | intersect(sphere(8.78,segs=48))')
  part('earth-axis', 'continents', 'Jade continents', jade, enamel(coast))
  part(
    'earth-axis',
    'americas',
    'Western relief',
    jade,
    enamel([
      [-5.34, 5.75],
      [-1.22, 6.43],
      [2.65, 5.6],
      [1.64, 3.1],
      [-0.36, 2.42],
      [-0.57, 0.82],
      [3.6, -0.41],
      [4.13, -1.81],
      [1.42, -5.32],
      [0.55, -6.84],
      [-0.68, -5.43],
      [-1.2, -2.41],
      [-2.36, -0.31],
      [-2.11, 1.26],
      [-5.67, 3.41],
    ]),
    [0, 0, 0],
    [0, 0, 180],
  )
  group('lunar', 'Moon · satellite', 'earth', [60, 0, 39], [0, 0, -52])
  part('lunar', 'lunar-joint', 'Swivel', gilt, tube(1.03, 4.16, 20), [0, 0, 10.45])
  part(
    'lunar',
    'lunar-arm',
    'Satellite boom',
    brass,
    { kind: 'box', width: 14.42, depth: 0.98, height: 0.82 },
    [7.06, 0, 12.16],
  )
  part('lunar', 'lunar-wire', 'Moon pivot', brass, tube(0.48, 7.34, 14), [14.06, 0, 8.85])
  part('lunar', 'moon', 'Moon', finish('#f9f8ed', 0.42, 0.16), ball(2.43, 28), [14.06, 0, 3.44])
  spin('lunar', 150)
  lift('lunar', 10)
  return batches
}
