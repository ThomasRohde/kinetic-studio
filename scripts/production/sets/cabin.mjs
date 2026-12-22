// Original cutaway cabin study. Millimetres, left and right in the seated
// operator’s frame. Every output is a native Studio project.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Vector3, Triangle, Ray, Box3 } from 'three'
import { load, set, cam } from './kit.mjs'
import { loadSculta } from 'sculta-3d'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const { makePerson, personSchema } = await load('living/people/index')
const { scaleBodies } = await load('living/people/scale')
const { evaluate } = await load('living/people/pose')
const { measure, rot, deg, eulerDegrees } = await load('living/people/math')
const { parseDocument } = await load('core/index')
const { compileGeometry } = await load('geometry/compile')
const { worldMatrices, evaluate: sceneAt } = await load('core/motion')
const kernel = await loadSculta()
const folder = resolve(process.argv[2] ?? '.test/living/projects')
const tags = ['short', 'medium', 'tall']
const v = (...p) => new Vector3(...p)
const tilt = 86,
  hub = v(0, 563, 852),
  turn = rot(tilt),
  rimR = 170,
  tube = 17
const seatZ = 370,
  pedalZ = 10,
  roofZ = 1512,
  bin = 723
const references = [v(0, 847, 1110), v(0, 847, 974)]
const wheel = { kind: 'torus', radius: rimR, tube, segments: 96 }
const made = compileGeometry(kernel, wheel)
// Reload the exact generated wheel facets, converted from glTF back into
// the Z-up, millimetre coordinate system before testing either hand.
const wheelFaces = await facets(made.glb)
const spoke = (q) => q.clone().applyQuaternion(turn).add(hub)
const triangles = wheelFaces.map((t) => new Triangle(spoke(t.a), spoke(t.b), spoke(t.c)))
assert.equal(triangles.length, made.diagnostics.triangles)

function handshape(p) {
  // Transfer the calibrated right-hand round grip from the service wheel
  // at full lock. Copy only local finger rotations. Mirror about local X.
  // Half a degree on the first left joints evens out the two nine-sided
  // glove cross sections in contact with opposite sides of the rim.
  const source = evaluate(
    {
      ...p,
      action: 'operator',
      leftGrip: undefined,
      rightGrip: undefined,
      leftWrist: undefined,
      rightWrist: undefined,
    },
    14,
  ).frames
  const base = evaluate(p, 0).frames
  const pose = []
  for (const name of ['Index', 'Middle', 'Ring', 'Little', 'Thumb']) {
    let parent = 'RightHand'
    for (let i = 1; i <= 3; i++) {
      const bone = 'Right' + name + i
      const local = (f) => f[parent].turn.clone().invert().multiply(f[bone].turn)
      const [x, y, z] = eulerDegrees(local(base).invert().multiply(local(source)))
      pose.push(
        { bone, rotation: [x, y, z] },
        { bone: 'Left' + name + i, rotation: [x, -y + (i === 1 ? 0.5 : 0), -z] },
      )
      parent = bone
    }
  }
  return pose
}

function subject(src) {
  const p = personSchema.parse({
    ...src,
    action: 'seated',
    helmet: false,
    tool: false,
    variation: false,
    cloth: 'off',
    seat: [0, 0, 399],
    gaze: references[0].toArray(),
    leftGrip: [-rimR, hub.y, hub.z],
    rightGrip: [rimR, hub.y, hub.z],
    leftWrist: [tilt, 0, 0],
    rightWrist: [tilt, 0, 0],
    leftPole: [-335, 96, 544],
    rightPole: [335, 96, 544],
    leftFoot: [-155, 485, pedalZ],
    rightFoot: [155, 485, pedalZ],
  })
  p.pose = handshape(p)
  return p
}

function skin(p, visit) {
  const rig = makePerson(p)
  rig.root.updateMatrixWorld(true)
  const point = v()
  const skeletons = new Set()
  rig.root.traverse((n) => {
    if (!n.isSkinnedMesh) return
    skeletons.add(n.skeleton)
    const { skinIndex: index } = n.geometry.attributes
    for (const i of new Set(n.geometry.getIndex().array)) {
      n.getVertexPosition(i, point).applyMatrix4(n.matrixWorld)
      visit(point, n.skeleton.bones[index.getX(i)].userData.semantic)
    }
    n.geometry.dispose()
    n.material.map?.dispose()
    n.material.dispose()
  })
  for (const skeleton of skeletons) skeleton.dispose()
}

