import { set, cam, load } from './kit.mjs'
const { stationPeople, stationMechanism } = await load('living/people/schema')
const { d, actor, audio, shot, mark, mat, paint, group, box, cylinder, ring, beam, save } = set(
  'FIELD STATION',
  'field-station-24',
  42,
)
d.climate = {
  direction: 214,
  speed: 2.1,
  gust: 0.23,
  mist: 0.48,
  keys: [
    { time: 5, speed: 3.6 },
    { time: 14, speed: 1.55 },
    { time: 25, speed: 5.1 },
    { time: 40, speed: 1.3 },
  ],
}
Object.assign(d.lighting, {
  environment: 'showroom',
  intensity: 1.1,
  envIntensity: 0.68,
  azimuth: 123,
  elevation: 29,
  exposure: 0.99,
  background: '#788f9d',
  bloom: { enabled: true, strength: 0.16, threshold: 1.28 },
})
actor('lift', 'MH-7  /  Lifting frame', 'mechanism', stationMechanism)
actor(
  'omar',
  'Omar  /  Carrier',
  'person',
  {
    ...stationPeople[0],
    textile: 'waxed',
    trousers: '#295963',
    tape: '#ffe3a2',
    gloveColor: '#c28242',
    cues: [
      { time: 2, expression: 0.2 },
      { time: 8, expression: 0.06 },
      { time: 12, expression: 0.45 },
      { time: 14, expression: 0.1 },
      { time: 38, expression: 0.62 },
    ],
  },
  undefined,
  undefined,
  'lift',
)
actor(
  'maya',
  'Maya  /  Winch',
  'person',
  {
    ...stationPeople[1],
    helmetColor: '#fbfaf0',
    trousers: '#21354b',
    gloveColor: '#403634',
    fit: 1.025,
    cues: [
      { time: 11.5, mouth: 0, expression: 0.12 },
      { time: 13, mouth: 0 },
      { time: 13.12, mouth: 0.49 },
      { time: 13.21, mouth: 0.24 },
      { time: 13.35, mouth: 0.86 },
      { time: 13.55, mouth: 0.12 },
      { time: 13.8, mouth: 0.65 },
      { time: 14.1, mouth: 0.33 },
      { time: 14.25, mouth: 0, expression: 0.27 },
      { time: 17, expression: 0 },
      { time: 38.2, expression: 0.66 },
    ],
  },
  undefined,
  undefined,
  'lift',
)
actor(
  'ivar',
  'Ivar  /  Fitter',
  'person',
  {
    ...stationPeople[2],
    tool: true,
    helmetColor: '#b9d1db',
    suit: '#d44931',
    trousers: '#86382e',
    tape: '#f3edc6',
    gloveColor: '#543725',
    fit: 1.015,
    cues: [
      { time: 9, expression: 0.16 },
      { time: 10, expression: 0.04 },
      { time: 25, expression: 0.18 },
      { time: 33, expression: 0.03 },
      { time: 37.5, expression: 0 },
      { time: 39, expression: 0.55 },
    ],
  },
  undefined,
  undefined,
  'lift',
)
d.sound.mix = { room: 0.21, spatial: 0.85, seed: 5295 }
audio('lift', -3, 'castIron')
for (const id of ['omar', 'maya', 'ivar']) audio(id, id === 'maya' ? -5 : -3, 'steel', { ground: 'steel' })
mat('floor', '#626f78', 0.68, 0.37, paint('floor', 590, 713, 0.6))
mat('cabin', '#405c69', 0.48, 0.46, paint('scratchedPaint', 520, 261, 0.33))
mat('plate', '#a8aba5', 0.44, 0.32, paint('paintedSteel', 840, 83, 0.26))
mat('ral', '#ffaf23', 0.47, 0.31, paint('powderCoat', 400, 13, 0.44))
mat('vermilion', '#c74124', 0.37, 0.35, paint('scratchedPaint', 300, 77, 0.36))
mat('oak', '#955d3f', 0.68, 0.04, paint('canvas', 70, 124, 0.12))
mat('steel', '#81919d', 0.27, 0.85)
mat('rubber', '#202934', 0.64, 0.08)
mat('graphite', '#1c323e', 0.38, 0.47)
mat('white', '#f8f6dd', 0.52, 0.07)
mat('light', '#ffe6c0', 0.18, 0.16, { emissive: '#ffbc6a', emissiveIntensity: 4.7 })
mat('sky', '#e7f2fe', 0.24, 0.19, { emissive: '#afd0ee', emissiveIntensity: 1.85 })
mat('led', '#bcffcf', 0.18, 0.21, { emissive: '#82fcca', emissiveIntensity: 3.7 })
group('deck', '04  /  Slip-resistant apron')
box('Foundation', 'graphite', [0, 0, -147], [21000, 17000, 200])
for (let i = -5; i < 5; i++) {
  box('Tread plate', 'floor', [1045 + 2090 * i, 0, -23.5], [2082, 16700, 47])
  for (let j = -2; j < 3; j++)
    for (const side of [-1, 1])
      cylinder(
        'Flush fixing',
        'steel',
        [1045 + 2090 * i + side * 970, j * 1920 + 460, 0.4],
        13,
        1,
        undefined,
        8,
      )
}
for (const y of [-1890, 770])
  for (const x of [-3175, 0, 3175]) box('Lift clearance', 'ral', [x, y, 1], [3100, 56, 2])
