import type { Studio } from '../studio'
import { SceneError, invalid } from '../core/errors'
import { studyWorker } from '../spatial/studyWorker'
import { emptyStudy, planStudy, runStudy, studyNotice, type Coverage } from '../spatial/study'
import { ProductionJobs, bound, type Job, type JobRunner, type Product, active, retention } from './jobs'
import { StudyCheckpoints, geometryStamp } from './checkpoints'
import { makeOutput, outputName, prepareWork } from './outputs'

import type { ProductionRequest } from './contract'
import { digest, identity, Transfer } from './transfer'
import { canSave } from '../unattended/session'
const warnings = (e: unknown) => (e instanceof Error ? e.message : String(e))
const page = <T>(items: T[], offset = 0, limit = 24) => ({
  items: items.slice(offset, offset + limit),
  offset,
  total: items.length,
  nextOffset: offset + limit < items.length ? offset + limit : undefined,
})
function stats(j: Job) {
  if (!j.output) return
  const { unresolved, ...c } = j.output.coverage
  return {
    ...c,
    unresolved: unresolved.length,
    firstIssue: unresolved[0],
    rows: j.output.rows.length,
    remainingChunks: Number(j.estimate.chunks) - c.completed,
    solidComparisonsPending:
      Number(j.estimate.comparisons) - c.tested - c.culled - c.excluded - c.sameCarrier,
    pairReadingsPending: Number(j.estimate.pairs) - c.pairReadings - c.skippedPairs,
    groundPending: Number(j.estimate.ground) - c.groundReadings,
  }
}
export function batchStatus(job: Job, studio: Studio) {
  return {
    jobId: job.id,
    format: job.format,
    title: job.title,
    source: { projectId: job.projectId, revision: job.revision, previewId: job.previewId },
    stale: !bound(job, studio.doc),
    status: job.status,
    stage: job.stage,
    progress: +job.progress.toFixed(5),
    elapsedMs: job.elapsedMs,
    created: job.created,
    updated: job.updated,
    coverage: stats(job),
    bytes: job.artifact?.blob.size,
    filename: job.artifact?.name,
    downloadReady: !!job.artifact || !!job.output,
    delivery: job.delivery,
    operation: job.operation,
    error: job.error,
    storageWarning: job.storageWarning,
    checkpoint: job.checkpoint,
    resumable:
      job.format === 'validation' &&
      !job.operation &&
      bound(job, studio.doc) &&
      ['failed', 'cancelled'].includes(job.status),
    retention: active(job) ? undefined : job.updated + retention.ttlMs,
  }
}