function fit(src) {
  const p = subject(src)
  // The seat pin denotes a pelvic landmark. Solve its offset from the same
  // loaded cushion top using the fitted trousers at the actual hip.
  for (let i = 0; i < 12; i++) {
    let bottom = Infinity
    skin(p, (a) => {
      if (a.y >= -155 && a.y <= 274) bottom = Math.min(bottom, a.z)
    })
    const delta = seatZ - 0.4 - bottom
    if (Math.abs(delta) < 0.002) return p
    p.seat[2] += delta
  }
  throw Error('Seat fit did not converge')
}

function signs(point) {
  const b = v(),
    n = v()
  let gap = Infinity
  for (const tri of triangles) {
    tri.closestPointToPoint(point, b)
    const dist = b.distanceTo(point)
    if (dist < Math.abs(gap)) gap = dist * (b.sub(point).dot(tri.getNormal(n)) >= 0 ? 1 : -1)
  }
  return gap
}

function audit(p) {
  const { frames: f, contacts, issues } = evaluate(p, 0)
  const eye = f.LeftEye.point.clone().lerp(f.RightEye.point, 0.5)
  const m = measure(p)
  const left = f.LeftUpperArm.point,
    grip = f.LeftHand.point
  const handAxis = v(0, 0, -1).applyQuaternion(f.LeftHand.turn)
  const wrist = grip.clone().sub(f.LeftLowerArm.point).angleTo(handAxis) / deg
  const reserve = m.upper + m.lower - left.distanceTo(grip)
  // Probe a farther wheel without changing any saved control or eye.
  const shift = ([x, y, z]) => [x, y + 60, z]
  const farther = evaluate({ ...p, leftGrip: shift(p.leftGrip), rightGrip: shift(p.rightGrip) }, 0)
  const missAt60 = Math.max(...farther.contacts.filter((c) => c.joint.endsWith('Hand')).map((c) => c.gap))
  for (const t of [2.5, 4.5, 6.5, 9]) assert.deepEqual(evaluate(p, t).frames, f)
  let pad = Infinity,
    crown = -Infinity,
    back = Infinity,
    wall = Infinity,
    rimClear = Infinity
  const soles = [Infinity, Infinity],
    gripWitness = new Map()
  const q = v(),
    inverse = turn.clone().invert()
  skin(p, (a, key) => {
    if (a.y >= -155 && a.y <= 274) pad = Math.min(pad, a.z - seatZ)
    crown = Math.max(crown, a.z)
    back = Math.min(back, a.y + 189)
    wall = Math.min(wall, bin - a.y)
    if (a.z < 100) {
      const index = a.x < 0 ? 0 : 1
      soles[index] = Math.min(soles[index], a.z - pedalZ)
    }
    q.copy(a).sub(hub).applyQuaternion(inverse)
    const gap = Math.hypot(Math.hypot(q.x, q.y) - rimR, q.z) - tube
    if (!/Thumb|Index|Middle|Ring|Little/.test(key)) rimClear = Math.min(rimClear, gap)
    else {
      const digit = key.slice(0, -1)
      if (!gripWitness.has(digit) || gripWitness.get(digit).gap > gap)
        gripWitness.set(digit, { gap, point: a.clone() })
    }
  })
  const contactMm = Object.fromEntries([...gripWitness].map(([key, { point }]) => [key, signs(point)]))
  const sight = references.map((target) => {
    const ray = new Ray(eye, target.clone().sub(eye).normalize())
    let entry = Infinity
    const hit = v()
    for (const tri of triangles) {
      if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) entry = Math.min(entry, hit.distanceTo(eye))
    }
    const toward = ray.at(entry, v())
    const t = (hub.y + rimR * Math.cos(tilt * deg) - eye.y) / (target.y - eye.y)
    const crownLine = eye.z + t * (target.z - eye.z)
    const above = crownLine - (hub.z + rimR * Math.sin(tilt * deg) + tube)
    return {
      target: target.toArray(),
      above,
      firstHit: entry < target.distanceTo(eye) ? toward.toArray() : null,
    }
  })
  return {
    stature: p.height,
    seatPin: p.seat[2],
    pad,
    soles,
    eyes: eye.toArray(),
    crown,
    headroom: roofZ - crown,
    back,
    wall,
    rimClear,
    shoulderToWrist: left.distanceTo(grip),
    reserve,
    missAt60,
    wrist,
    elbow: contacts[0].flexion,
    knee: contacts[1].flexion,
    maxAnchorError: Math.max(...contacts.map((s) => s.gap)),
    issues,
    contactMm,
    sight,
  }
}

