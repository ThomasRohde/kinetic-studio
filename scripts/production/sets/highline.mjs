// An original ropeway built from dimensions and Studio primitives. No reference project is loaded.
import { set, cam } from './kit.mjs'
import { surround } from './wild.mjs'
const scene = set('RECLAMATION  /  Highline', 'forest-highline', 78)
const { d, box, beam, ring, cylinder, group, mat, paint, mark, shot, save } = scene
const perch = [16100, -3360, 49340]
const { flightCam } = surround(
  scene,
  perch,
  -103,
  [
    { center: [20400, -44050], to: [17180, -44970], radius: 4710, layer: 'tree' },
    { center: [18500, -24700], radius: 480, layer: 'cover' },
    { center: [21000, -31100], to: [23910, -31600], radius: 840, layer: 'tree' },
    { center: [40000, -24800], to: [61000, -22800], radius: 1750, layer: 'rock' },
  ],
  'autumn',
)
const age = (k, n, seed = 93) =>
  paint(
    k,
    n,
    seed,
    0.86,
    { style: 'abandoned', scale: 1.41, direction: 86, grime: 0.72, interaction: 0.9 },
    512,
  )
mat('rust', '#934c29', 0.74, 0.19, age('oxidation', 2510))
mat('oxide', '#662e1e', 0.67, 0.24, age('scratchedPaint', 2050, 147))
mat('faded', '#e5b758', 0.58, 0.22, age('paintedSteel', 1820, 198))
mat('chalk', '#c8bc95', 0.65, 0.18, age('scratchedPaint', 2050, 147))
mat('iron', '#364240', 0.59, 0.48, age('scratchedPaint', 2050, 147))
mat('stone', '#837962', 0.91, 0.04, age('concrete', 3290, 789))
mat('moss', '#596136', 0.9, 0.05, age('dust', 2850, 121))
mat('rope', '#242731', 0.63, 0.37)
mat('windows', '#304046', 0.23, 0.53)
mat('dark', '#291c18', 0.6, 0.38)
mat('metal', '#8f7961', 0.39, 0.7)
mat('lens', '#9e3221', 0.45, 0.32)
const shaft = [90, 0, 0]
function drum(x, y, z, r) {
  cylinder('Axle', 'iron', [x, y, z], r * 0.25, 2520, shaft)
  cylinder('Hub', 'oxide', [x, y, z], r * 0.39, 1520, shaft)
  for (const s of [-1, 1]) {
    const a = y + s * 561
    ring('Rim', 'faded', [x, a, z], r, 156, shaft, 64)
    ring('Cable groove', 'iron', [x, y + s * 201, z], r * 0.963, 225, shaft, 64)
    cylinder('Bearing cover', 'faded', [x, y + s * 1235, z], r * 0.26, 390, shaft)
    for (let i = 0; i < 12; i++) {
      const t = (Math.PI * i) / 6
      const radial = (l, depth) => [x + l * Math.cos(t), y + s * depth, z + l * Math.sin(t)]
      beam('Cast spoke', i % 3 ? 'oxide' : 'rust', radial(r * 0.33, 505), radial(r * 0.986, 505), 232, 284)
      cylinder('Stud', 'metal', radial(r * 0.206, 1458), 53, 72, shaft, 6)
    }
  }
}
for (const [id, X, h] of [
  ['north', 16100, 42300],
  ['south', -48900, 26600],
]) {
  group(id, (id === 'north' ? '01' : '02') + ' / Trestle', [X, 0, 0])
  for (const s of [-1, 1])
    for (const side of [-1, 1]) {
      const y = side * 6630,
        x = s * 8070
      box('Shoe', 'stone', [x, y, 935], [4200, 3500, 2150])
      box('Moss cap', 'moss', [x, y, 2040], [4290, 3580, 143])
      box('Seat', 'iron', [x, y, 2180], [2980, 2530, 346])
      const point = (t) => [s * (8070 - 5950 * t), side * (6630 - 3640 * t), 2180 + t * (h - 2180)]
      const levels = id === 'north' ? 7 : 5
      beam('Principal', 'oxide', point(0), point(1), 874, 816)
      for (let i = 0; i < levels; i++) {
        const v = i / levels
        const a = point(v),
          b = point((i + 1) / levels)
        box('Gusset', 'faded', a, [1100, 1050, 576])
        if (s === 1) {
          beam('Cross tie', 'iron', a, [-a[0], a[1], a[2]], 349)
          beam('Lacing', 'rust', i % 2 ? a : b, i % 2 ? [-b[0], b[1], b[2]] : [-a[0], a[1], a[2]], 209)
        }
        if (side === 1) {
          beam('Lateral', 'oxide', a, [a[0], -a[1], a[2]], 290)
          beam('Diagonal', 'iron', i % 2 ? a : b, i % 2 ? [b[0], -b[1], b[2]] : [a[0], -a[1], a[2]], 159)
        }
      }
    }
  box('Head beam', 'rust', [0, 0, h - 1415], [11980, 11780, 1030])
  for (const s of [-1, 1]) {
    box('Platform lip', 'faded', [0, s * 5925, h - 1415], [12150, 260, 512])
    box('Plummer block', 'iron', [0, s * 3260, h - 306], [2300, 2170, 1480])
    drum(0, s * 5450, h + 2710, 3290)
    for (let i = -1; i <= 1; i++) cylinder('Handrail', 'chalk', [3900 * i, s * 5690, h - 163], 58, 1460)
    cylinder('Guard', 'chalk', [0, s * 5690, h + 545], 65, 9590, [0, 90, 0])
    for (const x of [-2210, 2210]) beam('Guide', 'iron', [x, s * 3010, h - 260], [0, s * 3490, h + 2650], 517)
    cylinder('Cross shaft', 'dark', [0, s * 3490, h + 2710], 790, 4780, shaft)
  }
  if (id === 'north') {
    cylinder('Lamp stanchion', 'iron', [0, -3360, h + 4560], 133, 4400)
    cylinder('Beacon', 'lens', [0, -3360, h + 6580], 286, 642)
    cylinder('Rain cap', 'iron', [0, -3360, h + 6950], 386, 180)
  }
}
group('tram', '03 / The last skip')
const ropePoint = (t, y) => [-48900 + t * 65000, y, 32594 + t * 15700 - 6270 * Math.sin(Math.PI * t)]
for (const side of [-1, 1]) {
  const y = side * 5450
  for (let k = 0; k < 36; k++)
    beam('Locked rope', 'rope', ropePoint(k / 36, y), ropePoint((k + 1) / 36, y), 163)
  for (const [x, z] of [
    [-48900, 29310],
    [16100, 45010],
  ])
    beam('Return', 'rope', [x, y, z - 3190], [x < 0 ? -87300 : 71100, y, 5570], 139)
}
const [cx, cy, cz] = ropePoint(23 / 36, -5450)
group('cage', '04 / The missing haul', [cx, cy, cz])
box('Clamp', 'iron', [0, 0, 0], [2900, 640, 760], [0, -19, 0])
for (const s of [-1, 1]) {
  beam('Dropper', 'oxide', [0, 0, 0], [0, s * 2180, -4360], 313)
  box('Hopper', 'faded', [0, s * 2260, -5460], [6220, 175, 3260])
  box('Lettering', 'iron', [0, s * 2350, -5960], [6280, 56, 440])
  box('Lip', 'rust', [0, s * 2210, -3820], [6450, 300, 190])
  for (let i = -2; i <= 2; i++) box('Rib', 'rust', [i * 1440, s * 2410, -5460], [151, 178, 3260])
  box('End plate', 'oxide', [s * 3020, 0, -5460], [194, 4480, 3260])
}
box('Bed', 'iron', [0, 0, -7140], [6210, 4490, 220])
group('house', '05 / Winding house', [71100, 0, 0])
box('Machine bed', 'stone', [0, 0, 1800], [20000, 21000, 4000])
box('Walls', 'rust', [0, 0, 7820], [18500, 19500, 8100])
box('Clerestory', 'windows', [0, 0, 12900], [18500, 19500, 2180])
box('Roof', 'iron', [0, 0, 14180], [20400, 21400, 430])
for (let i = -6; i <= 6; i++) {
  box('Rib', 'oxide', [i * 1410, -9790, 8750], [179, 180, 10230])
  box('Glazing bar', 'iron', [9260, i * 1470, 12890], [165, 185, 2250])
}
for (let i = 0; i < 3; i++) {
  const x = -5400 + i * 5400
  cylinder('Flue', 'dark', [x, 3800, 17200], 1150, 7700)
  for (let k = 0; k < 4; k++) ring('Hoop', 'rust', [x, 3800, 14000 + k * 2110], 1180, 121)
}
for (const sign of [-1, 1]) drum(1600, sign * 11100, 5500, 3840)
group('entrance', '06 / Rails into the grass')
for (const x of [18000, 21380]) {
  box('Rail', 'iron', [x, -11900, 111], [181, 22170, 230])
  box('Head', 'rust', [x, -11900, 246], [316, 22170, 72])
}
for (let i = 0; i < 20; i++) box('Sleeper', 'oxide', [19690, -22400 + i * 1090, 12], [4640, 324, 160])
shot(
  'border',
  'Autumn',
  5,
  cam([20400, -44050, 1030], [20200, -52700, 780], 33),
  cam([17180, -44970, 1650], [20520, -53100, 1510], 29),
)
shot(
  'bark',
  'Birch',
  10,
  cam([21180, -31450, 1700], [22750, -29748, 2050], 27),
  cam([22515, -31370, 2840], [22710, -29790, 3130], 31),
)
shot(
  'grass',
  'Rails in the grass',
  15.5,
  cam([18500, -24700, 370], [23100, -22500, 800], 38),
  cam([19400, -24200, 740], [19200, -19000, 450], 43),
)
shot(
  'foundation',
  'Moss and stone',
  21,
  cam([29260, -16830, 2730], [24600, -6800, 3000], 29),
  cam([28450, -13150, 1470], [23960, -6350, 2080], 36),
)
shot(
  'wind',
  'Between the legs',
  26,
  cam([17900, -14300, 1440], [16310, 0, 4230], 39),
  cam([19200, -12000, 2680], [16300, 0, 16790], 43),
)
shot(
  'bucket',
  'Last load',
  31.5,
  cam([-11510, -23770, 29500], [cx, cy, cz - 3890], 28),
  cam([1240, -19540, 25400], [cx, cy, cz - 5040], 29),
)
shot(
  'cable',
  'High line',
  36,
  cam([-22000, -52200, 22500], [-21000, -1000, 24100], 44),
  cam([-7600, -41810, 29660], [-3640, -6540, 27200], 38),
)
shot(
  'crown',
  'The return wheel',
  40.75,
  cam([23120, -18340, 42000], [16100, -5410, 45000], 33),
  cam([17550, -13490, 47710], [16100, -5450, 47000], 36),
)
shot(
  'raven',
  'The highest branch',
  44.5,
  flightCam(41, [1120, -1075, 523], 29),
  flightCam(44, [746, -1290, 279], 32),
)
shot(
  'wing',
  'Above it all',
  47.75,
  flightCam(44.5, [1450, -3980, 1560], 32),
  flightCam(47.75, [1880, -8690, 1980], 31),
)
shot('lift', 'East', 53, flightCam(47.75, [2720, -11200, 690], 31), flightCam(53, [8880, -25480, 8190], 32))
shot(
  'flue',
  'Silent works',
  58,
  cam([92700, -31210, 17930], [70740, 0, 12450], 32),
  cam([84700, -28810, 9280], [69000, 0, 8440], 33),
)
shot(
  'iron',
  'Spokes',
  64,
  cam([77870, -17580, 5810], [72700, -11100, 5590], 37),
  cam([72400, -17100, 4380], [73000, -11100, 5200], 33),
)
shot(
  'ground',
  'Right of way',
  69,
  cam([67300, -28660, 1550], [57900, -22650, 1290], 29),
  cam([65500, -31900, 2180], [59100, -22900, 1470], 32),
)
shot(
  'reveal',
  'Highline',
  78,
  cam([93000, -131000, 27300], [9400, 0, 21400], 32),
  cam([119000, -174000, 53500], [2840, 0, 21900], 32),
)
for (const s of d.shots) if (['wing', 'lift'].includes(s.id)) s.follow = { ids: ['rook'], mode: 'dolly' }
d.camera = d.shots.at(-1).to
mark('cage', 'The ore skip', d.shots[5].to)
mark('drum', 'The winding drum', d.shots[12].from)
mark('overview', 'Highline', d.camera)
await save(process.argv[2] || '.test/living/projects/highline.kinetic.json')
