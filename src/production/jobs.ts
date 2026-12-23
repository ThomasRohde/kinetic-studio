import type { deliveryReview } from '../living/delivery'
import type { SceneDocument } from '../core/schema'
import { SceneError } from '../core/errors'
import type { StudyOutput } from '../spatial/study'
import type { ExportFormat } from '../agent/ports'

export type Product = ExportFormat | 'validation' | 'game'
export type Status = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'complete' | 'partial'
export type Workload = Record<string, unknown> & {
  feasible: boolean
  estimatedBytes: number
  workingBytes: number
  warnings: string[]
  blockers?: string[]
}
export type Deliverable = { blob: Blob; name: string; cleanup?: () => void | Promise<void> }
export type Job = {
  id: string
  projectId: string
  projectName?: string
  previewId?: string
  operation?: 'delivery' | 'release'
  revision: number
  title: string
  format: Product
  status: Status
  progress: number
  stage: string
  created: number
  updated: number
  elapsedMs: number
  estimate: Workload
  options: Record<string, unknown>
  time: number
  explode?: number
  camera?: SceneDocument['camera']
  selection?: string[]
  delivery?: {
    time: number
    attempts: number
    state: 'initiated' | 'cancelled' | 'failed' | 'saved'
    message: string
  }
  error?: { code: string; message: string; details?: Record<string, unknown> }
  // Capture the rights text with its originating revision. Do not retain the
  // document or attach manifests to ordinary WebMCP status responses.
  rights?: ReturnType<typeof deliveryReview>
  artifact?: Deliverable
  output?: StudyOutput
  summary?: Record<string, unknown>
  checkpoint?: { rows: number; chunks: number; bytes: number; updated: number }
  storageWarning?: string
  fingerprint?: string
}
export type JobSeed = Pick<
  Job,
  'title' | 'format' | 'estimate' | 'options' | 'time' | 'explode' | 'previewId' | 'rights'
>
export type JobRunner = (
  job: Job,
  signal: AbortSignal,
  progress: (value: number, stage: string) => void,
) => Promise<{
  artifact?: Deliverable
  summary?: Record<string, unknown>
  partial?: boolean
}>
export const retention = {
  jobs: 12,
  active: 4,
  memoryBytes: 512 * 1024 ** 2,
  fileBytes: 6 * 1024 ** 3,
  ttlMs: 7200000,
}
export function active(j: Job) {
  return ['queued', 'running', 'cancelling'].includes(j.status)
}
export function bound(j: Pick<Job, 'projectId' | 'revision'>, d: SceneDocument) {
  return j.projectId === d.id && j.revision === d.revision
}
const stale = () =>
  new SceneError(
    'stale',
    'The project changed. Completed evidence belongs to the previous revision. Recheck the latest revision and start a new job.',
  )
function failure(e: unknown) {
  if (e instanceof SceneError) return { code: e.code, message: e.message, details: e.details }
  const name = e instanceof Error ? e.name : ''
  const code =
    name === 'AbortError'
      ? 'cancelled'
      : name === 'TimeoutError'
        ? 'timeout'
        : ['QuotaExceededError', 'OutOfMemoryError', 'RangeError'].includes(name)
          ? 'resource_limit'
          : 'failed'
  return { code, message: e instanceof Error ? e.message : String(e) }
}
function bytes(job: Job) {
  const n = job.artifact?.blob.size ?? 0
  return {
    memoryBytes: (job.artifact?.cleanup ? 0 : n) + (job.output?.rows.length ?? 0) * 900,
    fileBytes: job.artifact?.cleanup ? n : 0,
  }
}
function reserve(seed: JobSeed) {
  const { estimatedBytes, storage } = seed.estimate
  const n = seed.format === 'validation' ? Math.ceil((estimatedBytes * 900) / 340) : estimatedBytes
  return storage === 'file' ? { memoryBytes: 0, fileBytes: n } : { memoryBytes: n, fileBytes: 0 }
}
async function clean(file?: Deliverable) {
  try {
    await file?.cleanup?.()
  } catch {
    /* A stale file is reclaimed on the next movie storage sweep. */
  }
}

/** Bound one expensive execution lane per tab. Enqueue never waits for a
 * render. Each queued task captures its settings, lens and playhead. */
