import { restoreCast, poseCast, atmosphere, disposeOccurrence, type Cast } from '../living/runtime'
import * as T from 'three'
import { boxOf, type Bounds } from '../core/bounds'
import { movingParts } from '../render/preview'
import { evaluate, worldMatrices, cameraAt } from '../core/motion'
import type { Camera, SceneDocument } from '../core/schema'
import { requireMechanicalPose } from '../mechanics/solve'
import { restoreSnapshot, type Snapshot } from '../render/snapshot'
import { LightStage } from '../render/lights'
import { writeLens, focusDepth } from '../render/lens'
import { PreviewBatches } from '../render/batches'

export interface Film {
  doc: SceneDocument
  model: Snapshot
  stage?: Bounds
  explode?: number
  width: number
  height: number
  camera?: Camera
  background?: string
  quality?: 'draft' | 'standard' | 'high'
  toneMapping: T.ToneMapping
}
export type Exposure = { time: number; pts: number; end: number }
export type FrameRequest = { film?: Film; exposure: Exposure }
export type FrameReply = { frame: VideoFrame } | { error: string; unavailable: boolean }

/** Isolated render path shared by the offscreen worker and local fallback.
 * The capture snapshot holds immutable attributes and surface channels.
 * A single stage, renderer and mesh catalog last for the whole sequence. */
export class FilmStage {
  private scene = new T.Scene()
  private renderer: T.WebGLRenderer
  private model: ReturnType<typeof restoreSnapshot>
  private lights: LightStage
  private perspective = new T.PerspectiveCamera()
  private ortho = new T.OrthographicCamera()
  private batches = new PreviewBatches()
  private canvas: OffscreenCanvas | HTMLCanvasElement

  private cast?: Cast
  private frozen?: ReturnType<typeof worldMatrices>
  constructor(private film: Film) {
    const { width, height, quality, doc, model, background, stage, toneMapping } = film
    if (!model.meshes.length && !model.living?.length)
      throw Error('Add or reveal a solid before rendering a movie.')
    this.canvas =
      typeof document === 'undefined' ? new OffscreenCanvas(width, height) : document.createElement('canvas')
    this.renderer = new T.WebGLRenderer({
      canvas: this.canvas,
      antialias: quality !== 'draft',
      preserveDrawingBuffer: true,
    })
    try {
      this.renderer.setSize(width, height, false)
      const gl = this.renderer.getContext()
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
        throw Error('The GPU could not allocate this output gate. Choose a smaller resolution.')
      this.renderer.toneMapping = toneMapping
      this.model = restoreSnapshot(model)
      this.scene.add(this.model.root)
      atmosphere(this.scene, doc.climate, background ?? doc.lighting.background)
      this.lights = new LightStage(this.scene, this.renderer)
      this.lights.preview(quality === 'draft' ? 2 : quality === 'standard' ? 1 : 0)
      this.lights.update(
        background ? { ...doc.lighting, background } : doc.lighting,
        stage ? boxOf(stage) : new T.Box3(),
      )
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  async expose({ time, pts, end }: Exposure) {
    const { doc, explode, width, height } = this.film
    let matrices = this.frozen
    const root = this.model.root
    let sampled: Camera | undefined
    if (!matrices) {
      const frame = evaluate(doc, time, explode)
      sampled = frame.camera
      requireMechanicalPose(frame, time)
      matrices = worldMatrices(doc, frame)
      for (const { owner, local, mesh } of this.model.meshes) {
        mesh.matrix.copy(matrices.get(owner)!).multiply(local)
        mesh.matrixWorldNeedsUpdate = true
      }
      root.updateMatrixWorld(true)
      if (!movingParts(doc, explode)) this.frozen = matrices
    }
    const view = this.film.camera ?? sampled ?? cameraAt(doc, time)
    if (doc.climate && this.film.model.living?.length) {
      this.cast ??= await restoreCast(this.film.model.living, root)
      this.lights.focus(view)
      poseCast(this.cast, time, doc.climate, view.position, matrices)
    }
    const camera = view.projection === 'perspective' ? this.perspective : this.ortho
    writeLens(camera, view, width / height)
    focusDepth(camera, root, camera.position.distanceTo(new T.Vector3(...view.target)))
    this.lights.outside(this.film.background ? undefined : doc.climate, time)
    this.batches.paint(this.scene, root, 1, () => this.lights.render(camera), this.cast?.values())
    if (this.renderer.getContext().isContextLost())
      throw Error('Movie rendering lost its graphics context. Try Draft or a smaller resolution.')
    const timestamp = Math.round(pts * 1e6)
    return new VideoFrame(this.canvas, {
      timestamp,
      duration: Math.max(1, Math.round(end * 1e6) - timestamp),
    })
  }
  dispose() {
    this.cast?.forEach(disposeOccurrence)
    this.batches.dispose()
    this.model?.dispose()
    this.lights?.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }
}
