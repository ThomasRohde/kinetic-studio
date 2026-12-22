// Entry for references.mjs. These views isolate generator behaviour from
// Studio's production lighting and keep the exported viewer independent.
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { makeTree, makeTerrain } from './woodland'
import { attachLivingWind } from './runtimeWind'

const shot = new URL(location.href).searchParams.get('shot')
const gl = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
gl.toneMapping = T.ACESFilmicToneMapping
document.body.appendChild(gl.domElement)

function stage(aspect: number, basis = 1) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(36, aspect, 5 * basis, 700000 * basis)
  scene.background = new T.Color('#b6c8cf')
  const key = new T.DirectionalLight(0xffe6c1, 2.4)
  const sky = new T.HemisphereLight(0xf4f9ff, 0xa0a092, 1.35)
  // Convert millimetres and Z up into the exported metre, Y-up basis.
  const convert = (x: number, y: number, z: number) =>
    basis === 1 ? new T.Vector3(x, y, z) : new T.Vector3(x, z, -y).multiplyScalar(basis)
  key.position.copy(convert(1, -2, 3))
  sky.position.copy(convert(0, 0, 1))
  camera.up.copy(convert(0, 0, 1)).normalize()
  scene.add(key, sky)
  return { scene, camera, key, sky, convert }
}
function study() {
  gl.setSize(innerWidth, innerHeight)
  const { scene, camera, key, sky } = stage(innerWidth / innerHeight)
  const target = new T.Vector3()
  const growth = shot === 'growth'
  if (growth || shot === 'seasons') {
    const seasons = ['spring', 'summer', 'autumn', 'winter'] as const
    for (let i = 0; i < 4; i++) {
      const tree = makeTree({
        species: 'birch',
        quality: 'hero',
        season: growth ? 'summer' : seasons[i],
        seed: 27,
        height: 12000,
        age: growth ? [0.18, 0.39, 0.66, 1][i] : 1,
      })
      tree.root.position.x = (i - 1.5) * 7600
      tree.seek(1, 2.4)
      scene.add(tree.root)
    }
    camera.position.set(0, -30600, 6200)
    target.set(0, 0, 6220)
  } else {
    const species = ['birch', 'pine', 'oak'] as const
    for (let i = 0; i < 3; i++) {
      const tree = makeTree({
        species: species[i],
        quality: 'hero',
        seed: 27 + i,
        season: i === 2 ? 'autumn' : 'summer',
        height: 11700,
      })
      tree.root.position.x = (i - 1) * 6800
      tree.seek(2, 4.5)
      scene.add(tree.root)
    }
    camera.position.set(0, -24700, 1600)
    target.set(0, 0, 6140)
    if (shot === 'backlit') {
      key.position.set(0.9, 2, 1.1)
      key.intensity = 4
      sky.intensity = 0.7
      scene.background = new T.Color('#f1d0aa')
    }
    if (shot === 'overcast') {
      sky.intensity = 2.1
      key.intensity = 0.55
      scene.background = new T.Color('#d7dcde')
    }
    if (shot === 'dusk') {
      key.position.set(-1, -0.8, 0.26)
      key.color.set('#ff9d66')
      key.intensity = 1.25
      sky.intensity = 0.41
      sky.color.set('#97aefc')
      scene.background = new T.Color('#7b8190')
    }
  }
  camera.lookAt(target)
  const ground = new T.Mesh(
    new T.PlaneGeometry(80000, 80000),
    new T.MeshStandardMaterial({ color: '#787858' }),
  )
  scene.add(ground)
  ground.receiveShadow = true
  if (shot !== 'no-shadows') {
    gl.shadowMap.enabled = true
    gl.shadowMap.type = T.PCFShadowMap
    key.castShadow = true
    const radius = 18800
    key.position.setLength(125000).add(target)
    key.target.position.copy(target)
    scene.add(key.target)
    Object.assign(key.shadow.camera, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: 1000,
      far: 300000,
    })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.mapSize.set(1536, 1536)
    key.shadow.bias = -0.000008
    key.shadow.normalBias = 3
    key.shadow.radius = 1.5
  }
  gl.render(scene, camera)
  return gl.info.render
}
function paint(root: T.Object3D, basis: number) {
  const { scene, camera, convert } = stage(960 / 540, basis)
  camera.position.copy(convert(17600, -27000, 12000))
  camera.lookAt(convert(0, 0, 4500))
  scene.add(root)
  gl.render(scene, camera)
  const ctx = gl.getContext()
  const pixels = new Uint8Array(ctx.drawingBufferWidth * ctx.drawingBufferHeight * 4)
  ctx.readPixels(0, 0, ctx.drawingBufferWidth, ctx.drawingBufferHeight, ctx.RGBA, ctx.UNSIGNED_BYTE, pixels)
  return pixels
}
function compare(a: Uint8Array, b: Uint8Array) {
  let sum = 0,
    peak = 0,
    changed = 0
  for (let i = 0; i < a.length; i += 4)
    for (let k = 0; k < 3; k++) {
      const value = Math.abs(a[i + k] - b[i + k])
      peak = Math.max(peak, value)
      sum += value
      if (value > 8) changed++
    }
  return { mae: sum / (a.length * 0.75), peak, changed }
}
async function replay() {
  gl.setSize(960, 540)
  const terrain = makeTerrain({
    seed: 541,
    trees: 12,
    groundCover: 1000,
    rocks: 25,
    width: 34000,
    depth: 34000,
    windResponse: 1.75,
  })
  const oak = makeTree({ species: 'oak', season: 'autumn', seed: 25, height: 11300 })
  const group = new T.Group()
  group.add(terrain.root, oak.root)
  group.traverse((m) => {
    if (m instanceof T.Mesh && m.geometry.hasAttribute('flex')) m.userData.canopy = true
  })
  const live = (t: number, speed: number) => {
    for (const model of [terrain, oak]) model.seek(t, speed, [17600, -27000, 12000], 225)
    return paint(group, 1)
  }
  const calm = live(3.1, 0)
  const frame = live(3.1, 8.5)
  const scene = new T.Scene()
  scene.userData.kineticLiving = { climate: { speed: 8.5, gust: 0, direction: 225 } }
  const basis = new T.Group()
  basis.rotation.x = -Math.PI * 0.5
  basis.scale.setScalar(0.001)
  basis.add(group)
  scene.add(basis)
  const glb = await new GLTFExporter().parseAsync(scene, { binary: true })
  if (!(glb instanceof ArrayBuffer)) throw Error('Missing binary glTF output.')
  const loaded = (await new GLTFLoader().parseAsync(glb, '')).scene
  const materials = new Set<number>()
  loaded.traverse((m) => {
    if (m instanceof T.Mesh)
      for (const mat of [m.material].flat()) if (mat.userData?.wind) materials.add(mat.userData.wind.response)
  })
  const adapter = attachLivingWind(loaded)
  adapter.seek(3.1)
  const after = paint(loaded, 0.001)
  adapter.seek(3.1, 0)
  const still = paint(loaded, 0.001)
  adapter.seek(3.1)
  const repeat = compare(after, paint(loaded, 0.001))
  const frames = compare(frame, after)
  const down = compare(after, still)
  gl.setSize(240, 135)
  const checks = Array.from({ length: 20 }, (_, i) => (i * 30) / 19)
  const archive = checks.map((t) => {
    adapter.seek(t, 4 + 3 * Math.sin(t * 0.76), 225)
    return paint(loaded, 0.001)
  })
  let seeks = 0
  for (let i = 0; i < 20; i++) {
    const k = (i * 17 + 13) % 20,
      t = checks[k]
    adapter.seek(t, 4 + 3 * Math.sin(t * 0.76), 225)
    seeks = Math.max(seeks, compare(archive[k], paint(loaded, 0.001)).peak)
  }
  gl.setSize(960, 540)
  adapter.dispose()
  const cleanup = compare(paint(loaded, 0.001), still)
  const plain = compare(calm, still)
  gl.domElement.remove()
  function view(px: Uint8Array) {
    const dst = document.body.appendChild(document.createElement('canvas'))
    dst.width = 960
    dst.height = 540
    dst.style.cssText = 'width:50vw;height:auto;display:inline-block'
    const c = dst.getContext('2d')!
    const im = c.createImageData(960, 540)
    for (let i = 0; i < 540; i++) im.data.set(px.subarray(i * 3840, (i + 1) * 3840), (539 - i) * 3840)
    c.putImageData(im, 0, 0)
  }
  view(frame)
  view(after)
  view(calm)
  view(still)
  return {
    materials: [...materials],
    plain,
    seeks,
    bytes: glb.byteLength,
    meshes: adapter.meshes,
    frames,
    down,
    repeat,
    cleanup,
  }
}
document.title = 'Rendered ' + JSON.stringify(shot === 'parity' ? await replay() : study())
