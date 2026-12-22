import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { makeStudio } from '../../render/finish'
import type { AssetPool } from '../../assets/pool'
import type { ModelAsset, ModelOptions } from './schema'
import { makeModel, modelResources } from './model'

export type Choice = { asset: ModelAsset; options: ModelOptions }
export type PreviewSettings = { skeleton?: boolean; reference?: boolean; side?: boolean }
type Actor = Awaited<ReturnType<typeof makeModel>>

// A measured reference only, with heel and crown at exactly 0 and 1,800 mm.
// Built from the same world units as imported assets.
function humanScale() {
  const group = new T.Group()
  const finish = new T.MeshStandardMaterial({
    color: 0x9fe5db,
    roughness: 0.7,
    transparent: true,
    opacity: 0.68,
  })
  function part(x: number, z: number, r: number, h: number, angle = 0) {
    const mesh = new T.Mesh(new T.CapsuleGeometry(r, Math.max(0, h - 2 * r), 6, 16), finish)
    mesh.position.set(x, 0, z)
    mesh.rotation.x = Math.PI / 2
    mesh.rotation.z = angle
    mesh.rotation.order = 'ZXY'
    group.add(mesh)
  }
  part(0, 1675, 96, 250)
  part(0, 1200, 177, 708)
  for (const sign of [-1, 1]) {
    part(sign * 100, 455, 79, 910)
    part(sign * 248, 1130, 52, 715, sign * 0.15)
  }
  return group
}

