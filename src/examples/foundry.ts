import type { Camera, Command, Material, NodeInput, Vec3 } from '../core'
import type { FinishKind, Weather } from '../finishes/schema'

type Point = [number, number]
type Batch = { label: string; commands: Command[] }
const origin: Vec3 = [0, 0, 0]
const front: Vec3 = [90, 0, 0]
const back: Vec3 = [-90, 0, 180]
const across: Vec3 = [0, 90, 0]
const rad = (deg: number) => (deg * Math.PI) / 180
const round = (x: number) => Number(x.toFixed(5)) || 0
const circle = (r: number, angle: number, x = 0, y = 0): Point => [
  round(x + r * Math.cos(rad(angle))),
  round(y + r * Math.sin(rad(angle))),
]
const coords = (points: Point[]) =>
  '[' + points.map(([x, y]) => '(' + round(x) + ',' + round(y) + ')').join(',') + ']'
const move = (x: number, y: number, z: number) => ' | move(' + [x, y, z].map(round).join(',') + ')'
const rotate = (x: number, y: number, z: number) => ' | rot(' + [x, y, z].map(round).join(',') + ')'
const turn = (points: Point[], n = 80) => 'revolve(' + coords(points) + ',segs=' + n + ')'
const plate = (path: string | Point[], z0: number, z1: number, holes = '') =>
  'extrude2d(' +
  (typeof path === 'string' ? path : coords(path)) +
  ',z0=' +
  z0 +
  ',z1=' +
  z1 +
  (holes ? ',holes=' + holes : '') +
  ')'
const bevel = (w: number, edges = 'outer_rim', segs = 2) =>
  w ? ' | bevel(' + edges + ',' + w + ',segs=' + segs + ')' : ''
const ring = (r: number, bore: number, z0: number, z1: number, chamfer = 0, n = 80) =>
  'pipe(' +
  r +
  ',' +
  bore +
  ',' +
  round(z1 - z0) +
  ',segs=' +
  n +
  ')' +
  bevel(chamfer) +
  move(0, 0, (z1 + z0) / 2)
const disk = (r: number, z0: number, z1: number, chamfer = 0, n = 64) =>
  'cyl(' +
  r +
  ',' +
  round(z1 - z0) +
  ',segs=' +
  n +
  ')' +
  bevel(chamfer, 'top_rim') +
  move(0, 0, (z1 + z0) / 2)
const box = (x: number, y: number, z: number, w = 0) => 'box(' + x + ',' + y + ',' + z + ')' + bevel(w, 'all')
const linear = (n: number, step: Vec3) => ' | pattern_linear(' + n + ',step=(' + step.join(',') + '))'
const radial = (n: number, r: number) => ' | pattern_radial(' + n + ',r=' + r + ')'

function finish(
  color: string,
  metalness: number,
  roughness: number,
  extra: Partial<Material> = {},
): Material {
  return { color, metalness, roughness, ...extra }
}
function surface(
  kind: FinishKind,
  color: string,
  metalness: number,
  roughness: number,
  size: number,
  seed: number,
  details: {
    weather?: Weather
    relief?: number
    resolution?: 256 | 512
    coat?: number
    normal?: number
    map?: 'box' | 'cylindrical' | 'planar'
    project?: boolean
    angle?: number
  } = {},
): Material {
  return finish(color, metalness, roughness, {
    mapping: {
      mode: details.map ?? 'box',
      axis: 'z',
      size: [size, size],
      rotation: details.angle ?? 0,
      ...(details.project && { reliefMask: true }),
    },
    procedural: {
      kind,
      seed,
      resolution: details.resolution ?? 256,
      relief: details.relief ?? 1,
      ...(details.weather && { weather: details.weather }),
    },
    ...(details.coat && { clearcoat: details.coat, clearcoatRoughness: 0.21 }),
    ...(details.normal && { normalScale: details.normal }),
  })
}

// Manufacturing recipes are shared by all authored regions, including
// linked fasteners, glass windows and the moving iris leaves.
const finishes = {
  kiln: surface('paintedSteel', '#ca4520', 0.15, 0.34, 94, 817, {
    resolution: 512,
    coat: 0.44,
    relief: 0.73,
    weather: {
      style: 'service',
      age: 0.42,
      edgeWear: 0.56,
      grime: 0.21,
      scratches: 0.45,
      chips: 0.21,
      dust: 0.12,
      oxidation: 0.08,
    },
  }),
  oxide: surface('powderCoat', '#283c40', 0.09, 0.5, 35, 111, { relief: 0.8 }),
  iron: surface('brushedSteel', '#777875', 0.89, 0.37, 30, 301, {
    resolution: 512,
    weather: {
      style: 'service',
      age: 0.86,
      edgeWear: 0.76,
      oxidation: 0.46,
      scratches: 0.7,
      grime: 0.39,
      oil: 0.26,
      dust: 0.13,
    },
  }),
  heat: surface('brushedSteel', '#85857e', 0.84, 0.39, 101, 365, {
    map: 'planar',
    project: true,
    resolution: 512,
    weather: {
      style: 'service',
      age: 0.95,
      oxidation: 0.61,
      edgeWear: 0.84,
      scratches: 0.88,
      grime: 0.73,
      oil: 0.35,
    },
  }),
  nickel: surface('brushedAluminium', '#adb4b5', 0.91, 0.34, 24, 151, { angle: 4, normal: 0.42 }),
  turned: surface('machined', '#b4bdc4', 0.94, 0.27, 23, 194, { map: 'cylindrical', normal: 0.28 }),
  brass: surface('anodized', '#e99933', 0.78, 0.29, 20, 801, { map: 'cylindrical', normal: 0.42 }),
  blued: surface('anodized', '#263643', 0.79, 0.29, 38, 941, { map: 'cylindrical', normal: 0.37 }),
  grip: surface('knurled', '#495054', 0.79, 0.39, 19, 227, {
    map: 'cylindrical',
    normal: 1.05,
    relief: 1.02,
  }),
  nitrile: surface('rubber', '#20252a', 0.02, 0.67, 30, 901, { relief: 0.85 }),
  bakelite: surface('stippledPolymer', '#26333b', 0.04, 0.47, 23, 813, { coat: 0.2 }),
  webbing: surface('technicalFabric', '#2d4645', 0, 0.73, 16, 112, { resolution: 512, normal: 1.19 }),
  braid: surface('woven', '#cf9a50', 0, 0.8, 12, 618, { relief: 1.1 }),
  coal: finish('#0d151c', 0.17, 0.48),
  ink: finish('#15272a', 0.08, 0.42),
  bone: finish('#f9efcd', 0.05, 0.37, { clearcoat: 0.16 }),
  vermilion: finish('#ed401a', 0.12, 0.23, { clearcoat: 0.8, clearcoatRoughness: 0.09 }),
  satin: finish('#566775', 0.69, 0.3),
  smoke: finish('#709ed3', 0.02, 0.037, {
    ior: 1.59,
    transmission: 0.89,
    opacity: 0.72,
    clearcoat: 0.78,
    clearcoatRoughness: 0.042,
  }),
  quartz: finish('#d6eee7', 0, 0.05, {
    ior: 1.46,
    transmission: 0.94,
    opacity: 0.5,
    clearcoat: 0.4,
    clearcoatRoughness: 0.09,
  }),
  violet: finish('#101c53', 0.73, 0.11, { clearcoat: 1, clearcoatRoughness: 0.055 }),
  mirror: finish('#040d1b', 0.46, 0.045, { clearcoat: 1, clearcoatRoughness: 0.025 }),
  cyan: finish('#51f1e4', 0.14, 0.24, { emissive: '#10c8b8', emissiveIntensity: 1.55 }),
  amber: finish('#ffa42a', 0.04, 0.2, { emissive: '#ff6815', emissiveIntensity: 1.8 }),
}
type Finish = keyof typeof finishes
const region = (name: string, geometry: string, m: Finish) =>
  name + ' = ' + geometry + ' | mat(materialId="' + m + '")'
