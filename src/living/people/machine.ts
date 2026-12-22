import * as T from 'three'
import { fabric } from './fabric'
import type { Weather } from './particles'
import { deg, rot, vec } from './math'
import { mechanismSchema, type Mechanism, type MechanismInput, type Point } from './schema'
import { Hardware, type Surface } from './surface'
import { hoist, hoistInspection, valve, valveInspection } from './targets'

const iron = '#33434a',
  rim = '#657279',
  blue = '#1f525b',
  chalk = '#ede6d9',
  orange = '#dc5f23',
  red = '#c5351c',
  amber = '#eda827',
  brass = '#cd9050',
  graphite = '#20282a',
  steel = '#b9bdbb'

const xAxis = rot(0, 90),
  yAxis = rot(90)

function bolts(
  h: Surface,
  x: number,
  y: number,
  z: number,
  radius: number,
  count: number,
  axis: 'x' | 'y' | 'z',
  size = 10,
) {
  for (let i = 0; i < count; i++) {
    const a = (2 * Math.PI * (i + 0.5)) / count
    const u = radius * Math.cos(a),
      v = radius * Math.sin(a)
    const point: Point =
      axis === 'x' ? [x, y + u, z + v] : axis === 'y' ? [x + u, y, z + v] : [x + u, y + v, z]
    const end = vec(...point)
    end[axis] += (axis === 'y' ? -1 : 1) * size * 0.9
    h.rod(point, end.toArray(), size, steel, undefined, 6)
  }
}

function iBeam(
  h: Surface,
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  height: number,
  color: string,
) {
  h.box([x, y, z], [16, d, height], color)
  for (const s of [-1, 1]) h.box([x, y + s * d * 0.5, z], [w, 13, height], color)
}

function deck(staticParts: Hardware, m: Mechanism) {
  const { base, steel: metal, rubber, marks } = staticParts
  base.box([0, 265, 497], [1620, 1710, 80], iron, undefined, 6)
  for (let i = -4; i <= 4; i++) {
    base.box([180 * i, 265, 534], [178, 1704, 12], i % 2 === 0 ? '#687074' : '#666f73')
    for (const y of [-540, 1060]) metal.rod([180 * i, y, 539], [180 * i, y, 545], 9, rim, undefined, 6)
  }
  for (const x of [-745, 745]) {
    for (const y of [-490, 1010]) {
      iBeam(base, x, y, 227, 96, 98, 454, blue)
      base.box([x, y, 12], [162, 156, 24], iron)
      bolts(metal, x, y, 24, 79, 4, 'z', 14)
    }
    base.box([x, 264, 431], [104, 1708, 58], blue)
    marks.box([x, 265, 540], [56, 1690, 1.8], amber, undefined, 0.4)
  }
  for (let i = 0; i <= 2; i++) {
    const z = 180 * (i + 1),
      y = -1040 + i * 300
    if (i < 2) {
      base.box([0, y, z - 23], [1010, 300, 46], rim, undefined, 5)
      for (const x of [-448, 448]) base.box([x, y, z / 2 - 12], [72, 234, z - 24], iron)
      for (let j = 0; j < 7; j++) rubber.box([0, y + 124 - 33 * j, z], [985, 20, 3], graphite, undefined, 1)
    }
    base.box([0, y - 142, z - 14], [1010, 18, 31], amber, undefined, 3)
    marks.box([0, y - 126, z], [1010, 22, 2.4], amber, undefined, 0.8)
    for (const x of [-447, 447]) metal.rod([x, y - 145, z - 18], [x, y - 156, z - 18], 6, iron, undefined, 6)
  }
  // The straight part defines the 38 mm hand rail and its sliding grip.
  const top = 540 + m.railHeight
  base.tube(
    [
      [-475, -490, 546],
      [-475, -490, top - 58],
      [-475, -485, top - 34],
      [-475, -471, top - 16],
      [-475, -452, top - 4],
      [-475, -429, top],
      [-475, 386, top],
      [-475, 406, top - 4],
      [-475, 423, top - 15],
      [-475, 432, top - 31],
      [-475, 435, top - 52],
      [-475, 435, 546],
    ],
    19,
    amber,
    undefined,
    18,
  )
  for (const y of [-490, 435]) {
    base.rod([-475, y, 540], [-475, y, 625], 34, iron)
    base.rod([-475, y, 540], [-475, y, 555], 63, blue, undefined, 18)
    bolts(metal, -475, y, 555, 47, 4, 'z')
    metal.rod([-475, y, 625], [-475, y, 640], 24, steel)
  }
  base.rod([-475, -490, 540 + m.railHeight * 0.48], [-475, 435, 540 + m.railHeight * 0.48], 13, amber)
  base.box([581, -156, 541], [224, 707, 9], iron, undefined, 3)
  base.box([581, -156, 545], [211, 691, 5], rim, undefined, 2)
  for (const x of [501, 661])
    for (const y of [-478, 168]) metal.rod([x, y, 547], [x, y, 550], 7, steel, undefined, 6)
  for (let i = 0; i < 14; i++) rubber.box([581, -420 + 40 * i, 547], [123, 14, 2], graphite, undefined, 0.8)
}

