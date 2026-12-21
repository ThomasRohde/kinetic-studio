import { Matrix4, Vector3, Euler } from 'three'
import type { ColliderInput, Command, Material, NodeInput, PhysicsBodyInput, Vec3 } from '../core/schema'
import type { Geometry } from '../geometry/schema'

// Cascade is ordinary command data. The same recipe is sent through the public
// WebMCP tools to create the downloadable gallery edition. Dimensions in mm.
const deg = Math.PI / 180
const round = (x: number) => +x.toFixed(5) || 0
const vec = (x: number, y: number, z: number): Vec3 => [round(x), round(y), round(z)]
const box = (size: Vec3, offset: Vec3, rotation: Vec3 = [0, 0, 0]): ColliderInput => ({
  kind: 'box',
  size,
  offset,
  rotation,
})
const orient = (a: Vector3, b: Vector3, c: Vector3): Vec3 => {
  const e = new Euler().setFromRotationMatrix(new Matrix4().makeBasis(a, b, c))
  return vec(e.x / deg, e.y / deg, e.z / deg)
}

const centerX = -115,
  centerZ = 111,
  R = 76,
  B = 10
const center: Vec3 = [centerX, 0, centerZ]
const wheelPoint = (angle: number, r: number, y = 0) =>
  vec(-r * Math.sin(angle * deg), y, -r * Math.cos(angle * deg))
const rad = 43,
  right = 126,
  left = 8,
  back = 55
const start = right - centerX,
  middle = right - left,
  end = back - 2 * rad - centerX
const length = start + 2 * middle + (right - back) + end + 4 * Math.PI * rad
const slope = (2 * R) / length
const high = (x: number) => centerZ + R - slope * (x - centerX)
const speed = 72

type PathPoint = { p: Vec3; side: Vec3 }
type Section = { id: string; name: string; points: PathPoint[] }
function circuit(detail = 1) {
  const sections: Section[] = []
  let d = 0
  function section(id: string, name: string, span: number, segments: number, path: (t: number) => Vec3) {
    const points = Array.from({ length: segments + 1 }, (_, i) => {
      const t = i / segments,
        [x, y, heading] = path(t)
      return {
        p: vec(x, y, centerZ + R - (d + t * span) * slope),
        side: vec(-Math.sin(heading), Math.cos(heading), 0),
      }
    })
    sections.push({ id, name, points })
    d += span
  }
  function line(id: string, name: string, x: number, y: number, to: number) {
    section(id, name, Math.abs(to - x), 1, (t) => [x + t * (to - x), y, x < to ? 0 : Math.PI])
  }
  function turn(id: string, name: string, x: number, y: number, a: number, b: number) {
    section(id, name, rad * Math.abs(b - a) * deg, Math.round(Math.abs(b - a) / 10) * detail, (t) => {
      const angle = (a + (b - a) * t) * deg
      return [x + rad * Math.cos(angle), y + rad * Math.sin(angle), angle + ((b > a ? 1 : -1) * Math.PI) / 2]
    })
  }
  line('summit', '01 · Summit run', centerX, 0, right)
  turn('swoop', '02 · High hairpin', right, -rad, 90, -90)
  line('front', '03 · Grandstand', right, -2 * rad, left)
  turn('bend', '04 · Inner turn', left, -rad, -90, -270)
  line('lower', '05 · Low straight', left, 0, right)
  turn('hook', '06 · Rear hairpin', right, rad, -90, 90)
  line('rear', '07 · Back straight', right, 2 * rad, back)
  turn('s1', '08 · Chicane entry', back, rad, 90, 180)
  turn('s2', '09 · Chicane exit', back - 2 * rad, rad, 0, -90)
  line('feed', '10 · Return', back - 2 * rad, 0, centerX)
  return sections
}

