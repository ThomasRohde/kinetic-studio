import { FabricJobs } from './living/fabricJob'
import { z } from 'zod'
import { idSchema, SceneError, type SceneDocument, type SceneStore, type EditOptions } from './core'
import { invalid } from './core/errors'
import { physicsChanged, simulationSteps } from './physics/authority'
import { PhysicsClient, type SimulationResult, type SolidLookup } from './physics/client'
import { MAX_STEPS } from './physics/schema'
import type { TimelineState } from './agent'

export const simulationFields = {
  action: z.enum(['run', 'step', 'inspect', 'reset', 'cancel', 'bake', 'discard', 'overlay', 'fabric']),
  steps: z.int().min(1).max(MAX_STEPS).optional(),
  play: z.boolean().optional(),
  visible: z.boolean().optional(),
  selectedOnly: z.boolean().optional(),
  previewId: idSchema.optional().describe('From run or inspect. Required to bake a preview.'),
  ids: z.array(idSchema).min(1).max(128).optional(),
  offset: z.int().min(0).max(2048).optional(),
  limit: z.int().min(1).max(50).optional(),
}
const input = z.strictObject(simulationFields)
export type SimRequest = z.input<typeof input>
interface View {
  control: (change: Partial<TimelineState>) => void
  timeline: () => TimelineState
  invalidate: () => void
  showColliders: boolean
  selectedColliders?: boolean
}
function page<T>(items: T[], { offset = 0, limit = 12 }: Partial<SimRequest>) {
  const next = offset + limit
  return {
    items: items.slice(offset, next),
    total: items.length,
    nextOffset: next < items.length ? next : null,
  }
}

/** A run belongs to an immutable initial state. The uncommitted recording
 * can be scrubbed and inspected without becoming part of undo or autosave. */