// Independently trace both eye joints through the reopened native solids.
// A point inside an axis-aligned bounding box only triggers a narrower
// odd/even crossing check. Intended soft contacts have dedicated probes.
const tables = new Map()
async function facets(glb) {
  const solid = (await new GLTFLoader().parseAsync(glb, '')).scene
  solid.updateMatrixWorld(true)
  const faces = [],
    up = rot(90)
  solid.traverse((n) => {
    if (!n.isMesh) return
    const p = n.geometry.attributes.position
    const points = Array.from({ length: p.count }, (_, i) =>
      v().fromBufferAttribute(p, i).applyMatrix4(n.matrixWorld).multiplyScalar(1000).applyQuaternion(up),
    )
    const indices = n.geometry.index?.array ?? points.map((_, i) => i)
    for (let i = 0; i < indices.length; i += 3)
      faces.push(new Triangle(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]))
  })
  return faces
}
function probeCab(doc, p, r) {
  const transforms = worldMatrices(doc)
  const shell = doc.nodes
    .filter((n) => n.geometry && n.parentId !== 'marks' && n.parentId !== 'sight')
    .map((n) => {
      const transform = transforms.get(n.id)
      const world = (a) => a.clone().applyMatrix4(transform)
      const faces = tables
        .get(JSON.stringify(n.geometry))
        .map((t) => new Triangle(world(t.a), world(t.b), world(t.c)))
      const box = new Box3().setFromPoints(faces.flatMap((t) => [t.a, t.b, t.c]))
      return { name: n.name, faces, box }
    })
  const hit = v()
  const { frames: f } = evaluate(p, 0)
  r.ocular = [f.LeftEye.point, v(...r.eyes), f.RightEye.point].map((origin) =>
    references.map((target, j) => {
      const ray = new Ray(origin, target.clone().sub(origin).normalize())
      let entry = Infinity,
        first
      for (const obj of shell) {
        if (!ray.intersectsBox(obj.box)) continue
        for (const tri of obj.faces)
          if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) {
            const d = hit.distanceTo(origin)
            if (d < entry) {
              entry = d
              first = obj.name
            }
          }
      }
      const expected = r.sight[j].firstHit ? 'Grip ring  /  Ø374' : j ? 'Near target' : 'Far target'
      assert.equal(first, expected)
      return { first, distance: entry }
    }),
  )
  const plates = shell.filter((n) => n.name === 'Fixed boot plate')
  const inserts = shell.filter((n) => n.name === 'Grip insert')
  const footPoints = [0, 0]
  const omit = ['Grip ring  /  Ø374', 'Cushion', 'Fixed boot plate', 'Grip insert']
  const walls = shell.filter((n) => !omit.includes(n.name))
  const ray = new Ray(v(), v(0.2291, 0.83431, 0.5941).normalize())
  const violations = new Map()
  let margin = Infinity,
    count = 0
  skin(p, (a) => {
    count++
    if (a.z < pedalZ + 0.01) {
      const platePoint = a.clone().setZ(pedalZ - 0.5)
      if (inserts.some((n) => n.box.containsPoint(platePoint))) footPoints[a.x < 0 ? 0 : 1]++
      const { min, max } = plates.find((n) => n.box.containsPoint(a.clone().setZ(5)))?.box ?? {}
      assert.ok(min && max, 'Sole extends past the plate')
      margin = Math.min(margin, a.x - min.x, max.x - a.x, a.y - min.y, max.y - a.y)
    }
    for (const obj of walls)
      if (obj.box.containsPoint(a)) {
        let intersections = 0
        ray.origin.copy(a)
        for (const t of obj.faces) if (ray.intersectTriangle(t.a, t.b, t.c, false, hit)) intersections++
        if (intersections % 2) violations.set(obj.name, (violations.get(obj.name) ?? 0) + 1)
      }
  })
  Object.assign(r, {
    sampledVertices: count,
    plateMargin: margin,
    footPoints,
    contacts: Object.fromEntries(violations),
  })
  assert.ok(margin > 0 && Number.isFinite(margin) && footPoints.every((n) => n > 0))
  assert.deepEqual(r.contacts, {})
  assert.ok(Math.abs(r.pad + 0.4) < 0.002 && r.soles.every((x) => Math.abs(x) < 0.01))
  assert.ok(r.headroom > 0 && r.back > 0 && r.wall > 0 && r.rimClear > 0)
  assert.ok(r.reserve > 0 && r.maxAnchorError < 1e-6 && r.issues.length === 0)
  assert.equal(Object.keys(r.contactMm).length, 10)
  assert.ok(Object.values(r.contactMm).every((x) => x > 0 && x < 1))
}
const people = scaleBodies.map(fit)
const reports = people.map(audit)
assert.deepEqual(
  reports.map((r) => r.missAt60 > 5),
  [true, false, false],
)
assert.deepEqual(
  reports.map((r) => Boolean(r.sight[1].firstHit)),
  [true, false, false],
)
const palette = {
  hull: ['#355065', 0.57, 0.34],
  cobalt: ['#102638', 0.42, 0.48],
  silk: ['#dce4db', 0.72, 0.08],
  alloy: ['#81979f', 0.36, 0.71],
  rubber: ['#172029', 0.86, 0.05],
  pad: ['#293648', 0.89, 0.02],
  piping: ['#59777f', 0.74, 0.01],
  glint: ['#fff1c6', 0.4, 0.15],
  bronze: ['#a36028', 0.42, 0.64],
  signal: ['#ffac29', 0.46, 0.17],
  yellow: ['#ffe799', 0.49, 0.08],
  aqua: ['#57ffe7', 0.47, 0.06],
  shade: ['#0b1925', 0.84, 0.01],
  gauge: ['#37647a', 0.57, 0.19],
}
function station(scene, index, y, comparison) {
  const title = comparison ? tags[index] + '-' : ''
  const { group, box, actor, cylinder, ring, beam, part } = scene
  const p = people[index],
    r = reports[index]
  const root = title + 'station'
  group(root, 'Mica  /  Cutaway', [0, y, 0])
  const stage = (id, label, at = [0, 0, 0], angle) => group(title + id, label, at, angle, root)
  const side = [0, 90, 0],
    face = [90, 0, 0]
  const soft = (name, material, position, [width, depth, height], radius, rotation) =>
    part(
      name,
      material,
      position,
      {
        kind: 'box',
        width,
        depth,
        height,
        operations: [{ kind: 'bevel', width: radius, segments: 3 }],
      },
      rotation,
    )
  stage('frame', '01  /  Cab frame')
  box('Sill', 'hull', [0, 265, -42.3], [900, 1334, 83.4])
  box('Footwell', 'rubber', [0, 273, -3], [876, 1260, 6])
  box('Right edge', 'signal', [452, 265, -31], [9, 1334, 14])
  box('Inner wall', 'hull', [-439, 258, 729], [20, 1276, 1520])
  box('Door card', 'gauge', [-420, 241, 364], [18, 1165, 698])
  box('Upper liner', 'gauge', [-420, 318, 1148], [18, 981, 646])
  box('Window sill', 'alloy', [-404, 274, 766], [34, 1124, 28])
  for (const x of [-396, 396]) {
    box('Rear pillar', 'silk', [x, -303, 756], [70, 72, 1512])
    box('Rear spine', 'alloy', [x, -336, 756], [78, 20, 1494])
    box('Fixing plate', 'cobalt', [x, -310, 110], [104, 123, 220])
    for (const z of [60, 155, 1455]) cylinder('Fastener', 'alloy', [x + 54, -310, z], 12, 9, side, 8)
  }
  box('Bulkhead', 'cobalt', [0, -352, 758], [765, 25, 1512])
  beam('Far pillar', 'silk', [-390, 895, 0], [-390, 654, 1512], 72, 74)
  beam('Far grab rail', 'signal', [-347, 826, 705], [-347, 751, 1176], 22)
  for (const [fy, z] of [
    [826, 705],
    [751, 1176],
  ])
    box('Grip mount', 'rubber', [-378, fy, z], [72, 31, 34])
  for (const z of [1020, 1150, 1280, 1410]) box('Body rib', 'hull', [-414, -78, z], [14, 283, 8])
  soft('Canopy', 'silk', [0, 214, roofZ + 47], [922, 1250, 94], 16)
  box('Ceiling gasket', 'rubber', [0, 200, roofZ + 2], [849, 1100, 4])
  box('Roof edge', 'signal', [461, 218, 1568], [6, 1184, 13])
  box('Exterior rail', 'hull', [0, -70, 1624], [766, 533, 36])
  for (let i = 0; i < 8; i++) box('Heat fin', 'alloy', [0, -276 + 58 * i, 1647], [697, 25, 11])
  for (const x of [-242, 242]) box('Strip lamp', 'glint', [x, 96, roofZ], [46, 413, 3])
  stage('seat', '02  /  Seat and foot plates')
  for (const s of [-1, 1]) {
    box('Runner', 'alloy', [s * 169, 12, 23], [66, 560, 46])
    box('Runner cap', 'rubber', [s * 169, 17, 51], [76, 423, 13])
    box('Fixed boot plate', 'alloy', [s * 155, 512, (pedalZ - 0.6) / 2], [226, 398, pedalZ - 0.6])
    for (let i = 0; i < 12; i++) box('Grip insert', 'rubber', [s * 155, 337 + i * 31, 9.5], [214, 17, 1])
  }
  box('Base', 'cobalt', [0, 22, 157], [390, 304, 201])
  for (let i = 0; i < 6; i++) box('Bellows', 'rubber', [0, 22, 85 + i * 29], [427, 349, 21])
  soft('Seat pan', 'alloy', [0, 45, 272], [476, 464, 34], 8)
  soft('Cushion', 'pad', [0, 59.5, seatZ - 40], [451, 429, 80], 18)
  box('Cushion welt', 'piping', [225, 58, 345], [4, 387, 6])
  soft('Back', 'pad', [0, -225, 673], [423, 72, 722], 22)
  box('Back seam', 'piping', [212, -212, 685], [4, 5, 654])
  for (const s of [-1, 1]) {
    box('Seat frame', 'alloy', [s * 189, -251, 627], [24, 28, 687])
    cylinder('Hinge', 'hull', [s * 226, -210, 320], 54, 35, side)
    cylinder('Pivot pin', 'signal', [s * 246, -210, 320], 20, 10, side, 8)
    box('Pan bracket', 'alloy', [s * 223, -166, 293], [27, 131, 51], [13, 0, 0])
    cylinder('Headrest strut', 'alloy', [s * 88, -206, 1080], 10, 190)
  }
  soft('Headrest', 'pad', [0, -210, 1190], [265, 74, 141], 18)
  stage('panel', '03  /  Control console')
  soft('Forward casing', 'hull', [0, 826, 362], [866, 206, 724], 18)
  box('Foot rail', 'cobalt', [0, 914, 134], [888, 38, 245])
  soft('Instrument binnacle', 'cobalt', [0, 812, 802], [846, 196, 185], 15)
  box('Flashing', 'signal', [0, 812, 898], [826, 180, 10])
  for (let i = 0; i < 6; i++) box('Cooling slot', 'rubber', [435, 824, 391 + i * 43], [6, 133, 16])
  for (const s of [-1, 1]) {
    const x = s * 258
    cylinder('Bezel', 'alloy', [x, 710, 809], 62, 22, face)
    cylinder('Gauge face', 'rubber', [x, 696, 809], 55, 8, face)
    for (let i = 0; i < 11; i++) {
      const a = (-125 + 25 * i) * deg
      box(
        'Dial mark',
        i > 8 ? 'signal' : 'glint',
        [x + 42 * Math.sin(a), 689, 809 + 42 * Math.cos(a)],
        [4, 3, 11],
        [0, a / deg, 0],
      )
    }
    beam('Pointer', 'signal', [x, 685, 809], [x + 24 * s, 685, 841], 5)
    cylinder('Pin', 'bronze', [x, 681, 809], 8, 6, face)
    for (let i = 0; i < 3; i++)
      box('Rocker', i === 1 ? 'signal' : 'gauge', [s * 361, 707, 757 + i * 45], [41, 24, 28])
  }
  box('Sight post', 'cobalt', [0, 866, 1017], [49, 22, 230])
  for (const [j, target] of references.entries()) {
    cylinder('Reticle bezel', 'rubber', [0, 856, target.z], 24, 12, face)
    cylinder(
      j ? 'Near target' : 'Far target',
      j ? 'signal' : 'aqua',
      [0, target.y + 1, target.z],
      13,
      2,
      face,
    )
  }
  stage('steering', '04  /  Steering wheel and shaft', hub.toArray(), [tilt, 0, 0])
  part('Grip ring  /  Ø374', 'rubber', [0, 0, 0], wheel)
  cylinder('Column', 'alloy', [0, 0, -98], 27, 196)
  cylinder('Collar', 'hull', [0, 0, -128], 49, 69)
  cylinder('Hub', 'rubber', [0, 0, 0], 56, 62)
  cylinder('Crest', 'alloy', [0, 0, 36], 39, 12)
  cylinder('Horn', 'signal', [0, 0, 46], 23, 8)
  for (const i of [35, 145, 270]) {
    const a = i * deg
    beam(
      'Spoke',
      'alloy',
      [23 * Math.cos(a), 23 * Math.sin(a), 0],
      [170 * Math.cos(a), 170 * Math.sin(a), 0],
      18,
      22,
    )
  }
  const driver = actor(title + 'driver', 'Driver  /  ' + p.height + ' mm', 'person', p)
  driver.parentId = root
  stage('marks', '05  /  Sight and scale   •   hide for clean cabin')
  annotations(scene, p, r, title, comparison)
}
// The diagram is exposed only for the true orthographic elevation. At
// perspective cuts its panel parks in the far-side lining of the cab.
function annotations({ d, group, box, ring, cylinder, beam, part }, p, r, title, comparison) {
  const front = [0, 90, 0]
  const x = 466
  const digits = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg']
  const strips = [
    [0, 45, 36, 9],
    [22, 22, 9, 36],
    [22, -22, 9, 36],
    [0, -45, 36, 9],
    [-22, -22, 9, 36],
    [-22, 22, 9, 36],
    [0, 0, 36, 9],
  ]
  const z = -167
  box('Legend', 'cobalt', [0, 265, z], [905, 1334, 164])
  box('Inset', 'rubber', [455, 265, z], [8, 1296, 144])
  box('Divider', 'alloy', [463, 248, z], [3, 3, 111])
  const label = (title, value, y, color) => {
    for (const [i, d] of [...String(Math.round(value))].entries())
      for (const letter of digits[d]) {
        const [dy, dz, w, h] = strips[letter.charCodeAt(0) - 97]
        box(title, color, [x, y + (i - 1.5) * 75 + dy, z + dz], [5, w, h])
      }
  }
  label('Stature in millimetres', p.height, 0, 'glint')
  label('Seated eye height in millimetres', r.eyes[2], 674, 'aqua')
  part('Standing reference', 'glint', [x, -263, z + 41], { kind: 'sphere', radius: 11, segments: 18 })
  box('Torso', 'glint', [x, -263, z + 4], [5, 26, 38])
  for (const s of [-1, 1]) {
    beam('Arm', 'glint', [x, -263 + s * 12, z + 17], [x, -263 + s * 26, z - 14], 9)
    beam('Leg', 'glint', [x, -263 + s * 6, z - 10], [x, -263 + s * 13, z - 48], 11)
    beam('Eye', 'aqua', [x, 369, z], [x, 419, z + 29 * s], 7)
    beam('Eye', 'aqua', [x, 419, z + 29 * s], [x, 469, z], 7)
  }
  cylinder('Sight', 'aqua', [x, 419, z], 14, 5, front)
  const [_, eyeY, eyeZ] = r.eyes
  box('Eye-height ruler', 'cobalt', [443, -302, 1225], [7, 84, 504])
  for (let i = 0; i < 19; i++)
    box('25 mm graduation', i % 4 ? 'alloy' : 'glint', [450, -277, 1000 + i * 25], [5, i % 4 ? 22 : 47, 4])
  box('Eye height', 'aqua', [x, -294, eyeZ], [8, 89, 11])
  const id = title + 'sight'
  const hidden = [-447, 0, -64],
    shown = [342, 0, 0]
  group(id, 'Sight diagram  /  Side view', hidden, undefined, title + 'marks')
  const times = comparison
    ? [
        [0, shown],
        [3, hidden],
      ]
    : [
        [0, hidden],
        [2.5, shown],
        [4.5, hidden],
      ]
  d.motions.push({
    id: id + '-cuts',
    targetId: id,
    kind: 'keys',
    property: 'position',
    keys: times.map(([time, value]) => ({ time, value, interpolation: 'step' })),
  })
  const to = (target, t) => [0, eyeY + t * (target.y - eyeY), eyeZ + t * (target.z - eyeZ)]
  for (const [i, target] of references.entries()) {
    const color = i ? 'yellow' : 'aqua'
    const hit = r.sight[i].firstHit
    const limit = hit ? (hit[1] - eyeY) / (target.y - eyeY) : 1
    const n = i ? (hit ? 12 : 18) : 1
    for (let j = 0; j < n; j++) {
      const u = (limit * j) / n
      const w = (limit * (j + (i && j < n - 1 ? 0.56 : 1))) / n
      beam(i ? 'Lower line' : 'Upper line', color, to(target, u), to(target, w), i ? 5 : 6)
    }
    const end = to(target, 1)
    cylinder('Reference surround', 'cobalt', end, 25, 11, front)
    cylinder('Target', color, [7, end[1], end[2]], 14, 6, front)
    if (hit) ring('Rim intercept', 'signal', [14, hit[1], hit[2]], 25, 6, front)
  }
  box('Roof gap', 'glint', [0, -75, (r.crown + roofZ) / 2], [4, 4, roofZ - r.crown])
  for (const level of [roofZ, r.crown]) box('Gap cap', 'glint', [0, -75, level], [6, 33, 5])
}

