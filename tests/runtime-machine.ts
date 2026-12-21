import {
  applyCommands,
  createDocument,
  type Command,
  type Material,
  type Vec3,
  type NodeInput,
} from '../src/core'
import type { Geometry } from '../src/geometry/schema'
import type { Semantic } from '../src/interchange/schema'

const box = (width: number, depth: number, height: number, bevel = 0): Geometry => ({
  kind: 'box',
  width,
  depth,
  height,
  ...(bevel ? { operations: [{ kind: 'bevel', width: bevel, segments: 3 }] } : {}),
})
const cyl = (radius: number, height: number, segments = 56): Geometry => ({
  kind: 'cylinder',
  radius,
  height,
  segments,
})
const pipe = (outerRadius: number, innerRadius: number, height: number): Geometry => ({
  kind: 'pipe',
  outerRadius,
  innerRadius,
  height,
  segments: 64,
})
const enamel = (color: string): Material => ({ color, roughness: 0.31, metalness: 0.18, clearcoat: 0.38 })
const finishes = {
  lagoon: enamel('#0a7175'),
  vermilion: enamel('#fa581e'),
  porcelain: enamel('#e8e4d7'),
  rubber: { color: '#1d252b', roughness: 0.73, metalness: 0.04 },
  graphite: { color: '#324149', metalness: 0.53, roughness: 0.36 },
  steel: { color: '#becad1', metalness: 0.76, roughness: 0.25 },
  brass: { color: '#edae4d', metalness: 0.62, roughness: 0.27 },
  indicator: {
    color: '#5cffc6',
    metalness: 0.1,
    roughness: 0.28,
    emissive: '#41ffbf',
    emissiveIntensity: 1.75,
  },
}
type Paint = keyof typeof finishes
const side: Vec3 = [0, 90, 0],
  front: Vec3 = [90, 0, 0],
  zero: Vec3 = [0, 0, 0]
const detail: Semantic = { collision: 'none', lod: 'near' }
const trim: Semantic = { collision: 'none', lod: 'medium' }
const stud = cyl(4.5, 4, 6)

/** Original product-scale demonstration. All coordinates in mm, all
 * geometry authored here with Studio primitives and shared finishes. */