function pressureGauge(h: Hardware, root: T.Group) {
  const { base, steel: metal, marks } = h
  const x = 465,
    y = 710,
    z = 2130
  metal.rod([x, 774, 1585], [x, 774, z], 24, brass)
  base.rod([x, 774, 1840], [x, 774, 1940], 38, iron, undefined, 8)
  metal.rod([x, 794, z], [x, y, z], 132, rim, undefined, 64)
  metal.torus([x, y, z], 126, 10, steel, undefined, yAxis, 72)
  marks.rod([x, y, z], [x, y - 2, z], 118, chalk, undefined, 64)
  for (let i = 0; i <= 48; i++) {
    const a = (-104 + (208 * i) / 48) * deg
    const dx = Math.sin(a),
      dz = Math.cos(a)
    const len = i % 4 === 0 ? 20 : 10
    const at = (r: number): Point => [x + dx * r, y - 4, z + dz * r]
    marks.rod(at(108 - len), at(108), i % 4 === 0 ? 2 : 1, i >= 40 ? red : graphite, undefined, 6)
  }
  marks.box([x, y - 4, z - 49], [49, 2, 14], iron)
  marks.box([x, y - 6, z - 68], [28, 2, 4], red)
  const pointer = new Hardware()
  pointer.enamel.rod([0, 0, -24], [0, 0, 96], 5.5, red, undefined, 8, 1.9)
  pointer.steel.rod([0, 6, 0], [0, -9, 0], 13, graphite, undefined, 20)
  const needle = pointer.finish('Gauge needle', root)
  needle.position.set(x, y - 11, z)
  return needle
}

