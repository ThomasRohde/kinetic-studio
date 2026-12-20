import type { Geometry } from './schema'
import type { GeometryRequest, GeometryResponse, GeometryResult } from './protocol'

interface Job extends GeometryRequest {
  resolve: (result: GeometryResult) => void
  reject: (error: Error) => void
  detach: () => void
}

const cancelled = () => new DOMException('Geometry cancelled.', 'AbortError')

/** A FIFO queue lets us cancel one synchronous WASM task without losing the others. */
export class GeometryClient {
  private worker?: Worker
  private active?: Job
  private pending: Job[] = []
  private timeout?: ReturnType<typeof setTimeout>
  private disposed = false
  private workersStarted = 0
  private sequence = 0
  private completed = 0
  private failed = 0

  stats() {
    return {
      queued: this.pending.length,
      active: this.active ? 1 : 0,
      workers: this.worker ? 1 : 0,
      workersStarted: this.workersStarted,
      completed: this.completed,
      failed: this.failed,
    }
  }

  compile(geometry: Geometry, signal?: AbortSignal): Promise<GeometryResult> {
    if (this.disposed || signal?.aborted) return Promise.reject(cancelled())
    if (this.pending.length >= 1024)
      return Promise.reject(Error('Geometry queue full. Split this edit into smaller batches.'))
    return new Promise((resolve, reject) => {
      const job: Job = {
        id: ++this.sequence,
        geometry,
        resolve,
        reject,
        detach: () => signal?.removeEventListener('abort', abort),
      }
      const abort = () => {
        if (this.active === job) this.finish(cancelled(), true)
        else {
          const index = this.pending.indexOf(job)
          if (index >= 0) {
            this.pending.splice(index, 1)
            job.detach()
            job.reject(cancelled())
          }
        }
      }
      signal?.addEventListener('abort', abort, { once: true })
      this.pending.push(job)
      this.pump()
    })
  }

  private spawn() {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic solids',
    })
    this.workersStarted++
    worker.onmessage = ({ data }: MessageEvent<GeometryResponse>) => {
      if (this.worker !== worker || data.id !== this.active?.id) return
      if (data.ok) this.finish(data.result)
      else this.finish(Error(data.error), data.fatal)
    }
    worker.onerror = worker.onmessageerror = () => {
      if (this.worker === worker)
        this.finish(Error('Geometry worker failed. Retry with simpler geometry.'), true)
    }
    return worker
  }

  private pump() {
    if (this.disposed || this.active || !this.pending.length) return
    const job = this.pending.shift()
    if (!job) return
    this.active = job
    try {
      this.worker ??= this.spawn()
      this.timeout = setTimeout(() => {
        this.finish(Error('Sculta timed out. Use fewer copies or lower the mesh resolution.'), true)
      }, 20_000)
      this.worker.postMessage({ id: job.id, geometry: job.geometry } satisfies GeometryRequest)
    } catch (error) {
      this.finish(error instanceof Error ? error : Error(String(error)), true)
    }
  }

  private finish(value: Error | GeometryResult, reset = false) {
    if (reset) {
      this.worker?.terminate()
      this.worker = undefined
    }
    const job = this.active
    if (!job) return
    clearTimeout(this.timeout)
    this.active = undefined
    job.detach()
    if (value instanceof Error) {
      this.failed++
      job.reject(value)
    } else {
      this.completed++
      job.resolve(value)
    }
    // Allow a batch abort to remove sibling jobs before dispatching more.
    queueMicrotask(() => this.pump())
  }

  dispose() {
    this.disposed = true
    this.finish(cancelled(), true)
    for (const job of this.pending.splice(0)) {
      job.detach()
      job.reject(cancelled())
    }
  }
}
