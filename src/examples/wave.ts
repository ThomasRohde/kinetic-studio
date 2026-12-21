import type { Command, Material, NodeInput, Vec3 } from '../core'
import type { Geometry } from '../geometry/schema'

type Point = [number, number]

// Sample a closed sequence of cubic spans. The last point of every span
// supplies the first point of the next. Keep the polygon editable in Sculta.
function curve(start: Point, spans: [Point, Point, Point][], resolution = 8): Point[] {
  const points: Point[] = []
  let p = start
  for (const [a, b, c] of spans) {
    for (let i = 0; i < resolution; i++) {
      const t = i / resolution,
        u = 1 - t
      const axis = (j: 0 | 1) => u ** 3 * p[j] + 3 * u * u * t * a[j] + 3 * u * t * t * b[j] + t ** 3 * c[j]
      points.push([axis(0), axis(1)])
    }
    p = c
  }
  return points
}

function circle(r: number, x = 0, y = 0, steps = 32): Point[] {
  return Array.from({ length: steps }, (_, i) => [
    x + r * Math.cos((i * 2 * Math.PI) / steps),
    y + r * Math.sin((i * 2 * Math.PI) / steps),
  ])
}

function invert(points: Point[]): Point[] {
  return points.map(([x, y]) => [-x, -y])
}
function loop(points: Point[]) {
  return (
    '[' +
    points.map(([x, y]) => '(' + Number(x.toFixed(4)) + ',' + Number(y.toFixed(4)) + ')').join(',') +
    ']'
  )
}
function source(body: string): Geometry {
  return { kind: 'source', source: 'smooth(34)\nsolid = ' + body }
}
function axle(body: string) {
  return source(body + ' | rot(0,90,0)')
}
function lathe(profile: Point[], segments = 48) {
  return axle('revolve(' + loop(profile) + ',segs=' + segments + ')')
}
function face(outline: Point[], holes: Point[][], thickness: number, bevel: number): Geometry {
  const path =
    'extrude2d(' +
    loop(outline) +
    ', z0=' +
    -thickness / 2 +
    ', z1=' +
    thickness / 2 +
    ',\n    holes=[' +
    holes.map(loop).join(',\n           ') +
    '])'
  return source(path + '\n  | bevel(top_rim,' + bevel + ',segs=2) | rot(0,90,0)')
}

// A 180°-symmetric rotor balances each wing with its opposite. All negative
// space, including the two rivet holes, is part of the cut profile.
function vane() {
  const wing = curve(
    [0, 10],
    [
      [
        [14, 10],
        [25, 4],
        [41, 9],
      ],
      [
        [49, 11.5],
        [53, 3],
        [46, -0.5],
      ],
      [
        [35, -6],
        [13, -10],
        [0, -10],
      ],
    ],
    12,
  )
  const slot = curve(
    [11, 0],
    [
      [
        [11, 5.4],
        [24, 3],
        [33, 4.2],
      ],
      [
        [37, 4.7],
        [38, 0.3],
        [34, -0.9],
      ],
      [
        [26, -3],
        [11, -6],
        [11, 0],
      ],
    ],
  )
  return face(
    [...wing, ...invert(wing)],
    [circle(6.12), slot, invert(slot), circle(2.1, 43, 4, 20), circle(2.1, -43, -4, 20)],
    3.24,
    0.38,
  )
}

function stand() {
  const profile = curve(
    [-14, 0],
    [
      [
        [-14, 11],
        [-1, 13],
        [15, 17],
      ],
      [
        [32, 21],
        [48, 28],
        [52, 36],
      ],
      [
        [53, 38],
        [58, 38],
        [58, 34],
      ],
      [
        [58, 15],
        [58, -15],
        [58, -34],
      ],
      [
        [58, -38],
        [53, -38],
        [52, -36],
      ],
      [
        [48, -28],
        [32, -21],
        [15, -17],
      ],
      [
        [-1, -13],
        [-14, -11],
        [-14, 0],
      ],
    ],
  )
  const window = curve(
    [16, 0],
    [
      [
        [16, 8],
        [39, 13],
        [44, 18],
      ],
      [
        [48, 22],
        [51, 19],
        [51, 15],
      ],
      [
        [51, 4],
        [51, -4],
        [51, -15],
      ],
      [
        [51, -19],
        [48, -22],
        [44, -18],
      ],
      [
        [39, -13],
        [16, -8],
        [16, 0],
      ],
    ],
  )
  const border = (s: number): Point[] => window.map(([x, y]) => [34 + (x - 34) * s, y * s])
  return {
    body: face(profile, [circle(9.06), window], 9.6, 0.56),
    trim: face(border(1.165), [border(1.085)], 0.46, 0.11),
  }
}

function grip() {
  const outer = circle(1, 0, 0, 144).map(([x, y], i): Point => {
    const r = i % 4 < 2 ? 9.24 : 8.71
    return [x * r, y * r]
  })
  return face(outer, [circle(8.33, 0, 0, 48)], 2.9, 0.12)
}