function buildValve(root: T.Group, p: Mechanism) {
  const stand = new Hardware()
  deck(stand, p)
  stand.finish('Steel access platform', root)
  const body = new Hardware()
  const { steel: metal, base, enamel, marks } = body
  const y = 935 + p.valveOffset
  metal.rod([-773, y - 171, 1650], [-483, y - 171, 1650], 11, rim)
  for (const x of [-760, -496]) metal.rod([x, y - 171, 1650], [x, y - 100, 1540], 9, steel)
  for (const x of [-305, 550]) {
    iBeam(base, x, y, 982, 92, 114, 884, blue)
    base.box([x, y, 558], [188, 234, 36], iron)
    bolts(metal, x, y, 576, 96, 4, 'z', 15)
    base.box([x, y, 1338], [142, 306, 42], iron)
    base.rod([x - 51, y, 1495], [x + 51, y, 1495], 160, blue, undefined, 36)
    metal.torus([x, y, 1495], 160, 8, rim, undefined, xAxis)
    for (const s of [-1, 1]) metal.rod([x, y + s * 127, 1328], [x, y + s * 127, 1460], 10, steel)
  }
  base.rod([-1070, y, 1495], [1120, y, 1495], 145, blue, undefined, 48)
  for (const x of [-923, -144, 386, 979]) {
    base.rod([x - 28, y, 1495], [x + 28, y, 1495], 195, blue, undefined, 40)
    metal.rod([x - 3, y, 1495], [x + 3, y, 1495], 197, rim, undefined, 40)
    bolts(metal, x + 27, y, 1495, 171, 12, 'x', 15)
    bolts(metal, x - 37, y, 1495, 171, 12, 'x', 15)
  }
  base.oval([120, y, 1495], [218, 205, 214], blue, undefined, 36, 22)
  base.rod([120, y, 1488], [120, y, 1740], 157, blue, undefined, 32, 115)
  base.rod([120, y, 1688], [120, y, 1734], 171, blue, undefined, 40)
  metal.rod([120, y, 1708], [120, y, 1713], 172, steel, undefined, 40)
  bolts(metal, 120, y, 1734, 138, 10, 'z', 15)
  base.box([120, y, 1820], [193, 199, 192], blue, undefined, 20)
  metal.rod([120, y, 1820], [120, y - 155, 1820], 69, iron, undefined, 28)
  metal.rod([120, y - 141, 1820], [120, y - 163, 1820], 100, rim, undefined, 32)
  bolts(metal, 120, y - 163, 1820, 80, 8, 'y', 10)
  metal.rod([120, y, 1885], [120, y, 1940], 67, brass, undefined, 22)
  base.box([32, y, 2025], [20, 25, 228], iron)
  for (let i = 0; i < 8; i++) marks.box([34, y - 13, 1954 + 15 * i], [i % 2 ? 14 : 22, 2, 3], chalk)
  enamel.box([120, y - 214, 1475], [222, 11, 101], iron, undefined, 5)
  marks.box([47, y - 221, 1475], [44, 5, 71], amber)
  for (let i = 0; i < 4; i++)
    marks.box([143, y - 221, 1501 - i * 17], [113 - 17 * (i % 3), 5, i === 0 ? 8 : 4], chalk)
  const needle = pressureGauge(body, root)
  body.finish('Pressure line', root)
  const lift = new Hardware()
  lift.steel.rod([0, 0, -185], [0, 0, 0], 31, steel, undefined, 22)
  lift.enamel.rod([0, 0, -10], [0, 0, 19], 53, orange, undefined, 20)
  const stem = lift.finish('Gate stem', root)
  const wheel = new Hardware()
  wheel.enamel.torus([0, 0, 0], 170, 17, red, undefined, yAxis, 88, 16)
  wheel.steel.rod([0, 0, 0], [0, 171, 0], 29, steel, undefined, 20)
  wheel.enamel.rod([0, -22, 0], [0, 50, 0], 53, red, undefined, 28)
  wheel.steel.rod([0, -23, 0], [0, -34, 0], 35, brass, undefined, 8)
  wheel.steel.rod([0, -34, 0], [0, -37, 0], 19, rim, undefined, 6)
  wheel.marks.box([0, -38, 0], [15, 2, 3.8], iron)
  for (let i = 0; i < 5; i++) {
    const a = ((i + 0.5) * Math.PI * 2) / 5
    wheel.enamel.rod(
      [Math.cos(a) * 42, 14, Math.sin(a) * 42],
      [Math.cos(a) * 169, 0, Math.sin(a) * 169],
      18,
      red,
      undefined,
      14,
      11,
    )
  }
  for (const a of [-0.54, -0.48, 0.48, 0.54]) {
    const x = 170 * Math.cos(a),
      z = 170 * Math.sin(a)
    wheel.marks.rod(
      [x - Math.sin(a) * 4, 0, z + Math.cos(a) * 4],
      [x + Math.sin(a) * 4, 0, z - Math.cos(a) * 4],
      17.6,
      chalk,
      undefined,
      20,
    )
  }
  const rotor = wheel.finish('V-17 • service wheel', root)
  const socket = new T.Object3D()
  socket.name = 'Rim grip'
  socket.position.x = 170
  socket.rotation.x = Math.PI / 2
  socket.userData.socket = 'rim'
  rotor.add(socket)
  const rail = new T.Object3D()
  rail.userData.socket = 'rail'
  rail.name = 'Rail grip'
  const grip = valve(0, p).rail
  rail.position.copy(grip.point)
  rail.quaternion.copy(grip.turn)
  root.add(rail)
  rotor.userData.drive = 'wheel'
  stem.userData.drive = 'stem'
  needle.userData.drive = 'needle'
  return (time: number) => {
    const { wheel, opened, pressure } = valve(time, p)
    rotor.position.copy(wheel.point)
    rotor.quaternion.copy(wheel.turn)
    stem.position.set(120, y, 1954 + 105 * opened)
    needle.rotation.y = (-92 + 192 * pressure) * deg
  }
}