const orthographic = (target, height) => ({
  ...cam([5000, target[1], target[2]], target, (2 * Math.atan(height / 10000)) / deg),
  projection: 'orthographic',
})
function build(selected) {
  const compared = selected === null
  const id = compared ? 'cabin' : 'cabin-' + tags[selected]
  const scene = set('MICA  /  ' + (compared ? 'Cabin study' : people[selected].height + ' mm'), id, 9)
  const { d, mat, shot, mark } = scene
  for (const [name, args] of Object.entries(palette)) mat(name, ...args)
  Object.assign(d.lighting, {
    environment: 'showroom',
    intensity: 1.04,
    envIntensity: 0.81,
    exposure: 1,
    azimuth: 35,
    elevation: 29,
    background: '#bacad3',
  })
  d.climate = { ...d.climate, speed: 0, gust: 0, mist: 0 }
  const camera = (offset) => cam([2325, 1550 + offset, 1330], [0, 239 + offset, 610], 53)
  const profile = orthographic([0, 265, 695], 2080)
  const detail = cam([1190, 1010, 1260], [0, 282, 955], 36)
  const add = (name, title, end, c) => {
    shot(name, title, end, c, undefined, 'cut')
    mark(name, title, c)
  }
  if (compared) {
    people.forEach((_, i) => station(scene, i, (i - 1) * 1476, true))
    d.camera = orthographic([0, 265, 695], 2540)
    add('comparison', 'Seated eyes  /  Stature', 3, d.camera)
    for (let i = 0; i < 3; i++) {
      const o = (i - 1) * 1476
      add(
        'seat-' + tags[i],
        people[i].height + ' mm',
        5 + i * 2,
        cam([1560, 831 + o, 1082], [0, 255 + o, 882], 45),
      )
    }
  } else {
    station(scene, selected, 0, false)
    const obs = reports[selected]
    const entry = v(...obs.eyes)
    const low = references[1]
    const start = entry.clone().lerp(low, 85 / entry.distanceTo(low))
    d.camera = camera(0)
    add('portrait', 'Cab section', 2.5, d.camera)
    add('side', 'Side elevation', 4.5, profile)
    add('steer', 'Grips and steering', 6.5, detail)
    add('sight', 'Lower sight target', 9, cam(start.toArray(), low.toArray(), 39))
    mark('boots', 'Seat and footwell', cam([1180, 824, 507], [0, 262, 286], 34))
    mark('grips', 'Steering and hands', cam([453, -90, 1255], [21, 561, 846], 41))
  }
  return { scene, id }
}

