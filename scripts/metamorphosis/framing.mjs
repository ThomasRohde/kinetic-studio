// Independent check of Kestrel's actual animated GLB. The gallery camera
// comes from the GLB player and the 16:9 camera from the editable film file.
// Test real vertex positions at every displayed frame, including both sides
// of cuts. No Studio evaluation, viewport or collider code is used here.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { AnimationMixer, Matrix4, PerspectiveCamera, LoopOnce, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const folder = process.env.STUDIO_OUT || '.preview/metamorphosis'
const raw = await readFile(folder + '/metamorphosis.glb')
const { scene, animations } = await new GLTFLoader().parseAsync(
  raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length),
  '',
)
const project = JSON.parse(await readFile(folder + '/metamorphosis-film.kinetic', 'utf8'))
const { fps, duration } = project.timeline
assert.equal(fps, 60)
assert.equal(animations.length, 1)
assert.equal(animations[0].duration, duration)
const mixer = new AnimationMixer(scene)
const action = mixer.clipAction(animations[0]).setLoop(LoopOnce, 1)
action.clampWhenFinished = true
action.play()

let viewer
const parts = [],
  ids = new Map()
scene.traverse((node) => {
  if (node.userData.kineticId) ids.set(node.userData.kineticId, node)
  if (node.isCamera) viewer = node
  if (!node.isMesh) return
  let parent = node
  while (!parent.userData.kineticId) parent = parent.parent
  const p = node.geometry.attributes.position
  assert(!p.isInterleavedBufferAttribute && p.itemSize === 3)
  parts.push({ node, id: parent.userData.kineticId, p: p.array })
})
assert.equal(ids.size, project.nodes.length)
const camera = new PerspectiveCamera(project.camera.fov, 16 / 9, 0.00001, 1000)
const track = (id) => project.motions.find((m) => m.id === id).keys
const path = track('dolly'),
  aim = track('sightline')
const ends = path.filter((k) => k.interpolation === 'step').map((k) => Math.round(k.time * fps))
assert.equal(ends.length, 8)
function pose(keys, t) {
  const next = keys.findIndex((k) => k.time > t)
  const a = keys[next === -1 ? keys.length - 1 : next - 1],
    b = keys[next]
  const u = !b || a.interpolation === 'step' ? 0 : (t - a.time) / (b.time - a.time)
  const [x, y, z] = u ? a.value.map((x, i) => x + (b.value[i] - x) * u) : a.value
  return new Vector3(x, z, -y).multiplyScalar(0.001)
}
const full = new Set([0, 2, 6, 8])
const focus = [null, 'front_R', null, 'pupil', 'grip1_R', 'pupil', null, 'pupil', null]
const projected = new Matrix4()
function edge(vp, part) {
  projected.multiplyMatrices(vp, part.node.matrixWorld)
  const m = projected.elements,
    p = part.p
  let r = 0
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i],
      y = p[i + 1],
      z = p[i + 2]
    const w = m[3] * x + m[7] * y + m[11] * z + m[15]
    if (!(w > 0)) return Infinity
    const a = m[0] * x + m[4] * y + m[8] * z + m[12]
    const b = m[1] * x + m[5] * y + m[9] * z + m[13]
    r = Math.max(r, Math.max(Math.abs(a), Math.abs(b)) / w)
  }
  return r
}
const report = {
  meshes: parts.length,
  nodes: ids.size,
  channels: animations[0].tracks.length,
  frames: fps * duration,
  low: Infinity,
  high: -Infinity,
  soleError: 0,
  lossOfSupport: 0,
  gallery: {},
  shots: ends.concat(fps * duration).map((end) => ({ end })),
  poses: [],
}
function measure(result, vp, part, i) {
  const r = edge(vp, part)
  if (r > (result.extent ?? -1)) Object.assign(result, { extent: r, id: part.id, frame: i })
}
for (let i = 0; i <= fps * duration; i++) {
  const t = i / fps
  mixer.setTime(t)
  scene.updateMatrixWorld(true)
  camera.position.copy(pose(path, t))
  camera.lookAt(pose(aim, t))
  camera.updateMatrixWorld(true)
  const gal = new Matrix4().multiplyMatrices(viewer.projectionMatrix, viewer.matrixWorldInverse)
  const film = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const shot = report.shots.findIndex((q) => i <= q.end)
  const feet = {}
  let low = Infinity
  for (const part of parts) {
    const m = part.node.matrixWorld.elements,
      p = part.p
    let y = Infinity
    for (let j = 0; j < p.length; j += 3)
      y = Math.min(y, m[1] * p[j] + m[5] * p[j + 1] + m[9] * p[j + 2] + m[13])
    y *= 1000
    feet[part.id] = Math.min(y, feet[part.id] ?? Infinity)
    low = Math.min(low, y)
    measure(report.gallery, gal, part, i)
    if (full.has(shot) || part.id === focus[shot]) measure(report.shots[shot], film, part, i)
  }
  if ([600, 648, 700, 888, 950].includes(i)) {
    const row = { time: t }
    for (const id of ['pupil', 'grip1_R', 'rear_R']) {
      const p = ids.get(id).getWorldPosition(new Vector3()).multiplyScalar(1000)
      row[id] = [p.x, -p.z, p.y].map(Math.round)
    }
    report.poses.push(row)
  }
  const grounded = (id) => Math.abs(feet[id]) < 0.003
  const rolling = ['front_R', 'front_L', 'rear_R', 'rear_L'].every(grounded)
  const jacks = ['stabilizer', 'support_R', 'support_L'].every(grounded)
  const stood = ['sole_L', 'sole_R', 'front_R', 'front_L'].every(grounded)
  if (!rolling && !jacks && !stood) report.lossOfSupport++
  if (t > 3 && t < 19)
    report.soleError = Math.max(report.soleError, Math.abs(feet.sole_L), Math.abs(feet.sole_R))
  report.low = Math.min(report.low, low)
  report.high = Math.max(report.high, low)
}
console.log(report)
await writeFile(folder + '/framing.json', JSON.stringify(report, null, 2))
assert(report.low > -0.003 && report.high < 0.003 && report.soleError < 0.003)
assert.equal(report.lossOfSupport, 0)
assert(report.gallery.extent < 0.99)
for (const [i, s] of report.shots.entries())
  assert(s.extent < 0.99, 'Check shot ' + (i + 1) + ' at ' + s.frame)
