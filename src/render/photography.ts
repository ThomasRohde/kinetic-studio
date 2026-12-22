import { restoreCast, poseCast, atmosphere, disposeOccurrence, type Cast } from '../living/runtime'
import * as T from 'three'
import { boxOf, type Bounds } from '../core/bounds'
import type { Lighting } from '../core/schema'
import { restoreSnapshot, type Snapshot } from './snapshot'
import type { ShotPlan } from './shots'
import { LightStage } from './lights'
import { focusDepth, writeLens } from './lens'
import { drawInspection, inspectionLighting } from './inspection/draw'
import { accents } from './inspection/group'

export interface Exposure {
  climate?: import('../living/schema').Climate
  plan: ShotPlan
  model?: Snapshot
  stage?: Bounds
  lighting: Lighting
  quality?: 'draft' | 'standard' | 'high'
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
  const text =
    view.toUpperCase() +
    '   ' +
    Number(time.toFixed(5)) +
    ' s' +
    (plan.drawing ? '   /   ' + (plan.drawing.mode === 'shadedWire' ? 'shaded wire' : plan.drawing.mode) : '')
  const w = Math.min(plan.cellWidth - 12, Math.ceil(ctx.measureText(text).width) + 19)
  ctx.fillStyle = 'rgba(10,14,20,.78)'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#8de4d5'
  ctx.fillRect(0, 0, 2, h)
  ctx.fillStyle = '#f6fafc'
  ctx.fillText(text, 9, h * 0.53, w - 17)
  const d = plan.drawing
  const items: { name: string; color: string }[] = []
  if (d?.mode === 'materials') items.push(...plan.inspection!.materials)
  if (d?.mode === 'highlight' || d?.mode === 'clearance') {
    items.push({ name: 'Focus', color: accents.focus })
    if (d.secondary.size) items.push({ name: 'Peer', color: accents.peer })
  }
  if (d?.datum) items.push({ name: 'Datum', color: accents.datum })
  if (d?.section) items.push({ name: 'Cut', color: accents.cut })
  if (items.length && plan.cellHeight >= 120) {
    ctx.translate(0, plan.cellHeight - h - 12)
    let remaining = plan.cellWidth - 12
    for (const entry of items.slice(0, 6)) {
      const length = Math.min(remaining, Math.ceil(ctx.measureText(entry.name).width) + h + 10)
      if (length < h + 38) break
      ctx.fillStyle = 'rgba(10,14,20,.84)'
      ctx.fillRect(0, 0, length, h)
      ctx.fillStyle = entry.color
      ctx.fillRect(h * 0.25, h * 0.25, h * 0.5, h * 0.5)
      ctx.fillStyle = '#f6fafc'
      ctx.fillText(entry.name, h, h * 0.53, length - h - 7)
      ctx.translate(length + 2, 0)
      remaining -= length + 2
    }
  }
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
  private model?: ReturnType<typeof restoreSnapshot>
  constructor() {
    this.renderer.toneMapping = T.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.02
    this.renderer.shadowMap.autoUpdate = false
  }
  private cast?: Cast
  async expose({ plan, climate, model, lighting, stage, quality }: Exposure, signal?: AbortSignal) {
    const { cellWidth: w, cellHeight: h } = plan
    if (model) {
      this.model?.dispose()
      this.cast?.forEach(disposeOccurrence)
      this.cast = undefined
      this.model = restoreSnapshot(model)
      if (model.living?.length) this.cast = await restoreCast(model.living, this.model.root, signal)
      this.scene.add(this.model.root)
    }
    if (!this.model) throw Error('Missing capture model. Retry the picture.')
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false)
    this.lights.preview(quality === 'draft' ? 2 : quality === 'standard' ? 1 : 0)
    lighting = inspectionLighting(plan.drawing, lighting)
    atmosphere(this.scene, climate, lighting.background)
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
    const inspection = plan.drawing
      ? drawInspection(this.renderer, this.model, plan.drawing, this.cast)
      : undefined
    try {
      for (const [i, cell] of plan.cells.entries()) {
        signal?.throwIfAborted()
        if (last !== cell.time) {
          this.model.pose(plan.poses.get(cell.time)!)
          this.renderer.shadowMap.needsUpdate = true
          last = cell.time
        }
        if (this.cast && climate) {
          this.lights.focus(cell.camera)
          poseCast(this.cast, cell.time, climate, cell.camera.position, plan.poses.get(cell.time)!)
          this.renderer.shadowMap.needsUpdate = true
        }
        inspection?.pose()
        const camera = cell.camera.projection === 'perspective' ? this.perspective : this.ortho
        writeLens(camera, cell.camera, w / h)
        focusDepth(camera, this.model.root, camera.position.distanceTo(new T.Vector3(...cell.camera.target)))
        this.lights.outside(plan.drawing ? undefined : climate, cell.time)
        this.lights.render(camera)
        if (this.renderer.getContext().isContextLost())
          throw Error('Capture context lost. Try fewer views or smaller pictures.')
        if (ctx) {
          ctx.drawImage(this.canvas, cell.x, cell.y)
          if (plan.labels) caption(ctx, plan, i)
        }
        if (i + 1 < plan.cells.length) await new Promise((r) => setTimeout(r, 0))
      }
      return await encode(sheet ?? this.canvas)
    } finally {
      inspection?.restore()
    }
  }
  dispose() {
    this.cast?.forEach(disposeOccurrence)
    this.model?.dispose()
    this.lights.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