// Re-read geometry endpoints in the final, transformed scene. Orthographic
// elevation maps local Y and Z to screen coordinates by the same scale.
function verifyDiagram(doc, index, comparison) {
  const offset = comparison ? (index - 1) * 1476 : 0
  const group = (comparison ? tags[index] + '-' : '') + 'sight'
  const at = (t) => worldMatrices(doc, sceneAt(doc, t))
  const matrices = at(comparison ? 0 : 3)
  assert.equal(matrices.get(group).elements[12], 342)
  assert.equal(at(5).get(group).elements[12], -447)
  const r = reports[index]
  const eye = v(...r.eyes)
  let error = 0
  for (const [i, target] of references.entries()) {
    const beams = doc.nodes.filter(
      (n) => n.parentId === group && n.name === (i ? 'Lower line' : 'Upper line'),
    )
    const ends = beams.flatMap((node) =>
      [-0.5, 0.5].map((t) => {
        const a = v(0, 0, t * node.geometry.height).applyMatrix4(matrices.get(node.id))
        return v(0, a.y - offset, a.z)
      }),
    )
    const end = r.sight[i].firstHit ? v(...r.sight[i].firstHit) : target
    error = Math.max(error, ends[0].distanceTo(eye), ends.at(-1).distanceTo(end))
    for (const point of ends) {
      const t = (point.y - eye.y) / (target.y - eye.y)
      error = Math.max(error, eye.clone().lerp(target, t).distanceTo(point))
    }
  }
  assert.ok(error < 1e-6, 'Side diagram endpoint error ' + error + ' mm')
  r.diagramError = Math.max(r.diagramError ?? 0, error)
}