function truss(parts: Hardware) {
  const { base, marks, steel: metal } = parts
  for (const y of [-1610, 526]) {
    for (const x of [-1325, 1325]) {
      iBeam(base, x, y, 1348, 152, 146, 2696, blue)
      base.box([x, y, 25], [261, 238, 50], iron)
      bolts(metal, x, y, 50, 123, 4, 'z', 19)
      base.box([x, y, 153], [171, 164, 203], iron)
      for (let i = 0; i < 4; i++) marks.box([x, y - 80, 365 + i * 95], [151, 10, 43], amber)
      base.box([x, y, 2600], [196, 210, 180], iron)
    }
    base.box([0, y, 2660], [2890, 123, 176], blue)
    for (const z of [2575, 2746]) base.box([0, y, z], [2890, 159, 16], iron)
    for (const s of [-1, 1]) base.rod([s * 1325, y, 2135], [s * 817, y, 2570], 32, blue)
  }
  base.box([0, -542, 2620], [82, 2290, 151], iron)
  for (const z of [2690, 2552]) base.box([0, -542, z], [212, 2290, 19], rim)
  metal.rod([790, 431, 2555], [1210, 431, 2555], 15, rim)
  for (const x of [815, 1185]) metal.rod([x, 431, 2555], [x, 510, 2625], 9, rim)
  metal.rod([812, 513, 2250], [1317, 513, 2250], 32, iron)
  for (const y of [-1420, 268]) base.box([0, y, 2552], [235, 45, 94], orange)
}

function station(parts: Hardware) {
  const { base, steel: metal, marks, enamel } = parts
  iBeam(base, -663, 1110, 416, 107, 99, 832, blue)
  base.box([-663, 1110, 17], [220, 182, 34], iron)
  bolts(metal, -663, 1110, 34, 103, 4, 'z')
  base.box([-663, 1110, 892], [342, 207, 177], iron, undefined, 12)
  base.box([-663, 1110, 978], [350, 216, 12], amber, undefined, 5)
  enamel.box([-615, 1097, 988], [101, 73, 6], graphite)
  marks.box([-615, 1097, 992], [93, 65, 3], '#588879')
  for (let i = 0; i < 5; i++) marks.box([-650 + i * 18, 1097, 994], [4, 24 + i * 7, 2], chalk)
  enamel.rod([-548, 1178, 983], [-548, 1178, 1011], 21, red, undefined, 16)
  base.rod([-725, 1160, 982], [-725, 1160, 1001], 31, iron, undefined, 16)
  const y = -1050
  for (const x of [-140, 140]) {
    iBeam(base, x, y, 263, 99, 330, 526, blue)
    base.box([x, y, 22], [188, 445, 44], iron)
  }
  base.box([0, y, 518], [467, 536, 84], iron)
  base.box([0, y, 584], [452, 510, 61], blue)
  metal.box([0, y, 623], [437, 474, 34], rim)
  // The foot of the cassette is 165.5 mm below its socket. The two
  // elastomer strips close the remaining distance to the machined seat.
  for (const x of [-69, 69]) {
    parts.rubber.box([x, y, 647.25], [51, 291, 14.5], graphite, undefined, 3)
    marks.box([x, y - 145, 647], [38, 2, 4], amber)
  }
  for (const s of [-1, 1]) {
    metal.box([-183, y + s * 78, 698], [35, 57, 132], rim)
    metal.rod([151, y + s * 124, 640], [151, y + s * 124, 659], 19, brass)
  }
  base.box([192, y - 90, 726], [34, 82, 178], blue, undefined, 6)
  metal.rod([175, y - 90, 810], [193, y - 90, 810], 46, brass, undefined, 20)
  enamel.box([0, y - 258, 583], [230, 7, 37], amber)
  for (let i = 0; i < 8; i++)
    marks.box([-89 + i * 26, y - 264, 583], [12, 4, 36], graphite, undefined, 1, rot(0, 21))
}

