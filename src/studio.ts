import { characterVariant } from './living/characters'
import {
  createDocument,
  effectiveGeometry,
  parseDocument,
  SceneError,
  serializeDocument,
  SceneStore,
  type Command,
  type MotionInput,
  type NodePatch,
  type SceneDocument,
  type SceneNode,
} from './core'
import {
  connectAgent,
  type AgentActivity,
  type AgentStatus,
  type AgentBridge,
  type ExportFormat,
} from './agent'
import { GeometryClient, defaultGeometry, type Geometry } from './geometry'
import { SpatialInspector } from './spatial/client'
import { Production } from './production/service'
import { defaultGuides } from './production/framing'
import type { Job } from './production/jobs'
import type { Measurement } from './spatial/study'
import { Assembly } from './render/assembly'
import { Viewport } from './render/viewport'
import { galleryCamera } from './render/preview'
import { AssetPool, importProject } from './assets'
import { Workshop } from './surface/author'
import { Simulation } from './simulation'
import { SoundDesk } from './sound/desk'
import { hostFolder, Unattended } from './unattended/session'
import { active } from './production/jobs'
import { Library } from './projects/library'
import { example, packaged } from './examples'
import { assemblyOwner, masterOf } from './core/assemblies'

export type ExportChoice = ExportFormat | 'video' | 'animated'
export type Sheet =
  | 'new'
  | 'library'
  | 'collection'
  | 'files'
  | 'saveAs'
  | 'export'
  | 'shots'
  | 'actions'
  | 'inspection'
  | 'shortcuts'
  | 'tools'
  | 'unattended'
  | 'plugin'
  | 'source'
  | 'remove'
  | 'leaveUnsaved'
  | 'about'
  | 'examples'
  | 'add'
  | 'sets'
  | 'world'
  | 'models'
  | 'weather'
  | 'surfaces'
  | 'lab'
export type InspectorTab = 'object' | 'motion' | 'physics' | 'sound' | 'scene'
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e))
export const uid = (prefix = 'part') => prefix + '-' + crypto.randomUUID().slice(0, 8)
const activeKey = 'kinetic.active'
const pendingKey = 'kinetic.recovery'
function session(key: string, value?: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key)
    else if (value !== undefined) sessionStorage.setItem(key, value)
    else return sessionStorage.getItem(key)
  } catch {
    /* An embedded browser can deny storage even when the editor works. */
  }
}

