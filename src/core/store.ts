import {
  assertCamera,
  freeze,
  parse,
  parseDocument,
  reduceCommands,
  requirePortableSize,
  snapshotBytes,
} from './document'
import { SceneError } from './errors'
import { interruptible } from './interrupt'
import { plan } from './graph'
import { cameraTracksChanged } from './motion'
import { cameraSchema, commandsSchema, type Camera, type Command, type SceneDocument } from './schema'

export type Actor = 'human' | 'agent' | 'system'
export interface EditOptions {
  /** Smaller application deadline for interactive edits. */
  timeoutMs?: number
  expectedProjectId?: string
  expectedRevision?: number
  expectedSelectionRevision?: number
  expectedViewRevision?: number
  actor?: Actor
  label?: string
  signal?: AbortSignal
}
export interface HistoryEntry {
  actor: Actor
  label: string
  revision: number
  timestamp: number
}
interface Snapshot {
  doc: SceneDocument
  info: HistoryEntry
  cameraChanged: boolean
  bytes: number
}
export interface PreparedEdit {
  /** Synchronously publish staged resources. No awaited work here. */
  commit?: () => void
  /** Release resources if the draft fails, is cancelled, or loses a race. */
  cleanup?: () => void
}
export type Prepare = (
  candidate: SceneDocument,
  signal: AbortSignal,
) => Promise<PreparedEdit | void> | PreparedEdit | void
export const MAX_HISTORY = 80
export const EDIT_DEADLINE = 90_000
export const MAX_HISTORY_BYTES = 64 * 1024 * 1024
export const MAX_HISTORY_IMAGES = 128 * 1024 * 1024

function assertRevision(doc: SceneDocument, options: EditOptions) {
  if (
    (options.expectedProjectId !== undefined && options.expectedProjectId !== doc.id) ||
    (options.expectedRevision !== undefined && options.expectedRevision !== doc.revision)
  ) {
    throw new SceneError(
      'stale',
      `Project changed. Inspect "${doc.id}" at revision ${doc.revision}, then retry with current IDs.`,
    )
  }
}

function cancelled(): never {
  throw new SceneError('cancelled', 'Edit cancelled. The staged changes were discarded.')
}

function keepSelection(ids: readonly string[], doc: SceneDocument) {
  const { nodes } = plan(doc)
  return ids.filter((id) => nodes.has(id))
}
function sameSelection(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((v, i) => b[i] === v)
}

/** Optimistic atomic edits. The reducer never touches the renderer. The
 * prepare hook may stage geometry in a worker while the old scene remains live. */
export class SceneStore {
  private doc: SceneDocument
  private readonly prepare?: Prepare
  private listeners = new Set<() => void>()
  private undoStack: Snapshot[] = []
  private redoStack: Snapshot[] = []
  private pending = new Set<AbortController>()
  private epoch = 0
  private selectionEpoch = 0
  get selectionRevision() {
    return this.selectionEpoch
  }
  private viewEpoch = 0
  get viewRevision() {
    return this.viewEpoch
  }
  /** Explicit view and transport input only. Frame clock ticks never expire an edit. */
  touchView() {
    this.viewEpoch++
  }
  assertView(expected?: number) {
    if (expected !== undefined && expected !== this.viewEpoch)
      throw new SceneError(
        'view_changed',
        'Camera or playback controls changed. Inspect the live view and timeline before changing either.',
      )
  }
  private checkInteraction(options: EditOptions) {
    this.assertView(options.expectedViewRevision)
    if (
      options.expectedSelectionRevision !== undefined &&
      options.expectedSelectionRevision !== this.selectionEpoch
    )
      throw new SceneError(
        'selection_changed',
        'Selection changed. Read scene_inspect with detail selection before editing those parts.',
      )
  }
  private lastRevision = new Map<string, number>()

  constructor(
    document: SceneDocument,
    prepare?: Prepare,
    private readonly cameraGesture?: () => boolean,
  ) {
    this.doc = parseDocument(document)
    this.prepare = prepare
  }