function cargo(parts: Hardware) {
  const { base, marks, steel: metal, rubber } = parts
  base.box([0, 0, -2], [205, 285, 279], blue, undefined, 21)
  metal.box([0, 0, -151], [205, 296, 29], rim)
  for (const s of [-1, 1]) {
    base.box([s * 100, 0, 0], [20, 232, 218], iron, undefined, 8)
    metal.rod([s * 103, 0, 0], [s * 134, 0, 0], 85, rim, undefined, 25)
    metal.rod([s * 134, 0, 0], [s * 143, 0, 0], 62, iron, undefined, 25)
    metal.rod([s * 144, 0, 0], [s * 145, 0, 0], 47, brass, undefined, 20)
    for (const q of [-1, 1]) {
      const x = s * 145,
        y = q * 179
      metal.rod([x, y, -109], [x, y, 109], 15, steel, undefined, 14)
      rubber.rod([x, y, -71], [x, y, 71], 18, graphite, undefined, 14)
      for (const z of [-108, 108]) {
        base.rod([s * 68, q * 106, z], [x, y, z], 21, orange, undefined, 12)
        metal.rod([x, y, z - 14], [x, y, z + 14], 22, brass, undefined, 8)
      }
    }
    for (let i = -2; i <= 2; i++) base.box([0, s * 143, 18 + i * 32], [158, 16, 14], iron)
    marks.box([0, s * 150, -80], [127, 4, 21], amber)
  }
  // The receiving boss sits beneath the gear spindle at full seating.
  metal.box([125, -90, -10], [38, 27, 42], brass, undefined, 3)
  metal.torus([0, 0, 173], 41, 10, brass, undefined, yAxis, 40, 12)
}

