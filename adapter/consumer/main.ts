import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { loadGameAsset, type Level } from 'kinetic-studio-three'

const output = document.querySelector('output')!
async function start() {
  const response = await fetch('./gantry.zip')
  if (!response.ok) throw Error('Place the exported gantry.zip in public/.')
  const source = await loadGameAsset(await response.blob())
  const crane = source.instantiate()
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(42, 1, 0.005, 5000)
  const canvas = document.querySelector('canvas')!
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(2, devicePixelRatio))
  const controls = new OrbitControls(camera, canvas)
  scene.background = new T.Color('#131c25')
  const light = new T.DirectionalLight('#fff1d2', 3)
  light.position.set(6, 9, 4)
  scene.add(crane.root, light, new T.HemisphereLight('#e5f4ff', '#b1becd', 1.65))
  const box = crane.bounds()
  const radius = box.getSize(new T.Vector3()).length() * 0.65
  const center = box.getCenter(new T.Vector3())
  camera.position.copy(center).addScaledVector(new T.Vector3(0.73, 0.58, 1.35), radius)
  controls.target.copy(center)
  controls.update()
  const detail = document.querySelector('select')!
  for (const level of crane.levels) detail.add(new Option(level, level))
  const hoist = crane.interactions.require('hoist')
  const control = (name: string) => document.querySelector<HTMLInputElement>('#' + name)!.valueAsNumber / 100
  let picked = ''
  function render() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    crane.setDetail(detail.value as Level)
    crane.actions.sample('crane.travel', control('travel'))
    crane.actions.sample('crane.lift', control('lift'))
    crane.actions.sample('gate.open', control('gate'))
    crane.update(0)
    renderer.render(scene, camera)
    const position = hoist
      .worldPosition()
      .toArray()
      .map((n) => n.toFixed(2))
      .join(', ')
    const size = crane.colliders('power_box')[0]?.halfExtents?.toArray().join(', ')
    output.value = [
      crane.detail + ' · ' + renderer.info.render.calls + ' draws',
      'Hoist (m) ' + position,
      'Box half extents (m) ' + size,
      picked,
    ].join('\n')
  }
  const observer = new ResizeObserver(render)
  observer.observe(canvas)
  controls.addEventListener('change', render)
  document.querySelector('aside')!.addEventListener('input', render)
  canvas.addEventListener('click', (event) => {
    const ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (event.offsetX / canvas.clientWidth) * 2 - 1,
        1 - (event.offsetY / canvas.clientHeight) * 2,
      ),
      camera,
    )
    const match = ray
      .intersectObject(crane.rig.asset.scene)
      .map((h) => crane.resolveHit(h))
      .find(Boolean)
    picked = match ? 'Part ' + match.part.id : ''
    render()
  })
  render()
  window.addEventListener(
    'pagehide',
    () => {
      observer.disconnect()
      controls.dispose()
      crane.dispose()
      source.dispose()
      renderer.dispose()
    },
    { once: true },
  )
}
start().catch((e) => {
  output.value = e.message
  throw e
})