const common = []
const shapes = new Map()
for (const i of [0, 1, 2, null]) {
  const { scene, id } = build(i)
  for (const node of scene.d.nodes) {
    if (!node.geometry) continue
    const key = JSON.stringify(node.geometry)
    if (!shapes.has(key)) {
      try {
        const result = compileGeometry(kernel, node.geometry)
        shapes.set(key, result.diagnostics.triangles)
        if (node.parentId !== 'marks') tables.set(key, await facets(result.glb))
      } catch (e) {
        throw Error(node.name + '  ' + key + '  ' + e.message)
      }
    }
  }
  const filepath = resolve(folder, id + '.kinetic.json')
  await scene.save(filepath)
  const reopened = parseDocument(await readFile(filepath, 'utf8'))
  if (i !== null) {
    verifyDiagram(reopened, i, false)
    probeCab(reopened, people[i], reports[i])
    common.push({
      lighting: reopened.lighting,
      views: reopened.shots.slice(0, 3),
      nodes: reopened.nodes.filter((n) => !n.living && n.parentId !== 'marks' && n.parentId !== 'sight'),
    })
    assert.deepEqual(reopened.nodes.find((n) => n.living)?.living.options, people[i])
  } else {
    assert.equal(reopened.nodes.filter((n) => n.living).length, 3)
    for (let n = 0; n < 3; n++) verifyDiagram(reopened, n, true)
  }
}
for (const row of common.slice(1)) assert.deepEqual(row, common[0])
const log = resolve(process.argv[3] ?? folder + '/cabin-measurements.json')
await writeFile(
  log,
  JSON.stringify(
    { uniqueShapes: shapes.size, steeringTriangles: triangles.length, measurements: reports },
    null,
    2,
  ) + '\n',
)
console.table(
  reports.map(({ stature, eyes, headroom, reserve, sight, contactMm }) => ({
    stature,
    eye: eyes[2],
    headroom,
    reserve,
    above: sight[1].above,
    blocked: !!sight[1].firstHit,
    maxGrip: Math.max(...Object.values(contactMm)),
  })),
)