export class ProductionJobs {
  readonly list: Job[] = []
  private runner?: { job: Job; abort: AbortController }
  private stopped = false
  private timer?: ReturnType<typeof setTimeout>
  private pending = false
  constructor(
    private current: () => SceneDocument,
    private run: JobRunner,
    private notify: () => void,
    private removeCheckpoint?: (id: string) => Promise<void>,
    private onForget?: (id: string) => void,
  ) {}
  private tick() {
    if (this.stopped) return
    this.notify()
    clearTimeout(this.timer)
    const expiry = Math.min(
      ...this.list.filter((j) => !active(j) && !j.operation).map((j) => j.updated + retention.ttlMs),
    )
    if (isFinite(expiry))
      this.timer = setTimeout(
        () => {
          this.expire()
          this.tick()
        },
        Math.max(1, expiry - Date.now()),
      )
  }
  private expire() {
    for (const job of [...this.list])
      if (!active(job) && !job.operation && Date.now() - job.updated >= retention.ttlMs) this.forget(job)
  }
  private forget(job: Job) {
    const i = this.list.indexOf(job)
    if (i < 0) return
    this.list.splice(i, 1)
    this.onForget?.(job.id)
    void clean(job.artifact)
    job.artifact = undefined
    job.output = undefined
    job.summary = undefined
  }
  totals(except?: Job, reservations = true) {
    let memoryBytes = 0,
      fileBytes = 0,
      reservedMemoryBytes = 0,
      reservedFileBytes = 0
    for (const j of this.list) {
      if (j === except) continue
      const size = bytes(j)
      memoryBytes += size.memoryBytes
      fileBytes += size.fileBytes
      if (reservations && active(j)) {
        const cost = reserve(j)
        reservedMemoryBytes += Math.max(0, cost.memoryBytes - size.memoryBytes)
        reservedFileBytes += Math.max(0, cost.fileBytes - size.fileBytes)
      }
    }
    return {
      memoryBytes,
      fileBytes,
      reservedMemoryBytes,
      reservedFileBytes,
      items: this.list.length,
      limits: retention,
    }
  }
  get(id: string) {
    const job = this.list.find((j) => j.id === id)
    if (!job)
      throw new SceneError(
        'not_found',
        'Unknown or expired job. List this tab’s work and available saved validation studies.',
      )
    return job
  }
  private capacity(seed: JobSeed, existing?: Job) {
    this.expire()
    if (!seed.estimate.feasible)
      throw new SceneError(
        'resource_limit',
        seed.estimate.blockers?.join(' ') || 'Reduce the planned workload.',
      )
    const activeCount = this.list.filter(active).length
    if (activeCount >= retention.active)
      throw new SceneError('resource_limit', 'Four jobs are active. Cancel one or wait until a job finishes.')
    if (!existing && this.list.length >= retention.jobs)
      throw new SceneError(
        'resource_limit',
        'Release a result in Export → Jobs before starting more work. This tab holds twelve jobs across all projects.',
      )
    this.fit(reserve(seed), existing)
  }
  private fit(added: { memoryBytes: number; fileBytes: number }, existing?: Job, reservations = true) {
    const size = this.totals(existing, reservations)
    if (
      size.fileBytes + size.reservedFileBytes + added.fileBytes > retention.fileBytes ||
      size.memoryBytes + size.reservedMemoryBytes + added.memoryBytes > retention.memoryBytes
    )
      throw new SceneError(
        'resource_limit',
        'Release a result in Export → Jobs or choose a smaller output. This tab retains up to 512 MiB of memory results and 6 GiB of private files across all projects.',
      )
  }
  start(seed: JobSeed) {
    if (this.stopped) throw new SceneError('cancelled', 'This editor is closed.')
    this.capacity(seed)
    const doc = this.current(),
      now = Date.now()
    const job: Job = {
      ...seed,
      options: structuredClone(seed.options),
      id: crypto.randomUUID(),
      projectId: doc.id,
      projectName: doc.name,
      revision: doc.revision,
      camera: doc.camera,
      selection: doc.selection,
      status: 'queued',
      progress: 0,
      stage: 'Queued',
      created: now,
      updated: now,
      elapsedMs: 0,
    }
    this.list.unshift(job)
    this.tick()
    this.pump()
    return job
  }
  restore(job: Job) {
    this.expire()
    if (
      !bound(job, this.current()) ||
      job.format !== 'validation' ||
      this.list.some((j) => j.id === job.id) ||
      this.list.length >= retention.jobs
    )
      return false
    const storage = this.totals()
    if (storage.memoryBytes + storage.reservedMemoryBytes + bytes(job).memoryBytes > retention.memoryBytes)
      return false
    job.operation = undefined
    job.projectName ??= this.current().name
    this.list.push(job)
    this.tick()
    return true
  }
  private available(job: Job) {
    if (job.operation)
      throw new SceneError('conflict', 'Wait for the current ' + job.operation + ' to finish.')
    if (!this.list.includes(job) || Date.now() - job.updated >= retention.ttlMs)
      throw new SceneError('not_found', 'This job expired. Open Jobs again to look for saved checkpoints.')
  }
  resume(job: Job) {
    if (!bound(job, this.current())) throw stale()
    this.available(job)
    if (job.format !== 'validation' || !['cancelled', 'failed'].includes(job.status))
      throw new SceneError(
        'conflict',
        'Only stopped validation jobs can resume. Start a fresh export to retry an encode.',
      )
    this.capacity(job, job)
    job.status = 'queued'
    job.stage = 'Resuming'
    job.updated = Date.now()
    job.error = undefined
    this.tick()
    this.pump()
    return job
  }
  cancel(
    job: Job,
    reason: unknown = new SceneError(
      'cancelled',
      job.format === 'validation'
        ? 'Study stopped. Resume at this revision to continue from the last completed chunk.'
        : 'Export stopped. Use settings to start a new export.',
    ),
  ) {
    if (!active(job) || job.status === 'cancelling') return job
    if (this.runner?.job === job) {
      job.status = 'cancelling'
      job.stage = 'Stopping'
      this.runner.abort.abort(reason)
    } else {
      job.status = 'cancelled'
      job.stage = 'Cancelled'
      job.error = failure(reason)
    }
    job.updated = Date.now()
    this.tick()
    return job
  }
  invalidate() {
    for (const job of this.list) if (active(job) && !bound(job, this.current())) this.cancel(job, stale())
  }
  // A file picker or IndexedDB transaction can outlive the results pane.
  // Keep the result pinned until its owner finishes, including across expiry.
  private async exclusive<T>(job: Job, operation: NonNullable<Job['operation']>, act: () => Promise<T>) {
    if (active(job)) throw new SceneError('conflict', 'Cancel the job or wait for it to finish first.')
    this.available(job)
    job.operation = operation
    this.tick()
    try {
      return await act()
    } finally {
      job.operation = undefined
      this.expire()
      this.tick()
    }
  }
  deliver(job: Job, write: () => Promise<NonNullable<Job['delivery']>>) {
    return this.exclusive(job, 'delivery', async () => {
      job.delivery = await write()
      return job.delivery
    })
  }
  release(job: Job) {
    return this.exclusive(job, 'release', async () => {
      if (job.format === 'validation' && this.removeCheckpoint) await this.removeCheckpoint(job.id)
      this.forget(job)
    })
  }
  private pump() {
    if (this.stopped || this.runner || this.pending) return
    this.pending = true
    setTimeout(() => {
      this.pending = false
      if (this.stopped) return
      const job = this.list.findLast((j) => j.status === 'queued')
      if (job) void this.execute(job)
    }, 0)
  }
  private async execute(job: Job) {
    const abort = new AbortController(),
      previousMs = job.elapsedMs,
      start = performance.now()
    this.runner = { job, abort }
    job.status = 'running'
    job.stage = 'Starting'
    let tick = start
    const progress = (value: number, stage: string) => {
      if (abort.signal.aborted || this.stopped || this.runner?.job !== job) return
      job.progress = Math.max(job.progress, Math.min(1, Number.isFinite(value) ? value : 0))
      job.stage = stage
      job.updated = Date.now()
      job.elapsedMs = previousMs + Math.round(performance.now() - start)
      if (performance.now() - tick > 100) {
        tick = performance.now()
        this.notify()
      }
    }
    let result: Awaited<ReturnType<JobRunner>> | undefined
    try {
      this.tick()
      if (!bound(job, this.current())) throw stale()
      // Earlier jobs may have outgrown their estimates. Give the oldest
      // active request priority and recheck each actual result on completion.
      this.fit(reserve(job), job, false)
      result = await this.run(job, abort.signal, progress)
      abort.signal.throwIfAborted()
      if (!bound(job, this.current())) throw stale()
      this.fit(bytes({ ...job, artifact: result.artifact }), job, false)
      job.artifact = result.artifact
      job.summary = result.summary
      job.status = result.partial ? 'partial' : 'complete'
      job.progress = 1
      job.stage = result.partial ? 'Review unresolved work' : 'Ready'
    } catch (error) {
      await clean(result?.artifact)
      job.error = failure(abort.signal.aborted ? abort.signal.reason : error)
      job.status = abort.signal.aborted || job.error.code === 'cancelled' ? 'cancelled' : 'failed'
      job.stage = job.status === 'failed' ? 'Failed' : 'Cancelled'
    } finally {
      job.elapsedMs = previousMs + Math.round(performance.now() - start)
      job.updated = Date.now()
      this.runner = undefined
      this.tick()
      this.pump()
    }
  }
  dispose() {
    this.stopped = true
    clearTimeout(this.timer)
    this.runner?.abort.abort()
    for (const j of [...this.list]) this.forget(j)
  }
}
