import * as T from 'three'
import { boxOf, type Bounds } from '../core/bounds'
import type { Lighting } from '../core/schema'
import type { Snapshot } from './snapshot'
import type { ShotPlan } from './shots'
import { machined } from './finish'
import { LightStage } from './lights'
import { focusDepth, writeLens } from './lens'

export interface Exposure {
  plan: ShotPlan
  model?: Snapshot
  stage?: Bounds
  lighting: Lighting
}
export type Reply = { image: Blob } | { error: string; unavailable?: boolean }
type Canvas = HTMLCanvasElement | OffscreenCanvas
function createCanvas(width: number, height: number): Canvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height)
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}
function encode(c: Canvas) {
  if ('convertToBlob' in c) return c.convertToBlob({ type: 'image/png' })
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((blob) => (blob ? resolve(blob) : reject(Error('PNG encoding failed.'))), 'image/png'),
  )
}
function restore(model: Snapshot) {
  const textures = model.textures.map((t) => {
    const view = new T.DataTexture(t.data, t.width, t.height)
    view.colorSpace = t.colorSpace
    view.wrapS = t.wrapS
    view.wrapT = t.wrapT
    view.magFilter = T.LinearFilter
    view.minFilter = T.LinearMipmapLinearFilter
    view.generateMipmaps = true
    view.anisotropy = 4
    view.matrixAutoUpdate = false
    view.matrix.fromArray(t.matrix)
    view.needsUpdate = true
    return view
  })
  // Reuse pixel sources across UV views, as in the live sampler pool.
  const source = new Map<ArrayBufferView, T.DataTexture['source']>()
  model.textures.forEach((v, i) => {
    const prior = source.get(v.data)
    if (prior) textures[i].source = prior
    else source.set(v.data, textures[i].source)
  })
  const materials = model.surfaces.map(
    ({ maps, color, normalScale, emissive, physical, mapIntensity, ...fields }) => {
      const m = physical ? new T.MeshPhysicalMaterial(physical) : new T.MeshStandardMaterial()
      Object.assign(m, fields)
      m.color.fromArray(color)
      m.emissive.fromArray(emissive)
      m.normalScale.fromArray(normalScale)
      m.userData.mapIntensity = mapIntensity
      for (const { slot, image } of maps) m[slot] = textures[image]
      return machined(m)
    },
  )
  const geometry = model.geometries.map((row) => {
    const g = new T.BufferGeometry()
    for (const a of row.attributes)
      g.setAttribute(a.name, new T.BufferAttribute(a.array, a.itemSize, a.normalized))
    if (row.index) g.setIndex(new T.BufferAttribute(row.index, 1))
    for (const group of row.groups) g.addGroup(group.start, group.count, group.materialIndex)
    return g
  })
  const root = new T.Group()
  const meshes = model.meshes.map((row) => {
    const surface = row.surfaces.map((i) => materials[i])
    const mesh = new T.Mesh(geometry[row.geometry], row.multiple ? surface : surface[0])
    mesh.castShadow = row.cast
    mesh.receiveShadow = row.receive
    mesh.matrixAutoUpdate = false
    root.add(mesh)
    return { owner: row.owner, local: new T.Matrix4().fromArray(row.local), mesh }
  })
  return {
    root,
    pose(matrices: Map<string, number[]>) {
      for (const { owner, local, mesh } of meshes) {
        const world = matrices.get(owner)
        if (!world) throw Error('Missing capture pose. Inspect again.')
        mesh.matrix.fromArray(world).multiply(local)
        mesh.matrixWorldNeedsUpdate = true
      }
      root.updateMatrixWorld(true)
    },
    dispose() {
      root.removeFromParent()
      for (const item of [...textures, ...materials, ...geometry]) item.dispose()
    },
  }
}

function caption(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  plan: ShotPlan,
  i: number,
) {
  const { x, y, view, time } = plan.cells[i]
  const h = Math.round(Math.max(18, Math.min(38, plan.cellWidth * 0.06)))
  ctx.save()
  ctx.translate(x + 6, y + 6)
  ctx.font = '600 ' + Math.round(h * 0.54) + 'px system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  const text = view.toUpperCase() + '   ' + Number(time.toFixed(5)) + ' s'
  const w = Math.min(plan.cellWidth - 12, Math.ceil(ctx.measureText(text).width) + 19)
  ctx.fillStyle = 'rgba(10,14,20,.78)'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#8de4d5'
  ctx.fillRect(0, 0, 2, h)
  ctx.fillStyle = '#f6fafc'
  ctx.fillText(text, 9, h * 0.53, w - 17)
  ctx.restore()
}

/** One isolated WebGL context. It has no reference to the editor, controls
 * or sound. Kept warm only for a short burst of pictures. */
export class PhotoStudio {
  private readonly canvas = createCanvas(1, 1)
  private readonly scene = new T.Scene()
  private readonly renderer = new T.WebGLRenderer({
    canvas: this.canvas,
    antialias: true,
    preserveDrawingBuffer: true,
  })
  private readonly lights = new LightStage(this.scene, this.renderer)
  private readonly perspective = new T.PerspectiveCamera()
  private readonly ortho = new T.OrthographicCamera()
  private model?: ReturnType<typeof restore>
  constructor() {
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    this.renderer.shadowMap.autoUpdate = false
  }
  async expose({ plan, model, lighting, stage }: Exposure, signal?: AbortSignal) {
    const { cellWidth: w, cellHeight: h } = plan
    if (model) {
      this.model?.dispose()
      this.model = restore(model)
      this.scene.add(this.model.root)
    }
    if (!this.model) throw Error('Missing capture model. Retry the picture.')
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false)
    this.lights.update(lighting, stage ? boxOf(stage) : new T.Box3())
    // Keep GPU readback separate from PNG compression. Blink's direct
    // WebGL OffscreenCanvas.convertToBlob can wait several extra frames.
    const composite =
      plan.cells.length > 1 || plan.labels || (typeof document === 'undefined' && w * h <= 4194304)
    const sheet = composite ? createCanvas(plan.width, plan.height) : undefined
    const ctx = sheet?.getContext('2d') as
      CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | undefined
    if (sheet && !ctx) throw Error('Contact sheet unavailable. Try a single view.')
    if (ctx) {
      ctx.fillStyle = lighting.background
      ctx.fillRect(0, 0, plan.width, plan.height)
    }
    let last: number | undefined
    for (const [i, cell] of plan.cells.entries()) {
      signal?.throwIfAborted()
      if (last !== cell.time) {
        this.model.pose(plan.poses.get(cell.time)!)
        this.renderer.shadowMap.needsUpdate = true
        last = cell.time
      }
      const camera = cell.camera.projection === 'perspective' ? this.perspective : this.ortho
      writeLens(camera, cell.camera, w / h)
      focusDepth(camera, this.model.root, camera.position.distanceTo(new T.Vector3(...cell.camera.target)))
      this.lights.render(camera)
      if (this.renderer.getContext().isContextLost())
        throw Error('Capture context lost. Try fewer views or smaller pictures.')
      if (ctx) {
        ctx.drawImage(this.canvas, cell.x, cell.y)
        if (plan.labels) caption(ctx, plan, i)
      }
      if (i + 1 < plan.cells.length) await new Promise((r) => setTimeout(r, 0))
    }
    return encode(sheet ?? this.canvas)
  }
  dispose() {
    this.model?.dispose()
    this.lights.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
