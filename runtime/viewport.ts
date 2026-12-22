import * as T from 'three'
import { Atmosphere } from './atmosphere'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { originalPart, type Rig } from './kinetic'

/** One WebGL context for all detail levels. A split view uses the same
 * camera, lighting and pixel scale on both sides. */
export class Viewport {
  readonly renderer: T.WebGLRenderer
  readonly scene = new T.Scene()
  readonly camera = new T.PerspectiveCamera(35, 1, 0.001, 1000)
  readonly controls: OrbitControls
  readonly weather: Atmosphere
  seconds = 0
  readonly helper = new T.Group()
  private readonly sky: T.WebGLRenderTarget
  private readonly key = new T.DirectionalLight(0xffefd9, 2.4)
  private readonly floor = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial({ opacity: 0.31 }))
  private readonly observer: ResizeObserver
  private active?: T.Camera
  private window = { x: 0, y: 0, width: 1, height: 1 }
  private readonly ray = new T.Raycaster()
  private radius = 1
  private pixelRatio = 1

  constructor(
    readonly canvas: HTMLCanvasElement,
    private invalidate: () => void,
  ) {
    this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    const r = this.renderer
    r.outputColorSpace = T.SRGBColorSpace
    r.toneMapping = T.ACESFilmicToneMapping
    r.toneMappingExposure = 1.03
    r.autoClear = false
    r.info.autoReset = false
    const pmrem = new T.PMREMGenerator(r)
    const room = new RoomEnvironment()
    this.sky = pmrem.fromScene(room, 0.035)
    this.scene.environment = this.sky.texture
    this.scene.environmentIntensity = 0.48
    room.dispose()
    pmrem.dispose()
    const rim = new T.DirectionalLight(0xcfe8ff, 2.15)
    this.key.position.set(-1, 2.5, 1.8)
    rim.position.set(1.5, 2, -1)
    this.floor.rotation.x = -Math.PI / 2
    this.floor.receiveShadow = true
    this.floor.visible = false
    const fill = new T.HemisphereLight(0xe4efff, 0x554331, 0.5)
    this.weather = new Atmosphere(this.scene, r, this.key, rim, fill)
    this.scene.add(fill, this.key, this.key.target, rim, this.helper, this.floor)
    this.camera.position.set(1, 0.65, 1.35)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.addEventListener('change', this.invalidate)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.resize()
  }
  ground(bounds?: T.Box3) {
    const { key, floor, renderer } = this
    renderer.shadowMap.enabled = key.castShadow = floor.visible = !!bounds && !bounds.isEmpty()
    if (!bounds || bounds.isEmpty()) return
    const radius = Math.max(bounds.getSize(new T.Vector3()).length() / 2, 1e-5)
    const center = bounds.getCenter(new T.Vector3())
    floor.scale.setScalar(radius * 10)
    floor.position.set(center.x, bounds.min.y - radius * 0.0001, center.z)
    key.target.position.copy(center)
    key.position.copy(center).addScaledVector(new T.Vector3(-1, 2.5, 1.8), radius)
    this.weather.resetSun()
    const shadow = key.shadow
    shadow.mapSize.set(1536, 1536)
    shadow.radius = 4
    shadow.bias = -0.00015
    shadow.normalBias = radius * 0.0015
    Object.assign(shadow.camera, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: radius,
      far: radius * 5,
    })
    shadow.camera.updateProjectionMatrix()
    this.invalidate()
  }
  quality(ratio: number) {
    this.pixelRatio = ratio
    this.resize()
  }
  private resize() {
    const w = Math.max(this.canvas.clientWidth, 1),
      h = Math.max(this.canvas.clientHeight, 1)
    this.renderer.setPixelRatio(Math.min(this.pixelRatio, 4096 / w, 4096 / h))
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.invalidate()
  }
  bookmark() {
    const target = this.controls.target.clone(),
      position = this.camera.position.clone()
    const { minDistance, maxDistance } = this.controls
    const radius = this.radius
    return () => {
      this.radius = radius
      this.controls.target.copy(target)
      this.camera.position.copy(position)
      Object.assign(this.controls, { minDistance, maxDistance })
      this.controls.update()
      this.invalidate()
    }
  }
  frame(bounds: T.Box3, reset = true) {
    if (bounds.isEmpty()) return
    const target = bounds.getCenter(new T.Vector3())
    const size = bounds.getSize(new T.Vector3())
    const r = (this.radius = Math.max(size.length() / 2, 1e-5))
    const direction = size.x > 1.8 * size.y ? new T.Vector3(0.52, 0.42, 1.3) : new T.Vector3(1, 0.55, 1.3)
    const dir = (reset ? direction : this.camera.position.clone().sub(this.controls.target)).normalize()
    const right = new T.Vector3().crossVectors(this.camera.up, dir).normalize()
    const up = new T.Vector3().crossVectors(dir, right)
    const tangent = Math.tan((this.camera.fov * Math.PI) / 360)
    let distance = r * 1.12
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) {
          const corner = new T.Vector3(x, y, z).multiply(size).multiplyScalar(0.5)
          const reach = Math.max(Math.abs(corner.dot(right)) / this.camera.aspect, Math.abs(corner.dot(up)))
          distance = Math.max(distance, corner.dot(dir) + (reach * 1.14) / tangent)
        }
    this.controls.target.copy(target)
    this.camera.position.copy(target).addScaledVector(dir.normalize(), distance)
    this.controls.minDistance = r * 0.00005
    this.controls.maxDistance = r * 100
    this.controls.update()
    this.invalidate()
  }
  draw(
    a: Pick<Rig, 'asset'>,
    b?: Pick<Rig, 'asset'>,
    split = 0.5,
    camera: T.Camera = this.camera,
    aspect?: number,
    overlay?: Pick<Rig, 'asset'>,
  ) {
    this.active = camera
    this.controls.enabled = camera === this.camera
    if (camera === this.camera) {
      this.camera.near = Math.max(1e-7, this.camera.position.distanceTo(this.controls.target) / 6000)
      this.camera.far = this.radius * 300
      this.camera.updateProjectionMatrix()
    }
    const r = this.renderer
    const { x: w, y: h } = r.getSize(new T.Vector2())
    const width = aspect ? Math.min(w, h * aspect) : w,
      height = aspect ? Math.min(h, w / aspect) : h
    const x = (w - width) / 2,
      y = (h - height) / 2
    this.window = { x, y, width, height }
    r.info.reset()
    r.setScissorTest(false)
    this.weather.sky(camera, this.seconds)
    r.setClearColor(0x101215)
    r.clear()
    r.setViewport(x, y, width, height)
    r.setScissorTest(true)
    const draw = (rig: Pick<Rig, 'asset'>, left: number, right: number) => {
      if (right <= left) return
      r.setScissor(x + left * width, y, (right - left) * width, height)
      r.setClearColor(0x252930)
      r.clear()
      const restore = [rig, ...(overlay && overlay !== rig ? [overlay] : [])].map((item) => {
        const node = item.asset.scene,
          { parent, visible } = node
        this.scene.add(node)
        node.visible = true
        return () => {
          node.removeFromParent()
          node.visible = visible
          parent?.add(node)
        }
      })
      try {
        r.render(this.scene, camera)
      } finally {
        for (const back of restore) back()
      }
    }
    draw(a, 0, b ? split : 1)
    if (b) draw(b, split, 1)
    r.setScissorTest(false)
  }
  pick(rig: Rig, clientX: number, clientY: number) {
    if (!this.active) return
    const rect = this.canvas.getBoundingClientRect()
    const { x, y, width, height } = this.window
    const ndc = new T.Vector2(
      (2 * (clientX - rect.left - x)) / width - 1,
      1 - (2 * (clientY - rect.top - y)) / height,
    )
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return
    this.ray.setFromCamera(ndc, this.active)
    const meshes = rig.surfaces.filter((p) => p.mesh.visible).map((p) => p.mesh)
    for (const mesh of meshes)
      if (mesh instanceof T.SkinnedMesh) {
        mesh.computeBoundingSphere()
        if (mesh.boundingBox) mesh.boundingSphere.getBoundingBox(mesh.boundingBox)
      }
    const [hit] = this.ray.intersectObjects(meshes, false)
    return hit && originalPart(rig, hit)
  }
  dispose() {
    this.observer.disconnect()
    this.controls.removeEventListener('change', this.invalidate)
    this.controls.dispose()
    this.weather.dispose()
    this.sky.dispose()
    this.key.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