export class ModelStage {
  private resources = modelResources()
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera()
  private renderer: T.WebGLRenderer
  private env: T.WebGLRenderTarget
  private key = new T.DirectionalLight('#fff1db', 2.55)
  private floor = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShadowMaterial({ opacity: 0.34, depthWrite: false }),
  )
  private actors: Actor[] = []
  private rig: T.SkeletonHelper[] = []
  private grid?: T.GridHelper
  private figure?: T.Group
  private controls?: OrbitControls
  private width = 1
  private height = 1
  private extent = new T.Vector3(1, 1, 1)
  private center = new T.Vector3()
  private epoch = 0
  private closed = false
  constructor(
    private canvas: HTMLCanvasElement,
    interactive = false,
  ) {
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: interactive })
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1
    this.renderer.setClearColor(0x24333a, interactive ? 0 : 1)
    this.env = makeStudio(this.renderer, 'showroom')
    this.scene.environment = this.env.texture
    this.scene.environmentIntensity = 0.68
    this.camera.up.set(0, 0, 1)
    const key = this.key,
      rim = new T.DirectionalLight('#aeceee', 2.25)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = T.PCFShadowMap
    key.castShadow = true
    key.shadow.mapSize.setScalar(interactive ? 1024 : 512)
    this.floor.receiveShadow = true
    key.position.set(-2, -3, 5)
    rim.position.set(1, 3, 2)
    this.scene.add(key, key.target, rim, this.floor, new T.HemisphereLight('#edfffe', '#64728d', 0.8))
    if (interactive) {
      this.controls = new OrbitControls(this.camera, canvas)
      this.controls.enablePan = false
      this.controls.minZoom = 0.3
      this.controls.maxZoom = 8
      this.controls.addEventListener('change', this.redraw)
    }
  }
  private clear() {
    this.grid?.removeFromParent()
    this.grid?.dispose()
    this.grid = undefined
    this.figure?.removeFromParent()
    this.figure?.traverse((m) => {
      if (m instanceof T.Mesh) {
        m.geometry.dispose()
        m.material.dispose()
      }
    })
    this.figure = undefined
    this.rig.forEach((r) => {
      r.removeFromParent()
      r.dispose()
    })
    this.rig = []
    this.actors.forEach((a) => {
      a.root.removeFromParent()
      a.dispose()
    })
    this.actors = []
  }
  async show(
    pool: Pick<AssetPool, 'blob'>,
    choices: Choice[],
    settings: PreviewSettings,
    seconds: number,
    signal?: AbortSignal,
  ) {
    if (this.closed) return
    const generation = ++this.epoch
    const next: Actor[] = []
    try {
      for (const { asset, options } of choices) {
        next.push(await makeModel(options, pool, asset, signal, this.resources))
        signal?.throwIfAborted()
        if (this.closed || generation !== this.epoch) throw new DOMException('Preview changed', 'AbortError')
      }
    } catch (e) {
      next.forEach((a) => a.dispose())
      throw e
    }
    this.clear()
    this.actors = next
    const bounds = new T.Box3()
    let x = 0
    const groups: T.Group[] = []
    for (const actor of this.actors) {
      actor.seek(seconds)
      actor.root.rotation.z = settings.side ? Math.PI / 2 : Math.PI * 0.31
      groups.push(actor.root)
    }
    if (settings.reference) {
      this.figure = humanScale()
      groups.push(this.figure)
    }
    for (const root of groups) {
      const box = new T.Box3().setFromObject(root, true)
      const size = box.getSize(new T.Vector3())
      const center = box.getCenter(new T.Vector3())
      root.position.set(x - box.min.x, -center.y, 0)
      x += size.x + Math.max(size.x, size.z) * 0.18
      this.scene.add(root)
      bounds.union(box.translate(root.position))
      if (settings.skeleton && root !== this.figure) {
        const helper = new T.SkeletonHelper(root)
        helper.renderOrder = 5
        for (const m of [helper.material].flat()) {
          m.depthTest = false
          m.depthWrite = false
        }
        this.scene.add(helper)
        this.rig.push(helper)
      }
    }
    this.extent = bounds.getSize(new T.Vector3())
    this.center = bounds.getCenter(new T.Vector3())
    const size = Math.max(...this.extent.toArray())
    this.key.target.position.copy(this.center)
    this.key.position.copy(this.center).addScaledVector(new T.Vector3(-0.9, -1.7, 3), size)
    this.key.shadow.normalBias = size * 0.0015
    this.key.shadow.bias = -0.00015
    const lens = this.key.shadow.camera
    lens.left = lens.bottom = -size * 0.9
    lens.right = lens.top = size * 0.9
    lens.near = size * 0.1
    lens.far = size * 7
    lens.updateProjectionMatrix()
    this.floor.position.set(this.center.x, 0, 0)
    this.floor.scale.setScalar(size * 3)
    this.grid = new T.GridHelper(size * 2.7, 24, 0x597878, 0x4c6066)
    this.grid.rotation.x = Math.PI / 2
    this.grid.position.set(this.center.x, 0, 0)
    this.grid.material.transparent = true
    this.grid.material.opacity = 0.28
    this.scene.add(this.grid)
    this.camera.position
      .copy(this.center)
      .addScaledVector(new T.Vector3(0, -1, settings.side ? 0.02 : 0.18), size * 4)
    this.camera.near = size * 0.001
    this.camera.far = size * 16
    this.camera.zoom = 1
    this.camera.lookAt(this.center)
    if (this.controls) {
      this.controls.target.copy(this.center)
      this.controls.update()
    }
    this.resize(this.width, this.height)
  }
  private redraw = () => {
    if (!this.closed && this.actors.length) this.renderer.render(this.scene, this.camera)
  }
  resize(w: number, h: number) {
    if (this.closed || w < 1 || h < 1) return
    this.width = Math.min(1920, Math.round(w))
    this.height = Math.min(1080, Math.round(h))
    this.renderer.setSize(this.width, this.height, false)
    const aspect = this.width / this.height
    const half =
      Math.max(this.extent.x / aspect, this.extent.z + this.extent.y * 0.18, this.extent.y * 0.45) * 0.595
    this.camera.left = -half * aspect
    this.camera.right = half * aspect
    this.camera.top = half
    this.camera.bottom = -half
    this.camera.updateProjectionMatrix()
    this.redraw()
  }
  seek(seconds: number) {
    for (const actor of this.actors) actor.seek(seconds)
    this.redraw()
  }
  image(w?: number, h?: number) {
    this.redraw()
    if (!w || !h) return this.canvas.toDataURL('image/png')
    const thumb = document.createElement('canvas')
    thumb.width = w
    thumb.height = h
    const ctx = thumb.getContext('2d')!
    const scale = Math.min(w / this.width, h / this.height)
    ctx.drawImage(
      this.canvas,
      (w - this.width * scale) / 2,
      (h - this.height * scale) / 2,
      this.width * scale,
      this.height * scale,
    )
    return thumb.toDataURL('image/png')
  }
  dispose() {
    if (this.closed) return
    this.closed = true
    this.controls?.removeEventListener('change', this.redraw)
    this.controls?.dispose()
    this.clear()
    this.env.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
    this.key.shadow.dispose()
    this.renderer.dispose()
    // Strict Mode can immediately remount an interactive canvas. A genuinely
    // detached canvas must relinquish its context, including native storage.
    const release = () => {
      if (!this.canvas.isConnected) this.renderer.forceContextLoss()
    }
    if (this.controls) queueMicrotask(release)
    else release()
  }
}

export async function previewModel(
  pool: Pick<AssetPool, 'blob'>,
  asset: ModelAsset,
  options: ModelOptions,
  width = 420,
  height = 300,
  seconds = 0.5,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const stage = new ModelStage(document.createElement('canvas'))
  try {
    stage.resize(width, height)
    await stage.show(pool, [{ asset, options }], {}, seconds, signal)
    signal?.throwIfAborted()
    return stage.image()
  } finally {
    stage.dispose()
  }
}