  getSnapshot = (): SceneDocument => this.doc
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private emit() {
    for (const listener of this.listeners) listener()
  }
  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }
  get history(): readonly HistoryEntry[] {
    return this.undoStack.map((s) => s.info)
  }
  get future(): readonly HistoryEntry[] {
    return this.redoStack.map((s) => s.info)
  }
  get busy() {
    return this.pending.size > 0
  }
  get historyBytes() {
    return [...this.undoStack, ...this.redoStack].reduce((n, item) => n + item.bytes, 0)
  }
  get historyImageBytes() {
    const sizes = new Map<string, number>()
    for (const entry of [...this.undoStack, ...this.redoStack])
      for (const image of entry.doc.assets ?? []) sizes.set(image.hash, image.size)
    return Array.from(sizes.values()).reduce((a, b) => a + b, 0)
  }

  private remember(stack: Snapshot[], entry: Snapshot) {
    stack.push(entry)
    let bytes = this.historyBytes
    // Drop the farthest entry, preserving the nearest undo and redo first.
    while (
      this.undoStack.length + this.redoStack.length > MAX_HISTORY ||
      bytes > MAX_HISTORY_BYTES ||
      this.historyImageBytes > MAX_HISTORY_IMAGES
    ) {
      const longest = this.undoStack.length > this.redoStack.length ? this.undoStack : this.redoStack
      bytes -= longest.shift()!.bytes
    }
  }

  cancel() {
    for (const controller of this.pending) controller.abort()
  }

  /** Non-historical view state is safe to change during a slow edit. */
  select(ids: readonly string[]) {
    const selection = Array.from(new Set(ids))
    if (sameSelection(selection, this.doc.selection)) return
    for (const id of selection)
      if (!plan(this.doc).nodes.has(id)) throw new SceneError('not_found', `Unknown node "${id}".`)
    this.doc = requirePortableSize(freeze({ ...this.doc, selection }))
    this.selectionEpoch++
    this.emit()
  }

  assertAgentCameraFree() {
    if (this.cameraGesture?.())
      throw new SceneError(
        'conflict',
        'The user is moving the camera. Use scene_capture with a temporary view, or wait for the gesture to end before changing the view.',
      )
  }

  setCamera(camera: Camera) {
    const next = parse(cameraSchema, camera)
    assertCamera(next)
    this.doc = requirePortableSize(freeze({ ...this.doc, camera: next }))
    this.touchView()
    this.emit()
  }

  async apply(commands: readonly Command[], options: EditOptions = {}): Promise<SceneDocument> {
    return this.edit(commands, options, false)
  }

  /** Resolve references, overrides and budgets without running the kernel, staging
   * assets, changing history or interrupting interaction. See preview for a full rehearsal. */
  planEdit(commands: readonly Command[], options: EditOptions = {}) {
    const previous = this.doc
    assertRevision(previous, options)
    this.checkInteraction(options)
    if (options.signal?.aborted) cancelled()
    const next = reduceCommands(previous, parse(commandsSchema, commands))
    if (options.actor === 'agent' && (next.camera !== previous.camera || cameraTracksChanged(previous, next)))
      this.assertAgentCameraFree()
    return next
  }

  /** Validate and stage exactly the candidate the same stamped edit would commit. */
  async preview(commands: readonly Command[], options: EditOptions = {}): Promise<SceneDocument> {
    return this.edit(commands, options, true)
  }

  private async edit(commands: readonly Command[], options: EditOptions, dryRun: boolean) {
    const entered = performance.now()
    const previous = this.doc
    assertRevision(previous, options)
    this.checkInteraction(options)
    if (options.signal?.aborted) cancelled()
    const parsed = parse(commandsSchema, commands)
    if (parsed.every((c) => c.op === 'select')) {
      if (dryRun) return reduceCommands(previous, parsed)
      this.select(parsed[parsed.length - 1].ids)
      return this.doc
    }
    const next = reduceCommands(previous, parsed)
    const info = freeze({
      actor: options.actor ?? 'human',
      label: (options.label || (commands.length === 1 ? commands[0].op : `${commands.length} edits`)).slice(
        0,
        160,
      ),
      revision: next.revision,
      timestamp: Date.now(),
    })
    return this.publish(
      next,
      options,
      () => {
        this.redoStack = []
        this.remember(this.undoStack, {
          doc: previous,
          info,
          cameraChanged: next.camera !== previous.camera,
          bytes: snapshotBytes(previous),
        })
      },
      false,
      dryRun,
      entered,
    )
  }

  undo(options: EditOptions = {}) {
    return this.restore(this.undoStack, this.redoStack, options)
  }
  redo(options: EditOptions = {}) {
    return this.restore(this.redoStack, this.undoStack, options)
  }

  private async restore(from: Snapshot[], to: Snapshot[], options: EditOptions) {
    const previous = this.doc
    assertRevision(previous, options)
    this.checkInteraction(options)
    const entry = from.at(-1)
    if (!entry) throw new SceneError('history', 'No edits are available in that direction.')
    const next = freeze({
      ...entry.doc,
      revision: previous.revision + 1,
      selection: keepSelection(previous.selection, entry.doc),
      camera: entry.cameraChanged ? entry.doc.camera : previous.camera,
    })
    return this.publish(next, options, () => {
      from.pop()
      this.remember(to, { ...entry, doc: previous, bytes: snapshotBytes(previous) })
    })
  }

  /** Open a validated new or previously saved document. Never reuse undo across projects. */
  async replace(input: unknown, options: EditOptions & { onCommit?: () => void } = {}) {
    const entered = performance.now()
    assertRevision(this.doc, options)
    this.checkInteraction(options)
    const candidate = parseDocument(input)
    const previous = this.doc
    const known = candidate.id === previous.id ? previous.revision : this.lastRevision.get(candidate.id)
    const next =
      known !== undefined && candidate.revision <= known
        ? freeze({ ...candidate, revision: known + 1 })
        : candidate
    return this.publish(
      next,
      options,
      () => {
        this.lastRevision.set(previous.id, previous.revision)
        this.undoStack = []
        this.redoStack = []
        options.onCommit?.()
      },
      true,
      false,
      entered,
    )
  }

  private async publish(
    draft: SceneDocument,
    options: EditOptions,
    finalize: () => void,
    replace = false,
    dryRun = false,
    entered = performance.now(),
  ) {
    const previous = this.doc,
      epoch = this.epoch
    if (!Number.isSafeInteger(draft.revision)) throw new SceneError('invalid', 'Invalid document revision.')
    const cameraEdit = draft.camera !== previous.camera || cameraTracksChanged(previous, draft)
    if (cameraEdit && options.actor === 'agent') this.assertAgentCameraFree()
    const controller = new AbortController()
    const budget = options.timeoutMs ?? EDIT_DEADLINE
    if (!Number.isFinite(budget) || budget < 1 || budget > EDIT_DEADLINE)
      throw new SceneError('invalid', 'Choose a transaction deadline of 1–90,000 ms.')
    const expire = () =>
      controller.abort(
        new SceneError(
          'timeout',
          'Edit deadline reached. No changes were committed. Test individual solids, reduce detail or split the edit.',
          { phase: 'transaction', deadlineMs: budget, totalMs: Math.round(performance.now() - entered) },
        ),
      )
    const abort = () => controller.abort()
    if (options.signal?.aborted) cancelled()
    options.signal?.addEventListener('abort', abort, { once: true })
    this.pending.add(controller)
    const timer = setTimeout(expire, Math.max(0, budget - (performance.now() - entered)))
    let staging: PreparedEdit | void = undefined
    try {
      this.emit()
      if (performance.now() - entered >= budget) expire()
      const prepare = this.prepare
      if (prepare)
        staging = await interruptible(
          controller.signal,
          () => prepare(draft, controller.signal),
          (late) => late?.cleanup?.(),
        )
      controller.signal.throwIfAborted()
      if (this.epoch !== epoch)
        throw new SceneError(
          'stale',
          'Another edit committed while modeling. Inspect the new revision and retry.',
        )
      assertRevision(this.doc, options)
      this.checkInteraction(options)
      const current = this.doc
      if (cameraEdit && options.actor === 'agent') this.assertAgentCameraFree()
      if (replace && current !== previous)
        throw new SceneError('stale', 'The active view changed while opening a project. Retry the switch.')
      if (!replace && current.camera !== previous.camera && cameraEdit)
        throw new SceneError(
          'stale',
          'The camera changed during this edit. Read the current view before changing it.',
        )
      const next =
        replace || current === previous
          ? draft
          : freeze({
              ...draft,
              selection:
                current.selection === previous.selection
                  ? draft.selection
                  : keepSelection(current.selection, draft),
              camera: current.camera === previous.camera ? draft.camera : current.camera,
            })
      // A newer selection or camera can push a valid draft over the file limit.
      requirePortableSize(next)
      if (performance.now() - entered >= budget) expire()
      controller.signal.throwIfAborted()
      if (dryRun) {
        const resource = staging
        staging = undefined
        resource?.cleanup?.()
        return next
      }
      staging?.commit?.()
      staging = undefined
      finalize()
      if (replace || !sameSelection(this.doc.selection, next.selection)) this.selectionEpoch++
      if (replace || cameraEdit) this.touchView()
      this.doc = next
      this.epoch++
      return next
    } catch (error) {
      staging?.cleanup?.()
      if (controller.signal.reason instanceof SceneError) throw controller.signal.reason
      if (controller.signal.aborted) cancelled()
      throw error
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      this.pending.delete(controller)
      this.emit()
    }
  }
}
