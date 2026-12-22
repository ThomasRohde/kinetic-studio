import { SceneError, invalid } from '../core/errors'
import type { SceneDocument } from '../core/schema'
import type { Exposure, PhotoStudio, Reply } from './photography'
import type { ShotPlan } from './shots'
import { snapshot } from './snapshot'
import type { Assembly } from './assembly'

function dataURL(blob: Blob, signal: AbortSignal) {
  if (blob.size > 2849980) return Promise.resolve('')
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    const cancel = () => reader.abort()
    reader.onloadend = () => {
      signal.removeEventListener('abort', cancel)
      if (signal.aborted) reject(signal.reason)
      else if (reader.error) reject(reader.error)
      else resolve(String(reader.result))
    }
    signal.addEventListener('abort', cancel, { once: true })
    reader.readAsDataURL(blob)
  })
}

/** Only one picture request may own the snapshot and graphics budget.
 * A new request after cancellation always starts from a complete model. */
export class Photographer {
  private worker?: Worker
  private local?: PhotoStudio
  private loaded = -1
  private scope = ''
  private triangles = 0
  private idle?: ReturnType<typeof setTimeout>
  private active?: AbortController
  private fallback = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined'
  private closed = false
  constructor(
    private model: Assembly,
    private moving: () => boolean,
  ) {}
  private release = () => {
    clearTimeout(this.idle)
    this.worker?.terminate()
    this.local?.dispose()
    this.worker = undefined
    this.local = undefined
    this.loaded = -1
  }
  dispose() {
    this.closed = true
    this.active?.abort()
    this.release()
  }
  private remote(request: Exposure, signal: AbortSignal) {
    return new Promise<Reply>((resolve, reject) => {
      const cancel = () => reject(signal.reason)
      const done = (r: Reply) => {
        signal.removeEventListener('abort', cancel)
        resolve(r)
      }
      const worker = (this.worker ??= new Worker(new URL('./photo.worker.ts', import.meta.url), {
        type: 'module',
        name: 'Kinetic photography',
      }))
      worker.onmessage = ({ data }: MessageEvent<Reply>) => done(data)
      worker.onmessageerror = worker.onerror = () =>
        done({ error: 'Photo worker failed to load.', unavailable: this.loaded === -1 })
      signal.addEventListener('abort', cancel, { once: true })
      worker.postMessage(request)
    })
  }
  async take(
    plan: ShotPlan,
    d: SceneDocument,
    source: AbortSignal,
    inline: boolean,
    explode?: number,
    quality?: Exposure['quality'],
  ) {
    source.throwIfAborted()
    if (this.closed) throw Error('The studio has closed.')
    if (this.active)
      throw new SceneError('conflict', 'Another picture is in progress. Wait for it to finish.')
    this.active = new AbortController()
    const timeout = setTimeout(
      () => this.active?.abort(Error('Capture timed out. Use fewer views or smaller pictures.')),
      45000,
    )
    const signal = AbortSignal.any([source, this.active.signal])
    clearTimeout(this.idle)
    try {
      const generation = this.model.generation
      const selected =
        plan.drawing?.context === 'hide'
          ? new Set([...plan.drawing.primary, ...plan.drawing.secondary])
          : undefined
      const scope = selected ? JSON.stringify([...selected]) : ''
      if (plan.workload && !plan.workload.feasible)
        throw new SceneError('resource_limit', plan.workload.blockers[0], { workload: plan.workload })
      const model =
        this.loaded === generation && this.scope === scope ? undefined : snapshot(this.model, selected)
      if (model) this.triangles = model.triangles
      if (this.triangles * plan.cells.length > 18000000)
        invalid(
          'Limit a sheet to 18 million visible triangles across all cells. Split it into smaller requests.',
        )
      const box = this.model.stage(d, explode)
      const request: Exposure = {
        plan,
        climate: d.climate,
        model,
        lighting: plan.lighting ?? d.lighting,
        quality,
        stage: plan.stage ?? (box.isEmpty() ? undefined : { min: box.min.toArray(), max: box.max.toArray() }),
      }
      // Creating a second WebGL context can stall the shared GPU even in a
      // worker. Preserve this exact snapshot, but let a moving hand finish
      // before a cold startup. A stationary pointer or a long drag cannot
      // hold up the tool indefinitely. Warm captures still run immediately.
      if (inline && this.loaded === -1 && this.moving()) {
        const until = performance.now() + 1500
        do {
          await new Promise((resolve) => setTimeout(resolve, 32))
          signal.throwIfAborted()
        } while (performance.now() < until && this.moving())
      }
      let image: Blob | undefined
      if (!this.fallback) {
        const result = await this.remote(request, signal)
        if ('image' in result) image = result.image
        else if (result.unavailable) {
          this.release()
          this.fallback = true
        } else throw Error(result.error)
      }
      signal.throwIfAborted()
      if (!image) {
        const { PhotoStudio } = await import('./photography')
        signal.throwIfAborted()
        this.local ??= new PhotoStudio()
        image = await this.local.expose(request, signal)
      }
      this.loaded = generation
      this.scope = scope
      signal.throwIfAborted()
      const url = inline ? await dataURL(image, signal) : ''
      return { image, url, renderer: this.fallback ? 'detached' : 'worker' }
    } catch (error) {
      this.release()
      throw error
    } finally {
      clearTimeout(timeout)
      this.active = undefined
      if (!this.closed) this.idle = setTimeout(this.release, 45000)
    }
  }
}