for (const s of [-1, 1]) {
  box('Safe lane', 'white', [s * 1700, -1610, 1], [58, 480, 2])
  for (let i = 0; i < 5; i++)
    box('High visibility', 'ral', [s * (2200 + i * 138), -1690, 1], [69, 371, 2], [0, 0, 29])
}
group('shelter', '05  /  Glazed field shelter')
for (const s of [-1, 1]) {
  const y = s * 4890
  box('Sill', 'cabin', [0, y, 475], [16800, 140, 950])
  box('Dado', 'ral', [0, y - s * 73, 751], [16800, 8, 66])
  box('Rib', 'graphite', [0, y, 989], [16800, 175, 79])
  box('Opal glass', 'sky', [0, y + s * 69, 2490], [16600, 44, 2928])
  for (let x = -8160; x <= 8200; x += 680) box('Mullion', 'cabin', [x, y - 24, 2480], [51, 120, 3010])
  for (const z of [1660, 2910, 3860]) box('Transom', 'graphite', [0, y, z], [16800, 180, 51])
  for (const z of [2580, 2670]) cylinder('Copper line', 'oak', [0, y - s * 112, z], 32, 16200, [0, 90, 0])
  for (let i = -3; i <= 3; i++) {
    const x = i * 2440
    box('Upright', 'graphite', [x, y - s * 235, 2070], [148, 186, 4140])
    beam('Knee brace', 'cabin', [x, y - s * 235, 3000], [x, y - s * 1330, 4030], 126)
    box('Foot', 'plate', [x, y - s * 235, 260], [238, 242, 520])
    box('Amber band', 'ral', [x, y - s * 235, 482], [249, 253, 42])
  }
  box('Roof ribbon', 'plate', [0, s * 3550, 4180], [17500, 2600, 122])
  for (const x of [-2100, 2100])
    for (const y2 of [2020, 3100]) {
      cylinder('Pendant', 'rubber', [x, s * y2, 3630], 10, 1040)
      box('Reflector', 'cabin', [x, s * y2, 3120], [1440, 240, 90])
      box('Task strip', 'light', [x, s * y2, 3070], [1330, 181, 14])
    }
}
for (const x of [-7850, 7850]) {
  box('End wall', 'cabin', [x, 0, 2090], [185, 9750, 4180])
  box('Shutter', 'plate', [x - Math.sign(x) * 109, 0, 1695], [36, 3880, 3390])
  for (let k = 0; k < 23; k++)
    box('Roll slat', 'steel', [x - Math.sign(x) * 134, 0, 103 + 144 * k], [21, 3890, 12])
}
for (let x = -7320; x <= 7320; x += 2440) box('Roof truss', 'cabin', [x, 0, 4030], [149, 9880, 221])
// A framed seven-segment 07 plate. All markings are editable solids.
function sign(x, y, z, scale, number) {
  const size = scale
  const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgcde', 'abc', 'abcdefg', 'abcdfg']
  box('Bay ' + number, 'graphite', [x, y, z], [780 * size, 36 * size, 410 * size])
  for (const [k, n] of [...number].entries()) {
    for (const c of digits[Number(n)]) {
      const horizontal = 'agd'.includes(c)
      const dx = (k - 0.5) * 250 + (horizontal ? 0 : 'bc'.includes(c) ? 92 : -92)
      const dz = horizontal ? { a: 150, g: 0, d: -150 }[c] : 'bf'.includes(c) ? 75 : -75
      box(
        'Stencil ' + c,
        'white',
        [x + dx * size, y - 22 * size, z + dz * size],
        (horizontal ? [168, 6, 36] : [36, 6, 116]).map((a) => a * size),
      )
    }
  }
  box('Safety red', 'vermilion', [x - 349 * size, y - 23 * size, z], [65 * size, 6 * size, 410 * size])
}
sign(2830, 4530, 2160, 1.67, '07')
sign(-3430, 4530, 2230, 1.26, '06')
sign(-900, -1700, 2660, 0.37, '07')
group('stores', '06  /  Stores and charging')
for (const x of [-3410, 3240]) {
  const y = 3130
  box('Bench', 'oak', [x, y, 894], [2820, 778, 94])
  for (const s of [-1, 1])
    for (const t of [-1, 1]) box('Column', 'cabin', [x + s * 1240, y + t * 296, 425], [70, 70, 850])
  box('Peg board', 'graphite', [x, y + 342, 1430], [2680, 58, 979])
  box('Work light', 'light', [x, y + 211, 1925], [2250, 65, 57])
  for (let i = 0; i < 10; i++) {
    const q = x - 955 + i * 201,
      w = 94 + i * 15
    box('Handle', 'steel', [q, y + 294, 1410], [32, 33, w + 129])
    ring('Ring spanner', 'steel', [q, y + 294, 1410 + w / 2 + 68], 28 + i * 2, 11, [90, 0, 0], 16)
    box('Insulation', i % 3 ? 'vermilion' : 'ral', [q, y + 294, 1360 - w / 2], [46, 46, 137])
  }
  for (let i = 0; i < 5; i++) {
    box('Steel drawer', 'cabin', [x + 242, y, 140 + i * 149], [1140, 661, 143])
    box('Pull', 'steel', [x + 242, y - 342, 156 + i * 149], [527, 36, 23])
  }
  for (let i = 0; i < 4; i++) {
    const q = x - 1130 + i * 280
    cylinder('Machine oil', 'vermilion', [q, y - 67, 1046], 83, 210)
    cylinder('Cap', 'rubber', [q, y - 67, 1170], 46, 39)
    cylinder('Part number', 'white', [q, y - 67, 1033], 85, 75)
  }
}
function casework(id, x, y, h, a, tone) {
  group(id, '07  /  Service case', [x, y, h], [0, 0, a])
  box('Transit box', tone, [0, 0, 231], [978, 506, 402])
  box('Lid', tone, [0, 0, 501], [996, 523, 118])
  box('Seal', 'rubber', [0, 0, 437], [998, 524, 11])
  for (const s of [-1, 1]) {
    box('Skid', 'rubber', [s * 363, 0, 16], [112, 475, 32])
    box('Buckle', 'graphite', [s * 342, -276, 428], [95, 53, 161])
    box('Catch', 'steel', [s * 342, -307, 439], [68, 13, 87])
    box('Webbing', 'graphite', [s * 342, 0, 565], [86, 510, 24])
  }
  box('Label', 'white', [0, -257, 298], [238, 11, 101])
  for (let i = 0; i < 11; i++)
    box('Inventory', 'graphite', [-91 + i * 17, -264, 301], [5 + (i % 3) * 4, 4, 62])
}
casework('cargo1', -2200, -2550, 0, -11, 'vermilion')
casework('cargo2', -2200, -2550, 579, -11, 'graphite')
casework('cargo3', 2640, -2270, 0, 7, 'ral')
for (let i = 0; i < 3; i++) {
  const x = 2600 + i * 698,
    y = 1610
  group('supply' + i, '08  /  Return drums', [x, y, 0])
  cylinder('Drum', i === 0 ? 'vermilion' : 'cabin', [0, 0, 508], 308, 1016, undefined, 48)
  for (const z of [57, 347, 716, 976]) ring('Hoop', 'steel', [0, 0, z], 307, 18)
  cylinder('Hazard stripe', 'white', [0, 0, 805], 309, 94)
  cylinder('Cap', 'steel', [182, 0, 1030], 65, 31)
}
// Every cut is on a source frame. Front and reverse angles stay outside the load.
shot(
  'arrival',
  'Shift change',
  4,
  cam([-4760, -2780, 1140], [-2040, 0, 1010], 38),
  cam([-3270, -2270, 1450], [-1420, 0, 1160], 38),
)
shot(
  'carry',
  'Two hands',
  7.5,
  cam([-474, -1640, 1320], [-1510, 0, 1340], 35),
  cam([74, -1810, 1010], [-377, 0, 1340], 42),
)
shot(
  'ready',
  'Take station',
  9.75,
  cam([-154, -3590, 1840], [0, 380, 1200], 29),
  cam([-497, -3090, 1680], [0, 310, 1140], 32),
)
shot(
  'exchange',
  'Transfer',
  12.75,
  cam([165, -1220, 1450], [0, 0, 1080], 30),
  cam([-285, -1040, 1325], [0, 0, 1060], 30),
)
shot(
  'call',
  'Call the lift',
  15.5,
  cam([-235, 230, 1540], [-550, 1530, 1420], 27),
  cam([-290, 315, 1490], [-551, 1530, 1440], 25),
)
shot(
  'claw',
  'Take the weight',
  18.5,
  cam([-175, -712, 1480], [0, 0, 1290], 32),
  cam([202, -851, 1250], [0, 0, 1340], 34),
)
shot(
  'rise',
  'Under tension',
  22,
  cam([-515, -2870, 770], [-45, 50, 1280], 35),
  cam([-226, -2810, 1270], [-55, -123, 1460], 36),
)
shot(
  'dolly',
  'On the rail',
  24.5,
  cam([1204, -1840, 2120], [0, -207, 2440], 32),
  cam([831, -2080, 2490], [0, -796, 2440], 32),
)
shot(
  'track',
  'Guide it home',
  28.5,
  cam([-840, -2860, 1520], [150, -646, 1340], 35),
  cam([-810, -3080, 1230], [180, -1070, 1250], 36),
)
shot(
  'stop',
  'Land',
  31.75,
  cam([-736, -2220, 1040], [0, -1050, 919], 32),
  cam([-422, -2190, 736], [0, -1050, 854], 33),
)
shot(
  'kneel',
  'The last check',
  34,
  cam([910, -2950, 1210], [364, -1060, 951], 39),
  cam([272, -2660, 790], [370, -1040, 918], 41),
)
shot(
  'latch',
  'Safety on',
  38,
  cam([619, -1890, 1011], [155, -1190, 882], 33),
  cam([452, -1850, 763], [153, -1190, 862], 34),
)
shot(
  'release',
  'Three pairs of hands',
  42,
  cam([-540, -2870, 1310], [0, -400, 1140], 39),
  cam([511, -4210, 1790], [0, -281, 1240], 35),
)
d.camera = cam([120, -3350, 1690], [0, 120, 1260], 35)
mark('assembly', 'Crew from the gate', d.camera)
mark('handoff', 'Transfer at 11 s', cam([0, -1110, 1630], [0, 0, 1060], 34))
mark('hook', 'Hook alignment at 14 s', cam([-338, -700, 1440], [0, 0, 1260], 29))
mark('plan', 'Plan and suspended path', cam([17, -530, 4050], [0, -520, 930], 48))
mark('seat', 'Final landing at 31 s', cam([905, -1990, 885], [0, -1060, 790], 27))
await save(process.argv[2] || '.test/living/projects/field.kinetic.json')
