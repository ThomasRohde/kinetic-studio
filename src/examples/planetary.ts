import type { Command, Material, NodeInput, Vec3 } from '../core'
import type { Geometry } from '../geometry/schema'

// Also used verbatim by the native WebMCP blank-project acceptance journey.
// No renderer code or privileged scene mutations are needed for these recipes.
export function planetary() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  const batch = (label: string) => {
    commands = []
    batches.push({ label, commands })
  }
  const metal = (color: string, roughness = 0.28, metalness = 0.88): Material => ({
    color,
    roughness,
    metalness,
  })
  const brass = metal('#e5a545'),
    titanium = metal('#364555', 0.32, 0.81),
    steel = metal('#b2c2d0'),
    edge = metal('#e3ebf2', 0.18, 0.92)
  const black = metal('#101720', 0.38, 0.66),
    warm = metal('#ffcc73', 0.22),
    sea = metal('#29c4ae', 0.29, 0.56)
  const add = (node: NodeInput) => commands.push({ op: 'create', node })
  const source = (source: string): Geometry => ({ kind: 'source', source: 'smooth(34)\nsolid = ' + source })
  const solid = (
    id: string,
    name: string,
    parentId: string | null,
    material: Material,
    z: number,
    geometry: Geometry,
    extra: Partial<NodeInput> = {},
  ) => add({ id, name, parentId, material, position: [0, 0, z], geometry, ...extra })
  const pipe = (ro: number, ri: number, h: number, b = 0.15): Geometry => ({
    kind: 'pipe',
    outerRadius: ro,
    innerRadius: ri,
    height: h,
    segments: 128,
    operations: b ? [{ kind: 'bevel', width: b }] : [],
  })
  const lift = (targetId: string, z: number) =>
    commands.push({
      op: 'motion',
      motion: { kind: 'explode', targetId, id: targetId + '-lift', offset: [0, 0, z] },
    })

  batch('Machine the titanium housing')
  commands.push(
    { op: 'rename', name: 'Atlas · Planetary drive' },
    { op: 'camera', patch: { position: [151, -195, 241], target: [0, 0, -8], fov: 36 } },
    { op: 'lighting', patch: { intensity: 1.04, background: '#252f40', azimuth: 119, shadows: true } },
  )
  add({ id: 'shell', name: 'Titanium housing' })
  solid('body', 'Recessed shell', 'shell', titanium, -2, pipe(88, 78, 22, 0.95))
  solid(
    'knurl',
    'Milled grip',
    'shell',
    metal('#5a6776'),
    -2,
    source('box(1.05, 2.15, 11) | bevel(all, .36) | pattern_radial(96, r=88.3)'),
  )
  solid('lip', 'Chamfered rim', 'shell', edge, 9.45, pipe(87, 85.9, 0.9, 0.16))
  solid('stripe', 'Oil channel', 'shell', black, 9.12, pipe(80, 78.6, 0.24, 0.05))
  solid('flange', 'Brass shoulder', 'shell', brass, -9, pipe(88.3, 88, 1.3, 0.07))
  solid('plate', 'Backing plate', null, black, -15.5, pipe(86, 9.1, 5, 0.18))
  solid('recess', 'Bearing bed', 'plate', metal('#354356', 0.39), 3.75, pipe(77.8, 12, 2.5, 0.26))
  solid(
    'bed',
    'Graduated tracks',
    'plate',
    metal('#788899', 0.35),
    5.08,
    source(
      'pipe(62.6,62.24,.16,segs=128) | add(pipe(37.4,37.04,.16,segs=128)) | add(box(2.6,.38,.16) | pattern_radial(96,r=60.1)) | add(box(1.7,.32,.16) | pattern_radial(72,r=39.1))',
    ),
  )
  const bolt = 'cyl(2.12,1.44,segs=32) | bevel(all,.18) | cut(cyl(1.25,2,segs=6))'
  solid(
    'sockets',
    'Socket recesses',
    'shell',
    black,
    9.1,
    source('cyl(2.81,.20,segs=36) | pattern_radial(12,r=82.9)'),
  )
  solid('bolts', 'Twelve socket screws', 'shell', edge, 10.02, source(bolt + ' | pattern_radial(12,r=82.9)'))
  solid(
    'marks',
    'Engraved indices',
    'shell',
    brass,
    9.075,
    source('box(2.7,.49,.15) | pattern_radial(12,r=82.8) | rot(0,0,15)'),
  )
  lift('plate', -43)
  lift('shell', -23)

  batch('Cut the fixed ring and brass sun')
  solid(
    'ring',
    '72T · Internal ring',
    null,
    metal('#778897'),
    0,
    source(
      'cyl(77.91,10,segs=128) | bevel(all,.32)\n  | cut(gear(72,module=2,h=15) | rot(0,0,2.5) | scale(1.012,1.012,1))',
    ),
  )
  solid('ringLine', 'Retaining wire', 'ring', warm, 5.16, pipe(76.94, 76.18, 0.32, 0.068))
  lift('ring', -7)
  solid('sun', '24T · Sun gear', null, brass, 0, {
    kind: 'gear',
    teeth: 24,
    module: 2,
    bore: 8.7,
    height: 9,
    operations: [{ kind: 'bevel', edges: 'top_rim', width: 0.18 }],
  })
  solid('sunFace', 'Polished boss', 'sun', warm, 4.87, pipe(19.76, 18.86, 0.74, 0.12))
  solid(
    'splines',
    'Radial pins',
    'sun',
    titanium,
    4.68,
    source('cyl(1.26,.36,segs=24) | bevel(all,.09) | pattern_radial(12,r=16.78)'),
  )
  solid('shaft', 'Hollow input shaft', 'sun', titanium, 3, pipe(8.66, 5.84, 25, 0.1))
  solid(
    'spindle',
    'Keyed head',
    'sun',
    warm,
    16.75,
    source('cyl(8.61,2.5,segs=64) | bevel(all,.3) | cut(cyl(5.8,4,segs=6))'),
  )
  lift('sun', 24)
  batch('Mount three linked planetary wheels')
  add({ id: 'carrier', name: 'Orbit carrier' })
  const wheel = source(
    'gear(24,module=2,h=9,bore=7.5) | bevel(top_rim,.18)\n  | cut(cyl(4.8,12,segs=36), at=[(14.55*cos(i*pi/3),14.55*sin(i*pi/3),0) for i in range(6)])\n  | cut(cone(4.62,5.52,.9,segs=36), at=[(14.55*cos(i*pi/3),14.55*sin(i*pi/3),4.3) for i in range(6)])',
  )
  for (let i = 0; i < 3; i++) {
    const a = (2 * Math.PI * i) / 3
    const position: Vec3 = [48 * Math.cos(a), 48 * Math.sin(a), 0]
    const id = 'planet-' + (i + 1)
    add({
      id,
      name: '24T · Planet ' + (i + 1),
      parentId: 'carrier',
      position,
      rotation: [0, 0, 7.5],
      material: steel,
      ...(i ? { sourceId: 'planet-1' } : { geometry: wheel }),
    })
    solid('land-' + i, 'Polished land', id, edge, 4.71, pipe(20.96, 20.44, 0.42, 0.09))
    solid('sleeve-' + i, 'Bronze bush', id, brass, 0, pipe(7.43, 4.87, 11, 0.083))
    lift(id, 11)
  }
  batch('Fit the open three-arm bridge')
  add({ id: 'bridge', name: 'Open spider', parentId: 'carrier' })
  const part = (n: string, m: Material, z: number, g: string) =>
    solid('bridge-' + n.toLowerCase().replaceAll(' ', '-'), n, 'bridge', m, z, source(g))
  part('Pivot pins', titanium, 3, 'cyl(4.8,17,segs=48) | bevel(all,.23) | pattern_radial(3,r=48)')
  part('Shields', black, 7, 'pipe(10.21,4.84,2.8,segs=64) | bevel(all,.14) | pattern_radial(3,r=48)')
  part('Lugs', titanium, 10.2, 'pipe(10.55,4.83,3.55,segs=64) | bevel(all,.192) | pattern_radial(3,r=48)')
  part('Races', warm, 12.37, 'pipe(8.1,5.27,.79,segs=48) | bevel(all,.135) | pattern_radial(3,r=48)')
  part(
    'Axle heads',
    edge,
    12.6,
    'cyl(5.08,2.2,segs=48) | bevel(all,.25) | cut(cyl(3.41,3,segs=6)) | pattern_radial(3,r=48)',
  )
  part('Bearings', sea, 11.86, 'cyl(3.38,.7,segs=6) | pattern_radial(3,r=48)')
  part(
    'Forks',
    titanium,
    10,
    'extrude2d([(10,-8.7),(32,-4.7),(42,-8),(41,-4.9),(32,-1.7),(12,-4.8)],z0=-1.42,z1=1.42) | bevel(top_rim,.23) | pattern_radial(3,r=0)',
  )
  part(
    'Struts',
    titanium,
    10,
    'extrude2d([(10,8.7),(32,4.7),(42,8),(41,4.9),(32,1.7),(12,4.8)],z0=-1.42,z1=1.42) | bevel(top_rim,.23) | pattern_radial(3,r=0)',
  )
  solid('hub', 'Output collar', 'bridge', titanium, 10.15, pipe(14.1, 8.74, 4.56, 0.18))
  solid('seal', 'Teal seal', 'bridge', sea, 12.7, pipe(12.76, 11.86, 0.55, 0.09))
  solid('seat', 'Inner race', 'bridge', edge, 12.78, pipe(10.43, 8.8, 0.72, 0.11))
  lift('bridge', 56)
  batch('Link the four-to-one reduction')
  commands.push(
    { op: 'motion', motion: { kind: 'spin', id: 'input', targetId: 'sun', speed: 120 } },
    {
      op: 'motion',
      motion: { kind: 'link', id: 'reduction', targetId: 'carrier', sourceId: 'sun', ratio: 0.25 },
    },
  )
  for (let i = 1; i <= 3; i++)
    commands.push({
      op: 'motion',
      motion: {
        kind: 'gear',
        id: 'mesh-' + i,
        targetId: 'planet-' + i,
        carrierId: 'carrier',
        sourceId: 'sun',
        sourceTeeth: 24,
        teeth: 24,
      },
    })
  commands.push({ op: 'timeline', patch: { duration: 12, loop: true, fps: 30 } })
  commands.push(
    {
      op: 'sound',
      ids: ['sun'],
      patch: { preset: 'brass', gain: -3, bindings: [{ kind: 'gear', teeth: 24, phase: 7.5 }] },
    },
    {
      op: 'sound',
      ids: ['shaft'],
      patch: {
        preset: 'steel',
        gain: -3,
        bindings: [{ kind: 'motor', driveId: 'sun', reference: 240, note: 165 }],
      },
    },
    { op: 'mix', patch: { room: 0.16, spatial: 0.72 } },
  )
  return batches
}