function enamel(t: number): Material {
  const palette = [
    '#42eed1',
    '#00b9bd',
    '#007ace',
    '#3441bf',
    '#7a50d3',
    '#bc53aa',
    '#ec5482',
    '#ff775c',
    '#ffc474',
  ]
  const q = (palette.length - 1) * t,
    i = Math.min(Math.floor(q), palette.length - 2)
  const channel = (j: number) => {
    const read = (k: number) => parseInt(palette[k].slice(j, j + 2), 16)
    return Math.round(read(i) + (q - i) * (read(i + 1) - read(i)))
      .toString(16)
      .padStart(2, '0')
  }
  return { color: '#' + channel(1) + channel(3) + channel(5), roughness: 0.27, metalness: 0.48 }
}

export function wave() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  const batch = (label: string) => {
    commands = []
    batches.push({ label, commands })
  }
  const metal = (color: string, roughness = 0.25, metalness = 0.88): Material => ({
    color,
    roughness,
    metalness,
  })
  const gold = metal('#efb775'),
    steel = metal('#becedb'),
    ink = metal('#384960', 0.31, 0.78),
    black = metal('#101925', 0.34, 0.66)
  const add = (node: NodeInput) => commands.push({ op: 'create', node })
  const part = (
    id: string,
    name: string,
    parentId: string | null,
    position: Vec3,
    material: Material,
    geometry: Geometry | string,
  ) =>
    add({
      id,
      name,
      parentId,
      position,
      material: material ?? null,
      ...(typeof geometry === 'string' ? { sourceId: geometry } : { geometry }),
    })
  const spread = (targetId: string, x: number, z = 0) =>
    commands.push({
      op: 'motion',
      motion: { kind: 'explode', targetId, id: targetId + '-spread', offset: [x, 0, z] },
    })
  const count = 45,
    pitch = 4.25

  batch('Mill an openwork bridge and twin rails')
  commands.push(
    { op: 'rename', name: 'Tidal · Wave machine' },
    { op: 'camera', patch: { position: [183, -272, 161], target: [7, 0, 43], fov: 36 } },
    { op: 'lighting', patch: { intensity: 1.04, background: '#232b39', azimuth: 50, shadows: true } },
  )
  add({ id: 'cradle', name: 'Openwork cradle' })
  const support = stand()
  for (const s of [-1, 1]) {
    const id = s === -1 ? 'west' : 'east'
    add({
      id,
      name: s === -1 ? 'Port bearing' : 'Starboard bearing',
      parentId: 'cradle',
      position: [102 * s, 0, 64],
      rotation: [0, 0, s === 1 ? 0 : 180],
    })
    part(id + '-stand', 'Pierced trestle', id, [0, 0, 0], ink, support.body)
    part(id + '-trim', 'Gilt reveal', id, [5.03, 0, 0], gold, support.trim)
    part(
      id + '-foot',
      'Satin shoe',
      id,
      [0, 0, -59.6],
      steel,
      source('box(15,77,3.2) | bevel(all,1.3,segs=3)'),
    )
    part(
      id + '-heel',
      'Isolation pads',
      id,
      [0, 0, -62.6],
      black,
      source('box(13,16,2.8) | bevel(all,.9) | pattern_radial(2,r=29) | rot(0,0,90)'),
    )
    part(
      id + '-bush',
      'Flanged bronze bushing',
      id,
      [0, 0, 0],
      gold,
      lathe([
        [4.5, -6.4375],
        [10.6, -6.4375],
        [10.8, -6.2375],
        [10.8, -4.8],
        [8.95, -4.8],
        [8.95, 5.15],
        [8.75, 5.35],
        [4.5, 5.35],
        [4.5, -6.4375],
      ]),
    )
    part(
      id + '-dial',
      'Index scale',
      id,
      [5.34, 0, 0],
      steel,
      axle('pipe(13,9.12,1.08,segs=64) | bevel(all,.21)'),
    )
    part(
      id + '-tick',
      'Twenty-four ticks',
      id,
      [5.96, 0, 0],
      black,
      axle('box(2,.52,.16) | pattern_radial(24,r=11)'),
    )
    part(
      id + '-pin',
      'Socket studs',
      id,
      [5.38, 0, -52],
      steel,
      axle(
        'cyl(2.16,1.16,segs=32) | bevel(all,.16) | cut(cyl(1.23,1.4,segs=6)) | pattern_radial(2,r=25) | rot(0,0,90)',
      ),
    )
    spread(id, 45 * s)
  }
  part(
    'rails',
    'Twin graphite rails',
    'cradle',
    [0, 0, 9.9],
    ink,
    source('box(194.36,8,7.8) | bevel(all,1.24,segs=3) | move(0,-29,0) | pattern_linear(2,step=(0,58,0))'),
  )
  part(
    'piping',
    'Brass pinstripe',
    'cradle',
    [0, 0, 13.97],
    gold,
    source('box(193.8,.85,.34) | bevel(all,.1) | move(0,-29,0) | pattern_linear(2,step=(0,58,0))'),
  )
  spread('cradle', 0, -32)

  batch('Turn the shaft and key the phase indicator')
  part('drive', 'Polished drive spindle', null, [0, 0, 64], steel, axle('cyl(4.4,223.9,segs=48)'))
  // A 0.125 mm thrust washer separates each pair of collars. They share
  // the shaft's 48 facets for a flush fit and rotate with the drive.
  add({ id: 'washers', name: 'Thrust washers', parentId: 'drive' })
  for (let i = 1; i < count; i++) {
    part(
      'shim-' + i,
      'Shim ' + i,
      'washers',
      [(i - count / 2) * pitch, 0, 0],
      gold,
      i === 1 ? axle('pipe(5.85,4.4,.125,segs=48)') : 'shim-1',
    )
  }
  for (const s of [-1, 1]) {
    const id = s < 0 ? 'tail' : 'head'
    part(
      id,
      'Knurled dial',
      'drive',
      [109.65 * s, 0, 0],
      ink,
      lathe([
        [4.47, -2.3],
        [8.4, -2.3],
        [8.74, -1.96],
        [8.74, -1.45],
        [8.24, -1.45],
        [8.24, 1.45],
        [8.74, 1.45],
        [8.74, 1.96],
        [8.4, 2.3],
        [4.47, 2.3],
        [4.47, -2.3],
      ]),
    )
    part(id + '-teeth', 'Reeded grip', id, [0, 0, 0], steel, grip())
    part(id + '-cap', 'Crown', id, [2.82 * s, 0, 0], gold, axle('cyl(6.15,1.04,segs=64) | bevel(all,.27)'))
    part(id + '-hand', 'Timing hand', id, [3.57 * s, 0, 4], black, source('box(.46,1.25,8) | bevel(all,.2)'))
    spread(id, 68 * s)
  }
  commands.push({
    op: 'motion',
    motion: {
      id: 'phase',
      kind: 'keys',
      targetId: 'drive',
      property: 'rotation',
      axis: 'x',
      keys: [
        { time: 0, value: 0 },
        { time: 4, value: 180 },
        { time: 8, value: 360 },
      ],
    },
  })

  batch('Balance forty-five linked vanes')
  add({ id: 'ribbon', name: 'Travelling wave', position: [0, 0, 64] })
  const master = vane()
  const pin = axle(
    'revolve([(2.3,-1.96),(2.55,-1.75),(2.55,-1.62),(2,-1.62),(2,1.62),(2.55,1.62),(2.55,1.75),(2.3,1.96)],segs=24) | move(43,4,0) | pattern_radial(2,r=0)',
  )
  const collar = lathe(
    [
      [4.5, -2.0625],
      [7, -2.0625],
      [7.2, -1.88],
      [7.2, -1.62],
      [6, -1.62],
      [6, 1.62],
      [7.2, 1.62],
      [7.2, 1.88],
      [7, 2.0625],
      [4.5, 2.0625],
      [4.5, -2.0625],
    ],
    36,
  )
  for (let i = 0; i < count; i++) {
    const n = String(i + 1).padStart(2, '0'),
      id = 'vane-' + n,
      t = i / (count - 1),
      x = (i - (count - 1) / 2) * pitch
    part(id, 'Vane ' + n, 'ribbon', [x, 0, 0], enamel(t), i ? 'vane-01' : master)
    part('collar-' + n, 'Pivot ' + n, id, [0, 0, 0], steel, i ? 'collar-01' : collar)
    part('rivet-' + n, 'Balance pins ' + n, id, [0, 0, 0], gold, i ? 'rivet-01' : pin)
    commands.push({
      op: 'motion',
      motion: {
        id: 'wave-' + n,
        kind: 'oscillate',
        targetId: id,
        axis: 'x',
        amplitude: 72,
        frequency: 0.125,
        phase: -570 * t + 138,
      },
    })
    spread(id, x * 0.38, 10)
  }
  commands.push({ op: 'timeline', patch: { duration: 8, loop: true, fps: 30 } })
  // Each reed rings once as the moving wave passes through its centre.
  const phrase = ['D5', 'A5', 'F#5', 'B4', 'A4', 'E5', 'F#5', 'D5']
  for (const [i, n] of [13, 17, 20, 24, 27, 31, 34, 38].entries())
    commands.push({
      op: 'sound',
      ids: ['vane-' + n],
      patch: {
        preset: 'glass',
        gain: -10,
        note: phrase[i],
        decay: 1.88,
        hardness: 0.42,
        brightness: 0.46,
        bindings: [{ kind: 'cross', property: 'rotation', axis: 'x', direction: 'up' }],
      },
    })
  commands.push({ op: 'mix', patch: { room: 0.48, spatial: 1 } })
  return batches
}
