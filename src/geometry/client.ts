import type { Geometry } from './schema'
import type { GeometryRequest, GeometryResponse, GeometryResult, GeometryPhase } from './protocol'
import { SceneError } from '../core/errors'

export const GEOMETRY_MS = 20_000
export const BATCH_MS = 30_000

interface Job extends GeometryRequest {
  phase: 'queued' | 'starting' | GeometryPhase
  entered: number
  dispatched?: number
  budget: number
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

  compile(geometry: Geometry, signal?: AbortSignal, budget = GEOMETRY_MS): Promise<GeometryResult> {
    if (this.disposed || signal?.aborted) return Promise.reject(cancelled())
    if (this.pending.length >= 1024)
      return Promise.reject(
        new SceneError('resource_limit', 'Geometry queue full. Split this edit into smaller batches.'),
      )
    if (!Number.isFinite(budget) || budget < 1 || budget > GEOMETRY_MS)
      return Promise.reject(new SceneError('invalid', 'Choose a geometry deadline from 1 to 20,000 ms.'))
    return new Promise((resolve, reject) => {
      const job: Job = {
        id: ++this.sequence,
        phase: 'queued',
        entered: performance.now(),
        budget,
        geometry,
        resolve,
        reject,
        detach: () => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
        },
      }
      const abort = () => this.reject(job, signal?.reason instanceof SceneError ? signal.reason : cancelled())
      // One absolute deadline per call. Enqueue time counts. A late timer
      // or a message from a retired worker can never finish its successor.
      const timer = setTimeout(() => this.expire(job), budget)
      signal?.addEventListener('abort', abort, { once: true })
      this.pending.push(job)
      this.pump()
    })
  }

  private reject(job: Job, error: Error) {
    if (this.active === job) return this.finish(error, true)
    const index = this.pending.indexOf(job)
    if (index < 0) return
    this.pending.splice(index, 1)
    this.failed++
    job.detach()
    job.reject(error)
  }
  private timing(job: Job) {
    const now = performance.now()
    return {
      queueMs: Math.round((job.dispatched ?? now) - job.entered),
      totalMs: Math.round(now - job.entered),
      deadlineMs: job.budget,
      worker: this.workersStarted,
    }
  }
  private expire(job: Job) {
    const queued = job.phase === 'queued'
    const advice = queued
      ? 'Retry once pending edits have finished.'
      : job.phase === 'starting' || job.phase === 'initializing'
        ? 'Check worker and WASM availability, then retry.'
        : 'Use a single closed profile for hollow revolutions. Reduce segments, separate near-coincident faces or split large patterns.'
    this.reject(
      job,
      new SceneError(
        queued ? 'timeout' : 'worker_timeout',
        'Sculta timed out while ' + job.phase + ' (' + job.budget + ' ms). ' + advice,
        { ...this.timing(job), phase: job.phase, recycled: !queued },
      ),
    )
  }

  private spawn() {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic solids',
    })
    this.workersStarted++
    worker.onmessage = ({ data }: MessageEvent<GeometryResponse>) => {
      const job = this.active
      if (this.worker !== worker || !job || data?.id !== job.id) return
      if (performance.now() - job.entered >= job.budget) return this.expire(job)
      if ('phase' in data) {
        job.phase = data.phase
        return
      }
      if (data.ok) {
        if (data.result?.diagnostics) data.result.diagnostics.execution = this.timing(job)
        this.finish(data.result)
      } else
        this.finish(
          new SceneError(
            /memory|exceeds|too many|limit/i.test(data.error)
              ? 'resource_limit'
              : data.fatal
                ? 'worker_failed'
                : 'geometry',
            data.error,
            {
              ...this.timing(job),
              phase: job.phase,
              recycled: data.fatal,
              ...(data.issues?.length ? { issues: data.issues } : {}),
            },
          ),
          data.fatal,
        )
    }
    worker.onerror = worker.onmessageerror = () => {
      if (this.worker === worker)
        this.finish(
          new SceneError(
            'worker_failed',
            'Geometry worker failed. Retry with simpler geometry.',
            this.active && { ...this.timing(this.active), phase: this.active.phase, recycled: true },
          ),
          true,
        )
    }
    return worker
  }

  private pump() {
    if (this.disposed || this.active || !this.pending.length) return
    const job = this.pending.shift()
    if (!job) return
    this.active = job
    job.dispatched = performance.now()
    if (job.dispatched - job.entered >= job.budget) {
      this.active = undefined
      this.pending.unshift(job)
      this.expire(job)
      queueMicrotask(() => this.pump())
      return
    }
    job.phase = 'starting'
    try {
      this.worker ??= this.spawn()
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