export class Studio {
  readonly client = new GeometryClient()
  readonly assets = new AssetPool()
  readonly model = new Assembly(this.client, this.assets.read, this.assets)
  readonly spatial = new SpatialInspector(this.model)
  readonly store = new SceneStore(
    createDocument(),
    (doc, signal) => {
      this.assets.bind(doc)
      return this.model.prepare(doc, signal)
    },
    () => this.view.rig.interacting,
  )
  readonly library = new Library(this.assets)
  readonly workshop = new Workshop(
    this.assets,
    this.store,
    () => this.notify(),
    () => {
      if (this.sheet) throw Error('An editor dialog is already open. Close it before choosing an image.')
      this.surfaces('images')
    },
    (assetId) => {
      if (this.sheet) throw Error('Close the open dialog before choosing a recording.')
      this.sound.clipId = assetId
      this.sound.picking = true
      this.inspect('sound')
    },
    () => {
      if (this.sheet) throw Error('Close the open dialog first.')
      this.show('models')
    },
  )
  surfaceTab: 'materials' | 'images' = 'materials'
  regionTarget?: import('./surface/lab').RegionTarget
  lab(region?: import('./surface/lab').RegionTarget) {
    this.regionTarget = region
    this.show('lab')
  }
  selectedImage?: string
  surfaceSlot: import('./surface/recipes').Channel = 'baseColor'
  surfaces(
    tab: 'images' | 'materials' = 'materials',
    id?: string,
    slot: import('./surface/recipes').Channel = 'baseColor',
  ) {
    this.surfaceTab = tab
    this.selectedImage = id
    this.surfaceSlot = slot
    this.show('surfaces')
  }
  readonly unattended = new Unattended(() => this.notify())
  readonly view: Viewport
  readonly simulation: Simulation
  readonly sound: SoundDesk
  readonly production = new Production(this)
  bridge?: AgentBridge
  status: AgentStatus = { status: 'registering', count: 0 }
  events: AgentActivity[] = []
  version = 0
  exportRequest: ExportChoice = 'project'
  shotGuides = defaultGuides()
  keepRestPose = true
  sheet?: Sheet
  sheetSelection: SceneNode[] = []
  tab: InspectorTab = 'scene'
  joint?: { id: string; bone: string; pick: number }
  motionId?: string
  activity = false
  presenting = false
  loading = true
  private opening = false
  private unsavedSwitch?: { leaving: SceneDocument; next: SceneDocument; autoplay: boolean }
  storage: 'saving' | 'saved' | 'issue' | 'unsaved' = 'unsaved'
  notice?: { text: string; error: boolean }
  private saveTimer?: ReturnType<typeof setTimeout>
  private acceptedWorkingCopy = false
  private viewingSaved?: { id: string; revision: number }
  private pendingRecovery?: { id: string; text: string }
  private noticeTimer?: ReturnType<typeof setTimeout>
  private listeners = new Set<() => void>()
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  snapshot = () => this.version
  notify = () => {
    this.version++
    for (const cb of this.listeners) cb()
  }
  get doc() {
    return this.store.getSnapshot()
  }
  get selected() {
    return this.doc.nodes.find((n) => n.id === this.doc.selection.at(-1))
  }
  get stamp() {
    return { expectedProjectId: this.doc.id, expectedRevision: this.doc.revision }
  }
  constructor(canvas: HTMLCanvasElement) {
    this.workshop.session = this.unattended
    this.view = new Viewport(canvas, this.store, this.model)
    this.sound = new SoundDesk(this)
    this.simulation = new Simulation(
      this.store,
      this.view,
      (id) => this.model.parts.get(id)?.solid,
      () => {
        this.sound.refresh()
        this.notify()
      },
    )
    this.view.sample = this.simulation.scene
    this.view.onTransport = this.sound.transport
    this.view.soundClock = this.sound.sampleFrame
    this.view.onJoint = (id, bone) => {
      this.joint = { id, bone, pick: (this.joint?.pick ?? 0) + 1 }
      this.inspect('object')
    }
    this.view.onError = (e) => this.message(errorMessage(e), true)
    let previous = this.doc
    this.store.subscribe(() => {
      if (previous !== this.doc) {
        if (this.joint && (previous.id !== this.doc.id || !this.doc.selection.includes(this.joint.id)))
          this.joint = undefined
        this.production.invalidate()
        // A competing edit can win while a replacement is staging geometry.
        // Its autosave must survive even if the project switch then fails.
        if (this.acceptedWorkingCopy) {
          // Only the successful replacement gets this exception. A staged
          // but abandoned switch cannot suppress the outgoing autosave.
          this.acceptedWorkingCopy = false
          clearTimeout(this.saveTimer)
          this.viewingSaved = { id: this.doc.id, revision: this.doc.revision }
          this.storage = 'saved'
        } else if (!this.isSavedView(this.doc)) {
          this.viewingSaved = undefined
          this.schedule(previous.assets !== this.doc.assets)
        }
        if (
          previous.selection !== this.doc.selection &&
          this.doc.selection.join() !== previous.selection.join()
        ) {
          this.motionId = undefined
          if (this.tab !== 'physics' && this.tab !== 'sound')
            this.tab = this.doc.selection.length ? 'object' : 'scene'
        }
        previous = this.doc
        this.sound.refresh()
      }
      this.notify()
    })
    window.addEventListener('pagehide', this.onHide)
  }
  collectionKey?: string
  collectionModel?: File
  recoveryTarget?: { id: string; kind: Parameters<Library['recoverySource']>[1] }
  async start() {
    try {
      const url = new URL(location.href)
      // Only a private desktop preview link enables the extra file source.
      // Keep the session in this tab, out of history and portable files.
      if (url.hostname === '127.0.0.1' && /^#collection=[a-f0-9-]{36}$/.test(url.hash)) {
        this.collectionKey = url.hash.slice('#collection='.length)
        url.hash = ''
        history.replaceState(null, '', url)
      }
      const demo = url.searchParams.get('example')
      const blank = url.searchParams.has('new')
      let doc: SceneDocument | undefined
      if (!blank && !demo) {
        try {
          const list = await this.library.list()
          const last = session(activeKey)
          const recent = list.find((p) => p.id === last) ?? list[0]
          if (recent) doc = await this.library.stage(recent.id)
        } catch (e) {
          this.message(
            'Could not open the last local project. ' +
              errorMessage(e) +
              ' Check the recovery copies in Open project or import a portable file.',
            true,
          )
        }
        const interrupted = session(pendingKey)
        if (interrupted) {
          try {
            // Older sessions used the writer's insertion order. Compare
            // parsed snapshots to avoid a spurious recovery on upgrade.
            const draft = parseDocument(interrupted)
            if (!doc || serializeDocument(draft) !== serializeDocument(doc)) {
              await this.library.hydrate(draft)
              doc = {
                ...draft,
                id: crypto.randomUUID(),
                name: draft.name.slice(0, 112) + ' · Recovered',
                revision: 0,
              }
              this.pendingRecovery = { id: doc.id, text: interrupted }
              this.message('Recovered an interrupted autosave in a separate project.')
            } else session(pendingKey, null)
          } catch (e) {
            this.message(
              'Could not read the interrupted save. ' + errorMessage(e) + ' Check the local recovery copies.',
              true,
            )
          }
        }
      }
      if (blank || demo) {
        url.searchParams.delete('new')
        url.searchParams.delete('example')
        history.replaceState(null, '', url)
      }
      if (import.meta.env.MODE === 'collector' && url.hostname === '127.0.0.1' && blank) {
        const { collectInput } = await import('./production/collector')
        await collectInput(this)
      } else if (doc || blank) await this.open(doc ?? createDocument())
      else await this.demo(demo ?? 'atlas')
    } catch (e) {
      this.message('Could not restore project. ' + errorMessage(e), true)
    } finally {
      this.loading = false
      this.notify()
    }
    const folder = hostFolder()
    if (folder) this.unattended.startFromHost(folder)
    this.bridge = connectAgent({
      store: this.store,
      workshop: this.workshop,
      simulation: this.simulation,
      sound: this.sound,
      preview: this.simulation.scene,
      timeline: this.view.timeline,
      control: this.view.control,
      frame: this.view.frame,
      diagnostic: this.model.diagnostics,
      spatial: this.spatial.inspect,
      production: this.production.request,
      session: {
        status: () => this.unattended.status(),
        next: this.nextProject,
        stop: (reason) => this.unattended.stop(reason),
      },
      viewState: this.view.viewState,
      capture: this.view.capture,
      evaluateGeometry: async (g, signal, budget) =>
        (await this.client.compile(g, signal, budget)).diagnostics,
      activity: (event) => {
        this.events = [event, ...this.events.filter((e) => e.id !== event.id)].slice(0, 80)
        this.notify()
      },
      status: (state) => {
        this.status = state
        this.notify()
      },
      prepareExport: (format) => {
        if (this.sheet) throw Error('An editor dialog is already open. Wait until it is dismissed.')
        this.exportRequest = format
        this.show('export')
      },
    })
  }
  private onHide = () => {
    this.sound.disable(false)
    if (this.storage === 'saving' || this.storage === 'issue') {
      // pagehide may be the last synchronous opportunity before navigation.
      // The last committed IDB version remains intact if the browser exits.
      const text = serializeDocument(this.doc)
      session(pendingKey, text)
      this.pendingRecovery = { id: this.doc.id, text }
      if (this.storage === 'saving') void this.save(false)
    }
  }
  // Selecting and navigating a previously stored project change its view
  // without incrementing its authoring revision. A checkpoint is explicit.
  private isSavedView(doc: SceneDocument) {
    return this.viewingSaved?.id === doc.id && this.viewingSaved.revision === doc.revision
  }
  private schedule(imagesChanged = false) {
    clearTimeout(this.saveTimer)
    this.storage = 'saving'
    if (imagesChanged) void this.save(false)
    else this.saveTimer = setTimeout(() => void this.save(false), 450)
  }
  async save(explicit = true) {
    const doc = this.doc
    clearTimeout(this.saveTimer)
    this.storage = 'saving'
    this.notify()
    try {
      await this.library.save(doc, explicit)
      if (doc === this.doc || this.isSavedView(doc)) {
        this.storage = 'saved'
        // A failed hydration or a different project opening must never
        // discard the last synchronous recovery draft.
        if (this.pendingRecovery?.id === doc.id && session(pendingKey) === this.pendingRecovery.text) {
          session(pendingKey, null)
          this.pendingRecovery = undefined
        }
      }
      if (explicit) this.message('Saved a local checkpoint')
      return true
    } catch (e) {
      if (doc === this.doc || this.isSavedView(doc)) this.storage = 'issue'
      this.message('Save failed. ' + errorMessage(e) + ' Download a project file for safekeeping.', true)
      return false
    } finally {
      this.notify()
    }
  }
  async open(doc: SceneDocument, autoplay = false, skipSave = false) {
    if (this.opening) throw Error('A project is already opening.')
    this.opening = true
    const leaving = this.doc
    const flush = !this.loading && !skipSave && this.storage !== 'saved'
    this.loading = true
    this.notify()
    try {
      if (flush) {
        const saved = await this.save(false)
        if (this.doc !== leaving)
          throw Error('The project changed while saving. Review the latest edit before switching.')
        if (!saved) {
          this.unsavedSwitch = { leaving, next: doc, autoplay }
          this.show('leaveUnsaved')
          return
        }
      }
      await this.store.replace(doc, {
        onCommit: () => {
          this.acceptedWorkingCopy = this.library.accept(doc)
          if (!this.acceptedWorkingCopy) this.viewingSaved = undefined
        },
      })
      this.workshop.cancel()
      this.simulation.reset()
      this.view.showColliders = false
      this.view.reset()
      this.shotGuides = defaultGuides()
      this.keepRestPose = true
      this.production.review = undefined
      void this.production.recover()
      session(activeKey, this.doc.id)
      this.unsavedSwitch = undefined
      this.motionId = undefined
      this.events = []
      this.activity = false
      this.sheet = undefined
      this.collectionModel = undefined
      this.recoveryTarget = undefined
      this.sheetSelection = []
      this.tab = this.selected ? 'object' : 'scene'
      if (autoplay && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        this.view.control({ playing: true })
    } finally {
      this.opening = false
      this.loading = false
      this.notify()
    }
  }
  /** The unattended counterpart of New project. Keep the outgoing project as
   * an explicit local checkpoint, and never discard a file nobody has saved. */
  private nextProject = async (name: string, signal: AbortSignal) => {
    const session = this.unattended
    const guard = AbortSignal.any([signal, session.signal])
    const { started, current: run } = session
    if (this.sheet && this.sheet !== 'unattended')
      throw new SceneError('conflict', 'A person has an editor dialog open. Wait until it is closed.')
    const leaving = this.doc
    const mine = () => this.production.jobs.list.filter((j) => j.projectId === leaving.id)
    const settled = () => {
      const jobs = mine()
      if (jobs.some((j) => active(j) || j.operation))
        throw new SceneError('conflict', 'A job for this project is active. Wait for it or cancel it first.')
      const unsaved = this.production.unsaved(started)
      if (unsaved.length)
        throw new SceneError('conflict', 'Save or release the finished results of this project first.', {
          jobIds: unsaved.map((j) => j.id),
        })
      return jobs
    }
    settled()
    if (!(await this.save()))
      throw new SceneError('conflict', 'The browser could not save this project, so it stays open.')
    guard.throwIfAborted()
    if (this.doc !== leaving)
      throw new SceneError('stale', 'The project changed while saving. Inspect it again before continuing.')
    // Another call can start or finish a job while the checkpoint is written.
    const finished = settled()
    const doc = createDocument(name)
    await this.open(doc)
    if (this.doc.id !== doc.id) {
      this.show()
      throw new SceneError('conflict', 'The new project did not open. The previous project stays open.')
    }
    // Saved files are on disk. Free the twelve job slots for later assets.
    // A job that began during the switch is not in this list and stays.
    for (const job of finished)
      if (job.created >= started) await this.production.jobs.release(job).catch(() => {})
    await session.add({ kind: 'project', name, project: name, projectId: doc.id }, run)
    return { opened: name, previous: { projectId: leaving.id, name: leaving.name, checkpoint: true } }
  }
  async leaveUnsaved() {
    const pending = this.unsavedSwitch
    if (!pending || this.doc !== pending.leaving)
      throw Error('The project has changed. Cancel and review the new edits before switching.')
    await this.open(pending.next, pending.autoplay, true)
    session(pendingKey, null)
  }
  async demo(id: string, signal?: AbortSignal) {
    const item = packaged.find((e) => e.id === id)
    if (!item) return this.open(example(id), true)
    const current = this.doc
    const response = await fetch(import.meta.env.BASE_URL + 'examples/' + item.file, {
      mode: 'same-origin',
      redirect: 'error',
      signal,
    })
    if (!response.ok)
      throw Error('Could not download ' + item.name + '. Check your connection and try again.')
    const doc = await importProject(await response.blob(), this.assets, signal)
    signal?.throwIfAborted()
    if (this.doc !== current)
      throw Error('Project changed while loading the example. Review your edits before switching.')
    const { clientWidth, clientHeight } = this.view.canvas
    const camera = galleryCamera(doc.camera, clientWidth / clientHeight, item.framingAspect)
    return this.open({ ...doc, camera, id: crypto.randomUUID(), revision: 0 }, true)
  }
  async importFile(file: File, signal?: AbortSignal) {
    const current = this.doc
    const doc = await importProject(file, this.assets, signal)
    signal?.throwIfAborted()
    if (this.doc !== current)
      throw Error('Project changed during import. Review the current project before trying again.')
    await this.open({ ...doc, id: crypto.randomUUID(), revision: 0 })
  }
  show(sheet?: Sheet) {
    if (sheet !== 'models') this.collectionModel = undefined
    if (sheet !== 'files') this.recoveryTarget = undefined
    if (sheet !== 'inspection') this.reading = undefined
    if (sheet !== 'export') this.production.review = undefined
    if (sheet !== 'leaveUnsaved') this.unsavedSwitch = undefined
    if (sheet === 'source' && !this.selected?.geometry) return
    if (sheet && this.doc.selection.length) {
      const byId = new Map(this.doc.nodes.map((n) => [n.id, n]))
      this.sheetSelection = this.doc.selection.map((id) => byId.get(id)!).filter(Boolean)
    } else this.sheetSelection = []
    this.sheet = sheet
    this.notify()
  }
  reading?: { job: Job; row: Measurement }
  openInspection(reading?: { job: Job; row: Measurement }) {
    this.reading = reading
    this.show('inspection')
  }
  reviewMeasurement(job: Job, row: Measurement) {
    if (job.projectId !== this.doc.id || job.revision !== this.doc.revision) return
    const ids = row.b ? [row.a, row.b] : [row.a]
    this.view.control({ time: row.time, playing: false, explode: job.explode })
    this.store.select(ids)
    this.view.frame(ids)
    this.message(row.state + ' · ' + row.gap + ' mm at ' + row.time + ' s')
  }
  inspect(tab: InspectorTab) {
    this.tab = tab
    this.notify()
  }
  selectMotion(id: string) {
    const motion = this.doc.motions.find((m) => m.id === id)
    if (!motion) return
    this.store.select(motion.targetId === '$camera' ? [] : [motion.targetId])
    this.motionId = id
    this.inspect('motion')
  }
  select(id?: string, extend = false) {
    const ids = new Set(extend ? this.doc.selection : [])
    if (id) {
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
    }
    this.store.select([...ids])
  }
  message(text: string, error = false) {
    clearTimeout(this.noticeTimer)
    this.notice = { text, error }
    this.notify()
    this.noticeTimer = setTimeout(
      () => {
        this.notice = undefined
        this.notify()
      },
      error ? 10000 : 2900,
    )
  }
  async run(fn: () => Promise<unknown>) {
    try {
      await fn()
      return true
    } catch (e) {
      this.message(errorMessage(e), true)
      return false
    }
  }
  edit(commands: Command[], label: string, stamp = this.stamp) {
    return this.run(() => this.store.apply(commands, { label, ...stamp }))
  }
  patch(id: string, patch: NodePatch, label = 'Edit object') {
    return this.edit([{ op: 'update', id, patch }], label)
  }
  reparent(id: string, parentId: string | null) {
    return this.keepRestPose
      ? this.edit([{ op: 'reparent', id, parentId }], 'Reparent in place')
      : this.patch(id, { parentId }, 'Change parent')
  }
  async motion(motion: MotionInput) {
    if (await this.edit([{ op: 'motion', motion }], 'Edit ' + motion.kind)) {
      this.motionId = motion.id
      this.inspect('motion')
    }
  }
  async create(kind: Geometry['kind'] | 'group', parentId?: string) {
    const id = uid(kind)
    const title = kind === 'source' ? 'Sculta solid' : kind[0].toUpperCase() + kind.slice(1)
    const n = this.doc.nodes.filter((n) => n.name.startsWith(title)).length
    const name = title + (n ? ' ' + (n + 1) : '')
    const node = {
      id,
      name,
      parentId,
      geometry: kind === 'group' ? null : defaultGeometry(kind),
      material:
        kind === 'group' || kind === 'source' ? null : { color: '#a9bacb', metalness: 0.63, roughness: 0.31 },
    }
    this.show()
    if (
      await this.edit(
        [
          { op: 'create', node },
          { op: 'select', ids: [id] },
        ],
        'Add ' + name,
      )
    ) {
      if (kind === 'source' && !this.sheet && this.selected?.id === id) this.show('source')
      if (this.doc.nodes.length === 1 && kind !== 'group') this.view.frame([id])
    }
  }
  defineAssembly(n: SceneNode) {
    return this.edit([{ op: 'defineAssembly', id: uid('master'), rootId: n.id }], 'Make assembly master')
  }
  async linkAssembly(n: SceneNode, mirror?: 'x' | 'y' | 'z') {
    const use = assemblyOwner(this.doc, n.id)
    if (use && n.id !== use.id) {
      this.message('Select the occurrence or its master to make another copy.')
      return false
    }
    const definitionId = use?.definitionId ?? masterOf(this.doc, n.id)?.id ?? uid('master')
    const edits: Command[] = []
    if (!use && !masterOf(this.doc, n.id))
      edits.push({ op: 'defineAssembly', id: definitionId, rootId: n.id })
    const id = uid('occ')
    const box = this.model.bounds([n.id])
    const distance = Math.max(12, (box.max.x - box.min.x) * 1.18)
    const number = (this.doc.occurrences?.filter((o) => o.definitionId === definitionId).length ?? 0) + 2
    edits.push(
      {
        op: 'instantiate',
        ...use,
        id,
        definitionId,
        name: n.name.slice(0, 115) + ' · ' + number,
        mirror: mirror ?? use?.mirror,
        parentId: n.parentId,
        position: [n.position[0] + distance, n.position[1], n.position[2]],
        ...(!mirror ? { rotation: n.rotation, scale: n.scale, pivot: n.pivot } : {}),
      },
      { op: 'select', ids: [id] },
    )
    return this.edit(edits, 'Add linked occurrence')
  }
  async duplicate(n: SceneNode, linked = false) {
    if (linked && n.living?.kind === 'person')
      return this.edit(characterVariant(this.doc, n, uid('person')), 'Create linked character')
    if (linked && !n.geometry && !n.sourceId && !n.living) return this.linkAssembly(n)
    const ids = new Map<string, string>([[n.id, uid()]])
    for (const [id] of ids)
      for (const child of this.doc.nodes) if (child.parentId === id) ids.set(child.id, uid())
    const changes: Command[] = []
    for (const old of this.doc.nodes) {
      const id = ids.get(old.id)
      if (!id) continue
      const root = n === old
      const geometry = effectiveGeometry(this.doc, old)
      changes.push({
        op: 'create',
        node: {
          ...old,
          ...(old.materialId || old.inheritMaterial ? { material: undefined } : {}),
          id,
          name: root ? old.name.slice(0, 120) + ' copy' : old.name,
          parentId: old.parentId ? (ids.get(old.parentId) ?? old.parentId) : null,
          position: root
            ? [old.position[0] + (old.living?.kind === 'person' ? 950 : 12), old.position[1], old.position[2]]
            : old.position,
          ...(old.living?.kind === 'person' || old.living?.kind === 'model'
            ? {
                living: {
                  ...old.living,
                  ...(old.living.kind === 'person' ? { definition: undefined } : {}),
                  mechanismId: old.living.mechanismId
                    ? (ids.get(old.living.mechanismId) ?? old.living.mechanismId)
                    : undefined,
                },
              }
            : {}),
          ...(geometry && linked
            ? {
                geometry: null,
                sourceId: old.sourceId ?? old.id,
                ...(!old.sourceId ? { material: undefined, materialId: undefined } : {}),
              }
            : old.sourceId
              ? { sourceId: ids.get(old.sourceId) ?? old.sourceId }
              : {}),
        },
      })
    }
    for (const track of this.doc.motions)
      if (ids.has(track.targetId)) {
        const motion = { ...track, id: uid('track'), targetId: ids.get(track.targetId)! }
        if ('sourceId' in motion) motion.sourceId = ids.get(motion.sourceId) ?? motion.sourceId
        if (motion.kind === 'gear' && motion.carrierId)
          motion.carrierId = ids.get(motion.carrierId) ?? motion.carrierId
        changes.push({ op: 'motion', motion })
      }
    for (const { targetId, bindings, ...source } of this.doc.sound?.sources ?? []) {
      if (!ids.has(targetId)) continue
      changes.push({
        op: 'sound',
        ids: [ids.get(targetId)!],
        patch: {
          ...source,
          bindings: bindings?.map((b) => ({
            ...b,
            driveId: b.driveId && (ids.get(b.driveId) ?? b.driveId),
            otherId: b.otherId && (ids.get(b.otherId) ?? b.otherId),
          })),
        },
      })
    }
    changes.push({ op: 'select', ids: [ids.get(n.id)!] })
    return this.edit(changes, linked ? 'Create linked copy' : 'Duplicate object')
  }
  dispose() {
    this.unattended.stop('The editor closed.')
    window.removeEventListener('pagehide', this.onHide)
    clearTimeout(this.saveTimer)
    clearTimeout(this.noticeTimer)
    this.bridge?.dispose()
    this.workshop.cancel()
    this.simulation.dispose()
    this.sound.dispose()
    this.store.cancel()
    this.spatial.dispose()
    this.production.dispose()
    this.model.dispose()
    this.view.dispose()
    this.client.dispose()
  }
}