function trough(points: PathPoint[]) {
  const colliders: ColliderInput[] = []
  // The equivalent rolling surface sits 10 mm below the centreline. Fit the
  // guide faces to the two rail edges, extending each through the next seam.
  for (let i = 1; i < points.length; i++) {
    const a = new Vector3(...points[i - 1].p),
      b = new Vector3(...points[i].p)
    const p = a.clone().lerp(b, 0.5),
      t = b.sub(a),
      span = t.length()
    t.normalize()
    const l = new Vector3(-t.y, t.x, 0).normalize(),
      u = t.clone().cross(l)
    const e = orient(t, l, u)
    const offset = (v: number, z: number) =>
      vec(...p.clone().addScaledVector(l, v).addScaledVector(u, z).toArray())
    const arc = points.length > 2
    colliders.push(box(vec(span + (arc ? 1.9 : 0.42), 27, 4), offset(0, -12), e))
    for (const side of [-1, 1])
      colliders.push(box(vec(span + (arc ? 2.45 : 0.4), 3.2, 21), offset(13.1 * side, -0.5), e))
  }
  return colliders
}

const pointsText = (points: number[][]) =>
  '[' + points.map((p) => '(' + p.map(round).join(',') + ')').join(',') + ']'
const source = (code: string): Geometry => ({ kind: 'source', source: 'smooth(36)\nsolid = ' + code })
const hoop = (r: number, ri: number, h: number, segs = 72) =>
  source('pipe(' + [r, ri, h] + ', segs=' + segs + ')')
const disc = (r: number, h: number, b = 0.42, segs = 64) =>
  source('cyl(' + [r, h] + ',segs=' + segs + ') | bevel(top_rim,' + b + ',segs=2)')
const slab = (x: number, y: number, z: number, b: number) =>
  source('box(' + [x, y, z] + ') | bevel(all,' + b + ',segs=3)')
const path = (list: Vec3[], r: number) => source('tube(' + pointsText(list) + ',r=' + r + ')')
const facing: Vec3 = [90, 0, 0]
const zero: Vec3 = [0, 0, 0]
const arc = (r: number, a: number, b: number, count: number, x = 0, y = 0) =>
  Array.from({ length: count }, (_, i) => {
    const t = (a + ((b - a) * i) / count) * deg
    return [x + r * Math.cos(t), y + r * Math.sin(t)]
  })
const circle = (r: number, x = 0, y = 0, count = 48) => arc(r, 0, 360, count, x, y)
function plate(outer: number[][], holes: number[][][], h: number, bevel = 0.35) {
  return source(
    'extrude2d(' +
      pointsText(outer) +
      ', z0=' +
      -h / 2 +
      ', z1=' +
      h / 2 +
      ', holes=[' +
      holes.map(pointsText).join(',\n') +
      ']) | bevel(top_rim,' +
      bevel +
      ',segs=2)',
  )
}

// Eight curved apertures leave a solid cross under each paddle. Spokes pick
// up the movement of the wheel even when its four tips are behind marbles.
function spider() {
  const holes = [circle(7)]
  for (let i = 0; i < 8; i++) {
    const a = 45 * i
    const lobe = [
      ...arc(57, a + 4, a + 34, 16),
      ...arc(3, 34 + a, 124 + a, 6, 54 * Math.cos((a + 34) * deg), 54 * Math.sin((a + 34) * deg)),
      ...arc(18, a + 25, a + 4, 10),
      ...arc(2, 184 + a, 274 + a, 6, 20 * Math.cos((a + 4) * deg), 20 * Math.sin((a + 4) * deg)),
    ]
    holes.push(lobe)
  }
  return plate(circle(63, 0, 0, 128), holes, 4, 0.34)
}

function bridge() {
  // Rounded triangular bearing frame with a lightening window.
  const contour = [[-37, 0], [-37, 4], [-31, 7], ...arc(15, 192, -13, 46, 0, 93), [31, 7], [37, 4], [37, 0]]
  const window = [[-22, 10], [-18, 23], ...arc(6, 192, -13, 28, 0, 67), [18, 23], [22, 10]]
  return plate(contour, [window, circle(7.6, 0, 93)], 6, 0.64)
}