export class Simulation {
  readonly fabric: FabricJobs
  readonly client = new PhysicsClient()
  result?: SimulationResult
  previewId?: string
  progress?: number
  private controller?: AbortController
  private sampled?: SceneDocument
  private base?: SceneDocument
  private unsub: () => void
  private accepting = false
  constructor(
    private store: SceneStore,
    readonly view: View,
    private solid: SolidLookup,
    private notify: () => void,
  ) {
    this.fabric = new FabricJobs(store, notify)
    let previous = store.getSnapshot()
    this.unsub = store.subscribe(() => {
      const next = store.getSnapshot()
      if (previous === next) return
      this.fabric.observe()
      if (previous.id !== next.id || !next.physics?.enabled) {
        this.view.showColliders = false
        this.view.selectedColliders = false
      }
      if (previous.id !== next.id || ((this.result || this.controller) && physicsChanged(previous, next))) {
        this.cancel()
        this.clear()
      } else if (previous.physics?.bake !== next.physics?.bake) {
        if (!this.accepting) this.result = undefined
        this.previewId = undefined
      }
      this.sampled = this.base = undefined
      previous = next
    })
  }
  get busy() {
    return !!this.controller
  }
  get previewing() {
    return !!this.previewId
  }
  scene = (): SceneDocument => {
    const d = this.store.getSnapshot()
    if (!this.previewId || !this.result || !d.physics) return d
    if (this.base !== d || !this.sampled) {
      this.base = d
      this.sampled = { ...d, physics: { ...d.physics, bake: this.result.bake } }
    }
    return this.sampled
  }
  private clear() {
    this.result = undefined
    this.previewId = undefined
    this.base = this.sampled = undefined
    this.view.invalidate()
  }
  cancel = () => {
    this.controller?.abort()
  }
  reset = () => {
    this.cancel()
    this.clear()
    this.view.control({ time: 0, playing: false })
    this.notify()
  }
  dispose() {
    this.unsub()
    this.cancel()
    this.fabric.dispose()
    this.client.dispose()
    this.clear()
  }
  inspect = (q: Partial<SimRequest> = {}) => {
    const doc = this.store.getSnapshot()
    const result = this.result
    const filter = q.ids && new Set(q.ids)
    const recording = this.scene().physics?.bake
    const states = result?.states.filter((b) => !filter || filter.has(b.targetId)) ?? []
    const contacts = result?.contacts.filter((c) => !filter || filter.has(c.a) || filter.has(c.b)) ?? []
    return {
      state:
        this.controller && !this.controller.signal.aborted
          ? 'running'
          : this.previewId
            ? 'preview'
            : recording
              ? 'baked'
              : 'initial',
      fabric: this.fabric.inspect(),
      previewId: this.previewId,
      progress: this.progress,
      visible: this.view.showColliders,
      selectedOnly: !!this.view.selectedColliders,
      hz: doc.physics?.hz,
      steps: recording?.steps ?? 0,
      seconds: recording ? recording.steps / recording.hz : 0,
      time: this.view.timeline().time,
      computeMs: result?.ms,
      contactCount: result?.contactCount,
      truncated: result?.truncated,
      warnings: result?.warnings.slice(0, 12),
      states: page(states, q),
      contacts: page(contacts, q),
      note: result
        ? 'World poses and velocities are at the end of this run. Inspect world at time for sampled poses.'
        : recording
          ? 'Saved poses available. Rerun to collect contacts and velocities.'
          : 'Run the simulation to preview contacts.',
    }
  }
  private async compute(q: SimRequest, opts: EditOptions) {
    if (this.busy) throw new SceneError('conflict', 'A simulation is already running. Wait or cancel it.')
    const doc = this.store.getSnapshot()
    const hz = doc.physics?.hz ?? 120
    const step = q.action === 'step'
    const v = this.view.timeline()
    const nextTick = Math.floor(v.time * hz + 1e-6) + 1
    const max = Math.ceil(doc.timeline.duration * hz)
    const end = step ? Math.min(nextTick, max) : q.steps
    const steps = simulationSteps(doc, end)
    if (step && (this.scene().physics?.bake?.steps ?? 0) >= steps) {
      this.view.control({ time: steps / hz, playing: false })
      return
    }
    const controller = (this.controller = new AbortController())
    const signal = opts.signal ? AbortSignal.any([controller.signal, opts.signal]) : controller.signal
    try {
      this.progress = 0
      this.notify()
      const computed = await this.client.run(doc, {
        steps,
        signal,
        solid: this.solid,
        onProgress: (f) => {
          if (!signal.aborted) {
            this.progress = f
            this.notify()
          }
        },
      })
      signal.throwIfAborted()
      const latest = this.store.getSnapshot()
      if (doc.id !== latest.id || doc.revision !== latest.revision)
        throw new SceneError(
          'stale',
          'The scene changed during the simulation. Run again from the current revision.',
        )
      this.result = computed
      this.previewId = crypto.randomUUID()
      this.sampled = this.base = undefined
      // An explicit step takes precedence. A seek or playback toggle by the
      // human while the solver was busy wins over an agent's playback request.
      const current = this.view.timeline()
      if (step || current === v || (current.playing && v.playing && current.speed === v.speed))
        this.view.control({ time: q.play && !step ? 0 : steps / hz, playing: !!q.play && !step })
      else this.view.invalidate()
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError'))
        throw new SceneError(
          'cancelled',
          'Simulation cancelled. Authored poses and any prior bake are intact.',
        )
      throw error
    } finally {
      this.controller = undefined
      this.progress = undefined
      this.notify()
    }
  }
  private async publish(accept: boolean, opts: EditOptions) {
    if (this.busy)
      throw new SceneError('conflict', 'Wait for the current simulation operation to finish first.')
    const controller = (this.controller = new AbortController())
    const signal = opts.signal ? AbortSignal.any([controller.signal, opts.signal]) : controller.signal
    this.accepting = accept
    try {
      this.notify()
      await this.store.apply([{ op: 'bake', bake: accept ? this.result!.bake : null }], {
        ...opts,
        signal,
        label: accept ? 'Bake simulation' : 'Discard simulation bake',
      })
      this.previewId = undefined
      this.base = this.sampled = undefined
    } finally {
      this.controller = undefined
      this.accepting = false
      this.notify()
    }
  }
  control = async (q: SimRequest, opts: EditOptions = {}) => {
    opts.signal?.throwIfAborted()
    const doc = this.store.getSnapshot()
    if (
      (opts.expectedProjectId !== undefined && opts.expectedProjectId !== doc.id) ||
      (opts.expectedRevision !== undefined && opts.expectedRevision !== doc.revision)
    )
      throw new SceneError('stale', 'The project changed. Inspect it again before continuing.')
    if (q.action === 'fabric') {
      if (this.busy) throw new SceneError('conflict', 'Finish the rigid simulation first.')
      this.fabric.start(q.ids)
      return this.inspect()
    }
    if (q.previewId?.startsWith('fabric-')) {
      await this.fabric.control(q.action, q.previewId, opts)
      return this.inspect()
    }
    if (this.fabric.running && (q.action === 'run' || q.action === 'step'))
      throw new SceneError('conflict', 'Finish or cancel the fabric simulation first.')
    if (q.ids?.some((id) => !doc.physics?.bodies.some((b) => b.targetId === id)))
      invalid('Inspect bodies by their target IDs.')
    switch (q.action) {
      case 'run':
      case 'step':
        await this.compute(q, opts)
        break
      case 'cancel':
        this.cancel()
        break
      case 'reset':
        this.reset()
        break
      case 'overlay':
        if (q.visible === undefined) invalid('Set visible to true or false.')
        this.view.showColliders = q.visible
        this.view.selectedColliders = !!q.selectedOnly
        this.view.invalidate()
        this.notify()
        break
      case 'bake': {
        if (this.busy) invalid('Wait for the current simulation to finish first.')
        if (!this.previewId || !this.result) invalid('Run a simulation before baking.')
        if (q.previewId !== this.previewId)
          throw new SceneError('stale', 'Preview changed. Inspect the new result and supply its previewId.')
        await this.publish(true, opts)
        break
      }
      case 'discard':
        if (!doc.physics?.bake) invalid('There is no saved bake. Use reset to clear a preview.')
        await this.publish(false, opts)
        this.reset()
        break
    }
    return this.inspect(q)
  }
}
