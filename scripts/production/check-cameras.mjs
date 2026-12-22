// Independent camera check. Read just the original float accessors, without
// launching Studio, re-fitting keys, regenerating GLBs or decoding textures.
// OUT=<directory> node scripts/production/check-cameras.mjs field field-bundle.zip
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { runnerImport } from 'vite'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import * as T from 'three'

const [name, filename, variant = 'full'] = process.argv.slice(2)
const root = resolve(process.env.OUT || '.test/living')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const { parseDocument, evaluate } = (await runnerImport(resolve('src/core/index.ts'))).module
const { followCamera } = (await runnerImport(resolve('runtime/motion.ts'))).module
const source = await readFile(resolve(root, 'projects', name + '.kinetic.json'))
const doc = parseDocument(source.toString('utf8'))
const input = await readFile(resolve(root, 'models', filename))
const key = variant + '.glb'
const glb = filename.endsWith('.zip')
  ? Buffer.from(unzipSync(input, { filter: (file) => file.name === key })[key])
  : input
assert.equal(glb.readUInt32LE(0), 0x46546c67)
assert.equal(glb.readUInt32LE(8), glb.length)
const end = 20 + glb.readUInt32LE(12)
const json = JSON.parse(glb.toString('utf8', 20, end))
const scene = json.scenes[json.scene ?? 0],
  id = json.nodes.findIndex((n) => typeof n.camera === 'number')
assert(scene.nodes.includes(id))
const node = json.nodes[id]
const { timing } = scene.extras.kinetic
const animation = json.animations[0],
  cameraProps = json.cameras[node.camera].perspective
assert.equal(timing.duration, doc.timeline.duration)
const accessor = (index) => {
  const a = json.accessors[index],
    view = json.bufferViews[a.bufferView]
  assert.equal(view.buffer, 0)
  assert.equal(a.componentType, 5126)
  const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type]
  assert(size && !a.sparse && (!view.byteStride || view.byteStride === 4 * size))
  return new Float32Array(
    glb.buffer,
    glb.byteOffset + end + 8 + (view.byteOffset ?? 0) + (a.byteOffset ?? 0),
    size * a.count,
  )
}
const channels = {}
for (const row of animation.channels.filter((c) => c.target.node === id)) {
  const s = animation.samplers[row.sampler]
  assert.equal(s.interpolation ?? 'LINEAR', 'LINEAR')
  const prop = row.target.path
  assert(['translation', 'rotation'].includes(prop))
  const track = prop === 'rotation' ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack
  channels[prop] = new track(prop, accessor(s.input), accessor(s.output)).createInterpolant()
}
const camera = new T.PerspectiveCamera(
  T.MathUtils.radToDeg(cameraProps.yfov),
  cameraProps.aspectRatio,
  cameraProps.znear,
  cameraProps.zfar,
)
const lens = new T.PerspectiveCamera()
const world = ([x, y, z]) => new T.Vector3(x, z, -y).multiplyScalar(0.001)
let seed = 12345678
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const round = (n) => +n.toFixed(7)
const record = {
  name,
  filename,
  variant,
  fileSha256: sha256(input),
  glbSha256: sha256(glb),
  sourceSha256: sha256(source),
  fps: timing.fps,
  duration: timing.duration,
  parts: scene.extras.kinetic.parts?.length,
  results: {},
}
for (const [group, times] of [
  ['cuts', Array.from(new Set([0, ...doc.shots.flatMap((s) => [s.start, s.end])]))],
  ['frames', doc.shots.flatMap((s) => [s.end - 1 / 24, (s.start + s.end) / 2, s.start + 1 / 24])],
  ['random', Array.from({ length: 140 }, () => random() * timing.duration)],
]) {
  const values = []
  for (const time of times) {
    const expected = evaluate(doc, time).camera
    assert.equal(expected.projection, 'perspective')
    camera.position.fromArray(channels.translation?.evaluate(time) ?? node.translation)
    camera.quaternion.fromArray(channels.rotation?.evaluate(time) ?? node.rotation).normalize()
    camera.updateMatrixWorld(true)
    const actual = followCamera(lens, camera, timing, time) ?? camera
    const direction = world(expected.target).sub(world(expected.position)).normalize()
    const angle = T.MathUtils.radToDeg(actual.getWorldDirection(new T.Vector3()).angleTo(direction))
    values.push({
      time: round(time),
      mm: round(1000 * actual.position.distanceTo(world(expected.position))),
      axisDeg: round(angle),
      fovDeg: round(Math.abs(expected.fov - actual.fov)),
    })
  }
  const worst = (field) => values.reduce((a, b) => (a[field] >= b[field] ? a : b))
  const maximum = Object.fromEntries(['mm', 'axisDeg', 'fovDeg'].map((k) => [k, worst(k)]))
  record.results[group] = { count: times.length, maximum, values }
  console.log(
    name,
    group,
    values.length,
    Object.entries(maximum)
      .map(([k, r]) => k + ' ' + r[k] + ' @ ' + r.time)
      .join(' / '),
  )
}
await mkdir(resolve(root, 'logs'), { recursive: true })
await writeFile(resolve(root, 'logs', name + '-camera-' + variant + '.json'), JSON.stringify(record, null, 2))