function buildHoist(root: T.Group, p: Mechanism) {
  const parts = new Hardware()
  truss(parts)
  station(parts)
  parts.finish('Field gantry', root)
  const power = new Hardware()
  power.enamel.rod([0, 0, 0], [0, 0, 124], 12, amber)
  power.rubber.rod([0, 0, 88], [0, 0, 192], 18, graphite)
  power.enamel.rod([0, 0, 190], [0, 0, 199], 19, red)
  const command = power.finish('Raise and lower', root)
  const trolley = new Hardware()
  trolley.base.box([0, 0, 0], [384, 327, 81], amber)
  for (const x of [-104, 104])
    for (const y of [-105, 105]) {
      trolley.steel.rod([x - 27, y, 74], [x + 27, y, 74], 42, iron)
      trolley.steel.rod([x - 29, y, 74], [x + 29, y, 74], 23, rim)
    }
  for (const y of [-139, 139]) {
    trolley.base.box([80, y, -108], [229, 27, 178], amber)
    trolley.marks.box([80, y * 1.105, -117], [134, 4, 55], iron)
    trolley.marks.box([80, y * 1.125, -117], [94, 4, 23], chalk)
  }
  const car = trolley.finish('Overhead trolley', root)
  const winding = new Hardware()
  winding.steel.rod([94, -116, 0], [94, 116, 0], 93, rim, undefined, 30)
  for (let y = -107; y <= 110; y += 11) winding.rubber.torus([94, y, 0], 94, 6, iron, undefined, yAxis, 36, 7)
  for (const y of [-117, 117]) {
    winding.base.rod([94, y - 7, 0], [94, y + 7, 0], 116, orange, undefined, 32)
    bolts(winding.steel, 94, y - 7, 0, 87, 6, 'y', 12)
  }
  winding.steel.rod([94, -164, 0], [94, 164, 0], 42, steel, undefined, 16)
  winding.marks.box([94, -166, 20], [9, 4, 28], iron)
  const winch = winding.finish('Winch drum', root)
  winch.position.x = -94
  // Local pivot at the shaft. Only the line changes length.
  const hub = new T.Group()
  hub.name = 'Drum shaft'
  hub.add(winch)
  root.add(hub)
  const line = new Hardware()
  line.steel.rod([0, 0, -1], [0, 0, 0], 7, rim, undefined, 12)
  const cable = line.finish('Taut fall', root)
  const hoisted = new Hardware()
  hoisted.base.rod([0, 0, 22], [0, 0, 100], 37, amber, undefined, 16)
  hoisted.steel.rod([0, 0, 96], [0, 0, 142], 19, rim, undefined, 8)
  hoisted.rubber.rod([0, 0, 45], [0, 0, 66], 39, iron, undefined, 16)
  // The fork descends around the eye. Its captive cross pin can only
  // enter after the fork has settled and leaves before the hook rises.
  for (const y of [-24, 24]) {
    hoisted.base.box([0, y, 8], [25, 14, 55], amber, undefined, 5)
    hoisted.steel.torus([0, y, -19], 14, 4, iron, undefined, yAxis, 24, 8)
  }
  hoisted.steel.rod([0, 27, -19], [0, 105, -19], 15, rim, undefined, 16)
  hoisted.base.rod([0, 41, -19], [0, 81, -19], 17, amber, undefined, 16)
  const hook = hoisted.finish('Travel hook', root)
  const keeper = new Hardware()
  keeper.steel.rod([0, -40, 0], [0, 41, 0], 11, steel, undefined, 20)
  keeper.enamel.rod([0, -43, 0], [0, -39, 0], 9, red, undefined, 16)
  keeper.marks.rod([0, -44, 0], [0, -43, 0], 4, chalk, undefined, 12)
  const pin = keeper.finish('Captive lifting pin', root)
  const part = new Hardware()
  cargo(part)
  const load = part.finish('Pump cassette', root)
  const lockParts = new Hardware()
  const gear = new Hardware()
  gear.steel.rod([-66, 0, 0], [-10, 0, 0], 33, iron, undefined, 32)
  gear.steel.rod([-47, 0, 0], [-35, 0, 0], 46, brass, undefined, 32)
  for (let i = 0; i < 24; i++) {
    const a = 15 * i
    gear.steel.box(
      [-41, -48 * Math.sin(a * deg), 48 * Math.cos(a * deg)],
      [12, 7, 9],
      steel,
      undefined,
      1,
      rot(a),
    )
  }
  gear.marks.box([-41, -52, 0], [13, 5, 10], red)
  gear.base.rod([-30, -33, 0], [-30, -33, 45], 10, amber)
  const gearDrive = gear.finish('Ratchet drive', root)
  const plungerParts = new Hardware()
  plungerParts.steel.rod([0, 0, 0], [65, 0, 0], 10, steel, undefined, 16)
  plungerParts.enamel.rod([0, 0, 0], [5, 0, 0], 12, red, undefined, 16)
  const plunger = plungerParts.finish('Locking plunger', root)
  lockParts.steel.rod([-23, 0, 0], [10, 0, 0], 37, steel, undefined, 24)
  lockParts.steel.rod([10, 0, 0], [15, 0, 0], 28, iron, undefined, 24)
  lockParts.enamel.rod([15, 0, 0], [19, 0, 0], 15, red, undefined, 12)
  lockParts.steel.box([-23, 0, 43], [26, 17, 9], iron, undefined, 2)
  lockParts.enamel.rod([0, 0, -15], [0, 0, 95], 19, red)
  lockParts.rubber.rod([0, 0, 79], [0, 0, 188], 16, graphite)
  lockParts.enamel.rod([0, 0, 183], [0, 0, 193], 17, red)
  const latch = lockParts.finish('Safety latch', root)
  const grip = (parent: T.Group, name: string, point: Point, yaw: number) => {
    const target = new T.Object3D()
    target.name = name
    target.userData.socket = name
    target.position.set(...point)
    target.quaternion.copy(rot(0, 0, yaw)).multiply(rot(90))
    parent.add(target)
  }
  for (const s of [-1, 1]) {
    const hand = s === 1 ? 'Right' : 'Left'
    grip(load, hand + ' carrier handle', [-145, -s * 179, 0], -90)
    grip(load, hand + ' receiver handle', [145, s * 179, 0], 90)
  }
  grip(command, 'Winch command', [0, 0, 144], 180)
  grip(latch, 'Latch', [0, 0, 135], 90)
  load.userData.transfers = [
    { time: 11, from: 'carrier', to: 'receiver' },
    { time: 14, from: 'receiver', to: 'hoist' },
    { time: 17 + p.hoistTime, from: 'hoist', to: 'base' },
  ]
  const confirmed = new Hardware()
  confirmed.luminous.box([0, 0, 0], [66, 18, 25], '#82e1aa')
  const light = confirmed.finish('Seat confirmed', root)
  light.position.set(139, -1324, 586)
  for (const [drive, node] of Object.entries({ command, load, hook, pin, car, hub, cable }))
    node.userData.drive = drive
  return (time: number) => {
    const h = hoist(time, p)
    command.position.copy(h.controller.point)
    command.quaternion.copy(h.controller.turn)
    load.position.copy(h.load.point)
    load.userData.driver = h.owner
    hook.position.copy(h.hook.point)
    pin.position.copy(h.pin.point)
    car.position.set(0, h.load.point.y, 2524)
    hub.position.set(94, h.load.point.y, 2490)
    hub.rotation.y = h.drum
    cable.position.set(0, h.load.point.y, 2490)
    cable.scale.z = h.length
    latch.position.copy(h.socket.point)
    latch.quaternion.copy(h.socket.turn)
    gearDrive.position.copy(h.socket.point)
    gearDrive.rotation.x = h.latch * 78 * deg
    plunger.position.set(178 - 34 * h.latch, h.socket.point.y, h.socket.point.z)
    light.scale.setScalar(Math.max(0.0001, h.latch))
  }
}

export function makeMechanism(options: MechanismInput = {}) {
  const p = mechanismSchema.parse(options)
  const root = new T.Group()
  root.name = p.kind === 'valve' ? 'V-17 service platform' : 'Mobile hoist'
  const move = p.kind === 'valve' ? buildValve(root, p) : buildHoist(root, p)
  const cloth = fabric(p)
  const flap = cloth.attach(root)
  const inspect = (seconds: number) =>
    p.kind === 'valve' ? valveInspection(seconds, p) : hoistInspection(seconds, p)
  const seek = (
    seconds: number,
    wind = 0,
    _eye?: Point,
    direction = 225,
    _link?: unknown,
    weather?: Weather,
  ) => {
    move(seconds)
    flap(seconds, wind, direction, weather)
  }
  seek(0)
  return { root, seek, inspect, simulation: { reset: cloth.reset, status: cloth.status } }
}