const camera = (position: Vec3, target: Vec3, fov: number): Camera => ({
  position,
  target,
  fov,
  projection: 'perspective',
})
const hero = camera([190, -421, 225], [9, -11, 75], 27.5)

/** PX-8 kiln pyrometer. The front assemblies share an XY drawing plane
 * with the optical axis along their local +Z, pointing toward world −Y.
 * Dimensions, fastener seats and register diameters are in millimetres. */
export function foundry(): Batch[] {
  const batches: Batch[] = []
  let commands: Command[] = []
  const batch = (label: string) => {
    commands = []
    batches.push({ label, commands })
  }
  const create = (node: NodeInput) => commands.push({ op: 'create', node })
  const group = (
    id: string,
    name: string,
    parentId: string | null,
    position: Vec3 = origin,
    rotation: Vec3 = origin,
  ) => create({ id, name, parentId, position, rotation })
  const make = (
    id: string,
    name: string,
    parentId: string,
    position: Vec3,
    source: string[],
    rotation: Vec3 = origin,
    crease = 34,
  ) =>
    create({
      id,
      name,
      parentId,
      position,
      rotation,
      geometry: { kind: 'source', scene: true, source: ['units("mm")', ...source].join('\n') },
      shading: crease ? { mode: 'smooth', crease } : { mode: 'flat' },
    })
  const copy = (
    id: string,
    name: string,
    parentId: string,
    position: Vec3,
    sourceId: string,
    rotation: Vec3 = origin,
    regions?: Record<string, string>,
  ) => create({ id, name, parentId, position, sourceId, rotation, ...(regions && { regions }) })
  const keys = (
    targetId: string,
    property: 'position' | 'rotation',
    axis: 'x' | 'y' | 'z',
    values: [number, number][],
  ) =>
    commands.push({
      op: 'motion',
      motion: {
        id: targetId + '.' + property + '.' + axis,
        kind: 'keys',
        targetId,
        property,
        axis,
        keys: values.map(([time, value]) => ({ time, value, interpolation: 'smooth' })),
      },
    })
  const screws = new Map<string, number>()
  const hex = (id: string, parent: string, position: Vec3, a = 0, rotation: Vec3 = origin) => {
    const index = (screws.get(parent) ?? 0) + 1
    screws.set(parent, index)
    const name = 'M4 · ' + parent + ' socket ' + index
    const r: Vec3 = [rotation[0], rotation[1], rotation[2] + a]
    if (id === 'caseBolt')
      make(
        id,
        name,
        parent,
        position,
        [
          region('washer', ring(3.35, 1.96, 0, 0.52, 0.09, 32), 'iron'),
          region(
            'head',
            disk(2.8, 0.52, 2.38, 0.26, 32) + ' | cut(cyl(1.33,1.8,segs=6)' + move(0, 0, 2.13) + ')',
            'turned',
          ),
          region('socket', disk(1.31, 1.23, 1.25, 0, 6), 'coal'),
        ],
        r,
      )
    else copy(id, name, parent, position, 'caseBolt', r)
  }
  batch('Cast the housing and machine its registers')
  commands.push(
    { op: 'rename', name: 'FOUNDRY · PX-8 optical pyrometer' },
    { op: 'camera', patch: hero },
    {
      op: 'lighting',
      patch: {
        environment: 'showroom',
        background: '#273539',
        envIntensity: 0.94,
        intensity: 1.1,
        azimuth: 45,
        elevation: 56,
        exposure: 0.94,
        shadows: true,
        rendering: {
          quality: 'high',
          toneMapping: 'aces',
          occlusion: 0.68,
          contactShadows: 0.63,
          radiusMm: 5.4,
          reflection: 0.52,
        },
      },
    },
    { op: 'timeline', patch: { duration: 20, fps: 30, loop: true } },
  )
  for (const [id, material] of Object.entries(finishes)) commands.push({ op: 'material', id, material })
  group('px8', 'FOUNDRY · PX–8', null)
  group('front', '01 · Cast chassis', 'px8', [0, -23, 59], front)
  make('casting', 'Kiln orange · Register bores', 'front', origin, [
    'param width = 190',
    'param height = 108',
    'profile shell = roundrect(width,height,14,9)',
    'profile objective = shift(ellipse(32.4,32.4,72),-34,0)',
    'profile gauge = shift(ellipse(18.6,18.6,56),46,4)',
    'profile seats = loops(objective,gauge)',
    region('body', plate('shell', -36, -5.7, 'seats') + bevel(1.05, 'outer_rim', 3), 'kiln'),
    region('seal', plate('shell', -5.7, -5.36, 'seats') + bevel(0.14), 'ink'),
    region('diecast', plate('shell', -5.36, 0, 'seats') + bevel(1.32, 'outer_rim', 4), 'kiln'),
  ])
  make('joint', 'Isolation joint · Brushed witness line', 'front', origin, [
    'profile gasket = roundrect(187,105,12.5,8)',
    region('packing', plate('gasket', -37.6, -36) + bevel(0.35), 'nitrile'),
    'profile shim = roundrect(188,106,13,8)',
    region('register', plate('shim', -39, -37.6) + bevel(0.3), 'nickel'),
  ])
  make('carapace', 'Rear shell · Powder coated', 'front', origin, [
    'profile body = roundrect(190,108,14,9)',
    region('caseback', plate('body', -64, -39) + bevel(3.4, 'outer_rim', 4), 'oxide'),
  ])
  hex('caseBolt', 'front', [-85, 43, 0], 14)
  hex('caseBoltLower', 'front', [-85, -43, 0], 31)
  hex('caseBoltPort', 'front', [85, 43, 0], 8)
  hex('caseBoltStarboard', 'front', [85, -43, 0], 43)
  make(
    'shoe',
    'Left shoe · Nitrile tread',
    'front',
    [-65, -59, -32],
    [
      'profile pad = roundrect(37,47,5,4)',
      region('sole', plate('pad', 0, 3.8) + bevel(0.6), 'nitrile'),
      region('retainer', plate('pad', 3.8, 5) + bevel(0.3), 'iron'),
    ],
    [-90, 0, 0],
  )
  copy('shoeRight', 'Right shoe · Nitrile tread', 'front', [65, -59, -32], 'shoe', [-90, 0, 0])

  batch('Fit the insulating grip and service hatch')
  group('edge', '02 · Service panel', 'px8')
  make(
    'thermalGrip',
    'Finger rest · Stippled elastomer',
    'edge',
    [92, 5, 59],
    [
      'profile heel = roundrect(74,49,10,7)',
      'profile toe = roundrect(66,39,9,7)',
      region('liner', plate('heel', 3, 5) + bevel(0.45), 'iron'),
      region('wrap', 'loft([(5,heel),(8,heel),(15,toe)],exact=true)', 'bakelite'),
      'profile rib = slot(29,2.7,6)',
      region(
        'fins',
        plate('rib', 15, 16.3) + bevel(0.42) + rotate(0, 0, 90) + move(-25, 0, 0) + linear(11, [5, 0, 0]),
        'nitrile',
      ),
    ],
    across,
  )
  make(
    'rimGrip',
    'Front bumper · Vertical ribs',
    'front',
    [85, 0, 0],
    [
      'profile bumper = roundrect(14,72,5,6)',
      region('bumperPad', plate('bumper', 0, 6) + bevel(1.4, 'outer_rim', 3), 'nitrile'),
      'profile ridge = slot(9,1.35,5)',
      region(
        'grip',
        plate('ridge', 6, 6.8) + bevel(0.18) + move(0, -29, 0) + linear(15, [0, 4.14, 0]),
        'bakelite',
      ),
    ],
  )
  group('rear', 'Rear connection panel', 'edge', [0, 41, 59], back)
  make(
    'hatch',
    'Service hatch · Removable fuse block',
    'rear',
    [-38, 0, 0],
    [
      'profile cover = roundrect(96,85,6,6)',
      'profile recess = roundrect(93,82,5,6)',
      'profile vent = slot(46,3,7)',
      'profile vents = loops(shift(vent,0,3),shift(vent,0,-3),shift(vent,0,-9),shift(vent,0,-15),shift(vent,0,-21))',
      region('seal', plate('cover', 0, 1.45) + bevel(0.38), 'nitrile'),
      region('lid', plate('recess', 1.45, 3.7, 'vents') + bevel(0.54), 'heat'),
      region('tag', box(67, 21, 1, 0.42) + move(0, 23, 4.2), 'ink'),
      ...lettering('serial', 'PX-8  0142', 4, [0, 26, 4.7], 'bone'),
      ...lettering('limits', '800 - 1600 °C', 2.4, [0, 19, 4.7], 'nickel'),
      region('stripe', box(52, 0.75, 0.14) + move(0, 22.3, 4.77), 'brass'),
    ],
  )
  for (const x of [-77, 1])
    for (const y of [-34, 34]) hex('hatchBolt' + x + '.' + y, 'rear', [x, y, 3.7], x + y)
  make(
    'eyecup',
    'Sight · Accordion eye relief',
    'rear',
    [34, 0, 0],
    [
      region(
        'sight',
        turn([
          [0, 0],
          [22, 0],
          [23, 1],
          [23, 4],
          [20, 5],
          [20, 8],
          [12, 8],
          [12, 5],
          [0, 5],
        ]),
        'blued',
      ),
      region('liner', ring(20.3, 12, 8, 10, 0.5), 'turned'),
      region(
        'bellows',
        turn([
          [13, 10],
          [19, 10],
          [19, 12],
          [16, 13],
          [16, 14],
          [19, 15],
          [19, 16],
          [16, 17],
          [16, 18],
          [22, 21],
          [22, 23],
          [21, 24],
          [18, 24],
          [14, 20],
          [13, 10],
        ]),
        'nitrile',
      ),
      region('optic', disk(11.9, 5, 8, 1), 'violet'),
      region('reticle', ring(5.2, 5, 8.05, 8.15), 'cyan'),
    ],
  )

  batch('Turn the lens mount and cut the focus drum')
  group('optics', '03 · Objective', 'px8', [-34, -23, 59], front)
  make('flange', 'Objective mount · Six through-holes', 'optics', origin, [
    'param pitch = 43',
    'profile flange = ellipse(46.7,46.7,96)',
    'profile seat = ellipse(32.3,32.3,80)',
    'profile bolts = bolt_circle(6,pitch,2.15,14,15)',
    region('mount', plate('flange', 0, 4, '[seat] + bolts') + bevel(0.35), 'iron'),
    region(
      'race',
      turn([
        [32.1, -3],
        [32.2, -3],
        [32.2, 4],
        [39, 4],
        [39.45, 4.45],
        [39.45, 8],
        [38.7, 8.75],
        [34.6, 8.75],
        [34.6, 35],
        [35.3, 35],
        [35.3, 37],
        [34.7, 37.6],
        [31, 37.6],
        [31, 1],
        [32.1, -3],
      ]),
      'blued',
    ),
    region('fiducial', ring(39.6, 39.46, 6.35, 7.18), 'brass'),
    region('trap', disk(30.95, 0, 19), 'coal'),
    region('seal', ring(36.8, 34.65, 8.75, 9.15), 'nitrile'),
  ])
  for (let i = 0; i < 6; i++) hex('mount' + i, 'optics', [...circle(43, 15 + i * 60), 4], i * 13)
  group('focus', 'Take-up · Graduated collar', 'optics')
  make(
    'barrel',
    'Fluted knurl · Brass end rings',
    'focus',
    origin,
    [
      'param ridges = 56',
      'profile flutes = periodic(4*ridges,0,2*pi,(41.5+0.42*cos(ridges*t))*cos(t),(41.5+0.42*cos(ridges*t))*sin(t))',
      'profile core = ellipse(34.85,34.85,80)',
      region(
        'backstop',
        turn([
          [34.85, 9.25],
          [39.5, 9.25],
          [40.6, 10.35],
          [40.6, 12.4],
          [39.4, 12.4],
          [39.4, 13],
          [34.85, 13],
          [34.85, 9.25],
        ]),
        'brass',
      ),
      region('grooves', plate('flutes', 13, 28.5, '[core]'), 'grip'),
      region('tracer', ring(41.55, 34.85, 28.5, 30.7, 0.45, 96), 'brass'),
      region(
        'dial',
        turn([
          [34.85, 30.7],
          [40, 30.7],
          [40.8, 31.5],
          [40.8, 33],
          [40.1, 33.7],
          [34.85, 33.7],
          [34.85, 30.7],
        ]),
        'blued',
      ),
      region('witness', ring(40.9, 40.81, 31.9, 32.3, 0, 96), 'turned'),
      region('ticks', box(1.05, 0.31, 0.16) + move(0, 0, 33.78) + radial(72, 39.28), 'bone'),
      region('majors', box(1.8, 0.47, 0.16) + move(0, 0, 33.78) + radial(12, 37.82), 'bone'),
      region('index', disk(0.74, 33.7, 33.89, 0, 24) + move(0, 36.1, 0), 'vermilion'),
    ],
    origin,
    23,
  )
  make('crown', 'Field stop · Light traps and index', 'optics', origin, [
    region('trim', ring(35.65, 31, 37.6, 39.8, 0.46), 'turned'),
    region(
      'bezel',
      turn(
        [
          [25.3, 33],
          [30.9, 33],
          [30.9, 39.8],
          [34.1, 39.8],
          [34.7, 40.4],
          [34.7, 45.1],
          [33.7, 46.1],
          [28.8, 46.1],
          [27.2, 44.5],
          [27.2, 43.2],
          [26.5, 42.5],
          [26.5, 41.35],
          [25.95, 40.8],
          [25.95, 39.6],
          [25.3, 39],
          [25.3, 33],
        ],
        96,
      ),
      'coal',
    ),
    region('lip', ring(34.8, 34.71, 42.3, 43.45, 0, 96), 'brass'),
    region('inner', ring(25.28, 24.3, 35, 38.85, 0.24, 96), 'blued'),
    region('arCoating', ring(26.47, 26.24, 41.48, 41.69, 0, 96), 'satin'),
    ...lettering('model', 'PX-8', 2.6, [0, 31.55, 46.1], 'bone'),
    ...lettering('barrel', '48 MM', 2.3, [0, -31.55, 46.1], 'bone'),
    region(
      'trimScrews',
      disk(1.01, 46.1, 46.55, 0.1, 18) +
        ' | cut(box(1.7,.32,.44)' +
        move(0, 0, 46.53) +
        ')' +
        radial(4, 31.5) +
        rotate(0, 0, 45),
      'satin',
    ),
    region('groove', ring(29.72, 29.53, 46.1, 46.14, 0, 96), 'blued'),
    region(
      'zero',
      plate(
        [
          [30, -1.7],
          [33.4, 0],
          [30, 1.7],
        ],
        46.1,
        46.26,
      ),
      'vermilion',
    ),
    region(
      'crownMarks',
      disk(0.56, 46.1, 46.28, 0, 16) + move(-31.4, 0, 0) + linear(3, [0, 1.8, 0]) + move(0, -1.8, 0),
      'nickel',
    ),
  ])

  batch('Stack the optical glass and iris leaves')
  make('objective', 'Optical stack · Blue interference coating', 'optics', origin, [
    region('cavity', ring(30.9, 24.5, 19, 30.7, 0.27), 'coal'),
    region(
      'collector',
      turn(
        [
          [0, 19],
          [24.4, 19],
          [24.4, 22],
          [22, 23.5],
          [20, 24.7],
          [18, 25.6],
          [15, 26.6],
          [12, 27.28],
          [9, 27.79],
          [6, 28.15],
          [3, 28.38],
          [0, 28.45],
        ],
        96,
      ),
      'violet',
    ),
    region(
      'cell',
      turn(
        [
          [0, 28.5],
          [6.8, 28.5],
          [6.8, 28.65],
          [5, 29.14],
          [3, 29.45],
          [1, 29.66],
          [0, 29.68],
        ],
        64,
      ),
      'mirror',
    ),
    region('reticle', ring(5.7, 5.51, 29.85, 29.94, 0, 56), 'cyan'),
    region('crosshair', box(2.72, 0.24, 0.085) + move(0, 0, 29.91) + radial(4, 3.97), 'cyan'),
    region('ruby', ring(1.31, 0.91, 29.83, 29.94, 0, 32), 'amber'),
    region(
      'meniscus',
      turn(
        [
          [0, 39.6],
          [6, 39.47],
          [12, 39.09],
          [18, 38.47],
          [24, 37.55],
          [24.2, 37.55],
          [24.2, 38.97],
          [22, 39.64],
          [20, 40.18],
          [18, 40.68],
          [16, 41.13],
          [14, 41.55],
          [12, 41.89],
          [10, 42.2],
          [8, 42.45],
          [6, 42.63],
          [4, 42.77],
          [2, 42.86],
          [0, 42.89],
        ],
        96,
      ),
      'smoke',
    ),
  ])
  const sweep = (angle: number) =>
    Array.from({ length: 10 }, (_, i) =>
      circle(11 + (15.5 * i) / 9, angle + 46 * Math.sin((i * Math.PI) / 18)),
    )
  // A 54° blank retains overlap at the 45° stations even when the iris
  // closes. Leaves are 0.16 mm thick on a 0.20 mm pitch.
  const leaf: Point[] = [...sweep(-76), circle(26.5, -3), ...sweep(-22).reverse()]
  keys('focus', 'rotation', 'z', [
    [0, 0],
    [1.3, 0],
    [3.3, -24],
    [4, -24],
    [5.35, 27],
    [6.8, -18],
    [8.2, 0],
    [20, 0],
  ])
  for (let i = 0; i < 8; i++) {
    const station = 'hinge' + i,
      id = 'blade' + i
    group(station, 'Iris station ' + (i + 1), 'optics', [...circle(24, 45 * i), 31 + i * 0.2], [0, 0, 45 * i])
    if (!i)
      make(id, 'Iris 1 · Spring steel', station, origin, [
        region(
          'steel',
          plate(
            leaf.map(([x, y]) => [x - 24, y]),
            0,
            0.16,
          ),
          'satin',
        ),
        region('pivot', disk(0.88, 0.16, 0.19, 0, 14), 'brass'),
      ])
    else
      copy(
        id,
        'Iris ' + (i + 1) + (i % 2 ? ' · Blued' : ' · Spring steel'),
        station,
        origin,
        'blade0',
        origin,
        i % 2 ? { steel: 'blued' } : undefined,
      )
    commands.push({
      op: 'motion',
      motion: {
        id: id + '.reduction',
        kind: 'link',
        sourceId: 'focus',
        targetId: id,
        axis: 'z',
        ratio: 1 / 3,
      },
    })
  }

  batch('Calibrate the meter and fit its crystal')
  group('meter', '04 · Radiance meter', 'px8', [46, -23, 63], front)
  make('fascia', 'Instrument panel · Powder coat', 'meter', origin, [
    'profile plate = roundrect(57,92,6,6)',
    'profile center = ellipse(18.65,18.65,64)',
    'profile face = shift(plate,0,-4)',
    region('surround', plate('face', 0, 2.4, '[center]') + bevel(0.64), 'oxide'),
    region('header', box(51.5, 0.42, 0.14) + move(0, 28.7, 2.47), 'brass'),
    region('footer', box(51.5, 0.42, 0.14) + move(0, -28.7, 2.47), 'brass'),
  ])
  make('wordmark', 'FOUNDRY · Raised enamel', 'meter', [0, 35.6, 2.4], wordmark(), origin, 0)
  make('instrument', 'Sapphire crystal · Silver bezel', 'meter', origin, [
    region(
      'case',
      turn([
        [0, -8],
        [18.4, -8],
        [18.4, 2.4],
        [25.4, 2.4],
        [26, 3],
        [26, 5],
        [25.5, 5.5],
        [22, 5.5],
        [22, 4],
        [0, 4],
      ]),
      'coal',
    ),
    region(
      'frame',
      turn([
        [22, 5.5],
        [25.4, 5.5],
        [25.4, 7.8],
        [25, 8.2],
        [24.2, 8.2],
        [23.25, 9.15],
        [22.6, 9.15],
        [22, 8.55],
        [22, 5.5],
      ]),
      'turned',
    ),
    region('gasket', ring(22, 21.5, 5.6, 7.2, 0.1), 'nitrile'),
    region('face', disk(21.95, 4, 4.47, 0.15), 'bone'),
    region(
      'window',
      turn([
        [0, 7.35],
        [21.98, 7.35],
        [21.98, 8.1],
        [17.5, 8.53],
        [13, 8.89],
        [8, 9.15],
        [4, 9.28],
        [0, 9.34],
      ]),
      'quartz',
    ),
  ])
  const marks: string[] = []
  for (let i = 0; i <= 40; i++) {
    const angle = 210 - i * 6
    const major = i % 5 === 0,
      len = major ? 3.35 : 1.75
    const [x, y] = circle(20.35 - len / 2, angle)
    marks.push(
      region(
        'tick' + i,
        box(len, major ? 0.58 : 0.29, 0.12) + rotate(0, 0, angle) + move(x, y, 4.53),
        i >= 30 ? 'vermilion' : 'ink',
      ),
    )
    if (i % 10 === 0) {
      const [u, v] = circle(14.05, angle)
      marks.push(
        ...lettering('mark' + i, String(8 + i / 5), 2.8, [u, v, 4.47], i >= 30 ? 'vermilion' : 'ink'),
      )
    }
  }
  const arc = (r: number, s: number, a: number, b: number): Point[] => [
    ...Array.from({ length: 31 }, (_, i) => circle(r, a + ((b - a) * i) / 30)),
    ...Array.from({ length: 31 }, (_, i) => circle(s, b - ((b - a) * i) / 30)),
  ]
  make(
    'scale',
    'Kiln scale · 800 to 1600 °C',
    'meter',
    origin,
    [
      ...marks,
      region('line', plate(arc(20.99, 20.72, 31, 210), 4.47, 4.59), 'ink'),
      region('hot', plate(arc(21.15, 20.36, -30, 30), 4.47, 4.59), 'vermilion'),
      ...lettering('units', '×100 °C', 2.15, [0, -8.25, 4.47], 'ink'),
      ...lettering('brand', 'PX-8', 3.25, [0, -13.6, 4.47], 'ink'),
      region('pins', disk(0.6, 4.47, 4.78, 0.11, 20) + move(-10, -13.6, 0) + linear(2, [20, 0, 0]), 'brass'),
    ],
    origin,
    0,
  )
  make('needle', 'Counterweighted needle', 'meter', origin, [
    region(
      'needle',
      plate(
        [
          [-1, -5.7],
          [1, -5.7],
          [0.52, 6],
          [0.26, 19.2],
          [-0.26, 19.2],
          [-0.52, 6],
        ],
        5.2,
        5.5,
      ),
      'vermilion',
    ),
    region('hub', disk(2.25, 5.5, 6.4, 0.25, 32), 'ink'),
    region('rivet', disk(0.83, 6.4, 6.75, 0.12, 24), 'turned'),
  ])
  keys('needle', 'rotation', 'z', [
    [0, -42],
    [1.4, -42],
    [3.6, 30],
    [4.3, 23],
    [5.7, -74],
    [6.9, -51],
    [7.6, -53],
    [8.5, -92],
    [8.95, -81],
    [9.4, -84],
    [11.3, -84],
    [12.6, -42],
    [20, -42],
  ])
  make(
    'signal',
    'Pilot light · Replaceable lens',
    'meter',
    [-18, -38.7, 2.4],
    [
      region('boot', disk(5.5, 0, 1.3, 0.37, 40), 'nitrile'),
      region('trim', ring(4.85, 3.55, 1.3, 3.3, 0.18, 40), 'nickel'),
      region('led', disk(3.55, 1.3, 3, 0.12, 36), 'cyan'),
      region(
        'window',
        turn(
          [
            [0, 3],
            [3.52, 3],
            [3.52, 3.54],
            [2.5, 4.21],
            [1.25, 4.58],
            [0, 4.69],
          ],
          40,
        ),
        'quartz',
      ),
    ],
  )
  copy('warning', 'Pilot light · Heat', 'meter', [-3.9, -38.7, 2.4], 'signal', origin, { led: 'amber' })
  make(
    'mode',
    'Readout lock · Guarded rocker',
    'meter',
    [14, -38.7, 2.4],
    [
      'profile guard = roundrect(20,13,2.8,5)',
      'profile throat = roundrect(15,9,1.8,4)',
      region('surround', plate('guard', 0, 3.65, '[throat]') + bevel(0.58), 'iron'),
      region('back', plate('throat', 0, 0.6), 'coal'),
      region('hinge', disk(2.4, 0.6, 2.9), 'nitrile'),
      region('rocker', box(13.6, 8.15, 2.7, 0.62) + rotate(0, -7, 0) + move(0, 0, 3.9), 'vermilion'),
      region('bar', box(0.88, 4, 0.28, 0.08) + rotate(0, -7, 0) + move(3.6, 0, 5.8), 'bone'),
    ],
  )

  batch('Fit the controls and webbing harness')
  group('deck', '05 · Range bridge', 'px8', [0, -5.2, 113])
  make('topPlate', 'Brushed aluminium · Vent bridge', 'deck', origin, [
    'profile bridge = roundrect(154,31.4,6,6)',
    'profile slit = rotate(slot(18,2,6),90)',
    'profile throat = rotate(slot(17.5,1.4,6),90)',
    'profile bank = loops(' +
      Array.from({ length: 9 }, (_, i) => 'shift(slit,' + (i - 4) * 5 + ',0)').join(',') +
      ')',
    region('seal', plate('bridge', 0, 0.85) + bevel(0.14), 'coal'),
    region('grille', plate('bridge', 0.85, 2.4, 'bank') + bevel(0.32), 'nickel'),
    region('louvres', plate('slit', 0.85, 2.32, '[throat]') + move(-20, 0, 0) + linear(9, [5, 0, 0]), 'coal'),
    region('boundary', box(0.55, 23, 0.12) + move(-25, 0, 2.46) + linear(2, [50, 0, 0]), 'ink'),
  ])
  hex('topBolt', 'deck', [-30, 8.5, 2.4], 35)
  hex('topBoltRight', 'deck', [30, -8.5, 2.4], 44)
  make(
    'selectorSeat',
    'Selector · Stop and index',
    'deck',
    [-53, 0, 2.4],
    [
      region('base', disk(16.6, 0, 2, 0.52), 'nitrile'),
      region('step', disk(15.7, 2, 3.8, 0.26), 'brass'),
      region('shaft', disk(8, 3.8, 4.05), 'blued'),
      region(
        'stop',
        plate(
          [
            [17, -2],
            [20, -4],
            [20, 0],
          ],
          0,
          2.8,
        ),
        'vermilion',
      ),
    ],
  )
  make(
    'selector',
    'Range wheel · Milled from bar',
    'deck',
    [-53, 0, 6.45],
    [
      'profile wheel = periodic(160,0,2*pi,(16.1+0.38*cos(t*40))*cos(t),(16.1+0.38*cos(t*40))*sin(t))',
      region('knurl', plate('wheel', 0, 8), 'grip'),
      region('crown', disk(15.95, 8, 9.7, 0.45), 'blued'),
      region('ring', ring(14.86, 14.58, 9.7, 9.87), 'turned'),
      region('ticks', box(2.15, 0.42, 0.18) + move(0, 0, 9.79) + radial(24, 12.95), 'bone'),
      region('key', disk(0.9, 9.7, 9.97, 0.1, 18) + move(10.2, 0, 0), 'vermilion'),
      region('hub', disk(7.4, 9.7, 11, 0.4), 'turned'),
      region(
        'lock',
        disk(4.8, 11, 12.6, 0.38, 40) + ' | cut(box(8,.94,1.3)' + move(0, 0, 12.5) + ')',
        'brass',
      ),
    ],
    origin,
    22,
  )
  make(
    'buttonGuard',
    'Read trigger · Safety shroud',
    'deck',
    [53, 0, 2.4],
    [
      region('packing', ring(14.4, 9, 0, 2, 0.35), 'nitrile'),
      region(
        'guard',
        turn([
          [9, 2],
          [13.7, 2],
          [14, 2.3],
          [14, 6.1],
          [12.35, 7.75],
          [10, 7.75],
          [9, 6.75],
          [9, 2],
        ]),
        'iron',
      ),
      region('orangeLine', ring(14.2, 14.02, 4, 4.7, 0, 64), 'brass'),
    ],
  )
  make(
    'trigger',
    'Read trigger · Lacquered cap',
    'deck',
    [53, 0, 4.5],
    [
      region('slide', disk(8.82, 0, 5.7, 0.3, 48), 'blued'),
      region('cap', disk(8.44, 5.7, 10.4, 1.45, 48), 'vermilion'),
      region('target', ring(4, 3.55, 10.4, 10.52, 0, 40), 'bone'),
    ],
  )
  keys('selector', 'rotation', 'z', [
    [0, 0],
    [10, 0],
    [10.9, 45],
    [11.3, 45],
    [12.3, 0],
    [20, 0],
  ])
  keys('trigger', 'position', 'z', [
    [0, 4.5],
    [1, 4.5],
    [1.23, 2.5],
    [8.9, 2.5],
    [9.3, 4.5],
    [20, 4.5],
  ])

  group('sling', '06 · Carry harness', 'px8', [0, 25.2, 0], front)
  make(
    'clevis',
    'Left clevis · Oxidized cheeks',
    'sling',
    [-71, 0, 0],
    [
      'profile blank = [(-9,113),(9,113),(9,122),(7,127),(3,130),(-3,130),(-7,127),(-9,122)]',
      'profile eye = shift(ellipse(3.2,3.2,24),0,123)',
      region('clamp', plate('blank', 11.4, 14.4, '[eye]') + bevel(0.38) + linear(2, [0, 0, -25.8]), 'iron'),
      region('sleeve', disk(3.03, -15, 15, 0, 32) + move(0, 123, 0), 'turned'),
      region('stud', disk(4.5, -16.2, -14.4, 0.34, 32) + move(0, 123, 0), 'brass'),
      region('lock', ring(4.85, 3.07, 14.4, 15.25, 0.18, 32) + move(0, 123, 0), 'brass'),
    ],
  )
  copy('clevisRight', 'Right clevis · Oxidized cheeks', 'sling', [71, 0, 0], 'clevis')
  hex('retainer', 'sling', [-71, 123, 15.25], 24)
  hex('retainerRight', 'sling', [71, 123, 15.25], 37)
  const hook: Point[] = [
    ...Array.from({ length: 17 }, (_, i) => circle(6.7, 180 + (180 * i) / 16, -71, 123)),
    [-63.6, 128],
    [-60.5, 132.5],
    [-56, 136],
    [-51, 138],
    [-45, 138.6],
    [-45, 152.6],
    [-53, 151.8],
    [-59, 150],
    [-65.1, 146.6],
    [-70.5, 141.8],
    [-74.5, 136],
    [-76.8, 129.8],
  ]
  make('wrap', 'Left eye · Double ply', 'sling', origin, [
    'profile eye = shift(ellipse(3.26,3.26,28),-71,123)',
    region(
      'strap',
      plate(hook, -11, -0.85, '[eye]') + bevel(0.54, 'outer_rim', 3) + linear(2, [0, 0, 11.85]),
      'webbing',
    ),
    region('piping', plate(hook, -0.85, 0.85, '[eye]'), 'braid'),
  ])
  create({
    id: 'wrapRight',
    name: 'Right eye · Double ply',
    parentId: 'sling',
    sourceId: 'wrap',
    mirror: 'x',
  })
  make(
    'carry',
    'Sewn palm pad · Technical weave',
    'sling',
    [0, 146, 0],
    [
      'profile pad = roundrect(26,16.2,5,8)',
      'profile keeper = roundrect(27.5,17.1,5,8)',
      region('sleeve', plate('pad', -38.5, 38.5) + bevel(0.7), 'webbing'),
      region(
        'keepers',
        plate('keeper', -45, -42.72) + bevel(0.4) + linear(2, [0, 0, 4.22]) + linear(2, [0, 0, 83.5]),
        'braid',
      ),
      region('inlay', plate('keeper', -42.72, -40.78) + linear(2, [0, 0, 83.5]), 'oxide'),
    ],
    across,
  )
  make(
    'seams',
    'Waxed thread · Twin lockstitch',
    'sling',
    [0, 146, 0],
    [
      region(
        'dashes',
        box(2.5, 0.4, 0.24, 0.065) + move(-34, -3.25, 13.07) + linear(18, [4, 0, 0]) + linear(2, [0, 6.5, 0]),
        'braid',
      ),
      region(
        'stitch',
        box(2.4, 0.19, 0.42, 0.06) + move(-34, 8.14, -6) + linear(18, [4, 0, 0]) + linear(2, [0, 0, 12]),
        'braid',
      ),
    ],
  )

  batch('Light the display and stage the inspection shots')
  const shots: [string, string, number, number, Camera, Camera][] = [
    ['portrait', '01 · Kiln instrument', 0, 4, hero, camera([109, -442, 189], [-3, -13, 70], 27.5)],
    [
      'wax',
      '02 · Crystal and iris',
      4,
      7,
      camera([-113, -257, 105], [-35, -58, 60], 29),
      camera([34, -260, 100], [-35, -55, 62], 28),
    ],
    [
      'reading',
      '03 · Enamel scale',
      7,
      10,
      camera([90, -205, 114], [46, -29, 62], 29.5),
      camera([35, -215, 81], [46, -29, 59], 30),
    ],
    [
      'range',
      '04 · Machined controls',
      10,
      13,
      camera([-125, -121, 237], [-37, -3, 119], 32),
      camera([-58, -135, 246], [-39, -3, 120], 31),
    ],
    [
      'textile',
      '05 · Woven handgrip',
      13,
      16.5,
      camera([91, -142, 205], [26, 20, 137], 26),
      camera([134, -115, 181], [53, 20, 136], 25),
    ],
    ['return', '06 · Back to the bench', 16.5, 20, camera([-116, -458, 206], [-3, -11, 72], 28), hero],
  ]
  for (const [id, name, start, end, from, to] of shots) {
    commands.push(
      { op: 'shot', shot: { id, name, start, end, from, to, transition: 'smooth' } },
      { op: 'bookmark', bookmark: { id, name, camera: from } },
    )
  }
  commands.push({
    op: 'bookmark',
    bookmark: { id: 'service', name: '07 · Service side', camera: camera([147, 409, 187], [0, 9, 73], 28.5) },
  })
  for (const [id, name, ids] of [
    ['enamel', 'Die casting and seal', ['casting', 'joint', 'carapace']],
    ['coating', 'Optics and calibrated focus', ['optics']],
    ['reading', 'Meter and indicator lamps', ['meter']],
    ['weave', 'Harness and steelwork', ['sling']],
    ['feed', 'Selector and shutter', ['deck']],
  ] as [string, string, string[]][])
    commands.push({ op: 'selectionSet', set: { id, name, ids } })
  commands.push(
    {
      op: 'sound',
      ids: ['barrel'],
      patch: {
        preset: 'steel',
        gain: -1,
        note: 697,
        hardness: 0.87,
        decay: 0.045,
        bindings: [
          { kind: 'tick', property: 'rotation', driveId: 'focus', axis: 'z', interval: 5 },
          {
            kind: 'friction',
            material: 'slidingMetal',
            driveId: 'focus',
            property: 'rotation',
            axis: 'z',
            reference: 37,
            gain: -8,
            pressure: 0.57,
          },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['selector'],
      patch: {
        preset: 'brass',
        gain: -2,
        note: 930,
        decay: 0.073,
        bindings: [{ kind: 'tick', property: 'rotation', axis: 'z', interval: 15 }],
      },
    },
    {
      op: 'sound',
      ids: ['trigger'],
      patch: {
        preset: 'castIron',
        gain: 3,
        note: 512,
        decay: 0.049,
        bindings: [{ kind: 'cross', property: 'position', axis: 'z', phase: 3.6 }],
      },
    },
    {
      op: 'sound',
      ids: ['needle'],
      patch: {
        preset: 'brass',
        note: 460,
        gain: -3,
        decay: 0.042,
        bindings: [
          {
            kind: 'friction',
            material: 'nylon',
            property: 'rotation',
            axis: 'z',
            reference: 78,
            pressure: 0.42,
            gain: -3,
          },
          { kind: 'turn', axis: 'z', property: 'rotation', gain: -12 },
        ],
      },
    },
    { op: 'mix', patch: { room: 0.14, spatial: 0.55, gain: 11 } },
  )
  return batches
}

// The same two-tenths spacing and cut-through counters appear on the
// serial tag, engraved lens ring and dial. Use outlines at every zoom.
const counter = (x: number, y: number, w: number, h: number, c = 0.45): Point[] => [
  [x, y + c],
  [x + c, y],
  [x + w - c, y],
  [x + w, y + c],
  [x + w, y + h - c],
  [x + w - c, y + h],
  [x + c, y + h],
  [x, y + h - c],
]
const typeface: Record<string, Point[][]> = {
  '0': [counter(0, 0, 6.4, 10, 1.45), counter(1.55, 1.4, 3.3, 7.2, 0.72)],
  '1': [
    [
      [1, 0],
      [5.9, 0],
      [5.9, 1.4],
      [4.3, 1.4],
      [4.3, 10],
      [3, 10],
      [0.6, 8.4],
      [0.6, 6.7],
      [2.65, 8],
      [2.65, 1.4],
      [1, 1.4],
    ],
  ],
  '2': [
    [
      [0, 0],
      [6.4, 0],
      [6.4, 1.45],
      [1.6, 1.45],
      [1.6, 2.1],
      [6.4, 6.3],
      [6.4, 8.55],
      [4.95, 10],
      [1.45, 10],
      [0, 8.55],
      [0, 7.3],
      [1.55, 7.3],
      [1.55, 8],
      [2.1, 8.55],
      [4.3, 8.55],
      [4.85, 8],
      [4.85, 6.95],
      [0, 2.7],
    ],
  ],
  '4': [
    [
      [0, 2.25],
      [3.9, 2.25],
      [3.9, 0],
      [5.45, 0],
      [5.45, 2.25],
      [6.7, 2.25],
      [6.7, 3.7],
      [5.45, 3.7],
      [5.45, 6.9],
      [3.9, 6.9],
      [3.9, 3.7],
      [1.72, 3.7],
      [4.18, 10],
      [2.48, 10],
      [0, 3.7],
    ],
  ],
  '6': [
    [
      [0, 1.45],
      [1.45, 0],
      [4.95, 0],
      [6.4, 1.45],
      [6.4, 4.35],
      [5, 5.75],
      [2.25, 5.75],
      [1.55, 5.05],
      [1.55, 7.9],
      [2.2, 8.55],
      [5.8, 8.55],
      [5.8, 10],
      [1.45, 10],
      [0, 8.55],
    ],
    counter(1.55, 1.4, 3.3, 2.95, 0.58),
  ],
  '8': [
    [
      [0, 1.45],
      [1.45, 0],
      [4.95, 0],
      [6.4, 1.45],
      [6.4, 4.1],
      [5.3, 5.2],
      [6.24, 6.14],
      [6.24, 8.65],
      [4.89, 10],
      [1.51, 10],
      [0.16, 8.65],
      [0.16, 6.14],
      [1.1, 5.2],
      [0, 4.1],
    ],
    counter(1.55, 1.4, 3.3, 3.08, 0.56),
    counter(1.68, 5.9, 3.04, 2.7, 0.53),
  ],
  P: [
    [
      [0, 0],
      [1.6, 0],
      [1.6, 3.8],
      [5.05, 3.8],
      [6.5, 5.25],
      [6.5, 8.55],
      [5.05, 10],
      [0, 10],
    ],
    [
      [1.6, 5.3],
      [4.3, 5.3],
      [4.9, 5.9],
      [4.9, 7.9],
      [4.3, 8.5],
      [1.6, 8.5],
    ],
  ],
  X: [
    [
      [0, 0],
      [1.82, 0],
      [3.2, 3.44],
      [4.58, 0],
      [6.4, 0],
      [4.07, 5.2],
      [6.3, 10],
      [4.48, 10],
      [3.2, 6.75],
      [1.92, 10],
      [0.1, 10],
      [2.33, 5.2],
    ],
  ],
  M: [
    [
      [0, 0],
      [1.55, 0],
      [1.55, 6.55],
      [2.95, 3],
      [3.65, 3],
      [5.05, 6.55],
      [5.05, 0],
      [6.6, 0],
      [6.6, 10],
      [4.8, 10],
      [3.3, 5.95],
      [1.8, 10],
      [0, 10],
    ],
  ],
  C: [
    [
      [0, 1.45],
      [1.45, 0],
      [4.95, 0],
      [6.4, 1.45],
      [6.4, 2.85],
      [4.85, 2.85],
      [4.85, 2.1],
      [4.2, 1.45],
      [2.2, 1.45],
      [1.55, 2.1],
      [1.55, 7.9],
      [2.2, 8.55],
      [4.2, 8.55],
      [4.85, 7.9],
      [4.85, 7.15],
      [6.4, 7.15],
      [6.4, 8.55],
      [4.95, 10],
      [1.45, 10],
      [0, 8.55],
    ],
  ],
  '-': [
    [
      [0.25, 4.35],
      [6.15, 4.35],
      [6.15, 5.75],
      [0.25, 5.75],
    ],
  ],
  '°': [counter(0.8, 5.2, 4.8, 4.8, 1.05), counter(2, 6.4, 2.4, 2.4, 0.48)],
  '×': [
    [
      [0, 2.8],
      [1, 1.8],
      [3.2, 4],
      [5.4, 1.8],
      [6.4, 2.8],
      [4.2, 5],
      [6.4, 7.2],
      [5.4, 8.2],
      [3.2, 6],
      [1, 8.2],
      [0, 7.2],
      [2.2, 5],
    ],
  ],
}
function lettering(
  prefix: string,
  label: string,
  height: number,
  [x, y, z]: Vec3,
  material: Finish,
): string[] {
  return [...label].flatMap((character, i) => {
    if (character === ' ') return []
    const [outline, ...holes] = typeface[character]
    const place = (path: Point[]): Point[] =>
      path.map(([u, v]) => [
        x + height * ((i - (label.length - 1) / 2) * 0.84 + (u - 3.2) / 10),
        y + (height * (v - 5)) / 10,
      ])
    const cuts = holes.length ? '[' + holes.map((h) => coords(place(h))).join(',') + ']' : ''
    return region(prefix + '_' + i, plate(place(outline), z, round(z + 0.105), cuts), material)
  })
}

// Raised lettering follows a common milling grid. Every counter is cut
// through the face so the enamel backing remains visible at grazing angles.
function wordmark() {
  const glyphs: Point[][][] = [
    [
      [
        [0, 0],
        [2, 0],
        [2, 4.1],
        [5.3, 4.1],
        [5.3, 6],
        [2, 6],
        [2, 8],
        [6, 8],
        [6, 10],
        [0, 10],
      ],
    ],
    [
      [
        [0, 1.5],
        [1.5, 0],
        [5.2, 0],
        [6.7, 1.5],
        [6.7, 8.5],
        [5.2, 10],
        [1.5, 10],
        [0, 8.5],
      ],
      [
        [2, 2.6],
        [2.5, 2],
        [4.2, 2],
        [4.7, 2.6],
        [4.7, 7.4],
        [4.2, 8],
        [2.5, 8],
        [2, 7.4],
      ],
    ],
    [
      [
        [0, 1.5],
        [1.5, 0],
        [5.1, 0],
        [6.6, 1.5],
        [6.6, 10],
        [4.6, 10],
        [4.6, 2.6],
        [4, 2],
        [2.6, 2],
        [2, 2.6],
        [2, 10],
        [0, 10],
      ],
    ],
    [
      [
        [0, 0],
        [1.9, 0],
        [1.9, 5.6],
        [4.9, 0],
        [6.8, 0],
        [6.8, 10],
        [4.9, 10],
        [4.9, 4.4],
        [1.9, 10],
        [0, 10],
      ],
    ],
    [
      [
        [0, 0],
        [4.5, 0],
        [6.7, 2.2],
        [6.7, 7.8],
        [4.5, 10],
        [0, 10],
      ],
      [
        [2, 2],
        [3.75, 2],
        [4.7, 2.95],
        [4.7, 7.05],
        [3.75, 8],
        [2, 8],
      ],
    ],
    [
      [
        [0, 0],
        [2, 0],
        [2, 3.8],
        [3.1, 3.8],
        [5.1, 0],
        [7.3, 0],
        [5.1, 4.2],
        [6.5, 5.5],
        [6.5, 8.6],
        [5.1, 10],
        [0, 10],
      ],
      [
        [2, 5.8],
        [4.1, 5.8],
        [4.6, 6.3],
        [4.6, 7.6],
        [4.2, 8],
        [2, 8],
      ],
    ],
    [
      [
        [2.5, 0],
        [4.55, 0],
        [4.55, 4],
        [7.2, 10],
        [5, 10],
        [3.52, 6.4],
        [2, 10],
        [-0.1, 10],
        [2.5, 4],
      ],
    ],
  ]
  return glyphs.map(([shape, hole], i) => {
    const place = (path: Point[]): Point[] =>
      path.map(([x, y]) => [(i * 8.15 + x - 28) * 0.815, (y - 5) * 0.705])
    return region(
      'FOUNDRY'[i],
      plate(place(shape), 0, 0.46, hole ? '[' + coords(place(hole)) + ']' : ''),
      'bone',
    )
  })
}
