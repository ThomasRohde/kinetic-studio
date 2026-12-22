// Check the exported exchange rehearsal with Three's ordinary glTF loader.
// No Studio imports, rig solver, project parser, camera or player extensions.
// OUT=<directory> node scripts/production/check-markers.mjs [file.glb]
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Vector3, Quaternion, Matrix4, Triangle, AnimationMixer, LoopOnce } from 'three'

const out = resolve(process.env.OUT || '.test/living')
const source = await readFile(resolve(out, 'projects/exchange-contacts.kinetic'))
const end = 16 + source.readUInt32LE(12)
const project = JSON.parse(source.toString('utf8', 16, end))
const actor = project.nodes.find((n) => n.id === 'testRig').living
assert.equal(actor.mechanismId, 'valve')
const { map, sockets } = actor.options.retarget
const digest = (b) => createHash('sha256').update(b).digest('hex')
const file = process.argv[2] || 'rehearsal-runtime.glb'
const bytes = await readFile(resolve(out, 'models', file))
const open = (b) => new GLTFLoader().parseAsync(Uint8Array.from(b).buffer, '')
let offset = end
let original
for (const asset of project.assets) {
  if (asset.id === actor.options.assetId) original = source.subarray(offset, offset + asset.size)
  offset += asset.size
}
const { scene: rest, parser } = await open(original)
const { scene, animations } = await open(bytes)
rest.updateMatrixWorld(true)
const v = () => new Vector3()
const q = () => new Quaternion()
const x90 = q().setFromAxisAngle(v().set(1, 0, 0), Math.PI / 2)
const turn = (n) => x90.clone().multiply(n.getWorldQuaternion(q())).normalize()
const position = (n) => n.getWorldPosition(v()).applyQuaternion(x90).multiplyScalar(1000)
const bind = {},
  live = {}
let mesh
rest.traverse((n) => {
  const source = map.find((m) => m.node === parser.associations.get(n)?.nodes)
  if (source) bind[source.semantic] = n
})
scene.traverse((n) => {
  if (n.userData.semantic) live[n.userData.semantic] = n
  if (n.isSkinnedMesh && n.userData.livingOwner === 'testRig') mesh = n
})
assert(mesh)
const across = position(bind.RightUpperLeg).sub(position(bind.LeftUpperLeg))
across.z = 0
// The source faces backwards. Fix up before solving handedness so a
// 180 degree turn cannot flip the character upside down.
const vertical = v().set(0, 0, 1)
const forward = v().crossVectors(vertical, across).normalize()
const upright = q()
  .setFromRotationMatrix(new Matrix4().makeBasis(across.normalize(), forward, vertical))
  .invert()
const mixer = new AnimationMixer(scene)
const action = mixer.clipAction(animations[0])
action.setLoop(LoopOnce, 1)
action.clampWhenFinished = true
action.play()
const output = {
  file,
  sha256: digest(bytes),
  original: digest(original),
  project: digest(source),
  palm: sockets.palm,
  method:
    'Ordinary glTF playback. Reconstruct the marker in the source bind frame, independently read the equipment socket. Surface is the smallest sampled tube-centre to nearby posed triangle distance less tube radius in mm. Negative indicates contact or overlap. Carrier-axis sample spacing at most 1 mm. Fingertips are absent.',
  hands: {},
}
const path = {
  Left: Array.from({ length: 816 }, (_, i) => v().set(-475, i - 429, 1640)),
  Right: Array.from({ length: 1080 }, (_, i) =>
    v().set(120 + 170 * Math.cos((i * Math.PI) / 540), 615, 1820 - 170 * Math.sin((i * Math.PI) / 540)),
  ),
}
const index = mesh.geometry.index.array
const points = Array.from({ length: mesh.geometry.attributes.position.count }, v)
const triangle = new Triangle()
const nearest = v()
const surface = (side, at) => {
  points.forEach((p, i) =>
    mesh.localToWorld(mesh.getVertexPosition(i, p)).applyQuaternion(x90).multiplyScalar(1000),
  )
  const nearby = path[side].filter((p) => p.distanceTo(at) < 198)
  let distance = Infinity
  for (let i = 0; i < index.length; i += 3) {
    triangle.set(points[index[i]], points[index[i + 1]], points[index[i + 2]])
    if ([triangle.a, triangle.b, triangle.c].every((p) => p.distanceTo(at) > 225)) continue
    for (const center of nearby) {
      triangle.closestPointToPoint(center, nearest)
      distance = Math.min(distance, center.distanceToSquared(nearest))
    }
  }
  return Math.sqrt(distance) - (side === 'Right' ? 17 : 19)
}
for (const [side, start, stop, grip] of [
  ['Left', 8.4, 27.5, 'Rail_grip'],
  ['Right', 12.8, 24.8, 'Rim_grip'],
]) {
  const name = side + 'Hand'
  const wrist = live[name],
    socket = scene.getObjectByName(grip)
  const forearm = position(bind[name])
    .sub(position(bind[side + 'LowerArm']))
    .normalize()
    .applyQuaternion(upright)
  const inverse = q()
    .setFromUnitVectors(forearm, v().set(0, 0, -1))
    .multiply(upright)
    .multiply(turn(bind[name]))
    .invert()
  const palm = v().fromArray(sockets.palm)
  if (side === 'Left') palm.x *= -1
  const stats = {
    start,
    stop,
    hz: 60,
    samples: 0,
    additional: 128,
    peakMm: 0,
    peakDeg: 0,
    low: Infinity,
    high: -Infinity,
  }
  const count = Math.round(60 * (stop - start))
  for (let i = 0; i <= count + stats.additional; i++) {
    const t = i <= count ? start + i / 60 : start + (stop - start) * ((i * 0.618033988749895) % 1)
    mixer.setTime(t)
    scene.updateMatrixWorld(true)
    const rotation = turn(wrist).multiply(inverse)
    const actual = palm.clone().applyQuaternion(rotation).add(position(wrist))
    const target = position(socket)
    const gap = actual.distanceTo(target)
    const angle = (rotation.angleTo(turn(socket)) * 180) / Math.PI
    if (gap > stats.peakMm) Object.assign(stats, { peakMm: gap, worstTime: t })
    if (angle > stats.peakDeg) Object.assign(stats, { peakDeg: angle, worstTurn: t })
    if (i <= count) {
      const mm = surface(side, target)
      if (mm < stats.low) Object.assign(stats, { low: mm, lowTime: t })
      if (mm > stats.high) Object.assign(stats, { high: mm, highTime: t })
      stats.samples++
    }
  }
  output.hands[name] = stats
}
await writeFile(resolve(out, 'logs/rehearsal-markers.json'), JSON.stringify(output, null, 2))
console.log(output.hands)
for (const result of Object.values(output.hands)) {
  assert(result.peakMm < 1 && result.peakDeg < 0.25, 'Exported marker no longer matches socket')
  assert(result.low >= -5 && result.high <= 5, 'Hand no longer meets the tube')
}
