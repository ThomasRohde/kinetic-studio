// The closed vehicle is our assembly drawing, in mm. -Y is forward.
// Every part is located in that drawing, then expressed in the local frame
// of its actual parent. All movements use ordinary public Kinetic commands.
export function kestrel(wheel) {
  const batches = []
  let edits = []
  const send = (label) => {
    batches.push({ label, commands: edits })
    edits = []
  }
  const add = (node) => edits.push({ op: 'create', node })
  const key = (n, property, frames, name) => {
    edits.push({
      op: 'motion',
      motion: {
        kind: 'keys',
        id: name ?? n.id + '-' + property,
        targetId: n.id,
        property,
        keys: frames.map(([time, value, interpolation = 'smooth']) => ({
          time,
          value,
          ...(Array.isArray(interpolation) ? { bezier: interpolation } : { interpolation }),
        })),
        pingPong: { hold: frames.at(-1)[0] > 9 ? [10.85, 11.15] : [9, 13], returnEnd: 22 },
      },
    })
  }
  const angle = (n, ...frames) => key(n, 'rotation', frames)
  const rx = (n, ...frames) => angle(n, ...frames.map(([t, x, k]) => [t, [x, 0, 0], k]))
  const slide = (n, ...frames) =>
    key(
      n,
      'position',
      frames.map(([t, p, k]) => [t, plus(n.rest, p), k]),
    )
  const plus = (p, q) => p.map((x, i) => +(x + q[i]).toFixed(4))
  const minus = (p, q) => p.map((x, i) => +(x - q[i]).toFixed(4))
  const zero = [0, 0, 0]
  const sideName = (s) => (s === 1 ? '_R' : s === -1 ? '_L' : '')
  const handed = (p, s) => [s === -1 ? -p[0] : p[0], p[1], p[2]]
  const title = (name, s) => name + (s === 1 ? ' · R' : s === -1 ? ' · L' : '')
  function joint(code, name, parent, p, s = parent?.s ?? 0) {
    const id = code + sideName(s)
    const origin = handed(p, s)
    const rest = minus(origin, parent?.origin ?? zero)
    add({ id, name: title(name, s), parentId: parent?.id ?? null, position: rest })
    return { id, s, origin, rest }
  }
  const geometryBank = new Map()
  // Bore in drawing coordinates before local-axis mirroring. Each cut
  // crosses the whole housing to avoid coincident caps.
  const hinge = ['y', [40.5, 180, 69.5], 3.05]
  const mastPorts = [-8, 8].map((x) => ['y', [x, 152, 55.3], 6.42])
  const axleHole = ['x', [0, 166, 38], 10.88]
  const elbowBore = ['x', [57, 98, 38], 9.74]
  const bores = {
    ventral: [-21, 21].map((x) => ['z', [x, 166, 14], 3.72]),
    beam: [-12, 12].map((y) => ['z', [0, y, 30], 2.65]),
    boot: [17, 27].map((y) => ['z', [40, y, 23], 3.36]),
    shaft: [['x', [23, 56, 38], 12.24], ...[15.3, 30.7].map((x) => ['y', [x, 80, 38], 7.66])],
    body: [['x', [0, 102, 38], 9.4], axleHole, ...mastPorts],
    spine: [axleHole],
    sponson: [axleHole],
    hoodFrame: mastPorts,
    deck: [hinge],
    mantleBack: [hinge],
    socket: [elbowBore],
    cuff: [elbowBore],
    ulna: [elbowBore, ['y', [57, 80, 38], 10.56]],
    hook0: [['x', [57, 57.3, 43], 2.34]],
    hook1: [['x', [57, 57.3, 43], 2.34]],
    hook: [['x', [57, 57.3, 33], 2.34]],
  }
  function bore(code, p, shape, rot) {
    for (const [axis, o, r] of bores[code] ?? []) {
      let [x, y, z] = minus(o, p)
      const side = rot[1] === 90 && rot[2] === 90
      const delta = side ? [y, z, x] : [x, y, z]
      const a = side ? { x: 'z', y: 'x', z: 'y' }[axis] : axis
      const turn = a === 'z' ? '' : a === 'x' ? ' | rot(0,90,0)' : ' | rot(-90,0,0)'
      shape += ' | cut(cyl(' + r + ',320,segs=36)' + turn + ' | move(' + delta.join(',') + '))'
    }
    return shape
  }
  function part(code, name, parent, p, shape, finish, rot = zero, axis = 'x') {
    const s = parent.s
    const id = code + sideName(s)
    shape = bore(code, p, shape, rot)
    const geometry = typeof shape === 'string' ? { kind: 'source', source: shape } : shape
    const hash = JSON.stringify(geometry)
    const ref = geometryBank.get(hash)
    const same = ref && ref.finish === finish
    if (!ref) geometryBank.set(hash, { id, finish })
    add({
      id,
      name: title(name, s),
      parentId: parent.id,
      position: minus(handed(p, s), parent.origin),
      rotation: rot,
      ...(ref ? { sourceId: ref.id } : { geometry }),
      ...(s === -1 ? { mirror: axis } : {}),
      ...(same ? {} : finish ? { materialId: finish } : { material: null }),
    })
  }
  const bevel = (b) => (b ? ' | bevel(all,' + b + ')' : '')
  const box = (id, name, parent, p, d, finish, b = 0) =>
    part(id, name, parent, p, 'piece=box(' + d.join(',') + ')' + bevel(b), finish)
  const axle = (id, name, parent, p, r, w, finish, b = 0, bore = 0) =>
    part(
      id,
      name,
      parent,
      p,
      'piece=' + (bore ? 'pipe(' + r + ',' + bore : 'cyl(' + r) + ',' + w + ',segs=40)' + bevel(b),
      finish,
      [0, 90, 0],
      'z',
    )
  const polygon = (pts) => '[' + pts.map((v) => '(' + v.join(',') + ')').join(',') + ']'
  const extrude = (points, width, b) =>
    'piece=extrude2d(' + polygon(points) + ',z0=' + -width / 2 + ',z1=' + width / 2 + ')' + bevel(b)
  function profile(id, name, parent, x0, x1, points, finish, b = 0) {
    const y = points[0][0],
      z = points[0][1]
    part(
      id,
      name,
      parent,
      [(x0 + x1) / 2, y, z],
      extrude(
        points.map((p) => minus(p, [y, z])),
        +(x1 - x0).toFixed(4),
        b,
      ),
      finish,
      [0, 90, 90],
      'z',
    )
  }
  // A set of mitred waterlines. Keep all profiles in the same winding and
  // align corresponding corners. Loft height is measured along local Z.
  function loft(id, name, parent, sections, finish, b = 0) {
    const [z, [[x, y]]] = sections[0]
    const layers = sections.map(
      ([h, pts]) => '(' + +(h - z).toFixed(3) + ',' + polygon(pts.map((p) => minus(p, [x, y]))) + ')',
    )
    part(id, name, parent, [x, y, z], 'piece=loft([' + layers.join(',') + '])' + bevel(b), finish)
  }
  function plan(id, name, parent, z0, z1, points, finish, b = 0) {
    const [x, y] = points[0]
    part(
      id,
      name,
      parent,
      [x, y, (z0 + z1) / 2],
      extrude(
        points.map((p) => minus(p, [x, y])),
        +(z1 - z0).toFixed(4),
        b,
      ),
      finish,
    )
  }
  function face(id, name, parent, y0, y1, points, finish, b = 0) {
    const [x, z] = points[0]
    part(
      id,
      name,
      parent,
      [x, (y0 + y1) / 2, z],
      extrude(
        points.map((p) => minus(p, [x, z])),
        +(y1 - y0).toFixed(4),
        b,
      ),
      finish,
      [90, 0, 0],
    )
  }
  // Ribbed detail in a single watertight multi-component definition.
  function array(id, name, parent, p, size, count, offset, finish, b = 0, rot = zero) {
    const pieces = Array.from(
      { length: count },
      (_, i) => 'rib' + i + '=_rib | move(' + offset.map((q) => +(q * i).toFixed(3)).join(',') + ')',
    )
    part(
      id,
      name,
      parent,
      p,
      {
        kind: 'source',
        scene: true,
        source: '_rib=box(' + size.join(',') + ')' + bevel(b) + '\n' + pieces.join('\n'),
      },
      finish,
      rot,
    )
  }
  const colors = {
    saffron: ['#fa7408', 0.42, 0.26, 0.81],
    porcelain: ['#d0d5d6', 0.38, 0.26, 0.7],
    cobalt: ['#1b3853', 0.63, 0.32, 0.5],
    ink: ['#101a25', 0.55, 0.33, 0.2],
    carbon: ['#141921', 0.19, 0.55, 0.09],
    rubber: ['#171b21', 0.04, 0.71, 0],
    gunmetal: ['#475360', 0.78, 0.32, 0.19],
    titanium: ['#adb9c4', 0.83, 0.29, 0.26],
    chrome: ['#d4ddeb', 0.92, 0.17, 0.1],
    safety: ['#fa441f', 0.38, 0.31, 0.52],
  }
  const finishes = Object.fromEntries(
    Object.entries(colors).map(([id, [color, metalness, roughness, clearcoat]]) => [
      id,
      { color, metalness, roughness, clearcoat },
    ]),
  )
  Object.assign(finishes, {
    glass: {
      color: '#072a42',
      metalness: 0.29,
      roughness: 0.12,
      clearcoat: 0.97,
      transmission: 0,
      opacity: 1,
    },
    frost: { color: '#c6fbff', emissive: '#5cdeff', emissiveIntensity: 7, roughness: 0.22, metalness: 0.18 },
    signal: { color: '#ff4514', emissive: '#ff2a03', emissiveIntensity: 5, roughness: 0.21, metalness: 0.23 },
  })
  edits.push(
    { op: 'rename', name: 'METAMORPHOSIS · Kestrel' },
    { op: 'timeline', patch: { duration: 22, fps: 60, loop: true } },
    { op: 'camera', patch: { position: [282, -252, 141], target: [0, 70, 43], fov: 29 } },
    {
      op: 'lighting',
      patch: {
        environment: 'darkRim',
        background: '#1c2736',
        azimuth: 64,
        exposure: 1,
        envIntensity: 1.12,
        elevation: 44,
        intensity: 1.32,
        shadows: true,
        bloom: { enabled: true, strength: 0.27, threshold: 2.6 },
      },
    },
    ...Object.entries(finishes).map(([id, material]) => ({ op: 'material', id, material })),
  )
  const chassis = joint('keel', 'Kestrel · drive frame', null, zero)
  const shins = joint('ankle', '01   /   Ankle torque tube', chassis, [0, 0, 38])
  const knees = joint('knee', '02   /   Reverse knee', shins, [0, 56, 38])
  const lift = joint('ram', '03   /   Femur jacks', knees, [0, 85, 38])
  const thorax = joint('hip', '04   /   Flight deck', lift, [0, 102, 38])
  const neck = joint('neck', '05   /   Sensor mast', thorax, [0, 175, 45])
  const sides = [1, -1]
  // Three supports unload all four tyres before the lateral stroke.
  // On the ground the plungers retract by exactly the rising chassis offset.
  // Lateral position is independent from the sleeve's longitudinal track.
  const widen = (n) =>
    edits.push({
      op: 'motion',
      motion: {
        id: 'spread-' + n.id,
        targetId: n.id,
        kind: 'keys',
        property: 'position',
        axis: 'x',
        keys: [
          { time: 1.52, value: n.rest[0], interpolation: 'easeInOut' },
          { time: 2.46, value: n.rest[0] + 10.7 * n.s },
        ],
        pingPong: { hold: [9, 13], returnEnd: 22 },
      },
    })
  const jackDown = (n, d) =>
    slide(
      n,
      [0.63, zero],
      [1.23, [0, 0, -d]],
      [1.5, [0, 0, -d - 3]],
      [2.5, [0, 0, -d - 3]],
      [2.82, [0, 0, -d]],
      [3.3, zero],
    )
  slide(chassis, [1.23, zero], [1.5, [0, 0, 3]], [2.5, [0, 0, 3]], [2.82, zero])
  const carriage = joint('carriage', 'Stabilizer stowage', chassis, zero)
  slide(carriage, [3.36, zero], [4.3, [7.1, 0, 0]])
  axle('torque_R', 'Drive shaft R', carriage, [17, 0, 38], 7.83, 34, 'titanium', 0.51)
  axle('hubLock', 'Active landing gear', carriage, [0, 0, 38], 10.1, 9.3, 'ink', 0.57)
  box('beam', 'Central skid beam', carriage, [0, 0, 30], [7.2, 34, 8], 'gunmetal', 0.82)
  const stand = joint('stand', 'Launch stand', carriage, [0, 0, 12])
  box('stabilizer', 'Foot', stand, [0, 0, 13.4], [7, 44, 2.8], 'rubber', 0.53)
  for (const [i, y] of [-12, 12].entries()) {
    part('jackPin' + i, 'Piston', stand, [0, y, 23], 'piece=cyl(2.42,18,segs=24) | bevel(all,.22)', 'chrome')
    part(
      'jackGuide' + i,
      'Slide',
      carriage,
      [0, y, 24],
      'piece=pipe(3.43,2.6,17,segs=24) | bevel(all,.16)',
      'gunmetal',
    )
  }
  jackDown(stand, 12)
  for (const s of sides) {
    const support = joint('pad', 'Rear leveller', thorax, [21, 166, 9.5], s)
    box('support', 'Pad', support, [21, 166, 9.5], [14, 21, 3], 'rubber', 0.56)
    part('pin', 'Plunger', support, [21, 166, 17.6], 'piece=cyl(3.5,15,segs=28) | bevel(all,.3)', 'chrome')
    jackDown(support, 8)
  }
  send('Level the chassis on three jacks before opening the wheelbase')
  function feet(s) {
    const base = joint('foot', 'Wheel & landing shoe', chassis, [24, 0, 32], s)
    const shoe = joint('shoe', 'Deployable sole', base, [24, -18, 20])
    if (s < 0) axle('torque', 'Drive shaft', base, [19.54, 0, 38], 7.83, 28.92, 'titanium', 0.51)
    part('front', 'K64 · front', base, [60, 0, 32], wheel, null, [0, 90, 0], 'z')
    axle('drive', 'Hub motor', base, [43.5, 0, 33], 9, 14, 'gunmetal', 0.52)
    axle('ankleRing', 'Ankle bearing', base, [23.5, 0, 38], 9.9, 37, 'ink', 0.34, 8.05)
    axle('ankleCap', 'Ankle lock', base, [43, 0, 38], 8, 3.8, 'titanium', 0.45)
    profile(
      'arch',
      'Front arch',
      base,
      45,
      73.5,
      [
        [-51, 35],
        [-46, 24],
        [-36, 24],
        [-34, 41],
        [-25, 56],
        [-11, 66],
        [11, 66],
        [25, 56],
        [34, 41],
        [37.5, 41],
        [37, 53],
        [22, 68],
        [6, 72],
        [-12, 71],
        [-38, 61],
        [-51, 47],
      ],
      'saffron',
      0.47,
    )
    profile(
      'flare',
      'Outer fillet',
      base,
      73.4,
      75.2,
      [
        [-37, 24],
        [-35, 44],
        [-26, 57],
        [-12, 67],
        [12, 67],
        [26, 57],
        [35, 43],
        [35.8, 50],
        [28, 60],
        [13, 70],
        [-13, 70],
        [-29, 59],
        [-39, 44],
        [-41, 24],
      ],
      'ink',
      0.26,
    )
    profile(
      'flareLip',
      'Wheel arc',
      base,
      75.1,
      75.65,
      [
        [-29, 55],
        [-12, 67.5],
        [12, 67.5],
        [28, 56],
        [27, 58],
        [13, 68.7],
        [-13, 68.7],
        [-29, 57],
      ],
      'titanium',
      0.11,
    )
    profile(
      'corner',
      'Corner lamp',
      base,
      45.1,
      74.8,
      [
        [-52, 36],
        [-39.5, 37],
        [-32, 51],
        [-47, 52],
        [-51.6, 49],
      ],
      'ink',
      0.36,
    )
    profile(
      'cornerLight',
      'Light guide',
      base,
      45.45,
      75,
      [
        [-52.6, 41],
        [-38, 42],
        [-36.5, 45],
        [-52.6, 44],
      ],
      'frost',
      0.23,
    )
    profile(
      'cornerLens',
      'Side optic',
      base,
      75.05,
      75.8,
      [
        [-50, 39],
        [-40, 40],
        [-35.8, 47],
        [-49, 47],
      ],
      'glass',
      0.3,
    )
    profile(
      'duct',
      'Brake intake',
      base,
      73.4,
      74.25,
      [
        [-48, 27],
        [-42, 27],
        [-41, 35],
        [-50, 34],
      ],
      'carbon',
      0.17,
    )
    array(
      'brakes',
      'Brake slats',
      base,
      [74.5, -45.5, 28.5],
      [0.6, 6, 0.68],
      3,
      [0, 0, 2.1],
      'gunmetal',
      0.12,
    )
    profile(
      'turn',
      'Indicator',
      base,
      73.7,
      74.7,
      [
        [-41, 54],
        [-28, 55],
        [-23, 58],
        [-39, 57],
      ],
      'safety',
      0.16,
    )
    // The ground pad releases before the first ankle rotation. The painted
    // nose moves with it. Guide rods stay engaged through the 12 mm stroke.
    profile(
      'boot',
      'Ankle bridge',
      base,
      5,
      45.5,
      [
        [-8, 22],
        [32, 22],
        [33, 24],
        [28, 25],
        [-4, 25],
        [-8, 24],
      ],
      'gunmetal',
      0.48,
    )
    profile(
      'footKnuckle',
      'Heel clevis',
      base,
      35.6,
      42,
      [
        [-11, 24],
        [11, 24],
        [8, 37],
        [-8, 37],
      ],
      'ink',
      0.48,
    )
    profile(
      'sole',
      'Foot pad',
      shoe,
      4.2,
      43,
      [
        [-54, 16],
        [-44, 12],
        [32, 12],
        [38, 18],
        [36, 21.5],
        [-49, 21.5],
      ],
      'rubber',
      0.74,
    )
    profile(
      'ski',
      'Sole edge',
      shoe,
      4,
      43.25,
      [
        [-50, 17],
        [34, 17],
        [36, 20],
        [-49, 20],
      ],
      'titanium',
      0.29,
    )
    array('pads', 'Landing blocks', shoe, [24, -39, 14.3], [39.7, 6, 4.4], 8, [0, 9.3, 0], 'rubber', 0.57)
    for (const [i, y] of [17, 27].entries()) {
      part(
        'lift' + i,
        'Jack ' + (i + 1),
        shoe,
        [40, y, 29],
        'piece=cyl(3.2,18,segs=28) | bevel(all,.3)',
        'chrome',
      )
      part(
        'socket' + i,
        'Shoe slide ' + (i + 1),
        base,
        [40, y, 29.8],
        'piece=pipe(4.41,3.37,12,segs=28) | bevel(all,.18)',
        'ink',
      )
    }
    // In plan, the tip narrows toward the centre line. The amber corners
    // return to the dark air dam, carrying the light around both sides.
    loft(
      'nose',
      'Nose cone',
      shoe,
      [
        [
          21,
          [
            [1, -56],
            [33, -55],
            [44, -49],
            [44, -27],
            [1, -28],
          ],
        ],
        [
          39,
          [
            [0.8, -58],
            [34, -56],
            [44.5, -52],
            [44.5, -30],
            [0.8, -30],
          ],
        ],
        [
          49,
          [
            [1, -47],
            [34, -46],
            [44, -42],
            [44, -32],
            [1, -31],
          ],
        ],
      ],
      'saffron',
      0.75,
    )
    profile(
      'scoopLip',
      'Air curtain',
      shoe,
      1.3,
      43.7,
      [
        [-39, 47],
        [-30, 38],
        [-26.5, 39],
        [-27, 50],
        [-33, 50],
      ],
      'carbon',
      0.36,
    )
    array(
      'chinGills',
      'Heat exchangers',
      shoe,
      [23, -28, 50.2],
      [32, 1.41, 0.84],
      3,
      [0.1, -2.36, 0],
      'gunmetal',
      0.19,
    )
    plan(
      'chin',
      'Front splitter',
      shoe,
      17,
      21,
      [
        [1.5, -59],
        [36, -59],
        [45, -53],
        [45, -36],
        [1.5, -36],
      ],
      'ink',
      0.5,
    )
    plan(
      'bumper',
      'Impact cassette',
      shoe,
      22,
      32,
      [
        [1.5, -58],
        [30, -58],
        [35, -54],
        [43, -52],
        [41, -45],
        [2, -43],
      ],
      'carbon',
      0.65,
    )
    array('strakes', 'Grille fins', shoe, [5, -58, 26.7], [1.15, 1.9, 6.65], 8, [3.2, 0, 0], 'gunmetal', 0.16)
    face(
      'rescue',
      'Towing eye',
      shoe,
      -58.8,
      -54,
      [
        [33, 28],
        [39, 28],
        [42, 24],
        [34.5, 24],
      ],
      'safety',
      0.3,
    )
    plan(
      'mask',
      'Headlamp bezel',
      shoe,
      34.2,
      45.5,
      [
        [0.8, -59],
        [34, -58],
        [45, -53],
        [45, -48],
        [1, -47],
      ],
      'ink',
      0.42,
    )
    plan(
      'strip',
      'Daylight',
      shoe,
      41,
      44,
      [
        [1.5, -59.6],
        [34, -58.55],
        [45, -53.55],
        [45, -52.7],
        [34, -57.3],
        [1.5, -58.32],
      ],
      'frost',
      0.18,
    )
    array(
      'matrix',
      'Micro lenses',
      shoe,
      [4.3, -59.1, 37.7],
      [4, 0.66, 1.13],
      5,
      [5.8, 0.18, 0],
      'glass',
      0.17,
    )
    slide(shoe, [1.45, zero, 'easeInOut'], [2.38, [0, 0, -12]])
    const shin = joint('shin', 'Strut & knee', shins, [23, 0, 38], s)
    axle('bootRotor', 'Ankle sleeve', shin, [23, 0, 38], 12, 24, 'gunmetal', 0.56, 10.05)
    profile(
      'bone',
      'Lower spar',
      shin,
      11,
      35,
      [
        [10.3, 32],
        [44, 26],
        [52, 37],
        [44, 48],
        [10.3, 46],
      ],
      'ink',
      1.18,
    )
    profile(
      'plating',
      'Tibia fillet',
      shin,
      7.3,
      36,
      [
        [11, 45],
        [42, 46],
        [48, 49],
        [46, 50.4],
        [11, 50.4],
      ],
      'gunmetal',
      0.48,
    )
    const hood = joint('slide', 'Sliding shin plate', shin, [21, 5, 55])
    // Front bevels taper in two directions to catch the light as the
    // body stands upright. In the raised pose this becomes the shin guard.
    loft(
      'hood',
      'Split bonnet',
      hood,
      [
        [
          51,
          [
            [1.1, -25],
            [34, -25],
            [43.5, -17],
            [43, 31],
            [36, 35],
            [1.1, 35],
          ],
        ],
        [
          59,
          [
            [1.1, -17],
            [33, -15],
            [43.5, -9],
            [43, 33],
            [36, 35],
            [1.1, 35],
          ],
        ],
        [
          71,
          [
            [5.4, 22],
            [27, 14],
            [34, 19],
            [38, 33],
            [36, 35],
            [4.4, 35],
          ],
        ],
      ],
      'porcelain',
      0.73,
    )
    profile(
      'hoodRail',
      'Bonnet slide',
      shin,
      15,
      32,
      [
        [-6, 50.07],
        [33, 49],
        [38, 50.9],
        [-6, 50.9],
      ],
      'ink',
      0.32,
    )
    plan(
      'hoodEdge',
      'Undertray',
      hood,
      50.93,
      52,
      [
        [3, -24],
        [35, -24],
        [43, -16],
        [43, 33],
        [35, 35],
        [3, 35],
      ],
      'cobalt',
      0.34,
    )
    profile(
      'hoodMark',
      'Median channel',
      hood,
      1.3,
      4.1,
      [
        [-25, 51],
        [-16, 58],
        [22, 70],
        [36, 70],
        [36, 66],
        [-17, 52],
      ],
      'ink',
      0.2,
    )
    profile(
      'keyLine',
      'Hood pinstripe',
      hood,
      5.4,
      6.65,
      [
        [-18, 58],
        [22, 70.8],
        [36, 70.8],
        [36, 71.5],
        [22, 71.5],
        [-18, 59.45],
      ],
      'saffron',
      0.13,
    )
    plan(
      'panel',
      'Active inlet',
      hood,
      70.9,
      71.65,
      [
        [13, 23],
        [29.5, 19],
        [33, 22],
        [34, 32],
        [12, 32],
      ],
      'cobalt',
      0.17,
    )
    array(
      'vanes',
      'Bonnet vanes',
      hood,
      [23, 24, 71.77],
      [16.4, 1.4, 0.74],
      3,
      [0.5, 2.9, 0],
      'gunmetal',
      0.18,
    )
    slide(hood, [2.09, zero], [2.99, [0, 14, 0]])
    axle('kneeCore', 'Knee rotor', shin, [23, 56, 38], 12, 34, 'gunmetal', 0.67)
    axle('kneeCap', 'Knee flange', shin, [41.6, 56, 38], 9.5, 3, 'titanium', 0.44, 6.9)
    axle('kneeHub', 'Knee hub', shin, [42, 56, 38], 6.6, 2.85, 'ink', 0.41)
    axle('kneeLock', 'Knee index', shin, [43.28, 56, 38], 3.05, 0.72, 'safety', 0.16)
    const thigh = joint('thigh', 'Femoral carriage', knees, [23, 56, 38], s)
    profile(
      'shaft',
      'Ram housing',
      thigh,
      8,
      38,
      [
        [60, 27],
        [69, 19],
        [84, 19],
        [89, 25],
        [89, 52],
        [61, 54],
        [55, 50],
      ],
      'cobalt',
      0.75,
    )
    profile(
      'kneeBrow',
      'Knee gasket',
      thigh,
      4.25,
      40.5,
      [
        [54, 55],
        [68, 47],
        [87, 49],
        [89, 71],
        [57, 66],
      ],
      'ink',
      0.67,
    )
    loft(
      'upper',
      'Thigh fairing',
      thigh,
      [
        [
          54,
          [
            [3, 52],
            [34, 52],
            [43, 57],
            [43, 88],
            [4, 88],
          ],
        ],
        [
          71,
          [
            [4, 53],
            [34, 53],
            [43, 59],
            [43, 88],
            [4, 88],
          ],
        ],
        [
          76,
          [
            [8, 66],
            [30, 67],
            [35, 72],
            [35, 87],
            [8, 87],
          ],
        ],
      ],
      'saffron',
      0.8,
    )
    profile(
      'band',
      'Knee bezel',
      thigh,
      4.2,
      38.3,
      [
        [51, 58],
        [54, 59],
        [56, 67],
        [51.8, 66],
      ],
      'ink',
      0.46,
    )
    profile(
      'marker',
      'Knee marker',
      thigh,
      12,
      31,
      [
        [50.7, 62],
        [52, 62],
        [52, 63.15],
        [50.8, 63.15],
      ],
      'frost',
      0.17,
    )
    plan(
      'tab',
      'Thigh inset',
      thigh,
      75.91,
      76.8,
      [
        [10, 74],
        [31, 74],
        [31, 86],
        [10, 86],
      ],
      'carbon',
      0.26,
    )
    array(
      'gills',
      'Air extractor',
      thigh,
      [20.5, 76, 76.95],
      [20, 1.45, 0.83],
      3,
      [0, 3.6, 0],
      'gunmetal',
      0.2,
    )
    const mid = joint('sleeve', 'First extension', knees, [23, 82, 38], s)
    const jack = joint('rod', 'Hip slide', lift, [23, 102, 38], s)
    for (const [i, x] of [15.3, 30.7].entries()) {
      part(
        'guide' + i,
        'Outer cylinder',
        mid,
        [x, 80, 38],
        'piece=pipe(7,4.6,23.5,segs=32) | bevel(all,.37)',
        'gunmetal',
        [-90, 0, 0],
      )
      part(
        'piston' + i,
        'Actuator',
        jack,
        [x, 81.4, 38],
        'piece=cyl(4.5,24.8,segs=28) | bevel(all,.39)',
        'chrome',
        [-90, 0, 0],
      )
      part(
        'gasket' + i,
        'Piston seal',
        mid,
        [x, 91.4, 38],
        'piece=pipe(7.5,4.58,2.4,segs=32) | bevel(all,.18)',
        'safety',
        [-90, 0, 0],
      )
    }
    slide(mid, [3.12, zero, 'easeInOut'], [6.76, [0, 15.5, 0]])
    for (const n of [base, shin, thigh, mid, jack]) widen(n)
    axle('hipRing', 'Waist gimbal', jack, [23, 102, 38], 9.2, 35, 'ink', 0.26, 8.03)
    axle('hipCap', 'Hip cap', jack, [41.5, 102, 38], 7, 2, 'gunmetal', 0.44)
  }
  sides.forEach(feet)
  send('Wheel motors, split nose and paired telescoping legs')
  // A low technical backbone joins the axle to the cockpit. The aft
  // service bay stays hollow between two sponsons for the folded scanner.
  axle('pelvis', 'Cross brace', thorax, [0, 102, 38], 7.85, 72, 'gunmetal', 0.48)
  profile(
    'fork',
    'Waist clevis',
    thorax,
    -5,
    5,
    [
      [95, 32],
      [114, 29],
      [118, 46],
      [102, 49],
      [95, 43],
    ],
    'gunmetal',
    0.62,
  )
  profile(
    'body',
    'Backbone',
    thorax,
    -34,
    34,
    [
      [108, 32],
      [130, 16],
      [161, 16],
      [158, 49],
      [137, 59],
      [111, 58],
      [101, 43],
    ],
    'ink',
    1.2,
  )
  profile(
    'ventral',
    'Belly pan',
    thorax,
    -32,
    32,
    [
      [117, 17],
      [133, 12],
      [198, 12],
      [210, 18],
      [208, 22],
      [122, 22],
    ],
    'gunmetal',
    0.7,
  )
  box('spine', 'Sternum', thorax, [0, 167, 34], [28, 21, 29], 'ink', 2.4)
  profile(
    'backstrap',
    'Spine reinforcement',
    thorax,
    -14,
    14,
    [
      [123, 18],
      [132, 10],
      [196, 10],
      [205, 18],
    ],
    'carbon',
    0.51,
  )
  array('fins', 'Power tray', thorax, [0, 136, 10], [21, 2.4, 2.8], 10, [0, 6.1, 0], 'titanium', 0.45)
  const noseGlass = [
    [-39, 107],
    [-30, 91],
    [30, 91],
    [39, 107],
    [37, 152],
    [24, 160],
    [-24, 160],
    [-37, 152],
  ]
  const roof = [
    [-30, 132],
    [-24, 126],
    [24, 126],
    [30, 132],
    [28, 151],
    [20, 157],
    [-20, 157],
    [-28, 151],
  ]
  // Upper window band. The narrow lozenge in the roof is a separate
  // polarized skylight. Tapered ridges double as the torso's collar.
  loft(
    'hoodFrame',
    'Canopy sill',
    thorax,
    [
      [
        56,
        [
          [-32, 118],
          [-22, 103],
          [22, 103],
          [32, 118],
          [33, 151],
          [23, 159],
          [-23, 159],
          [-33, 151],
        ],
      ],
      [77, noseGlass],
    ],
    'cobalt',
    1.1,
  )
  loft(
    'belt',
    'Canopy gasket',
    thorax,
    [
      [75, noseGlass],
      [78, noseGlass],
    ],
    'carbon',
    0.37,
  )
  loft(
    'cockpit',
    'Panoramic glass',
    thorax,
    [
      [78, noseGlass],
      [100, roof],
    ],
    'glass',
    1.02,
  )
  plan('roof', 'Sun visor', thorax, 99.63, 101.4, roof, 'ink', 0.57)
  plan(
    'skylight',
    'Roof sensor',
    thorax,
    101.3,
    101.77,
    [
      [-23, 134],
      [-19, 130],
      [19, 130],
      [23, 134],
      [22, 149],
      [16, 153],
      [-16, 153],
      [-22, 149],
    ],
    'glass',
    0.14,
  )
  profile(
    'screenFrame',
    'Lower windshield rail',
    thorax,
    -30,
    30,
    [
      [89.2, 75.2],
      [93, 75.1],
      [95, 80],
      [90, 78],
    ],
    'ink',
    0.34,
  )
  profile(
    'screenLine',
    'Windshield demister',
    thorax,
    -27,
    27,
    [
      [89.14, 76],
      [90, 76],
      [90.2, 77],
      [89.56, 77],
    ],
    'titanium',
    0.12,
  )
  // Two concentric shafts. The moving bush slides alongside the body, and
  // its spindle remains captured even at maximum reach.
  axle('scapula', 'Sliding shoulder yoke', thorax, [0, 166, 38], 10.7, 78, 'gunmetal', 0.56, 8.35)
  box('tail', 'Rear cross member', thorax, [0, 209, 18.3], [81, 8, 7.3], 'ink', 1.03)
  plan(
    'diffuser',
    'Rear skid',
    thorax,
    13,
    16,
    [
      [-42, 205],
      [-35, 214],
      [-14, 214],
      [-10, 211],
      [10, 211],
      [14, 214],
      [35, 214],
      [42, 205],
      [36, 199],
      [-36, 199],
    ],
    'ink',
    0.46,
  )
  array('exhaust', 'Diffuser fins', thorax, [-18, 206, 13], [1.5, 14, 4.7], 7, [6, 0, 0], 'gunmetal', 0.2)
  function flanks(s) {
    const sill = joint('flank', 'Reactor bay', thorax, [29, 184, 47], s)
    profile(
      'sponson',
      'Aft battery',
      sill,
      24.5,
      36,
      [
        [153, 19],
        [202, 19],
        [210, 24],
        [210, 63],
        [197, 69],
        [157, 69],
        [146, 50],
      ],
      'cobalt',
      0.97,
    )
    profile(
      'columnFace',
      'Tail shroud',
      sill,
      29,
      39.7,
      [
        [181, 19],
        [209, 20],
        [214, 31],
        [213, 61],
        [198, 69],
        [181, 63],
      ],
      'porcelain',
      0.86,
    )
    box('tailLamp', 'Tail cassette', sill, [34, 212.85, 49], [17, 4.5, 18], 'ink', 0.75)
    array(
      'brakeLight',
      'Brake filaments',
      sill,
      [34, 215, 44.5],
      [14, 1.31, 1.97],
      3,
      [0, 0, 4.5],
      'signal',
      0.35,
    )
    // Each glass edge follows its own rake rather than a vertical wall.
    loft(
      'aPost',
      'Canopy rib',
      sill,
      [
        [
          77.1,
          [
            [28, 90],
            [31, 90],
            [40.6, 107],
            [40.1, 114],
            [37, 110],
          ],
        ],
        [
          100.8,
          [
            [22.5, 125],
            [25.5, 125],
            [31.5, 132],
            [31.3, 136],
            [28.3, 135],
          ],
        ],
      ],
      'porcelain',
      0.47,
    )
    loft(
      'cPost',
      'Pillar',
      sill,
      [
        [
          77,
          [
            [36, 140],
            [39.5, 139],
            [39, 153],
            [24, 161],
            [19, 157],
          ],
        ],
        [
          100.7,
          [
            [26, 143],
            [30.4, 140],
            [29, 153],
            [20, 158],
            [16, 155],
          ],
        ],
      ],
      'porcelain',
      0.54,
    )
    loft(
      'cill',
      'Side window sill',
      sill,
      [
        [
          73,
          [
            [36, 104],
            [40.5, 108],
            [40, 149],
            [35, 152],
          ],
        ],
        [
          78.9,
          [
            [36, 104],
            [40.5, 108],
            [40, 149],
            [35, 152],
          ],
        ],
      ],
      'saffron',
      0.47,
    )
    profile(
      'bay',
      'Side glazing',
      sill,
      35,
      38,
      [
        [182, 33],
        [199, 37],
        [200, 62],
        [181, 63],
      ],
      'ink',
      0.7,
    )
    box('seal', 'Inner fairing', sill, [26, 195, 66], [6, 24, 4.6], 'gunmetal', 0.64)
    profile(
      'runner',
      'Battery rail',
      sill,
      33,
      36,
      [
        [109, 28],
        [116, 19],
        [158, 16],
        [152, 45],
        [116, 47],
      ],
      'gunmetal',
      0.46,
    )
    profile(
      'rung',
      'Lift rail',
      sill,
      35.9,
      37,
      [
        [118, 27],
        [151, 22],
        [152, 26],
        [118, 32],
      ],
      'chrome',
      0.18,
    )
    profile(
      'battery',
      'Elbow switchgear',
      sill,
      34,
      37,
      [
        [113, 56],
        [139, 47],
        [145, 67],
        [101, 68],
      ],
      'ink',
      0.66,
    )
    array(
      'batteryVent',
      'Cooling stack',
      sill,
      [37, 117.7, 60],
      [1.45, 1.7, 11],
      6,
      [0, 3.8, 0],
      'gunmetal',
      0.18,
    )
    // Split engine lid. At full travel the visible inner surfaces and
    // sliding locks become the two v-shaped shoulder shields.
    const hatch = joint('mantle', 'Opening rear deck', thorax, [40.5, 180, 69.5], s)
    part(
      'hinge',
      'Deck spindle',
      sill,
      [40.5, 181, 69.5],
      'piece=cyl(2.86,47,segs=22) | bevel(all,.22)',
      'gunmetal',
      [-90, 0, 0],
    )
    loft(
      'deck',
      'Wing cover',
      hatch,
      [
        [
          71,
          [
            [0.9, 162.6],
            [33, 162.6],
            [41, 166],
            [42, 203],
            [35, 213],
            [0.9, 213],
          ],
        ],
        [
          76,
          [
            [0.9, 162.6],
            [33, 162.6],
            [41, 166],
            [42, 202],
            [34, 212],
            [0.9, 212],
          ],
        ],
        [
          84,
          [
            [1.5, 163],
            [28, 163],
            [34, 168],
            [31, 177],
            [25, 182],
            [1.5, 182],
          ],
        ],
      ],
      'saffron',
      0.65,
    )
    plan(
      'scoop',
      'Air brake',
      hatch,
      83.8,
      84.8,
      [
        [6, 163],
        [24, 163],
        [29, 168],
        [26, 179],
        [6, 179],
      ],
      'carbon',
      0.21,
    )
    array('scoopVent', 'Vents', hatch, [16.2, 166, 84.8], [17, 1.78, 1.04], 4, [0, 3.49, 0], 'gunmetal', 0.2)
    profile(
      'spoil',
      'Aerofoil',
      hatch,
      1.05,
      41,
      [
        [201, 77],
        [212, 75],
        [216, 81],
        [213, 83],
        [203, 81],
      ],
      'ink',
      0.37,
    )
    profile(
      'tailLight',
      'Brake line',
      hatch,
      1.6,
      40.5,
      [
        [214, 78],
        [217, 80],
        [217, 81.7],
        [214, 80],
      ],
      'signal',
      0.23,
    )
    plan(
      'mantleBack',
      'Lining',
      hatch,
      69.8,
      71.2,
      [
        [3, 162],
        [32, 162],
        [38, 169],
        [38, 196],
        [28, 211],
        [3, 208],
      ],
      'ink',
      0.36,
    )
    plan(
      'railTrim',
      'Guard',
      hatch,
      69.1,
      70,
      [
        [5, 166],
        [29, 166],
        [32, 173],
        [27, 182],
        [12, 202],
        [5, 200],
      ],
      'cobalt',
      0.13,
    )
    plan(
      'prism',
      'Navigation line',
      hatch,
      68.66,
      69.12,
      [
        [7, 169],
        [8.6, 169],
        [8.6, 197],
        [7, 197],
      ],
      'frost',
      0.1,
    )
    angle(
      hatch,
      [4.38 + 0.17 * s, zero, 'easeInOut'],
      [6.15 + 0.17 * s, [0, 124 * s, 0], 'settle'],
      [6.67 + 0.17 * s, [0, 120 * s, 0]],
    )
  }
  sides.forEach(flanks)
  // A low-profile survey array folds over the canopy. Its underside
  // becomes the chest instrument. The stowed face is the roof panel.
  const fascia = joint('fascia', 'Folding instrument tray', thorax, [0, 155, 105.5])
  axle('trayAxis', 'Sensor pivot', thorax, [0, 155, 105.5], 1.9, 48, 'chrome', 0.13)
  axle('trayHinge', 'Pivot tube', fascia, [0, 155, 105.5], 3.7, 36, 'ink', 0.12, 2.1)
  for (const s of sides) {
    const support = joint('brace', 'Pivot boss', thorax, [22, 155, 100], s)
    profile(
      'boss',
      'Trunnion',
      support,
      20.1,
      24.8,
      [
        [146, 99],
        [158, 97],
        [158, 107],
        [154, 108],
        [149, 104],
      ],
      'gunmetal',
      0.38,
    )
    axle('stud', 'Bolt', support, [25, 155, 105.5], 2.42, 1.3, 'safety', 0.16)
  }
  const crest = [
    [-27, 131],
    [-20, 124],
    [20, 124],
    [27, 131],
    [26, 142],
    [17, 153],
    [-17, 153],
    [-26, 142],
  ]
  const rim = [
    [-23, 132],
    [-19, 127],
    [19, 127],
    [23, 132],
    [22, 140],
    [16, 149],
    [-16, 149],
    [-22, 140],
  ]
  loft(
    'barrier',
    'Flip shield',
    fascia,
    [
      [105.83, crest],
      [109.9, rim],
    ],
    'saffron',
    0.57,
  )
  plan('inlay', 'Solar array', fascia, 109.8, 110.53, rim, 'cobalt', 0.24)
  array(
    'cells',
    'Charge strips',
    fascia,
    [0, 129.5, 110.63],
    [35.8, 1.5, 0.51],
    7,
    [0, 2.78, 0],
    'glass',
    0.11,
  )
  plan('tray', 'Face plate', fascia, 103.9, 106, crest, 'ink', 0.38)
  plan('tile', 'Porcelain shield', fascia, 102.91, 104.1, rim, 'porcelain', 0.21)
  plan(
    'keelBadge',
    'Flight emblem',
    fascia,
    102.58,
    103.03,
    [
      [-19.8, 130],
      [-5, 133],
      [0, 137],
      [5, 133],
      [19.8, 130],
      [14, 138],
      [0, 146],
      [-14, 138],
    ],
    'carbon',
    0.12,
  )
  plan(
    'vector',
    'Survey indicator',
    fascia,
    102.22,
    102.68,
    [
      [-16, 132.8],
      [0, 139.5],
      [16, 132.8],
      [12, 137],
      [0, 143],
      [-12, 137],
    ],
    'frost',
    0.095,
  )
  rx(fascia, [5.8, 0, [0.45, 0, 0.53, 1]], [7.54, -204, 'smooth'], [7.93, -200])

  send('Panoramic canopy, split rear wing and service bay')
  // A single, articulated stereo surveying pod. The longitudinal mast can
  // nest above the drive axle, inside the dark volume below the windscreen.
  for (const s of sides) {
    const post = joint('post', 'Scanner guides', thorax, [8, 145, 56], s)
    part(
      'bushing',
      'Mast bushing',
      post,
      [8, 152, 55.3],
      'piece=pipe(6.2,4.2,51,segs=28) | bevel(all,.3)',
      'titanium',
      [-90, 0, 0],
    )
    const guide = joint('mast', 'Scanner ram', neck, [8, 155, 55.3], s)
    part(
      'mastRam',
      'Mast ram',
      guide,
      [8, 155, 55.3],
      'piece=cyl(4,58,segs=28) | bevel(all,.28)',
      'chrome',
      [-90, 0, 0],
    )
  }
  box('column', 'Neck brace', neck, [0, 181, 54], [24, 5.4, 13], 'gunmetal', 0.87)
  part(
    'neckSpin',
    'Pan bearing',
    neck,
    [0, 182, 49],
    'piece=cyl(9,4,segs=36) | bevel(all,.5)',
    'ink',
    [-90, 0, 0],
  )
  slide(neck, [5.83, zero, [0.22, 0, 0.36, 1]], [7.81, [0, 36, 0]])
  const head = joint('scan', 'Horizon scanner', neck, [0, 198, 49])
  part(
    'neckSeal',
    'Flex coupling',
    head,
    [0, 185.8, 49],
    'piece=cyl(7,2.4,segs=36) | bevel(all,.29)',
    'rubber',
    [-90, 0, 0],
  )
  profile(
    'head',
    'Reconnaissance pod',
    head,
    -16.2,
    16.2,
    [
      [185, 43],
      [189, 30],
      [202, 30],
      [210, 42],
      [209, 59],
      [201, 64],
      [193, 64],
      [185, 53],
    ],
    'ink',
    1.25,
  )
  loft(
    'face',
    'Visor frame',
    head,
    [
      [
        56,
        [
          [-18, 193],
          [-14, 188],
          [14, 188],
          [18, 193],
          [18, 203],
          [13, 207],
          [-13, 207],
          [-18, 203],
        ],
      ],
      [
        66,
        [
          [-17, 194],
          [-13, 191],
          [13, 191],
          [17, 194],
          [17, 202],
          [14, 204],
          [-14, 204],
          [-17, 202],
        ],
      ],
    ],
    'carbon',
    0.51,
  )
  plan(
    'brow',
    'Mineral glass',
    head,
    65.9,
    66.68,
    [
      [-16, 197],
      [-14, 193],
      [14, 193],
      [16, 197],
      [16, 201],
      [-16, 201],
    ],
    'glass',
    0.21,
  )
  plan(
    'pupil',
    'Laser horizon',
    head,
    66.6,
    67.1,
    [
      [-15, 199],
      [-7, 196],
      [7, 196],
      [15, 199],
      [15, 200.3],
      [6, 198.8],
      [-6, 198.8],
      [-15, 200.3],
    ],
    'frost',
    0.1,
  )
  profile(
    'cap',
    'Range hood',
    head,
    -15.7,
    15.7,
    [
      [200.5, 65],
      [204, 55],
      [208, 38],
      [212, 40],
      [211, 62],
      [207, 67],
      [201, 67],
    ],
    'porcelain',
    0.39,
  )
  profile(
    'crest',
    'Crown',
    head,
    -5,
    5,
    [
      [204, 66],
      [210, 35],
      [213, 39],
      [213, 57],
      [209, 66],
    ],
    'saffron',
    0.47,
  )
  array('grill', 'Breather', head, [0, 188.4, 60], [12, 1, 1.05], 3, [0, 1.5, 1.6], 'gunmetal', 0.16)
  for (const s of sides) {
    const pod = joint('aural', 'Antenna array', head, [18, 198, 46], s)
    profile(
      'temple',
      'Receiver fairing',
      pod,
      15.54,
      19,
      [
        [187, 42],
        [193, 33],
        [203, 33],
        [211, 42],
        [210, 54],
        [204, 62],
        [192, 58],
      ],
      'saffron',
      0.45,
    )
    axle('phone', 'Ultrasonic horn', pod, [19, 198, 47], 9, 4, 'gunmetal', 0.61)
    axle('horn', 'Sensor ring', pod, [21, 198, 47], 7.3, 1.5, 'chrome', 0.31, 5)
    axle('sensor', 'Receiver', pod, [21.6, 198, 47], 4.75, 0.65, 'ink', 0.2)
    axle('status', 'Status', pod, [21.8, 198, 47], 1.6, 0.48, 'frost', 0.08)
    profile(
      'cheek',
      'Sensor hood',
      pod,
      14.4,
      19.1,
      [
        [188, 54],
        [197, 57],
        [194, 63],
        [191, 63],
        [187, 59],
      ],
      'porcelain',
      0.46,
    )
  }
  angle(
    head,
    [7.06, zero],
    [7.99, [-4, 22, 0]],
    [8.95, [-2, -16, 0]],
    [9.63, [-2, -16, 0]],
    [10.78, [3, 18, 0]],
  )
  send('Raise a telescopic survey pod and scan the horizon')
  function arms(s) {
    const mount = joint('rail', 'Shoulder slide', thorax, [41, 166, 38], s)
    const arm = joint('arm', 'Arm carriage', mount, [41, 166, 38])
    const elbow = joint('elbow', 'Elbow', arm, [57, 98, 38])
    const claw = joint('claw', 'Gripper', elbow, [57, 60, 38])
    part(
      'yoke',
      'Spherical socket',
      mount,
      [21, 166, 38],
      'piece=cyl(7.7,36,segs=36) | bevel(all,.37) | cut(sphere(8.43,segs=40) | move(0,0,20))',
      'gunmetal',
      [0, 90, 0],
      'z',
    )
    axle('extension', 'Extending collar', mount, [13, 166, 38], 8.05, 18, 'chrome', 0.37)
    part('universal', 'Universal joint', arm, [41, 166, 38], 'piece=sphere(8.1,segs=32)', 'titanium')
    part('rear', 'K64 · rear', arm, [60, 166, 32], wheel, null, [0, 90, 0], 'z')
    axle('cam', 'Bearing case', arm, [46, 166, 32], 10.45, 7.3, 'titanium', 0.64)
    // The inflated upper wheel arch carries the aluminium wing.
    profile(
      'shoulder',
      'Haunch',
      arm,
      45,
      75,
      [
        [125, 46],
        [132, 43],
        [140, 55],
        [154, 65.7],
        [178, 65.7],
        [192, 55],
        [200, 41],
        [201, 26],
        [209, 26],
        [212, 48],
        [198, 69],
        [159, 79],
        [137, 71],
      ],
      'saffron',
      0.25,
    )
    profile(
      'liner',
      'Wheel well',
      arm,
      75,
      76.8,
      [
        [129, 46],
        [133, 43],
        [143, 58],
        [154, 65],
        [178, 65],
        [192, 55],
        [200, 42],
        [201, 27],
        [205, 27],
        [204, 43],
        [194, 58],
        [179, 68],
        [153, 68],
        [139, 58],
      ],
      'ink',
      0.2,
    )
    profile(
      'treadLip',
      'Inset edge',
      arm,
      76.77,
      77.5,
      [
        [138, 54],
        [154, 66],
        [178, 66],
        [192, 56],
        [195, 54],
        [194, 56],
        [178, 67.1],
        [154, 67.1],
        [138, 55],
      ],
      'titanium',
      0.1,
    )
    profile(
      'channel',
      'Shoulder channel',
      arm,
      75,
      75.8,
      [
        [141, 68],
        [160, 71],
        [190, 68],
        [159, 76],
      ],
      'ink',
      0.17,
    )
    profile(
      'reflector',
      'Shoulder reflector',
      arm,
      75.72,
      76.3,
      [
        [150, 70],
        [160, 71.5],
        [179, 69.6],
        [159.5, 73.75],
      ],
      'porcelain',
      0.08,
    )
    profile(
      'rearVisor',
      'Rear quarter panel',
      arm,
      45.4,
      75.25,
      [
        [204, 40],
        [211, 38],
        [211, 49],
        [202, 60],
        [198, 57],
      ],
      'cobalt',
      0.26,
    )
    profile(
      'tailCorner',
      'Rear indicator',
      arm,
      46,
      75.5,
      [
        [207, 48],
        [212, 47],
        [209, 52],
        [204, 52],
      ],
      'signal',
      0.23,
    )
    profile(
      'runningPad',
      'Radiator cowl',
      arm,
      48,
      72,
      [
        [139, 71],
        [159, 77],
        [188, 70],
        [181, 76],
        [154, 82],
      ],
      'porcelain',
      0.32,
    )
    profile(
      'radiator',
      'Heat sink tray',
      arm,
      54,
      67,
      [
        [158, 77],
        [181, 73],
        [181, 76.7],
        [158, 81.7],
      ],
      'ink',
      0.25,
    )
    array(
      'sink',
      'Cooling fins',
      arm,
      [60.5, 161, 81.31],
      [11, 1.8, 1.28],
      5,
      [0, 4.2, -0.89],
      'gunmetal',
      0.28,
    )
    profile(
      'seam',
      'Pauldron seam',
      arm,
      46,
      74,
      [
        [125, 46],
        [127, 45],
        [137, 70],
        [134, 69],
      ],
      'ink',
      0.16,
    )
    // In the vehicle the outer armour closes the door seam. In the raised
    // pose its inner spar links the wheel carrier to the elbow.
    profile(
      'humerus',
      'Upper spar',
      arm,
      43.8,
      47,
      [
        [98, 31],
        [114, 23],
        [171, 28],
        [174, 49],
        [129, 54],
        [105, 51],
      ],
      'gunmetal',
      0.85,
    )
    profile(
      'rib',
      'Bearing support',
      arm,
      44.1,
      47.9,
      [
        [125, 45],
        [131, 37],
        [150, 48],
        [159, 69],
        [139, 71],
      ],
      'carbon',
      0.56,
    )
    {
      profile(
        'pauldron',
        'Trailing door',
        arm,
        47.9,
        69.5,
        [
          [105, 21],
          [127, 19],
          [132, 33],
          [125, 50],
          [132, 70],
          [106, 73],
          [100, 63],
          [110, 45],
        ],
        'porcelain',
        0.56,
      )
      profile(
        'bicep',
        'Side scoop',
        arm,
        69.35,
        72.15,
        [
          [111, 29],
          [123, 27],
          [127, 35],
          [114, 62],
          [103, 64],
          [111, 44],
        ],
        'ink',
        0.38,
      )
      array('intakes', 'Air inlet', arm, [72, 112, 54], [1.2, 8, 1.55], 4, [0, 1.55, -4.45], 'titanium', 0.22)
      profile(
        'trim',
        'Flank stripe',
        arm,
        69.45,
        70,
        [
          [119, 46],
          [124, 41],
          [123, 48],
          [113, 70],
          [110, 70],
        ],
        'safety',
        0.12,
      )
      profile(
        'epaulet',
        'Bicep guard',
        arm,
        46.6,
        70.2,
        [
          [103, 64],
          [108, 62],
          [130, 68],
          [130, 72],
          [104, 76],
        ],
        'cobalt',
        0.43,
      )
      array(
        'armRibs',
        'Foil ribs',
        arm,
        [59, 108, 75.38],
        [16, 1.84, 0.93],
        5,
        [0, 4, -0.64],
        'titanium',
        0.23,
      )
    }
    axle('elbowCore', 'Elbow bearing', arm, [57, 98, 38], 9.5, 25, 'ink', 0.57)
    axle('knob', 'Elbow flange', arm, [70, 98, 38], 9.51, 3.8, 'titanium', 0.44, 6.83)
    axle('release', 'Latch', arm, [71, 98, 38], 6.74, 2.1, 'gunmetal', 0.4)
    axle('insert', 'Latch marker', arm, [72, 98, 38], 3.72, 0.92, 'safety', 0.16)
    // Hollow gauntlet. The four armour plates leave a 20 × 23 mm opening
    // through which the folded jaws can slide before they separate.
    profile(
      'cuff',
      'Gauntlet shell',
      elbow,
      67,
      72,
      [
        [40, 27],
        [45, 19],
        [91, 19],
        [95, 26],
        [86, 42],
        [80, 68],
        [49, 68],
        [41, 59],
      ],
      'saffron',
      0.69,
    )
    profile(
      'socket',
      'Inboard slide',
      elbow,
      44.85,
      47.24,
      [
        [42, 22],
        [85, 21],
        [98, 34],
        [97, 43],
        [74, 61],
        [42, 55],
      ],
      'cobalt',
      0.67,
    )
    profile(
      'railCap',
      'Sill',
      elbow,
      45,
      71.9,
      [
        [42, 25],
        [46, 17],
        [95, 17],
        [95, 22],
        [83, 26],
      ],
      'ink',
      0.54,
    )
    profile(
      'blade',
      'Under guard',
      elbow,
      70.3,
      73.4,
      [
        [45, 20],
        [94, 20],
        [86, 23],
        [48, 23],
      ],
      'titanium',
      0.42,
    )
    loft(
      'vambrace',
      'Forearm plate',
      elbow,
      [
        [
          51,
          [
            [44.5, 42],
            [65, 40],
            [72, 44],
            [72, 76],
            [67, 84],
            [44.5, 84],
          ],
        ],
        [
          62,
          [
            [44.5, 42],
            [65, 40],
            [72, 44],
            [72, 76],
            [67, 81],
            [44.5, 81],
          ],
        ],
        [
          72,
          [
            [47, 49],
            [62, 47],
            [66, 51],
            [66, 72],
            [62, 78],
            [47, 78],
          ],
        ],
      ],
      'saffron',
      0.81,
    )
    profile(
      'ulna',
      'Forearm spine',
      elbow,
      45,
      68,
      [
        [75, 32],
        [85, 29],
        [95, 35],
        [96, 41],
        [79, 57],
        [74, 51],
      ],
      'gunmetal',
      0.56,
    )
    profile(
      'bracer',
      'Door insert',
      elbow,
      71.92,
      73.47,
      [
        [43, 31],
        [60, 27],
        [88, 30],
        [88, 35],
        [73, 56],
        [47, 58],
      ],
      'cobalt',
      0.38,
    )
    profile(
      'crestL',
      'Kestrel · flight feather',
      elbow,
      73.46,
      73.98,
      [
        [48, 53],
        [81, 33],
        [63, 51],
      ],
      'porcelain',
      0.08,
    )
    profile(
      'crestS',
      'Kestrel · quill',
      elbow,
      73.46,
      74,
      [
        [63, 53],
        [79, 38],
        [73, 52],
      ],
      'safety',
      0.11,
    )
    array(
      'reflect',
      'Position lights',
      elbow,
      [73.41, 47.6, 41.7],
      [0.73, 2.4, 10.8],
      3,
      [0.01, 4.6, -2.14],
      'titanium',
      0.14,
    )
    plan(
      'service',
      'Cuff display',
      elbow,
      71.95,
      72.93,
      [
        [50, 52],
        [61, 51],
        [63, 53],
        [63, 67],
        [59, 73],
        [50, 73],
      ],
      'ink',
      0.29,
    )
    array('lamps', 'Torque display', elbow, [56.1, 56, 73], [8, 1.56, 0.63], 3, [0, 3.8, 0], 'frost', 0.17)
    plan(
      'beacon',
      'Index',
      elbow,
      72.79,
      73.4,
      [
        [52, 68],
        [60, 68],
        [58, 71],
        [52, 71],
      ],
      'safety',
      0.1,
    )
    // The wrist has two stages held coaxial by the guide sleeve.
    const slideTube = joint('quill', 'Quill', elbow, [57, 77, 38])
    part(
      'palmSocket',
      'Wrist socket',
      elbow,
      [57, 80, 38],
      'piece=pipe(10.3,8.4,16,segs=28) | bevel(all,.41)',
      'ink',
      [-90, 0, 0],
    )
    part(
      'wristGuide',
      'Wrist guide',
      slideTube,
      [57, 76, 38],
      'piece=pipe(8.15,5.5,21,segs=28) | bevel(all,.45)',
      'titanium',
      [-90, 0, 0],
    )
    part(
      'wrist',
      'Wrist',
      claw,
      [57, 72, 38],
      'piece=cyl(5.35,22,segs=28) | bevel(all,.4)',
      'gunmetal',
      [-90, 0, 0],
    )
    box('hand', 'Manipulator', claw, [57, 63.4, 38], [18.3, 4, 20], 'ink', 1.22)
    box('knuckle', 'Knuckle', claw, [57, 60, 43], [2.25, 8, 6.4], 'gunmetal', 0.48)
    box('outerPin', 'Outer post', claw, [64.7, 60, 33], [2.4, 8, 6.4], 'gunmetal', 0.49)
    box('innerPin', 'Inner post', claw, [49.3, 60, 33], [2.4, 8, 6.4], 'gunmetal', 0.49)
    axle('pivot', 'Finger pin', claw, [57, 57.3, 43], 2.2, 19.1, 'chrome', 0.13)
    axle('thumbPin', 'Thumb pin', claw, [57, 57.3, 33], 2.2, 19.1, 'titanium', 0.13)
    const fingers = joint('fingers', 'Sampling jaw', claw, [57, 57.3, 43])
    const thumb = joint('thumb', 'Opposed jaw', claw, [57, 57.3, 33])
    for (const [i, x] of [48.75, 58.4].entries()) {
      profile(
        'hook' + i,
        'Talon',
        fingers,
        x,
        x + 6.85,
        [
          [42.3, 39],
          [46.5, 39],
          [48, 42],
          [57.5, 41],
          [60, 44],
          [55, 47.3],
          [45, 46],
        ],
        'gunmetal',
        0.32,
      )
      profile(
        'grip' + i,
        'Rubber pad',
        fingers,
        x + 0.51,
        x + 6.34,
        [
          [42.7, 38.44],
          [46, 38.44],
          [47, 40],
          [43, 40],
        ],
        'rubber',
        0.2,
      )
      box('joint' + i, 'Finger guard', fingers, [x + 3.45, 51, 46.6], [5.87, 5.3, 1.45], 'porcelain', 0.31)
    }
    profile(
      'hook',
      'Thumb',
      thumb,
      51,
      63,
      [
        [42.3, 37],
        [47, 37],
        [48, 34],
        [57.5, 35],
        [60, 32],
        [55, 28.7],
        [45, 30],
      ],
      'gunmetal',
      0.31,
    )
    box('hookPad', 'Thumb grip', thumb, [57, 45.4, 37.1], [10, 5.4, 1.36], 'rubber', 0.27)
    slide(mount, [1.54 + 0.03 * s, zero, 'easeInOut'], [2.45 + 0.03 * s, [26 * s, 0, 0]])
    angle(
      arm,
      [3.15, zero, 'smooth'],
      [5.7, [5, 0, 12 * s], 'smooth'],
      [8.3, [-5, 0, 2.5 * s]],
      ...(s === 1
        ? [
            [9.25, [-5, 0, 2.5]],
            [10.65, [-24, -11, 6]],
          ]
        : []),
    )
    rx(
      elbow,
      [3.6, 0],
      [6.68, -31],
      [8.65, s > 0 ? -23 : -16],
      ...(s === 1
        ? [
            [9.3, -23],
            [10.54, -32],
          ]
        : []),
    )
    slide(slideTube, [4.9, zero], [6.38, [0, -12.5, 0]])
    slide(claw, [4.9, zero], [6.38, [0, -25, 0]])
    rx(
      fingers,
      [6.1, 0],
      [6.95, -34],
      [8.4, -12],
      ...(s === 1
        ? [
            [9.62, -12],
            [10.27, -36],
            [10.81, -4],
          ]
        : []),
    )
    edits.push({
      op: 'motion',
      motion: {
        kind: 'link',
        id: 'grasp' + sideName(s),
        targetId: thumb.id,
        sourceId: fingers.id,
        axis: 'x',
        ratio: -1.17,
      },
    })
  }
  sides.forEach(arms)
  send('Spread the drive modules and unfold the grippers')
  rx(shins, [2.98, 0, [0.45, 0, 0.37, 1]], [6.85, 99.5, 'smooth'], [8.55, 97])
  rx(knees, [3.36, 0], [5.76, -26], [8.5, -13])
  rx(thorax, [3.93, 0], [5.47, 26], [7.2, 3], [8.5, 6])
  slide(lift, [3.12, zero, 'easeInOut'], [6.76, [0, 31, 0]])
  send('Raise the chassis and settle into the stance')
  const ids = new Set()
  for (const { motion } of batches.flatMap((b) => b.commands)) {
    if (!motion) continue
    if (ids.has(motion.id)) throw Error('Two tracks share ' + motion.id)
    ids.add(motion.id)
  }
  return batches
}
