import { invalid, SceneError } from '../core/errors'
import type { EditOptions, SceneStore } from '../core/store'
import { worldMatrices, evaluate } from '../core/motion'
import type { Living, Climate } from './schema'
import type { Mechanism, FabricBake } from './people/schema'

type Layer = Extract<Living, { kind: 'person' | 'mechanism' }>
export type FabricInput = {
  options: Layer['options']
  climate: Climate
  duration: number
  link?: { mechanism: Mechanism; matrix: number[] }
}
export type FabricReply =
  | { progress: number }
  | { bake: FabricBake; stretch: number; penetration: number; affectedArea: number }
  | { error: string }
type Complete = Extract<FabricReply, { bake: FabricBake }>
interface Job {
  id: string
  actor: string
  projectId: string
  revision: number
  started: number
  state: 'running' | 'review' | 'failed' | 'cancelled' | 'stale' | 'baked'
  result?: Complete
  error?: string
  progress: number
  finish?: number
  stop?: () => void
}

/** One bounded review slot. The result remains private until the user applies
 * it with the original project and revision. Never return sample buffers. */
export class FabricJobs {
  private job?: Job
  constructor(
    private store: SceneStore,
    private notify: () => void,
  ) {}
  get running() {
    return this.job?.state === 'running'
  }
  private finish(job: Job, state: Job['state'], error?: string) {
    job.stop?.()
    job.stop = undefined
    job.finish = performance.now()
    job.state = state
    job.error = error
    if (state !== 'review') job.result = undefined
    this.notify()
  }
  observe() {
    const job = this.job,
      d = this.store.getSnapshot()
    if (!job) return
    if (d.id !== job.projectId) {
      this.dispose()
      return
    }
    if ((job.state === 'running' || job.state === 'review') && job.revision !== d.revision)
      this.finish(job, 'stale', 'Scene changed. Start another fabric job with the new stamps.')
  }
  dispose() {
    this.job?.stop?.()
    this.job = undefined
  }
  inspect() {
    const job = this.job
    if (!job) return undefined
    const result = job.result,
      b = result?.bake
    return {
      previewId: job.id,
      actor: job.actor,
      state: job.state,
      sourceRevision: job.revision,
      progress: job.progress,
      error: job.error,
      elapsedMs: Math.round((job.finish ?? performance.now()) - job.started),
      review:
        result && b
          ? {
              fps: b.fps,
              samples: b.frames,
              particles: b.count,
              payloadBytes: b.count * b.frames * 6,
              checksum: b.checksum,
              peakStretch: result.stretch,
              peakDepthMm: result.penetration,
              maxOverlapMm2: result.affectedArea,
              method:
                'Every simulated sample, particle clearance to fitted proxies including thickness. Overlap area excludes thickness.',
              next: 'Inspect these metrics. Send action bake with this previewId to apply, or discard to release.',
            }
          : undefined,
    }
  }
  start(ids?: string[]) {
    if (this.running) throw new SceneError('conflict', 'Cancel or finish the running fabric job first.')
    const d = this.store.getSnapshot(),
      actor = ids?.[0]
    if (!actor || ids?.length !== 1) invalid('Choose a single wardrobe or mechanism node in ids.')
    const r = d.nodes.find((n) => n.id === actor)?.living
    if (!r || (r.kind !== 'person' && r.kind !== 'mechanism') || !d.climate)
      invalid('Provide a person or mechanism with flexible fabric.')
    if (r.options.cloth === 'off') invalid('Enable fabric before baking.')
    const input: FabricInput = {
      options: { ...r.options, bake: undefined },
      climate: d.climate,
      duration: d.timeline.duration,
    }
    if (r.kind === 'person' && r.mechanismId) {
      const target = d.nodes.find((n) => n.id === r.mechanismId)?.living
      if (target?.kind !== 'mechanism') invalid('Link the mechanism again first.')
      const m = worldMatrices(d, evaluate(d, 0))
      input.link = {
        mechanism: { ...target.options, bake: undefined },
        matrix: m.get(actor)!.clone().invert().multiply(m.get(r.mechanismId)!).toArray(),
      }
    }
    const job: Job = {
      actor,
      projectId: d.id,
      revision: d.revision,
      id: 'fabric-' + crypto.randomUUID(),
      progress: 0,
      started: performance.now(),
      state: 'running',
    }
    const worker = new Worker(new URL('./fabric.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic fabric',
    })
    this.job = job
    const timer = setTimeout(
      () => this.finish(job, 'failed', 'Fabric took longer than 90 seconds. Shorten the cloth interval.'),
      90000,
    )
    job.stop = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    worker.onmessage = ({ data }: MessageEvent<FabricReply>) => {
      if (this.job !== job || job.state !== 'running') return
      if ('progress' in data) {
        job.progress = data.progress
        this.notify()
        return
      }
      if ('error' in data) {
        this.finish(job, 'failed', data.error)
        return
      }
      job.progress = 1
      job.result = data
      this.finish(job, 'review')
    }
    worker.onerror = worker.onmessageerror = () => {
      if (this.job === job && job.state === 'running')
        this.finish(job, 'failed', 'Fabric worker failed. Retry with a shorter interval.')
    }
    try {
      worker.postMessage(input)
      this.notify()
    } catch (e) {
      this.finish(job, 'failed', String(e))
    }
  }
  async control(action: string, previewId: string, opts: EditOptions) {
    const job = this.job
    if (!job || job.id !== previewId)
      throw new SceneError('stale', 'Inspect the current fabric job before continuing.')
    if (action === 'inspect') return
    if (action === 'cancel' || action === 'discard') {
      if (action === 'discard') {
        this.dispose()
        this.notify()
      } else if (job.state === 'running') this.finish(job, 'cancelled')
      return
    }
    if (action !== 'bake' || job.state !== 'review' || !job.result)
      invalid('Review a completed fabric simulation before baking.')
    const doc = this.store.getSnapshot()
    if (job.revision !== doc.revision || job.projectId !== doc.id)
      throw new SceneError('stale', 'A new simulation is required after an edit.')
    const r = doc.nodes.find((n) => n.id === job.actor)?.living
    if (r?.kind !== 'person' && r?.kind !== 'mechanism') invalid('Missing actor.')
    const living = { ...r, options: { ...r.options, bake: job.result.bake } } as Layer
    await this.store.apply([{ op: 'update', id: job.actor, patch: { living } }], {
      ...opts,
      expectedProjectId: job.projectId,
      expectedRevision: job.revision,
      label: 'Bake fabric',
    })
    this.finish(job, 'baked')
  }
}
