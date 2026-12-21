import type { Command, NodeInput, Material, PhysicsBodyInput, Vec3 } from '../core/schema'
import type { Geometry } from '../geometry/schema'

// Aria • Blue hour. One cylinder revolution in 24 s. The pattern is an
// engraving plan for the pins and their lifters. No event or note track
// is attached to a marble. Only a falling ball can excite a tongue.
export const pitches = [
  'D3',
  'G3',
  'A3',
  'B3',
  'D4',
  'E4',
  'F#4',
  'G4',
  'A4',
  'B4',
  'C#5',
  'D5',
  'E5',
  'F#5',
  'A5',
] as const
const palette = [
  '#123383',
  '#114caa',
  '#117dba',
  '#16a6b0',
  '#08a184',
  '#298868',
  '#74a14b',
  '#e2bf31',
  '#ed9024',
  '#db4728',
  '#a8143c',
  '#dc3461',
  '#95378c',
  '#6a4dcc',
  '#2738aa',
]
type Pitch = (typeof pitches)[number]
type Station = [beat: number, pitch: Pitch, drop?: number]
// A question in D, an answer on the dominant, then the melody passes to
// the higher octave over a descending bass. Six eighths per bar.
const rows: Station[][] = [
  [
    [0, 'D3', 27],
    [0, 'A4', 23],
    [1, 'D4', 13],
    [2, 'F#4', 15],
    [3, 'D5', 28],
    [4, 'E5', 19],
    [5, 'F#5', 24],
  ],
  [
    [0, 'G3', 24],
    [0, 'E5', 19],
    [1, 'D4', 14],
    [2, 'G4', 16],
    [3, 'B4', 24],
    [4.5, 'A4', 18],
    [5, 'G4', 14],
  ],
  [
    [0, 'B3', 25],
    [0, 'F#4', 23],
    [1, 'D4', 14],
    [2, 'F#4', 16],
    [3, 'A4', 25],
    [4, 'B4', 19],
    [5, 'D5', 24],
  ],
  [
    [0, 'A3', 24],
    [0, 'C#5', 26],
    [1, 'E4', 14],
    [2, 'A4', 17],
    [3, 'E5', 23],
    [4, 'C#5', 16],
    [5.5, 'A4', 14],
  ],
  [
    [0, 'D3', 28],
    [0, 'D5', 28],
    [1, 'D4', 13],
    [2, 'F#4', 14],
    [3, 'F#5', 23],
    [4, 'E5', 18],
    [5, 'D5', 16],
  ],
  [
    [0, 'G3', 25],
    [0, 'B4', 25],
    [1, 'D4', 12],
    [2, 'G4', 15],
    [3, 'D5', 19],
    [3.5, 'E5', 16],
    [4, 'F#5', 22],
    [5, 'A5', 24],
  ],
  [
    [0, 'A3', 26],
    [0, 'E5', 24],
    [1, 'E4', 14],
    [2, 'A4', 13],
    [3, 'B4', 20],
    [4, 'C#5', 18],
    [5, 'E5', 19],
  ],
  [
    [0, 'D3', 28],
    [0, 'F#4', 16],
    [0, 'D5', 27],
    [2, 'A4', 14],
    [3, 'D4', 19],
    [4, 'E4', 14],
    [5, 'F#4', 19],
  ],
  [
    [0, 'G3', 23],
    [0, 'B4', 20],
    [1, 'G4', 18],
    [2, 'D5', 21],
    [3, 'A5', 28],
    [4.5, 'F#5', 19],
    [5, 'E5', 17],
  ],
  [
    [0, 'B3', 21],
    [0, 'D5', 24],
    [1, 'F#4', 13],
    [2, 'A4', 16],
    [3, 'B4', 23],
    [4, 'A4', 17],
    [5, 'F#4', 12],
  ],
  [
    [0, 'G3', 22],
    [0, 'D5', 22],
    [1, 'G4', 13],
    [2, 'B4', 16],
    [3, 'A3', 24],
    [3, 'C#5', 23],
    [4, 'E5', 18],
    [5, 'A4', 16],
  ],
  [
    [0, 'D3', 25],
    [0.1, 'D4', 18],
    [0.21, 'F#4', 19],
    [0.32, 'A4', 14],
    [0.5, 'D5', 23],
    [1.5, 'A5', 14],
    [2.5, 'D5', 11],
  ],
]
export const pins = rows.flatMap((row, bar) =>
  row.map(([beat, pitch, drop = 20]) => ({
    pitch,
    drop,
    time: Math.round((0.72 + (6 * bar + beat) * 0.3) * 120) / 120,
  })),
)
const home: Vec3 = [0, 0, 0],
  across: Vec3 = [0, 90, 0]
