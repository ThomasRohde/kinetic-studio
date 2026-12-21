import * as T from 'three'
import { makeStudio } from '../finish'
import { SurfacePool, type ReadImage } from './index'
import { type ImageAsset, type Material } from '../../core/schema'
import { cleanRecipe } from '../../surface/lab'

export type StudyShape = 'part' | 'sphere' | 'collar'
type Pair = { original?: T.Group; finish: T.Group }
const elevation = 0.62,
  azimuth = 0.63

// A small turned metal coupon. Radii, bevels, grooves and shoulders are in mm.
function coupon() {
  const profile = [
    [10, -11],
    [23, -11],
    [24.5, -10.6],
    [25, -9.6],
    [25, -8.4],
    [24, -7.7],
    [23.6, -7.5],
    [23.6, -6.8],
    [24.7, -6.2],
    [24.7, 4.2],
    [24, 4.9],
    [21, 4.9],
    [20, 5.6],
    [20, 9.3],
    [19.4, 10.2],
    [18.1, 10.7],
    [12.5, 10.7],
    [11.3, 10],
    [11.3, 7],
    [10, 6.6],
    [10, -11],
  ]
  const path = profile.map(([x, y]) => new T.Vector2(x, y))
  return new T.LatheGeometry(path, 128).rotateX(Math.PI / 2)
}
export class FinishStage {
  private scene = new T.Scene()
  private camera = new T.PerspectiveCamera(32, 1, 0.1, 1000)
  private renderer: T.WebGLRenderer
  private env: T.WebGLRenderTarget
  private observer: ResizeObserver
  private live: SurfacePool
  private pair?: Pair
  private source = new Map<StudyShape, T.Group>()
  private bounds = new T.Sphere(new T.Vector3(), 1)
  private frame = 0
  private yaw = azimuth
  private pitch = elevation
  private zoom = 1.16
  private split = 0
  private disposed = false
  private key = new T.DirectionalLight('#fff0d9', 2.45)
  private sample = new T.MeshStandardMaterial()
  private shapes = { sphere: new T.SphereGeometry(21, 96, 64), collar: coupon() }
  constructor(
    private canvas: HTMLCanvasElement,
    private images: ImageAsset[],
    private read: ReadImage,
    part?: T.Group,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.92
    this.env = makeStudio(this.renderer, 'showroom')
    this.scene.environment = this.env.texture
    this.scene.environmentIntensity = 0.74
    this.scene.environmentRotation.set(0.22, -0.3, -0.48)
    this.camera.up.set(0, 0, 1)
    this.key.position.set(-2, -4, 7)
    const rim = new T.DirectionalLight('#b4d9ff', 1.5)
    rim.position.set(1, 4, 2)
    this.scene.add(this.key, rim)
    this.live = new SurfacePool(images, read)
    this.observer = new ResizeObserver(this.invalidate)
    this.observer.observe(this.canvas)
    if (part) this.source.set('part', part.clone())
    for (const name of ['sphere', 'collar'] as const) {
      const shape = new T.Group()
      shape.add(new T.Mesh(this.shapes[name], this.sample))
      this.source.set(name, shape)
    }
  }
  orbit(dx: number, dy: number) {
    this.yaw -= dx * 0.012
    this.pitch = T.MathUtils.clamp(this.pitch + dy * 0.012, -1.55, 1.55)
    this.invalidate()
  }
  magnify(factor: number) {
    this.zoom = T.MathUtils.clamp(this.zoom * factor, 0.5, 6)
    this.invalidate()
  }
  wipe(fraction: number) {
    this.split = fraction
    this.invalidate()
  }
  light(angle: number) {
    const t = T.MathUtils.degToRad(angle)
    this.key.position.set(5 * Math.sin(t), -5 * Math.cos(t), 5)
    this.scene.environmentRotation.z = t
    this.invalidate()
  }
  reset() {
    this.yaw = azimuth
    this.pitch = elevation
    this.zoom = 1.16
    this.invalidate()
  }
  private invalidate = () => {
    if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.draw)
  }
  private draw = () => {
    this.frame = 0
    const pair = this.pair,
      w = this.canvas.clientWidth,
      h = this.canvas.clientHeight
    if (!pair || !w || !h || this.disposed) return
    const r = this.renderer,
      camera = this.camera
    const old = r.getSize(new T.Vector2())
    if (w !== old.x || h !== old.y) r.setSize(w, h, false)
    const { radius, center } = this.bounds
    const distance = (radius * 3.94) / Math.min(1, w / h)
    camera.aspect = w / h
    camera.zoom = this.zoom
    camera.near = distance * 0.1
    camera.far = distance * 3
    camera.position
      .set(
        Math.sin(this.yaw) * Math.cos(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
      )
      .multiplyScalar(distance)
      .add(center)
    camera.lookAt(center)
    camera.updateProjectionMatrix()
    const cut = pair.original ? Math.round(w * this.split) : 0
    r.setScissorTest(!!cut)
    const render = (part: T.Group, x: number, width: number) => {
      if (!width) return
      this.scene.add(part)
      r.setScissor(x, 0, width, h)
      try {
        r.render(this.scene, camera)
      } finally {
        this.scene.remove(part)
      }
    }
    if (cut) render(pair.original!, 0, cut)
    render(pair.finish, cut, w - cut)
    r.setScissorTest(false)
  }
  async set(
    material: Material,
    shape: StudyShape,
    parts: Set<string> | undefined,
    compare: boolean,
    signal: AbortSignal,
  ) {
    let base = this.source.get(shape)!
    if (shape !== 'part' && material.mapping?.reliefMask) {
      // Small wear charts belong to small components. Resize the study
      // object in millimetres and display the resulting scale in the lab.
      const span = material.mapping.size?.[0] ?? 50
      const extent = shape === 'sphere' ? 42 : 50
      if (span < extent * 1.1) {
        base = base.clone()
        base.scale.setScalar(span / (1.1 * extent))
      }
    }
    const next = new SurfacePool(this.images, this.read)
    const build = async (m: Material) => {
      const binding = await next.bind('study', base, m, signal, this.live)
      const model = binding.model.clone()
      const source: T.Mesh[] = []
      base.traverse((o) => {
        if (o instanceof T.Mesh) source.push(o)
      })
      let index = 0
      model.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const owner = source[index++]
        if (!parts || shape !== 'part' || parts.has(o.userData.kineticRegion)) o.material = binding.finish!
        // Other region finishes still need the exact original chart.
        else o.geometry = owner.geometry
      })
      return model
    }
    try {
      const p = material.procedural
      const draft = p
        ? {
            ...material,
            procedural: { ...p, resolution: p.resolution === 128 ? (128 as const) : (256 as const) },
          }
        : material
      const finish = await build(draft)
      const original = compare ? await build(cleanRecipe(draft)) : undefined
      signal.throwIfAborted()
      if (this.disposed) return next.dispose(this.live)
      const bounds = new T.Box3().setFromObject(finish, true)
      bounds.getBoundingSphere(this.bounds)
      if (!Number.isFinite(this.bounds.radius) || this.bounds.radius <= 0)
        throw Error('Choose a solid with measurable dimensions.')
      this.pair = { finish, original }
      next.adoptSamplers(this.live)
      this.live.dispose(next)
      this.live = next
      this.invalidate()
      return bounds.getSize(new T.Vector3()).toArray()
    } catch (e) {
      next.dispose(this.live)
      throw e
    }
  }
  dispose() {
    this.disposed = true
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    this.pair = undefined
    this.source.clear()
    this.live.dispose()
    this.shapes.collar.dispose()
    this.shapes.sphere.dispose()
    this.sample.dispose()
    this.env.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