type Receipt = {
  jobId: string
  saved: string
  folder?: string
  bytes: number
  sha256: string
  sourceRevision: number
  warnings?: string[]
}
// Shorter than common host limits for one tool call.
const saveWaitMs = 25_000
export class Production {
  readonly transfer = new Transfer(() => this.studio.doc)
  readonly jobs: ProductionJobs
  readonly saved = new StudyCheckpoints()
  private saves = new WeakMap<Job, { request?: string; started: number; receipt: Receipt }>()
  private recovering?: Promise<void>
  private disposed = false
  private inspection?: import('../interchange/inspection').InspectionCache
  review?: { job?: Job; format?: Product; options?: Record<string, unknown> }
  constructor(private studio: Studio) {
    this.jobs = new ProductionJobs(
      () => studio.doc,
      this.run,
      () => studio.notify(),
      async (id) => {
        try {
          await this.saved.remove(id)
        } catch (error) {
          if (this.jobs.get(id).checkpoint) throw error
        }
      },
      (id) => {
        this.transfer.forgetId(id)
        this.inspection?.forget(id)
      },
    )
  }
  estimate = (format: Product, options?: unknown) => prepareWork(this.studio, format, options)
  start = (format: Product, options?: unknown) => this.jobs.start(this.estimate(format, options))
  private run: JobRunner = async (job, signal, progress) => {
    if (job.format !== 'validation') return makeOutput(this.studio, job, signal, progress)
    const { doc, model } = this.studio
    const plan = planStudy(doc, job.options, job.time, (id) => model.diagnostics(id)?.triangles)
    const output = (job.output ??= emptyStudy())
    if (output.coverage.cursor > plan.chunks.length) invalid('The saved coverage no longer matches the plan.')
    const { run, stop } = studyWorker(model, doc, job.explode)
    let lastSave = performance.now()
    const checkpoint = async () => {
      if (!job.fingerprint || this.disposed) return
      try {
        await this.saved.save(job)
      } catch (error) {
        job.storageWarning = 'Checkpoint is only in this tab. ' + warnings(error)
      }
      lastSave = performance.now()
    }
    try {
      progress(job.progress, 'Checking project revision')
      let fingerprint: string | undefined
      try {
        fingerprint = await geometryStamp(doc)
      } catch {
        job.storageWarning = 'Durable validation needs a secure browser context. Keep this tab open.'
      }
      if (job.fingerprint && job.fingerprint !== fingerprint)
        throw new SceneError(
          'stale',
          'Saved validation geometry differs from this document. Start a new study.',
        )
      job.fingerprint = fingerprint
      signal.throwIfAborted()
      await runStudy(plan, output, run, signal, async (c, p: Coverage) => {
        progress(
          p.cursor / plan.chunks.length,
          c.ctx.key + ' · ' + p.cursor + ' / ' + plan.chunks.length + ' · ' + +c.time.toFixed(5) + ' s',
        )
        if (performance.now() - lastSave >= 1800 || p.cursor === 1) await checkpoint()
      })
      const partial = output.coverage.unresolved.length > 0
      return { partial, summary: { scope: studyNotice, coverage: stats(job) } }
    } finally {
      stop()
      await checkpoint()
    }
  }
  async recover() {
    if (this.disposed) return
    if (this.recovering) await this.recovering
    const { doc } = this.studio
    this.recovering = (async () => {
      const rows = (await this.saved.matching(doc)).filter((e) => !this.jobs.list.some((j) => j.id === e.id))
      if (!rows.length) return
      const stamp = await geometryStamp(doc)
      for (const row of rows) {
        const job = await this.saved.load(row, stamp)
        if (this.disposed || doc !== this.studio.doc) return
        if (job) {
          // A checkpoint is written by the runner before its final status
          // transition. The verified cursor is authoritative on reopen.
          const plan = planStudy(
            doc,
            job.options,
            job.time,
            (id) => this.studio.model.diagnostics(id)?.triangles,
          )
          if (
            !job.output ||
            job.output.coverage.cursor > plan.chunks.length ||
            plan.chunks.length !== job.estimate.chunks
          )
            continue
          job.estimate = plan.estimate
          if (job.output.coverage.cursor === plan.chunks.length) {
            job.status = job.output.coverage.unresolved.length ? 'partial' : 'complete'
            job.stage = 'Restored results'
            job.error = undefined
            job.progress = 1
          }
          this.jobs.restore(job)
        }
      }
    })().catch(() => {
      /* Optional storage. The current session is independent. */
    })
    await this.recovering
    this.recovering = undefined
  }
  show(job?: Job, format?: Product, options?: Record<string, unknown>) {
    const s = this.studio
    if (s.sheet) throw new SceneError('conflict', 'Close the current dialog before opening production.')
    this.review = { job, format, options }
    s.show('export')
  }
  request = async (args: ProductionRequest, signal: AbortSignal) => {
    const { action, format, options, jobId, offset, limit } = args
    const s = this.studio
    const doc = s.doc
    if (args.name !== undefined && action !== 'save') invalid('Use name only with the save action.')
    if (action === 'list') {
      await this.recover()
      signal.throwIfAborted()
      if (doc.id !== s.doc.id || doc.revision !== s.doc.revision)
        throw new SceneError('stale', 'The active project changed while checking saved jobs.')
      return {
        jobs: this.jobs.list.filter((j) => j.projectId === doc.id).map((j) => batchStatus(j, s)),
        storage: this.jobs.totals(),
      }
    }
    if (action === 'save' && !jobId) {
      if (!format || !canSave(format))
        invalid('Save needs a jobId, or a format: glb, animated, game or project.')
      return this.save(this.saveJob(format, options), args.name, signal)
    }
    if (!jobId) {
      if (!format || !['estimate', 'start', 'review'].includes(action))
        invalid('Use format with estimate, start or review. Supply jobId to manage a job.')
      const work = this.estimate(format, options)
      if (action === 'estimate') return { estimate: work.estimate }
      if (action === 'review') {
        this.show(undefined, format, work.options)
        return {
          prepared: format,
          estimate: work.estimate,
          message: 'Review the settings in Studio. Only the user starts a download.',
        }
      }
      const job = this.jobs.start(work)
      this.transfer.claim(job)
      return { ...batchStatus(job, s), estimate: job.estimate }
    }
    if (format || options) invalid('A job already owns its settings. Use jobId without format or options.')
    const job = this.jobs.get(jobId)
    if (job.projectId !== doc.id)
      throw new SceneError('stale', 'Switch to the owning project to manage this result.')
    switch (action) {
      case 'inspect': {
        const { inspectJob, InspectionCache } = await import('../interchange/inspection')
        signal.throwIfAborted()
        if (this.disposed || s.doc.id !== doc.id)
          throw new SceneError('stale', 'Project changed before inspection.')
        const info = await inspectJob(job, args, signal, (this.inspection ??= new InspectionCache()))
        if (s.doc.id !== doc.id) throw new SceneError('stale', 'Project changed during inspection.')
        return { ...batchStatus(job, s), inspection: info }
      }
      case 'read':
        if (offset !== undefined || limit !== undefined)
          invalid('Use byteOffset and byteLength for artifact reads.')
        return this.transfer.read(job, args, signal)
      case 'save':
        return this.save(job, args.name, signal)
      case 'review':
        this.show(job)
        break
      case 'resume':
        this.jobs.resume(job)
        break
      case 'cancel':
        this.jobs.cancel(job)
        break
      case 'release':
        await this.jobs.release(job)
        return { released: job.id }
      case 'status':
        break
      case 'result':
        return {
          artifact: await identity(job),
          ...batchStatus(job, s),
          summary: job.summary,
          estimate: job.estimate,
          ...(job.output
            ? {
                scope: studyNotice,
                readings: page(job.output.rows, offset, limit),
                unresolved: page(job.output.coverage.unresolved, offset, limit),
              }
            : {}),
          message: 'Use review with this jobId for a local file. The user completes delivery in Studio.',
        }
      default:
        invalid('Start and estimate use a format without a jobId.')
    }
    return batchStatus(job, s)
  }
  /** Export and save in one call. A repeated call finds the job of the first
   * one, so a lost response cannot produce a second file. */
  private saveJob(format: Product, options: unknown) {
    const { started } = this.studio.unattended
    const work = this.estimate(format, options)
    const { doc, view } = this.studio
    // A moving playhead is not a chosen time, so it must not start a second job.
    const { playing } = view.timeline()
    const same = this.jobs.list.find(
      (j) =>
        j.format === format &&
        j.created >= started &&
        bound(j, doc) &&
        (active(j) ? j.status !== 'cancelling' : j.status === 'complete' && !!j.artifact) &&
        j.camera === doc.camera &&
        (playing || j.time === work.time) &&
        j.explode === work.explode &&
        JSON.stringify(j.options) === JSON.stringify(work.options),
    )
    if (same) return same
    const job = this.jobs.start(work)
    this.transfer.claim(job)
    return job
  }
  private async settle(job: Job, signal: AbortSignal) {
    const deadline = Date.now() + saveWaitMs
    while (active(job) && Date.now() < deadline) {
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    signal.throwIfAborted()
    return !active(job)
  }
  /** Write one finished result to the folder of the unattended session. The
   * bytes never pass through the tool response. */
  private async save(job: Job, name: string | undefined, signal: AbortSignal) {
    const { unattended: session, doc } = this.studio
    // This also gives the reason when the owner has not started a session.
    const approval = session.signal
    approval.throwIfAborted()
    const { started } = session
    if (!canSave(job.format))
      invalid('An unattended session saves glb, animated, game and project results only.')
    // Leave the job running on a timeout. A later save can collect it.
    if (active(job) && !(await this.settle(job, AbortSignal.any([signal, approval]))))
      return {
        ...batchStatus(job, this.studio),
        saved: false,
        message: 'The job is still running. Call save with this jobId and name to finish.',
      }
    if (job.error) throw new SceneError('conflict', 'The export did not finish. ' + job.error.message)
    if (job.status !== 'complete' || !job.artifact)
      invalid('Only a complete result can be saved. Check the job status.')
    const recheck = () => {
      if (!bound(job, this.studio.doc))
        throw new SceneError(
          'stale',
          'This result is from an earlier revision. Start a new job, then save it.',
        )
    }
    recheck()
    if (job.format !== 'project' && job.rights?.issues.some((i) => i.severity === 'block'))
      invalid('Resolve rights for the included assets before saving this result.')
    const { blob, name: filename } = job.artifact
    // A lost response must not leave a second copy when the call is repeated.
    const previous = this.saves.get(job)
    if (previous && previous.request === name && previous.started === started)
      return { ...previous.receipt, repeated: true, message: 'This result is already in the folder.' }
    const sha256 = await digest(blob)
    // A later session is a separate approval, possibly for another folder.
    approval.throwIfAborted()
    // An edit can land while a large file is hashed.
    recheck()
    let receipt: Receipt | undefined
    await this.jobs.deliver(job, async () => {
      const file = await session.save({
        blob,
        filename,
        name,
        signal: AbortSignal.any([signal, approval]),
        sha256,
        format: job.format,
        project: job.projectName ?? doc.name,
        projectId: job.projectId,
        revision: job.revision,
      })
      // The encoder adds pose and budget warnings that the estimate cannot know.
      const encoded = (job.summary?.warnings as string[] | undefined) ?? []
      const warnings = [...new Set([...job.estimate.warnings, ...encoded])]
      receipt = {
        jobId: job.id,
        saved: file.name,
        folder: session.folderName,
        bytes: file.bytes,
        sha256,
        sourceRevision: job.revision,
        ...(warnings.length ? { warnings } : {}),
      }
      this.saves.set(job, { request: name, started, receipt })
      return {
        time: Date.now(),
        attempts: (job.delivery?.attempts ?? 0) + 1,
        state: 'saved',
        message: 'Saved ' + file.name + ' · ' + file.bytes.toLocaleString() + ' bytes verified',
      }
    })
    return { ...receipt! }
  }
  /** Finished results from this session that the agent can still save. */
  unsaved(since: number) {
    return this.jobs.list.filter(
      (j) =>
        j.projectId === this.studio.doc.id &&
        j.created >= since &&
        !!j.artifact &&
        canSave(j.format) &&
        j.delivery?.state !== 'saved',
    )
  }
  file(job: Job) {
    if (job.artifact) return job.artifact
    if (job.output) {
      const report = {
        ...batchStatus(job, this.studio),
        options: job.options,
        estimate: job.estimate,
        scope: studyNotice,
        ...job.output,
      }
      return {
        name: outputName({ name: job.projectName ?? 'Study' }, 'json', ' - clearances r' + job.revision),
        blob: new Blob([JSON.stringify(report)], { type: 'application/json' }),
      }
    }
    throw new SceneError('not_found', 'This job has no downloadable output. Check its status.')
  }
  invalidate() {
    this.jobs.invalidate()
    this.transfer.invalidate()
    this.inspection?.invalidate(this.studio.doc.id)
  }
  dispose() {
    this.transfer.revoke()
    this.inspection?.forget()
    this.disposed = true
    this.jobs.dispose()
    this.saved.close()
  }
}