const width = 26.5,
  ballY = -40,
  surface = 51,
  baseZ = surface - 4
const xOf = (i: number) => (i - 7) * width
const clean = (n: number) => +n.toFixed(6)
const color = (color: string, roughness = 0.24, metalness = 0.88): Material => ({
  color,
  roughness,
  metalness,
})
const brass = color('#e6ab55'),
  gold = color('#f3c66e', 0.19, 0.95),
  steel = color('#c7d7e3', 0.19, 0.95)
const ink = color('#17222c', 0.34, 0.62),
  black = color('#151619', 0.58, 0.15),
  teal = { ...color('#074147', 0.36, 0.51), clearcoat: 0.48 }
const ivory = color('#f6e5c4', 0.29, 0.17),
  wood = color('#602c19', 0.38, 0.03)
const box = (width: number, depth: number, height: number, round = 0): Geometry => ({
  kind: 'box',
  width,
  depth,
  height,
  ...(round ? { operations: [{ kind: 'bevel', width: round, edges: 'all', segments: 3 }] } : {}),
})
const disc = (radius: number, height: number, segments = 40): Geometry => ({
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
const solid = (source: string): Geometry => ({ kind: 'source', source })
const serial = (i: number) => String(i + 1).padStart(2, '0')
const keyName = (p: string) => p.toLowerCase().replace('#', 's')
export const barId = (p: string) => 'bar-' + keyName(p)
export const marbleId = (p: string) => 'drop-' + keyName(p)
export const forkId = (p: string) => 'fork-' + keyName(p)

function commandsForFork(batches: { commands: Command[] }[], id: string) {
  for (const b of batches)
    for (const c of b.commands)
      if (c.op === 'motion' && c.motion.kind === 'keys' && c.motion.targetId === id)
        return c.motion.keys.map((k) => {
          if (typeof k.value !== 'number') throw Error('Cradle motion needs a scalar lift.')
          return { ...k, value: k.value }
        })
  throw Error('Missing cradle motion.')
}
export function aria() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  const batch = (label: string) => {
    commands = []
    batches.push({ label, commands })
  }
  const create = (node: NodeInput) => commands.push({ op: 'create', node })
  const body = (body: PhysicsBodyInput) => commands.push({ op: 'body', body })
  const group = (id: string, name: string, position: Vec3 = home, parentId?: string) =>
    create({ id, name, position, parentId })
  const part = (
    parentId: string,
    id: string,
    name: string,
    position: Vec3,
    material: Material,
    shape: Geometry | string,
    rotation: Vec3 = home,
  ) =>
    create({
      id,
      name,
      parentId,
      position,
      material: material ?? null,
      rotation,
      ...(typeof shape === 'string' ? { sourceId: shape } : { geometry: shape }),
    })
  batch('Set the 24-second cylinder and gravity')
  commands.push(
    { op: 'rename', name: 'Aria · Blue hour' },
    { op: 'timeline', patch: { duration: 24, fps: 30, loop: true } },
    { op: 'camera', patch: { position: [245, -672, 347], target: [0, -2, 52], fov: 31 } },
    { op: 'lighting', patch: { intensity: 0.93, azimuth: 64, background: '#121e29', shadows: true } },
    { op: 'physics', patch: { enabled: true, hz: 120, gravity: [0, 0, -9810] } },
  )
  group('case', '01 · Walnut cabinet')
  group('comb', '02 · Tuned tongues')
  group('guide', '03 · Ball guides')
  group('action', '04 · Lift forks')
  group('glass', '05 · Glass marbles')
  group('drum', '06 · Pin cylinder', [0, 59, 96])
  group('train', '07 · Winding train')
  part('case', 'deck', 'Walnut soundboard', [0, 5, 14], wood, box(479, 257, 24, 5))
  body({ targetId: 'deck', type: 'fixed', colliders: [{ kind: 'box', size: [479, 257, 24] }] })
  commands.push({
    op: 'motion',
    motion: { id: 'revolution', kind: 'spin', axis: 'x', targetId: 'drum', speed: -15 },
  })
  batch('Tune fifteen metal tongues')
  commands.push({
    op: 'acousticProfile',
    id: 'concert',
    patch: {
      preset: 'brass',
      hardness: 0.65,
      brightness: 0.54,
      harmonicity: 0.1,
      velocity: 0.8,
      strike: 0.34,
    },
  })
  for (const [i, p] of pitches.entries()) {
    const bar = barId(p),
      n = serial(i),
      x = xOf(i),
      length = 104 - i * 2.7
    part(
      'comb',
      bar,
      n + ' · ' + p + ' · Brass',
      [x, -9 - length / 2, surface - 3],
      i % 2 ? gold : brass,
      box(9.6, length, 6, 0.58),
    )
    body({
      targetId: bar,
      type: 'fixed',
      colliders: [{ kind: 'box', size: [9.6, length, 6] }],
      friction: 0.25,
      restitution: 0.045,
    })
    commands.push({
      op: 'sound',
      ids: [bar],
      patch: {
        profile: 'concert',
        note: p,
        threshold: 255,
        roll: 0,
        slip: 0,
        decay: clean(2.68 - i * 0.062),
        gain: i < 4 ? -2 : i < 8 ? -4.5 : i < 13 ? -2.2 : -3.6,
      },
    })
  }
  batch('Suspend glass drops and machine their forks')
  for (const [i, p] of pitches.entries()) {
    const x = xOf(i),
      n = serial(i),
      ball = marbleId(p),
      fork = forkId(p)
    const glass = { ...color(palette[i], 0.105, 0.18), clearcoat: 1, transmission: 0.22, ior: 1.52 }
    part(
      'glass',
      ball,
      n + ' · Glass drop · ' + p,
      [x, ballY, surface + 9],
      glass,
      i ? 'drop-d3' : { kind: 'sphere', radius: 9, segments: 40 },
    )
    body({
      targetId: ball,
      type: 'dynamic',
      colliders: [{ kind: 'sphere', radius: 9 }],
      mass: 0.0082,
      friction: 0.15,
      restitution: 0.11,
      linearDamping: 0.21,
      angularDamping: 0.2,
      ccd: true,
    })
    // A straight guide constrains only the axis of travel. There is no
    // motor or position animation on a ball and no collision with its base.
    commands.push({
      op: 'joint',
      joint: {
        id: 'plumb-' + n,
        kind: 'slider',
        a: 'deck',
        b: ball,
        anchorA: [x, ballY - 5, surface + 9 - 14],
        axis: [0, 0, 1],
        limits: [-8, 43],
      },
    })
    group(fork, n + ' · Spring cradle · ' + p, [x, ballY, baseZ], 'action')
    body({
      targetId: fork,
      type: 'kinematic',
      friction: 0.14,
      restitution: 0.01,
      colliders: [-1, 1].map((d) => ({ kind: 'box', size: [3, 44, 3], offset: [d * 6.9, 11, 0] })),
    })
    for (const d of [-1, 1])
      part(fork, 'tine-' + n + '-' + d, 'Chrome tine', [6.9 * d, 11, 0], steel, box(3, 44, 3, 0.44))
    part(fork, 'cap-' + n, 'Fork tail', [0, 34, 0], brass, box(17, 4.6, 4, 0.65))
    const keys: { time: number; value: number; interpolation: 'linear' | 'smooth' }[] = []
    const add = (time: number, value: number, smooth = false) =>
      keys.push({ time: clean(time), value: clean(value), interpolation: smooth ? 'smooth' : 'linear' })
    add(0, baseZ)
    for (const pin of pins.filter((v) => v.pitch === p)) {
      const release = pin.time - Math.sqrt((2 * pin.drop) / 9810)
      const height = surface + 0.3 + pin.drop
      add(release - 0.195, baseZ, true)
      add(release - 0.035, height)
      add(release, height)
      add(release + 0.0333, baseZ)
    }
    commands.push({
      op: 'motion',
      motion: { id: 'lift-' + n, targetId: fork, kind: 'keys', axis: 'z', property: 'position', keys },
    })
  }
  commands.push(
    { op: 'selectionSet', set: { id: 'tongues', name: 'Tuned bars · low to high', ids: pitches.map(barId) } },
    { op: 'selectionSet', set: { id: 'marbles', name: 'Glass drops', ids: pitches.map(marbleId) } },
    { op: 'selectionSet', set: { id: 'forks', name: 'Cradles', ids: pitches.map(forkId) } },
    { op: 'mix', patch: { gain: 0.4, room: 0.44, spatial: 0.95, seed: 1703 } },
  )

  const bronze = color('#a16836', 0.27, 0.91),
    enamel = { ...color('#122b32', 0.26, 0.34), clearcoat: 0.65 }
  const cut = (s: string) => solid('smooth(34)\nstock = ' + s)
  const stud = cut(
    'cyl(2.15,1.2,segs=24) | bevel(top_rim,0.28,segs=2) | cut(box(0.52,5,0.8) | move(0,0,0.52))',
  )
  batch('Inlay the stepped case and nameplate')
  part('case', 'plinth', 'Recessed foot rail', [0, 5, 1.7], ink, box(468, 247, 7, 3))
  part('case', 'foot-gold', 'Lower gold line', [0, 5, 4.35], gold, box(479.4, 257.4, 1.9, 0.45))
  part('case', 'waist', 'Cast gold band', [0, 5, 22], brass, box(480, 258, 1.3, 0.32))
  part('case', 'lip', 'Upper walnut ledge', [0, 5, 25], wood, box(475, 253, 5, 2))
  part('case', 'well', 'Recessed mechanism bed', [0, 5, 27.75], enamel, box(462, 242, 2.4, 0.9))
  part(
    'case',
    'well-gold',
    'Brass inlaid frame',
    [0, 5, 29],
    brass,
    cut('box(457,237,1) | bevel(vertical,5) | cut(box(454,234,3) | bevel(vertical,4))'),
  )
  for (const d of [-1, 1]) {
    for (const end of [-1, 1]) {
      const id = 'foot-' + d + '-' + end
      part(
        'case',
        id,
        'Turned support',
        [214 * d, 5 + 105 * end, -2.8],
        brass,
        cut('revolve([(0,-5),(11,-5),(13,-3),(13,1),(14,2),(14,3.8),(0,3.8)],segs=40)'),
      )
      part('case', id + '-sole', 'Ebony foot', [214 * d, 5 + 105 * end, -8.4], black, disc(11.9, 1.8))
      part('case', id + '-pin', 'Countersunk fastener', [222 * d, 5 + 112 * end, 29.4], steel, stud, [
        0,
        0,
        d * 31 + end * 17,
      ])
    }
  }
  part('case', 'cartouche', 'Maker’s plate', [0, -124.25, 13.4], brass, box(95, 2.7, 15.1, 1.06))
  part('case', 'badge', 'Midnight enamel', [0, -125.6, 13.4], enamel, box(92.6, 1.16, 12.9, 0.48))
  for (const d of [-1, 1]) {
    part('case', 'roundel' + d, 'Retaining screw', [42 * d, -126.44, 13.4], gold, stud, [90, 0, 0])
    part('case', 'dash' + d, 'Dash inlay', [30 * d, -126.29, 13.4], gold, box(12, 0.34, 0.58))
  }
  const glyphs: Record<string, number[][]> = {
    A: [
      [-3.4, -4.1, 0, 4.1],
      [0, 4.1, 3.4, -4.1],
      [-2, -1, 2, -1],
    ],
    R: [
      [-2.8, -4.1, -2.8, 4],
      [-2.8, 4, 1.5, 4],
      [1.5, 4, 3, 2.75],
      [3, 2.75, 3, 1],
      [3, 1, 1.5, -0.05],
      [1.5, -0.05, -2.8, -0.05],
      [0.45, -0.05, 3.15, -4.1],
    ],
    I: [
      [0, -4, 0, 4],
      [-1.2, -4, 1.2, -4],
      [-1.2, 4, 1.2, 4],
    ],
  }
  for (const [i, letter] of [...'ARIA'].entries())
    for (const [k, [x0, z0, x1, z1]] of glyphs[letter].entries())
      part(
        'case',
        'letter-' + i + '-' + k,
        'Gold inlay · ' + letter,
        [(i - 1.5) * 11 + (x0 + x1) / 2, -126.34, 13.4 + (z0 + z1) / 2],
        gold,
        box(Math.hypot(x1 - x0, z1 - z0) + 0.34, 0.4, 0.86),
        [0, (-Math.atan2(z1 - z0, x1 - x0) * 180) / Math.PI, 0],
      )
  batch('Turn the cylinder and cut its reading lanes')
  part('drum', 'cylinder', 'Midnight lacquer cylinder', home, teal, disc(54, 398, 128), across)
  part('drum', 'arbor', 'Through spindle', home, steel, disc(7, 463, 48), across)
  for (let i = 0; i < 16; i++) {
    const x = xOf(i) - width / 2
    part('drum', 'band-' + i, 'Lane divider', [x, 0, 0], brass, pipe(54.65, 53.35, 1.06, 96), across)
    for (const d of [-1, 1])
      part(
        'drum',
        'rule-' + i + '-' + d,
        'Hairline inlay',
        [x + 2.25 * d, 0, 0],
        bronze,
        pipe(54.12, 53.6, 0.47, 96),
        across,
      )
  }
  for (const d of [-1, 1]) {
    part('drum', 'flange-' + d, 'Bullion end band', [197 * d, 0, 0], gold, pipe(55.2, 49, 5.5, 96), across)
    part(
      'drum',
      'cheek-' + d,
      'Turned end plate',
      [200 * d, 0, 0],
      brass,
      cut(
        'cyl(53,3,segs=96) | bevel(top_rim,1) | cut(cyl(9,8,segs=36),at=[(35*cos(i*pi/5),35*sin(i*pi/5),0) for i in range(10)])',
      ),
      across,
    )
  }
  for (const [i, pin] of pins.entries()) {
    const theta = (pin.time - Math.sqrt((2 * pin.drop) / 9810) - 0.16) * 15,
      rad = (theta * Math.PI) / 180
    const x = xOf(pitches.indexOf(pin.pitch))
    const root = pins.some((v) => v !== pin && v.pitch === pin.pitch && Math.abs(v.time - pin.time) < 0.34)
    part(
      'drum',
      'pin-' + i,
      'Pin ' + (i + 1) + ' · ' + pin.pitch,
      [x, -55.65 * Math.cos(rad), -55.65 * Math.sin(rad)],
      gold,
      root
        ? cut('cyl(1.48,4.8,segs=16) | bevel(top_rim,0.56,segs=2)')
        : i
          ? 'pin-0'
          : cut(
              'revolve([(0,-2.4),(2.38,-2.4),(2.38,-1.23),(2.12,-1),(1.54,-1),(1.54,1.98),(1.24,2.38),(0,2.38)],segs=20)',
            ),
      [90 + theta, 0, 0],
    )
  }
  for (const d of [-1, 1]) {
    part('drum', 'clock-' + d, 'Index track', [190 * d, 0, 0], ink, pipe(54.32, 53.35, 5.25, 96), across)
    part(
      'drum',
      'clock-scale-' + d,
      'Engraved half-seconds',
      [190 * d, 0, 0],
      gold,
      cut('box(0.92,0.78,2.4) | move(54.14,0,0) | pattern_radial(48,r=0)'),
      across,
    )
    part(
      'drum',
      'clock-scale-beat-' + d,
      'Two-second indices',
      [191.77 * d, 0, 0],
      gold,
      cut('box(0.96,1.18,1.22) | move(54.14,0,0) | pattern_radial(12,r=0)'),
      across,
    )
  }
  batch('Fit the bearing standards and winding train')
  for (const d of [-1, 1]) {
    const x = d * 207
    part('train', 'pillow-' + d, 'Cast standard foot', [x, 59, 33.5], brass, box(15, 107, 9, 1.8))
    part(
      'train',
      'frame-' + d,
      'Arch standard',
      [x, 59, 66.5],
      ink,
      cut(
        'box(77,82,9) | bevel(vertical,15) | cut(cyl(18,15,segs=52) | move(-29.5,0,0)) | cut(box(36,55,14) | bevel(vertical,12) | move(9,0,0))',
      ),
      across,
    )
    part('train', 'bezel-' + d, 'Bronze bearing', [x, 59, 96], brass, pipe(21, 8.5, 11, 64), across)
    part('train', 'race-' + d, 'Steel race', [x, 59, 96], steel, pipe(15.7, 7.24, 13.4, 64), across)
    part('train', 'inlay-' + d, 'Bearing inlay', [x, 59, 96], black, pipe(10.3, 7.15, 14, 64), across)
    for (const j of [-1, 1])
      part('train', 'pedestal-' + d + '-' + j, 'Foot bolt', [x, 59 + 45 * j, 38.3], steel, stud, [
        0,
        0,
        22 * j * d,
      ])
  }
  const gear = (
    id: string,
    name: string,
    pos: Vec3,
    r: number,
    teeth: number,
    module: number,
    h: number,
    bore: number,
    finish: Material,
    windows = 0,
  ) => {
    group(id, name, pos, 'train')
    const source = 'gear(' + teeth + ',module=' + module + ',h=' + h + ',bore=' + bore + ')'
    const web = windows
      ? ' | cut(cyl(' +
        clean(r * 0.19) +
        ',' +
        (h + 4) +
        ',segs=24),at=[(' +
        clean(r * 0.61) +
        '*cos(i*pi/' +
        windows / 2 +
        '),' +
        clean(r * 0.61) +
        '*sin(i*pi/' +
        windows / 2 +
        '),0) for i in range(' +
        windows +
        ')])'
      : ''
    part(id, id + '-body', teeth + ' teeth', home, finish, cut(source + web), across)
    part(
      id,
      id + '-boss',
      'Turned hub',
      [h / 2, 0, 0],
      steel,
      pipe(Math.min(r * 0.32 + 2, bore + 4), bore, 2.8, 36),
      across,
    )
    if (id !== 'large') part(id, id + '-axle', 'Axle', home, bronze, disc(bore - 0.1, h + 6, 32), across)
    part(id, id + '-pin', 'Keeper', [id === 'large' ? 14 : h / 2 + 3.4, 0, 0], gold, stud, across)
  }
  gear('large', '40T · Cylinder wheel', [218, 59, 96], 42, 40, 2.1, 6, 7.14, brass, 8)
  gear('small', '12T · Winding pinion', [218, 4.4, 96], 12.6, 12, 2.1, 6, 3.25, steel)
  gear('spur', '32T · Intermediate wheel', [227, 4.4, 96], 26.4, 32, 1.65, 5, 3.25, brass, 6)
  gear('driver', '10T · Governor', [227, 4.4, 61.35], 8.25, 10, 1.65, 5, 2.5, steel)
  part('train', 'jack', 'Idler housing', [209, 4.4, 64], enamel, box(12, 21, 70, 3))
  part('train', 'jack-cap', 'Bearing plate', [209, 4.4, 99.5], brass, box(12.5, 21.5, 4, 1))
  part('train', 'windcase', 'Drive housing', [213, 4.4, 61.35], teal, disc(13, 21, 48), across)
  part('train', 'crank-seat', 'Spindle rose', [-219, 59, 96], gold, disc(17, 11, 64), across)
  part(
    'train',
    'knob',
    'Winding crown',
    [-230, 59, 96],
    brass,
    cut('gear(44,module=1.25,h=14,bore=5)'),
    across,
  )
  part('train', 'knob-cap', 'Crown bezel', [-238, 59, 96], enamel, disc(24, 4), across)
  part('train', 'knob-center', 'Polished boss', [-241, 59, 96], gold, disc(9, 3), across)
  commands.push(
    {
      op: 'motion',
      motion: { id: 'wheel-drive', kind: 'link', targetId: 'large', sourceId: 'drum', axis: 'x', ratio: 1 },
    },
    {
      op: 'motion',
      motion: {
        id: 'mesh',
        kind: 'gear',
        targetId: 'small',
        sourceId: 'large',
        axis: 'x',
        sourceTeeth: 40,
        teeth: 12,
        phase: 15,
      },
    },
    {
      op: 'motion',
      motion: { id: 'jack-shaft', kind: 'link', targetId: 'spur', sourceId: 'small', axis: 'x', ratio: 1 },
    },
    {
      op: 'motion',
      motion: {
        id: 'bevel',
        kind: 'gear',
        targetId: 'driver',
        sourceId: 'spur',
        axis: 'x',
        sourceTeeth: 32,
        teeth: 10,
        phase: 18,
      },
    },
    {
      op: 'motion',
      motion: { id: 'wind', kind: 'link', targetId: 'knob', sourceId: 'drum', axis: 'x', ratio: 1 },
    },
    {
      op: 'sound',
      ids: ['driver'],
      patch: {
        preset: 'steel',
        gain: -13,
        bindings: [
          { kind: 'motor', axis: 'x', reference: 160, note: 82 },
          { kind: 'gear', axis: 'x', teeth: 10, reference: 160 },
        ],
      },
    },
  )

  batch('Fit the ivory keyboard, drop guides and return springs')
  part('guide', 'rack', 'Escapement bridge', [0, -4, 91], brass, box(409, 9.5, 8, 1))
  part('guide', 'rack-inlay', 'Ivory rule', [0, -8.65, 91], ivory, box(407, 1.3, 4, 0.28))
  part('guide', 'anchor', 'Front row rail', [0, -40, 29.03], ink, box(407, 31, 0.32, 0.1))
  for (const d of [-1, 1]) {
    part('guide', 'post-' + d, 'Escapement pillar', [201 * d, -4, 58], gold, disc(3.55, 58))
    part('guide', 'foot-' + d, 'Pillar shoe', [201 * d, -4, 31], gold, disc(6, 5))
  }
  const springPoints = Array.from({ length: 89 }, (_, i) => {
    const a = (i / 88) * 16 * Math.PI
    return '(' + [clean(2.42 * Math.cos(a)), clean(2.42 * Math.sin(a)), clean((-41 * i) / 88)].join(',') + ')'
  })
  const spring = cut('tube([' + springPoints.join(',') + '],r=0.46)')
  for (const [i, p] of pitches.entries()) {
    const x = xOf(i),
      n = serial(i),
      length = 104 - i * 2.7
    const rear = -9 - length,
      end = rear + 6
    part(
      'comb',
      'key-' + n,
      'Ivory rest · ' + p,
      [x, rear / 2 - 9, 35.5],
      ivory,
      box(22.8, -rear + 1, 13, 1.12),
    )
    part(
      'comb',
      'key-trim-' + n,
      'Polished escutcheon',
      [x, rear - 9.4, 35.3],
      bronze,
      box(15, 0.68, 5.5, 0.28),
    )
    part('comb', 'key-line-' + n, 'Enamel inset', [x, rear - 9.75, 35.3], ink, box(13.4, 0.32, 4))
    part(
      'comb',
      'key-dash-' + n,
      'Stop index',
      [x, rear - 9.94, 35.3],
      gold,
      box(2.8 + (i % 5) * 1.6, 0.18, 0.88),
    )
    part('comb', 'pad-' + n, 'Felt damper', [x, rear / 2 - 4.5, 43.5], black, box(7.7, length - 3, 3, 0.62))
    part(
      'comb',
      'dot-' + n,
      'Pitch indicator',
      [x, rear - 4.2, 42.4],
      color(palette[i], 0.18, 0.24),
      disc(2.8, 1.1, 24),
    )
    part('comb', 'dot-rim-' + n, 'Cabochon setting', [x, rear - 4.2, 42.4], brass, pipe(3.6, 2.8, 1.36, 28))
    for (const [k, y] of [end, -15].entries()) {
      part('comb', 'head-' + n + '-' + k, 'Stringing screw', [x, y, 51.25], steel, stud, [
        0,
        0,
        (i * 57 + k * 19) % 180,
      ])
      part('comb', 'collar-' + n + '-' + k, 'Button recess', [x, y, 51], bronze, pipe(2.7, 2.06, 0.53, 24))
    }
    for (const d of [-1, 1]) {
      part(
        'guide',
        'rail-' + n + '-' + d,
        'Guide rod',
        [x + 9.58 * d, ballY + 3.7, 69.65],
        steel,
        disc(0.88, 54.8, 12),
      )
      part(
        'guide',
        'socket-' + n + '-' + d,
        'Rod socket',
        [x + 9.58 * d, ballY + 3.7, 43.25],
        brass,
        disc(1.46, 3.8, 20),
      )
    }
    part('guide', 'cage-' + n, 'Guide crown', [x, ballY, 97.6], gold, pipe(11.64, 9.82, 2.44, 40))
    part('guide', 'cage-edge-' + n, 'Blackened edge', [x, ballY, 98.8], ink, pipe(11.38, 10.43, 0.44, 40))
    part('guide', 'finger-' + n, 'Pin reader', [x, -1.9, 95.95], steel, box(3.7, 7.6, 2.7, 0.76))
    part(
      'guide',
      'indicator-' + n,
      'Jewel',
      [x, -9.6, 91],
      color(palette[i], 0.23, 0.37),
      disc(1.6, 0.68, 24),
      [90, 0, 0],
    )
    const ySpring = -6
    part('guide', 'spring-' + n, 'Return spring', [x, ySpring, 89.5], steel, i ? 'spring-01' : spring)
    const slider = commandsForFork(batches, forkId(p))
    commands.push({
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'compress-' + n,
        targetId: 'spring-' + n,
        axis: 'z',
        property: 'scale',
        keys: slider.map((k) => ({ ...k, value: clean((87.5 - k.value) / 41) })),
      },
    })
    commands.push({
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'read-' + n,
        targetId: 'finger-' + n,
        axis: 'z',
        property: 'position',
        keys: slider.map((k) => ({ ...k, value: clean(95.95 + (k.value - baseZ) * 0.096) })),
      },
    })
    commands.push({
      op: 'sound',
      ids: [forkId(p)],
      patch: {
        preset: 'felt',
        impact: 0.12,
        roll: 0,
        slip: 0,
        threshold: 26,
        decay: 0.074,
        bindings: [{ kind: 'turn', axis: 'z', direction: 'down', gain: -16 }],
      },
    })
  }
  return batches
}