export function cascade() {
  const batches: { label: string; commands: Command[] }[] = []
  let commands: Command[] = []
  function batch(label: string) {
    commands = []
    batches.push({ label, commands })
  }
  const create = (node: NodeInput) => commands.push({ op: 'create', node })
  const body = (spec: PhysicsBodyInput) => commands.push({ op: 'body', body: spec })
  const group = (id: string, name: string, position: Vec3 = [0, 0, 0], parentId: string | null = null) =>
    create({ id, name, position, parentId })
  const metal = (color: string, roughness = 0.24, metalness = 0.88): Material => ({
    color,
    roughness,
    metalness,
  })
  const brass = metal('#ecad49'),
    steel = metal('#c9d6e6', 0.21, 0.96),
    ink = metal('#253248', 0.34, 0.73)
  const red: Material = { ...metal('#ce3a2a', 0.19, 0.24), clearcoat: 0.65 }
  const part = (
    parentId: string,
    id: string,
    name: string,
    position: Vec3,
    material: Material,
    shape: Geometry | string,
    rotation: Vec3 = [0, 0, 0],
  ) =>
    create({
      id,
      name,
      position,
      material: material ?? null,
      parentId,
      rotation,
      ...(typeof shape === 'string' ? { sourceId: shape } : { geometry: shape }),
    })
  batch('Set the bench and 15 second clock')
  commands.push(
    { op: 'rename', name: 'Cascade · Marble lift' },
    { op: 'timeline', patch: { duration: 15, fps: 30, loop: true } },
    { op: 'camera', patch: { position: [-226, -603, 264], target: [-24, 0, 71], fov: 36 } },
    { op: 'lighting', patch: { intensity: 0.94, azimuth: 88, background: '#192630', shadows: true } },
    { op: 'physics', patch: { enabled: true, hz: 240, gravity: [0, 0, -9810] } },
  )
  group('bench', 'Cabinet')
  group('elevator', 'Rotary elevator', center)
  group('run', 'Folded racetrack')
  group('motor', 'Clockwork')
  group('bank', 'Marbles')
  const enamel: Material = { ...metal('#0d5059', 0.23, 0.3), clearcoat: 0.6 }
  const bronze = metal('#98501e', 0.32, 0.82)
  const nickel = metal('#cad3d9', 0.29, 0.78)
  const ivory: Material = { ...metal('#fff2c9', 0.23, 0.16), clearcoat: 0.52 }
  part('bench', 'deck', 'Walnut plinth', [-14, 0, -10], ink, slab(425, 233, 20, 4.5))
  part('bench', 'reveal', 'Brass reveal', [-14, 0, -20], brass, slab(414, 222, 2.4, 0.85))
  part('bench', 'toe', 'Lacquered apron', [-14, 0, -24.3], enamel, slab(410, 218, 6.6, 1.8))
  part(
    'bench',
    'inlay',
    'Perimeter inlay',
    [-14, 0, -0.16],
    brass,
    source('box(407,215,.6) | bevel(vertical,4,segs=6) | cut(box(405,213,3) | bevel(vertical,3,segs=6))'),
  )
  const foot = source(
    'revolve([(14,-5),(15,-4),(15,-2),(14,-1),(12,-1),(12,1),(16,1),(16,3),(15,4)],segs=56)',
  )
  const stud = source('cyl(4,1.8,segs=40) | bevel(top_rim,.46,segs=2) | cut(box(5,.82,1.7) | move(0,0,1.1))')
  for (const [i, [x, y]] of [
    [-207, -97],
    [179, -97],
    [-207, 97],
    [179, 97],
  ].entries()) {
    part('bench', 'foot' + i, 'Levelling foot ' + (i + 1), [x, y, -31.6], brass, i ? 'foot0' : foot)
    part('bench', 'stud' + i, 'Slotted fixing ' + (i + 1), [x, y, 0.04], brass, i ? 'stud0' : stud, [
      0,
      0,
      30 + i * 65,
    ])
  }
  part('bench', 'plate-trim', 'Nameplate bezel', [-121, -116.6, -10], brass, slab(90, 1.9, 13, 0.83))
  part('bench', 'plate', 'Enamel insert', [-121, -117.47, -10], ink, slab(87.8, 1, 11.3, 0.44))
  part(
    'bench',
    'legend',
    'CASCADE',
    [-121, -118, -10],
    ivory,
    source('text3d("C A S C A D E",height=6.2,depth=.46)'),
    facing,
  )
  for (const x of [-159, -83])
    part('bench', 'badge' + -x, 'Nameplate rivet', [x, -118, -10], brass, disc(1.34, 0.9, 0.28, 24), facing)

  batch('Fit the four-vane elevator')
  group('wheel', 'Lift rotor', [0, 0, 0], 'elevator')
  const bladeAngles = [0, 90, 180, 270]
  const blades = bladeAngles.map((a) => box([5, 7, 21], wheelPoint(a, 71.5), [0, a, 0]))
  const drum: ColliderInput = { kind: 'cylinder', height: 8, radius: 65.3, rotation: [90, 0, 0] }
  body({ targetId: 'wheel', type: 'kinematic', colliders: [drum, ...blades], friction: 0.25, restitution: 0 })
  commands.push({
    op: 'motion',
    motion: { kind: 'spin', id: 'lift-cycle', targetId: 'wheel', axis: 'y', speed, phase: 10.16 },
  })
  const guide: ColliderInput[] = []
  for (let i = 0; i < 24; i++) {
    const a = (160 * (i + 0.5)) / 24
    guide.push(box([10.8, 28, 4], wheelPoint(a, 88.6), [0, a, 0]))
  }
  for (const y of [-13, 13]) guide.push(box([125, 3, 200], [-34, y, 0]))
  body({ targetId: 'elevator', type: 'fixed', colliders: guide, friction: 0.22, restitution: 0 })

  part('wheel', 'spider', 'Swept brass spokes', [0, -2.36, 0], brass, spider(), facing)
  part('wheel', 'drum', 'Rolling drum', zero, enamel, hoop(65.3, 61, 9, 128), facing)
  part('wheel', 'band', 'Machined rim', [0, -4.48, 0], nickel, hoop(65.1, 62.9, 0.8, 128), facing)
  part('wheel', 'rear-ring', 'Retaining ring', [0, 4.36, 0], brass, hoop(65.1, 59, 1.4, 128), facing)
  part('wheel', 'shaft', 'Drive shaft', [0, -7, 0], steel, disc(6.96, 63), facing)
  for (const [i, a] of bladeAngles.entries()) {
    part(
      'wheel',
      'tab' + i,
      'Paddle ' + (i + 1),
      wheelPoint(a, 71.5),
      red,
      i ? 'tab0' : slab(5, 7, 21, 0.75),
      [0, a, 0],
    )
    part(
      'wheel',
      'bolt' + i,
      'Vane screw ' + (i + 1),
      wheelPoint(a, 60.9, -4.72),
      ink,
      i ? 'bolt0' : disc(1.62, 1.2, 0.26, 24),
      facing,
    )
  }
  for (const [i, y] of [-13.13, 13.13].entries()) {
    part(
      'elevator',
      'guard' + i,
      'Wheel guide ' + (i + 1),
      [0, y, 1.05],
      brass,
      i
        ? 'guard0'
        : path(
            Array.from({ length: 67 }, (_, k) => wheelPoint((180 * k) / 66, 76)),
            1.82,
          ),
    )
    for (const z of [-76, 76]) {
      part(
        'elevator',
        'ferrule' + i + (z > 0 ? 'top' : 'base'),
        'Guide ferrule',
        [0, Math.sign(y) * 13.45, z + 1.05],
        nickel,
        i || z > 0 ? 'ferrule0base' : source('cyl(2.26,6,segs=36) | bevel(all,.15,segs=2)'),
        [0, 94, 0],
      )
    }
    part(
      'elevator',
      'bracket' + i,
      'Bearing bridge ' + (i + 1),
      [0, Math.sign(y) * 22, -93],
      enamel,
      i ? 'bracket0' : bridge(),
      facing,
    )
    part(
      'elevator',
      'pillar' + i,
      'Bearing foot ' + (i + 1),
      [0, Math.sign(y) * 22, -102],
      enamel,
      i ? 'pillar0' : slab(81, 14, 18, 2),
    )
    part(
      'elevator',
      'strap' + i,
      'Bridge footing ' + (i + 1),
      [0, Math.sign(y) * 22, -108],
      brass,
      i ? 'strap0' : slab(87, 17, 5, 1.43),
    )
    part(
      'elevator',
      'boss' + i,
      'Bronze bush ' + (i + 1),
      [0, Math.sign(y) * 22, 0],
      brass,
      i ? 'boss0' : hoop(11.8, 7.1, 10),
      facing,
    )
  }
  for (const [i, y] of [-7.8, 7.8].entries())
    part(
      'elevator',
      'lift-track' + i,
      'Lift track ' + (i + 1),
      [0, y, 0],
      steel,
      i
        ? 'lift-track0'
        : path(
            Array.from({ length: 61 }, (_, k) => wheelPoint((160 * k) / 60, 86.8)),
            2.13,
          ),
    )
  for (const [i, a] of [16, 54, 93, 131, 159].entries()) {
    part(
      'elevator',
      'fork' + i,
      'Wire keeper ' + (i + 1),
      wheelPoint(a, 83.5),
      enamel,
      i
        ? 'fork0'
        : path(
            [
              [0, -13.5, 8],
              [0, -13.5, -4],
              [0, -12.5, -6.8],
              [0, -10, -8],
              [0, 10, -8],
              [0, 12.5, -6.8],
              [0, 13.5, -4],
              [0, 13.5, 8],
            ],
            2.16,
          ),
      [0, a, 0],
    )
  }
  part('elevator', 'heel', 'Lift track seat', [-25, 0, -99], enamel, slab(13.5, 28, 23, 1.5))
  part('elevator', 'heel2', 'Lift track stay', [-77, 0, -80], enamel, slab(10, 9, 61, 1.8))
  part('elevator', 'heel3', 'Stay mount', [-77, 0, -108], brass, slab(21, 19, 6, 2))
  part('elevator', 'link-arm', 'Pinion bridge', [24, -24, 0], enamel, slab(66, 7, 16, 2.1))
  part('elevator', 'pinion-sleeve', 'Pinion sleeve', [48, -24, 0], brass, hoop(7.7, 3.8, 11), facing)

  batch('Mesh the brass clockwork')
  part(
    'wheel',
    'bull',
    '48T · Bull gear',
    [0, -34, 0],
    brass,
    source(
      'gear(48,module=1.5,h=6,bore=7.1) | cut(cyl(7.45,12,segs=36), at=[(21*cos(i*pi/4),21*sin(i*pi/4),0) for i in range(8)])',
    ),
    facing,
  )
  part('wheel', 'washer', 'Shoulder washer', [0, -38.1, 0], ink, hoop(12.4, 6.98, 2.5), facing)
  part('wheel', 'hub', 'Centre boss', [0, -39.8, 0], bronze, disc(8.97, 3.2, 0.48, 6), facing)
  part('wheel', 'hub-pin', 'Keeper', [0, -41.65, 0], nickel, disc(4.6, 1.9, 0.53, 40), facing)
  group('pinion', '16T · Countershaft', [48, -34, 0], 'elevator')
  part(
    'pinion',
    'pinion-gear',
    '16T · Pinion',
    zero,
    nickel,
    { kind: 'gear', teeth: 16, module: 1.5, height: 7, bore: 3.64 },
    facing,
  )
  part('pinion', 'pinion-axle', 'Pinion axle', [0, 5, 0], steel, disc(3.62, 27), facing)
  part('pinion', 'collet', 'Locking collet', [0, -5, 0], red, disc(7.3, 3.1, 0.64), facing)
  part('pinion', 'nut', 'Hex nut', [0, -7, 0], brass, disc(4.25, 2.5, 0.4, 6), facing)
  commands.push({
    op: 'motion',
    motion: {
      kind: 'gear',
      id: 'transfer',
      targetId: 'pinion',
      sourceId: 'wheel',
      axis: 'y',
      sourceTeeth: 48,
      teeth: 16,
      phase: 11.25,
    },
  })

  batch('Lay the descending rail circuit')
  const sections = circuit()
  for (const { id, name, points } of sections) {
    group(id, name, [0, 0, 0], 'run')
    body({ targetId: id, type: 'fixed', colliders: trough(points), friction: 0.22, restitution: 0 })
  }
  for (const { id, points } of circuit(3)) {
    for (const i of [-1, 1]) {
      const suffix = i > 0 ? '-l' : '-r'
      function onPath(offset: number, dz: number) {
        return points.map(({ p: [x, y, z], side: [u, v] }) =>
          vec(x + i * u * offset, y + i * v * offset, z + dz),
        )
      }
      part(
        id,
        id + '-tread' + suffix,
        'Polished rail ' + (i > 0 ? 'L' : 'R'),
        zero,
        steel,
        path(onPath(7.55, -10.16), 2.14),
      )
      part(
        id,
        id + '-wall' + suffix,
        'Guard rail ' + (i > 0 ? 'L' : 'R'),
        zero,
        brass,
        path(onPath(13.13, 1.05), 1.66),
      )
    }
  }

  batch('Turn the brass piers')
  group('stilts', 'Piers and stays')
  const shoe = source(
    'revolve([(10,0),(10,.9),(11,.9),(11,3.8),(10.2,4.6),(8.2,4.6),(8.2,6),(7,7.2),(7,13),(6.2,14)],segs=48)',
  )
  const collar = source(
    'revolve([(4.7,-3.5),(5.5,-2.62),(5.5,-1.4),(4.7,-1.4),(4.7,1.4),(5.5,1.4),(5.5,2.7),(4.7,3.5)],segs=40)',
  )
  const support = source(
    'tube([(0,-13,2),(0,-13,-10.7),(0,-12.1,-13),(0,-10,-14),(0,10,-14),(0,12.1,-13),(0,13,-10.7),(0,13,2)],r=1.88)',
  )
  let pierCount = 0,
    capCount = 0
  function saddle(parent: string, x: number, y: number, z: number, angle = 0) {
    const id = 'saddle' + capCount
    part(parent, id, 'Rail tie ' + ++capCount, vec(x, y, z), enamel, capCount === 1 ? support : 'saddle0', [
      0,
      0,
      angle,
    ])
  }
  function pier(x: number, y: number, z: number, angle = 0, stemOnly = false) {
    const id = 'pier' + pierCount,
      h = round(z - 14)
    group(id, 'Pier ' + ++pierCount, vec(x, y, 0), 'stilts')
    part(id, id + '-shoe', 'Turned base', zero, enamel, pierCount === 1 ? shoe : 'pier0-shoe')
    part(id, id + '-collar', 'Lower collar', [0, 0, 14], brass, pierCount === 1 ? collar : 'pier0-collar')
    part(
      id,
      id + '-rose',
      'Foot ring',
      [0, 0, 5],
      brass,
      pierCount === 1 ? hoop(9.34, 8, 1.5, 48) : 'pier0-rose',
    )
    part(id, id + '-capital', 'Upper collar', [0, 0, h - 4], nickel, 'pier0-collar')
    create({
      id: id + '-shaft',
      parentId: id,
      name: 'Polished support',
      position: [0, 0, (h + 10) / 2],
      scale: [1, 1, (h - 10) / 100],
      material: brass,
      ...(pierCount === 1 ? { geometry: disc(3.84, 100, 0.32, 40) } : { sourceId: 'pier0-shaft' }),
    })
    if (!stemOnly) saddle(id, 0, 0, z, angle)
  }
  function supportAt(index: number, t: number) {
    const { points } = sections[index],
      j = Math.min(points.length - 2, Math.floor(t * (points.length - 1))),
      a = points[j],
      b = points[j + 1]
    const [x, y, z] = new Vector3(...a.p).lerp(new Vector3(...b.p), t * (points.length - 1) - j).toArray()
    pier(x, y, z, Math.atan2(b.p[1] - a.p[1], b.p[0] - a.p[0]) / deg)
  }
  supportAt(1, 0.5)
  supportAt(2, 0.12)
  supportAt(2, 0.9)
  supportAt(3, 0.5)
  supportAt(4, 0.25)
  supportAt(4, 0.89)
  supportAt(5, 0.5)
  supportAt(6, 0.5)
  supportAt(7, 0.98)
  supportAt(9, 0.08)
  // Clear spans over the lower path. The piers carry the top track on
  // either side of the returning marbles, leaving a through opening.
  for (const [i, x] of [-55, 119].entries()) {
    const bridgeX = i ? x : -41
    const z = high(bridgeX)
    for (const y of [-20, 20]) {
      pier(x, y, z - 1.6, 0, true)
      if (!i)
        part(
          'stilts',
          'arm' + (y < 0 ? 1 : 2),
          'Cantilever',
          vec((x + bridgeX) / 2, y, z - 16.7),
          enamel,
          y < 0 ? slab(22, 9.3, 5.2, 1.5) : 'arm1',
        )
    }
    part(
      'stilts',
      'span' + i,
      'Overpass ' + (i + 1),
      vec(bridgeX, 0, z - 16.7),
      enamel,
      i ? 'span0' : slab(9.2, 49, 5, 1.45),
    )
    saddle('stilts', bridgeX, 0, z)
  }

  batch('Time the release gate')
  const gateX = 62
  group('gate', 'Release gate', [gateX, 0, high(gateX) + 19], 'motor')
  body({
    targetId: 'gate',
    type: 'kinematic',
    colliders: [box([4, 28, 28], [0, 0, 0])],
    friction: 0.18,
    restitution: 0,
  })
  commands.push({
    op: 'motion',
    motion: {
      kind: 'oscillate',
      id: 'meter',
      targetId: 'gate',
      axis: 'z',
      property: 'position',
      amplitude: 19,
      frequency: (4 * speed) / 360,
      phase: -94.36,
    },
  })
  part('gate', 'gate-blade', 'Enamel shutter', [0, 0, 3.48], red, slab(3.84, 23.5, 19.5, 0.85))
  part('gate', 'edge', 'Shutter edge', [0, 0, -6.45], brass, slab(3.65, 21.5, 2, 0.5))
  part('gate', 'carrier', 'Shutter crosshead', [0, 8, 9.72], brass, slab(6.6, 34, 3.8, 0.65))
  const camZ = high(gateX) + 33
  part(
    'gate',
    'yoke',
    'Scotch yoke',
    [0, 23, 14],
    enamel,
    source('box(52,5,12) | bevel(all,1.6,segs=3) | cut(box(44,11,5.1) | bevel(all,1.85,segs=4))'),
  )
  group('cam', 'Timing crank', vec(gateX, 30, camZ), 'motor')
  commands.push({
    op: 'motion',
    motion: {
      kind: 'link',
      id: 'eccentric',
      targetId: 'cam',
      axis: 'y',
      sourceId: 'wheel',
      ratio: -4,
      phase: 135,
    },
  })
  part(
    'cam',
    'cam-disc',
    'Eccentric disc',
    zero,
    brass,
    source(
      'cyl(23,5,segs=80) | bevel(top_rim,1) | cut(cyl(4,8,segs=24),at=[(14*cos(i*pi/3),14*sin(i*pi/3),0) for i in range(1,6)])',
    ),
    facing,
  )
  part('cam', 'cam-shaft', 'Crank spindle', [0, 5, 0], steel, disc(5.1, 18), facing)
  part('cam', 'wrist', 'Crank pin', [19, -5, 0], steel, disc(2.4, 11.4), facing)
  part('cam', 'wrist-cap', 'Roller cap', [19, -11, 0], red, disc(3.67, 1.8), facing)
  part('motor', 'cam-housing', 'Clock case', vec(gateX, 39, camZ), enamel, disc(24.4, 11.2, 1.6, 80), facing)
  part('motor', 'cam-rim', 'Timing bezel', vec(gateX, 33, camZ), nickel, hoop(24.4, 22, 1.8, 80), facing)
  for (const x of [gateX - 14, gateX + 14]) pier(x, 38, camZ + 6, 0, true)
  part('motor', 'lintel', 'Bearing block', vec(gateX, 38, camZ - 20), enamel, slab(40, 12, 17, 1.6))
  part('motor', 'lintel-trim', 'Bearing inlay', vec(gateX, 38, camZ - 24), brass, slab(41, 12.6, 1.9, 0.65))

  batch('Load the marble train')
  // Phase the train around the circuit with initial velocities only. No
  // animated pose, motor or hidden reset acts on any of the loose marbles.
  const marbles: [string, string, string, Vec3, Vec3, Vec3][] = [
    ['cherry', 'Vermilion', '#d8381a', [-57, 0, 179.6], [325.58, -2.63, -42], [0, 1850, 0]],
    ['jade', 'Kingfisher', '#04b7b2', [-186, 1.4, 136.2], [29.61, -0.77, 89], [0, 92, 0]],
    ['gold', 'Citron', '#ffb718', [-140.44, 1.4, 38.65], [-88.16, 1.1, 31], [0, -552, 0]],
    ['blue', 'Lapis', '#3378e2', [118, -87.4, 137.3], [-300.64, 3.13, -40], [-210, -1760, 1570]],
    ['pearl', 'Porcelain', '#fff5da', [164.4, 65, 78.6], [-131.16, 240.65, -34], [-1360, -800, -1340]],
  ]
  for (const [id, name, color, position, linearVelocity, angularVelocity] of marbles) {
    const finish: Material = { color, roughness: 0.16, metalness: 0.27, clearcoat: 1 }
    part(
      'bank',
      id,
      name,
      position,
      finish,
      id === 'cherry' ? { kind: 'sphere', radius: B, segments: 48 } : 'cherry',
    )
    body({
      targetId: id,
      type: 'dynamic',
      colliders: [{ kind: 'sphere', radius: B }],
      mass: 0.019,
      friction: 0.44,
      restitution: 0.02,
      linearDamping: 0.48,
      angularDamping: 0.096,
      linearVelocity,
      angularVelocity,
      ccd: true,
    })
  }
  for (const [id, name, ids] of [
    ['marbles', 'All marbles', marbles.map((m) => m[0])],
    ['guards', 'Guard rails', sections.flatMap((s) => [s.id + '-wall-l', s.id + '-wall-r'])],
    ['treads', 'Steel running rails', sections.flatMap((s) => [s.id + '-tread-l', s.id + '-tread-r'])],
    ['vanes', 'Lift paddles', bladeAngles.map((_, i) => 'tab' + i)],
    ['posts', 'Turned pillars', Array.from({ length: pierCount }, (_, i) => 'pier' + i + '-shaft')],
  ] as [string, string, string[]][])
    commands.push({ op: 'selectionSet', set: { id, name, ids } })
  batch('Voice the gate and clockwork')
  // Pitch is a property of the marble/gate pair. The score contains
  // neither contact times nor an assumption about the order of arrivals.
  const voices = [
    ['glass', 'E5', 0.28, 0.93, 0.35],
    ['ceramic', 'A5', 0.4, 0.87, 0.53],
    ['brass', 'B5', 0.24, 0.88, 0.42],
    ['steel', 'D5', 0.37, 1.08, 0.38],
    ['hardwood', 'G5', 0.42, 1.16, 0.65],
  ] as const
  for (const [i, [preset, note, strike, decay, roughness]] of voices.entries()) {
    commands.push({
      op: 'sound',
      ids: [marbles[i][0]],
      patch: {
        preset,
        threshold: 120,
        impact: 0.075,
        roll: 0.89,
        slip: 0.87,
        roughness,
        decay: 0.1,
        brightness: 0.41,
        velocity: 0.72,
        strike,
        bindings: [{ kind: 'collision', otherId: 'gate', note, decay, gain: -3.8 }],
      },
    })
  }
  commands.push(
    {
      op: 'sound',
      ids: ['wheel'],
      patch: { preset: 'hardwood', threshold: 90, decay: 0.18, impact: 0.59, roll: 0.38, slip: 0.55 },
    },
    {
      op: 'sound',
      ids: ['bull'],
      patch: {
        preset: 'steel',
        brightness: 0.69,
        decay: 0.076,
        bindings: [{ kind: 'gear', driveId: 'wheel', axis: 'y', teeth: 48, reference: 72, gain: -2.5 }],
      },
    },
    {
      op: 'sound',
      ids: ['pinion'],
      patch: {
        preset: 'steel',
        bindings: [{ kind: 'motor', axis: 'y', reference: 216, note: 97, gain: -9 }],
      },
    },
    {
      op: 'sound',
      ids: ['gate'],
      patch: {
        preset: 'brass',
        threshold: 150,
        decay: 0.21,
        impact: 0.16,
        roll: 0.13,
        slip: 0.24,
        bindings: [{ kind: 'turn', axis: 'z', gain: -14 }],
      },
    },
    { op: 'mix', patch: { gain: -0.8, room: 0.23, spatial: 0.89, seed: 2005 } },
  )
  return batches
}