export function benchPress(service = false) {
  const commands: Command[] = []
  for (const [id, material] of Object.entries(finishes)) commands.push({ op: 'material', id, material })
  function create(node: NodeInput) {
    commands.push({ op: 'create', node })
  }
  function part(
    id: string,
    name: string,
    parentId: string,
    position: Vec3,
    geometry: Geometry,
    materialId: Paint,
    rotation = zero,
    semantic?: Semantic,
  ) {
    create({ id, name, parentId, position, geometry, materialId, rotation, semantic })
  }
  create({
    id: 'frame',
    name: 'Marlow 06 · bench press',
    semantic: { role: 'Press frame', category: 'machine' },
  })
  part('plinth', 'Cast plinth', 'frame', [0, 0, 26], box(374, 244, 44, 10), 'lagoon')
  part('sole', 'Base gasket', 'frame', [0, 0, 5], box(360, 226, 10, 4), 'rubber')
  part('table', 'Ground deck', 'frame', [0, 0, 56], box(352, 220, 16, 5), 'porcelain')
  part('plate', 'Control bezel', 'frame', [0, -123, 26], box(142, 6, 29, 2.4), 'graphite', zero, trim)
  for (const x of [-1, 1]) {
    const label = x < 0 ? 'Left' : 'Right'
    const id = x < 0 ? 'left' : 'right'
    const point = (z: number): Vec3 => [x * 124, 20, z]
    part(id + '-post', label + ' guide column', 'frame', point(221), cyl(17, 310), 'steel')
    part(id + '-foot', label + ' guide foot', 'frame', point(76), cyl(34, 24), 'graphite')
    part(id + '-sleeve', label + ' lower bush', 'frame', point(91), pipe(26, 17, 14), 'brass')
    part(id + '-cap', label + ' column cap', 'frame', point(421), cyl(24, 16), 'steel')
    part(id + '-screw', label + ' retaining nut', 'frame', point(432), cyl(13, 9, 6), 'graphite', zero, trim)
    for (const y of [-1, 1])
      part(
        id + '-corner-' + y,
        'Deck fastener',
        'frame',
        [x * 157, y * 91, 66],
        cyl(8, 5, 6),
        'steel',
        zero,
        detail,
      )
    for (let i = 0; i < 5; i++)
      part(
        id + '-vent-' + i,
        'Plinth louvre',
        'frame',
        [x * (91 + 12 * i), -122, 26],
        box(6, 3, 17, 1),
        'rubber',
        zero,
        detail,
      )
  }
  for (const x of [-46, -23, 0])
    part('status-' + x, 'Pressure readout', 'frame', [x, -127, 26], box(13, 2, 7), 'indicator', zero, trim)
  part('selector-ring', 'Switch collar', 'frame', [45, -128, 26], cyl(12, 5, 24), 'steel', front, trim)
  part('selector', 'Cycle switch', 'frame', [45, -134, 26], cyl(8, 9, 24), 'vermilion', front, {
    role: 'Switch',
    interactionId: 'start',
    point: [0, 0, 5],
    category: 'controls',
    custom: [{ key: 'clip', value: 'Press cycle' }],
  })
  part('bed', 'Tool bed', 'frame', [0, 20, 77], cyl(82, 26), 'graphite')
  part('collar', 'Tool collar', 'frame', [0, 20, 97], cyl(71, 14), 'steel')
  part('seat', 'Tool seat', 'frame', [0, 20, 109], cyl(61, 10), 'brass')
  part('tool', 'Circular die', 'frame', [0, 20, 123], cyl(48, 18), 'graphite', zero, {
    role: 'Maintenance access',
    interactionId: 'die',
    point: [0, 0, 9],
    custom: [{ key: 'stock', value: 'P06-48' }],
  })
  for (let i = 0; i < 8; i++) {
    const a = (2 * Math.PI * i) / 8
    part(
      'stud-' + i,
      'Tool bed screw',
      'frame',
      [76 * Math.cos(a), 20 + 76 * Math.sin(a), 91],
      stud,
      'steel',
      zero,
      detail,
    )
  }
  part('bridge', 'Top bridge', 'frame', [0, 20, 380], box(348, 132, 74, 10), 'lagoon')
  part('bridge-trim', 'Bridge fascia', 'frame', [0, -48, 381], box(306, 8, 47, 3), 'porcelain')
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      part(
        'retainer-' + x + '-' + y,
        'Fascia screw',
        'frame',
        [x * 139, -54, 381 + y * 13],
        stud,
        'steel',
        front,
        detail,
      )
  for (let i = 0; i < 11; i++)
    part(
      'slot-' + i,
      'Drive intake',
      'frame',
      [-107 + 10 * i, -52, 381],
      box(5, 3, 22, 1),
      'graphite',
      zero,
      trim,
    )
  for (let i = 0; i < 3; i++)
    part(
      'badge-' + i,
      'Maker stripe',
      'frame',
      [67 + 17 * i, -53, 381],
      box(10, 3, 26, 1),
      'vermilion',
      [0, 22, 0],
      trim,
    )
  part('ram-liner', 'Ram guide', 'frame', [0, 20, 336], pipe(43, 27, 17), 'graphite')
  part('ram-gland', 'Ram seal', 'frame', [0, 20, 323], pipe(36, 27, 10), 'brass')
  part('cover', 'Main bearing', 'frame', [0, 20, 428], cyl(62, 23), 'graphite')
  part('cover-cap', 'Bearing cover', 'frame', [0, 20, 457], cyl(49, 39), 'porcelain')
  part('top-ring', 'Cover retaining ring', 'frame', [0, 20, 479], cyl(43, 6), 'brass')
  part('top-button', 'Oil filler', 'frame', [0, 20, 488], cyl(19, 13, 8), 'graphite', zero, trim)

  create({
    id: 'slide',
    name: 'Moving crosshead',
    parentId: 'frame',
    position: [0, 20, 243],
    semantic: { role: 'Linear slide', category: 'moving', jointAxis: [0, 0, 1] },
  })
  part('crosshead', 'Orange crosshead', 'slide', zero, box(308, 100, 45, 8), 'vermilion')
  part('nose', 'Crosshead insert', 'slide', [0, -51, 0], box(164, 5, 25, 2), 'graphite')
  for (let i = 0; i < 15; i++)
    part(
      'mark-' + i,
      'Stroke marking',
      'slide',
      [-65 + 9 * i, -54, 0],
      box(2, 2, i % 7 ? 8 : 16),
      'porcelain',
      zero,
      detail,
    )
  for (const x of [-1, 1]) {
    part('guide-' + x, 'Sliding bearing', 'slide', [x * 124, 0, 0], pipe(29, 17.1, 62), 'graphite')
    for (const z of [-1, 1])
      part(
        'seal-' + x + '-' + z,
        'Sliding wiper',
        'slide',
        [x * 124, 0, z * 32],
        pipe(25, 17.1, 5),
        'brass',
        zero,
        trim,
      )
    part(
      'slide-bolt-' + x,
      'Crosshead screw',
      'slide',
      [x * 124, -51, 0],
      cyl(10, 6, 6),
      'steel',
      front,
      detail,
    )
  }
  part('ram', 'Piston', 'slide', [0, 0, 96], cyl(26.5, 151), 'steel')
  part('bushing', 'Punch guide', 'slide', [0, 0, -29], cyl(43, 14), 'graphite')
  part('chuck', 'Punch chuck', 'slide', [0, 0, -40], cyl(35, 8), 'brass')
  part('punch', 'Round punch', 'slide', [0, 0, -51], cyl(26, 14), 'steel', zero, {
    role: 'Tool',
    interactionId: 'punch',
  })

  part('stub', 'Crank spindle', 'frame', [188, 20, 380], cyl(26, 36), 'graphite', side)
  create({
    id: 'drive',
    name: 'Flywheel',
    parentId: 'frame',
    position: [209, 20, 380],
    rotation: side,
    semantic: {
      role: 'Flywheel',
      jointAxis: [0, 0, 1],
      category: 'moving',
      interactionId: 'flywheel',
      collision: 'manual',
      proxies: [{ kind: 'cylinder', radius: 87, height: 29 }],
    },
  })
  part('rim', 'Wheel rim', 'drive', zero, pipe(87, 71, 26), 'vermilion', zero, { collision: 'none' })
  part('lip', 'Machined rim', 'drive', [0, 0, 14], pipe(84, 79, 3), 'steel', zero, { collision: 'none' })
  part('hub', 'Drive hub', 'drive', [0, 0, 5], cyl(28, 38), 'graphite', zero, { collision: 'none' })
  part('hub-insert', 'Hub key', 'drive', [0, 0, 26], cyl(18, 6), 'brass', zero, { collision: 'none' })
  for (let i = 0; i < 6; i++) {
    const a = (2 * Math.PI * i) / 6
    part(
      'spoke-' + i,
      'Radial spoke',
      'drive',
      [47 * Math.cos(a), 47 * Math.sin(a), 0],
      box(57, 16, 14, 4),
      'vermilion',
      [0, 0, i * 60],
      { collision: 'none' },
    )
    part(
      'hub-bolt-' + i,
      'Hub fastener',
      'drive',
      [22 * Math.cos(a), 22 * Math.sin(a), 25],
      cyl(3, 3, 6),
      'steel',
      zero,
      detail,
    )
  }
  part('index', 'Top dead centre', 'drive', [-76, 0, 17], cyl(6, 4, 24), 'porcelain', zero, {
    collision: 'none',
  })
  commands.push(
    {
      op: 'attachment',
      attachment: {
        id: 'tool-face',
        name: 'Punch face',
        targetId: 'punch',
        position: [0, 0, -7],
        axis: [0, 0, -1],
        role: 'Tool socket',
      },
    },
    {
      op: 'attachment',
      attachment: {
        id: 'feed',
        name: 'Material feed',
        targetId: 'tool',
        position: [0, 0, 9],
        role: 'Stock origin',
      },
    },
    {
      op: 'attachment',
      attachment: {
        id: 'drive-pin',
        name: 'Flywheel pin',
        targetId: 'index',
        position: [0, 0, 2],
        role: 'Encoder',
      },
    },
    {
      op: 'attachment',
      attachment: {
        id: 'panel',
        name: 'Cycle button',
        targetId: 'selector',
        position: [0, 0, 4],
        role: 'Interaction',
      },
    },
    { op: 'timeline', patch: { duration: 8, fps: 30, loop: !service } },
    {
      op: 'camera',
      patch: { position: [590, -930, 539], target: [15, 0, 242], projection: 'perspective', fov: 33 },
    },
    {
      op: 'motion',
      motion: service
        ? {
            id: 'turn',
            targetId: 'drive',
            kind: 'keys',
            property: 'rotation',
            axis: 'z',
            keys: [
              { time: 0, value: 176, interpolation: 'smooth' },
              { time: 2.5, value: 360 },
              { time: 5.5, value: 360, interpolation: 'smooth' },
              { time: 8, value: 176 },
            ],
          }
        : { id: 'turn', targetId: 'drive', kind: 'spin', axis: 'z', speed: 90 },
    },
    {
      op: 'motion',
      motion: {
        id: 'stroke',
        targetId: 'slide',
        kind: 'crank',
        axis: 'z',
        sourceId: 'drive',
        radius: 49,
        rodLength: 164,
      },
    },
    {
      op: 'motion',
      motion: {
        id: 'orbit',
        targetId: '$camera',
        kind: 'keys',
        property: 'cameraPosition',
        keys: [
          { time: 0, value: [590, -930, 539], interpolation: 'smooth' },
          { time: 4, value: service ? [670, -447, 372] : [795, -762, 485], interpolation: 'smooth' },
          { time: 8, value: [590, -930, 539] },
        ],
      },
    },
  )
  return applyCommands(createDocument('Marlow 06 · Bench press', 'marlow-06'), commands)
}
