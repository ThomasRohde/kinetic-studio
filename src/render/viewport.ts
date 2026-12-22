import { atmosphere } from '../living/runtime'
import * as T from 'three'
import { cameraAt, cameraTracksChanged, evaluate, type SceneStore, type SceneDocument } from '../core'
import type { TimelineState } from '../agent'
import { Rig, type presets } from './rig'
import type { Assembly } from './assembly'
import { LightStage } from './lights'
import { Editing } from './editing'
import { PlaybackBudget, PreviewFence, playbackAt, movingParts, directedCamera } from './preview'
import { Photographer } from './capture'
import { planShots, type ShotPlan } from './shots'
import { collisionLines } from '../physics/debug'

export class Viewport {
  sample: () => SceneDocument = () => this.store.getSnapshot()
  showColliders = false
  selectedColliders = false
  private wires?: T.LineSegments<T.BufferGeometry, T.LineBasicMaterial>
  private releaseWires() {
    if (!this.wires) return
    this.scene.remove(this.wires)
    this.wires.geometry.dispose()
    this.wires.material.dispose()
    this.wires = undefined
  }
  private collisions(d: SceneDocument, frame: ReturnType<typeof evaluate>) {
    if (!this.showColliders || !d.physics?.bodies.length) {
      this.releaseWires()
      return
    }
    try {
      const selected = this.selectedColliders ? new Set(d.selection) : undefined
      const scoped = selected
        ? {
            ...d,
            physics: { ...d.physics, bodies: d.physics.bodies.filter((b) => selected.has(b.targetId)) },
          }
        : d
      const positions = collisionLines(scoped, frame.transforms, (id) => this.model.parts.get(id)?.solid)
      if (!positions.length) {
        this.releaseWires()
        return
      }
      if (this.wires && this.wires.geometry.attributes.position.array.length !== positions.length)
        this.releaseWires()
      if (!this.wires) {
        const geo = new T.BufferGeometry().setAttribute(
          'position',
          new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage),
        )
        const mat = new T.LineBasicMaterial({
          color: '#ffca5c',
          toneMapped: false,
          transparent: true,
          opacity: 0.8,
          depthTest: false,
          depthWrite: false,
        })
        this.wires = new T.LineSegments(geo, mat)
        this.wires.frustumCulled = false
        this.wires.renderOrder = 10
        this.scene.add(this.wires)
      } else {
        const attr = this.wires.geometry.attributes.position
        attr.array.set(positions)
        attr.needsUpdate = true
      }
      this.wires.visible = true
    } catch (error) {
      this.releaseWires()
      this.showColliders = false
      this.onError(error)
    }
  }
  private readonly photographer: Photographer
  private readonly thumbnails: Photographer
  readonly edit: Editing
  onJoint?: (id: string, bone: string) => void
  onError: (e: unknown) => void = console.error
  readonly scene = new T.Scene()
  readonly renderer: T.WebGLRenderer
  readonly rig: Rig
  readonly lights: LightStage
  private resize: ResizeObserver
  private dirty = true
  private lastDoc?: SceneDocument
  private lastFrame?: ReturnType<typeof evaluate>
  private lastTime = -1
  private lastGeneration = -1
  private wasEditing = false
  private lastShading?: string
  private lastExplode?: number
  private last = performance.now()
  private budget = new PlaybackBudget()
  private fence?: PreviewFence
  private readonly measure = new URLSearchParams(location.search).get('measure') === '1'
  private previewLevel = 0
  private preference: 'full' | 'auto' | 'economy' =
    new URLSearchParams(location.search).get('preview') === 'full'
      ? 'full'
      : new URLSearchParams(location.search).get('preview') === 'economy'
        ? 'economy'
        : 'auto'
  get preview() {
    return this.preference
  }
  get previewScale() {
    return [100, 75, 50, 33][this.previewLevel]
  }
  setPreview(preview: typeof this.preference) {
    this.preference = preview
    this.budget = new PlaybackBudget()
    this.fence?.reset()
    this.invalidate()
  }
  private time: TimelineState = { playing: false, time: 0, speed: 1 }
  private listeners = new Set<() => void>()
  private unsubscribe: () => void
  private cameraPreview = true
  private width = 1
  private height = 1
  suspended = false
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly store: SceneStore,
    readonly model: Assembly,
  ) {
    const r = (this.renderer = new T.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    }))
    r.setPixelRatio(Math.min(2, window.devicePixelRatio))
    const gl = r.getContext()
    if ('fenceSync' in gl) this.fence = new PreviewFence(gl)
    r.toneMapping = T.ACESFilmicToneMapping
    r.toneMappingExposure = 1.02
    r.shadowMap.autoUpdate = false
    this.scene.add(model.root)
    this.lights = new LightStage(this.scene, r)
    this.rig = new Rig(canvas, this.invalidate, (c) => {
      this.cameraPreview = false
      store.setCamera(c)
    })
    this.photographer = new Photographer(model, () => this.rig.moving)
    this.thumbnails = new Photographer(model, () => this.rig.moving)
    this.edit = new Editing(this)
    this.unsubscribe = store.subscribe(this.invalidate)
    this.resize = new ResizeObserver(this.resizeToCanvas)
    this.resize.observe(canvas)
    this.resizeToCanvas()
    if (this.measure) document.addEventListener('kinetic-inventory', this.reportInventory)
    r.setAnimationLoop(this.tick)
  }
  private disposed = false
  private reportInventory = async () => {
    const { viewportInventory } = await import('../living/nature/inventory')
    if (!this.disposed)
      document.dispatchEvent(
        new CustomEvent('kinetic-counts', {
          detail: viewportInventory(this.model.root, this.rig.camera, this.model.cast, this.time.time),
        }),
      )
  }
  invalidate = () => {
    this.dirty = true
  }
  private resizeToCanvas = () => {
    this.width = Math.max(1, this.canvas.clientWidth)
    this.height = Math.max(1, this.canvas.clientHeight)
    this.renderer.setSize(this.width, this.height, false)
    this.invalidate()
  }
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  private emit() {
    for (const cb of this.listeners) cb()
  }
  timeline = () => this.time
  onTransport?: (change: Partial<TimelineState>) => void
  soundClock?: () => number | undefined
  control = (patch: Partial<TimelineState>) => {
    if (!Object.keys(patch).length) return
    this.store.touchView()
    const d = this.store.getSnapshot()
    // Pause and speed changes take effect at the sound the listener has
    // reached, even if the last painted frame was before a loop boundary.
    if (
      this.time.playing &&
      patch.time === undefined &&
      (patch.playing !== undefined || patch.speed !== undefined)
    ) {
      const current = this.soundClock?.()
      if (current !== undefined) this.time = { ...this.time, ...playbackAt(current, d.timeline) }
    }
    if (patch.playing && this.time.time >= d.timeline.duration && patch.time === undefined)
      patch = { ...patch, time: 0 }
    if (patch.playing || patch.time !== undefined) {
      if (!this.cameraPreview) this.lastFrame = undefined
      this.cameraPreview = true
    }
    this.time = { ...this.time, ...patch }
    this.time.time = T.MathUtils.clamp(this.time.time, 0, d.timeline.duration)
    if (this.time.playing && d.timeline.loop && d.timeline.loopRange) {
      const [inPoint, outPoint] = d.timeline.loopRange
      if (this.time.time < inPoint || this.time.time >= outPoint) this.time.time = inPoint
    }
    this.last = performance.now()
    this.invalidate()
    this.emit()
    this.onTransport?.(patch)
  }
  reset() {
    this.cameraPreview = true
    this.control({ time: 0, speed: 1, playing: false, explode: undefined })
    this.rig.write(this.store.getSnapshot().camera, this.width / this.height, true)
  }
  frame = (ids: string[] = [], preset?: keyof typeof presets) => {
    this.draw()
    this.cameraPreview = false
    const cam = this.rig.compose(this.model.bounds(ids), preset)
    this.rig.write(cam, this.width / this.height, true)
    this.store.setCamera(cam)
  }
  private tick = (now: number) => {
    const doc = this.store.getSnapshot()
    const dt = Math.max(0, now - this.last) / 1000
    this.last = now
    if (this.suspended) return
    if (this.time.playing) {
      const next = this.soundClock?.() ?? this.time.time + dt * this.time.speed
      this.time = { ...this.time, ...playbackAt(next, doc.timeline) }
      this.emit()
      const sample = this.sample()
      if (
        this.model.cast.size > 0 ||
        movingParts(sample, this.time.explode) ||
        (this.cameraPreview && directedCamera(sample))
      )
        this.dirty = true
    }
    if (this.dirty) {
      const active = this.time.playing && !document.hidden
      if (!active) this.fence?.reset()
      if (this.fence && !this.fence.ready(now)) return
      this.previewLevel =
        this.preference === 'full'
          ? 0
          : this.preference === 'economy' && active
            ? 2
            : this.budget.sample(this.fence?.elapsed(now, dt) ?? dt, this.time.playing, !document.hidden)
      const ratio = Math.min(2, window.devicePixelRatio) * [1, 0.75, 0.5, 1 / 3][this.previewLevel]
      this.renderer.transmissionResolutionScale = this.previewLevel >= 3 ? 0.5 : 1
      if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio)
      if (this.lights.preview(this.previewLevel)) this.renderer.shadowMap.needsUpdate = true
      this.draw()
      if (active && this.previewLevel > 0) this.fence?.mark(now)
      else this.fence?.reset()
    } else this.fence?.reset()
  }
  draw() {
    const doc = this.sample()
    if (doc.timeline.duration < this.time.time) this.control({ time: doc.timeline.duration })
    const timeChanged = this.lastTime !== this.time.time
    const changed =
      (timeChanged && movingParts(doc, this.time.explode)) ||
      this.lastDoc?.climate !== doc.climate ||
      this.lastGeneration !== this.model.generation ||
      this.lastDoc?.nodes !== doc.nodes ||
      this.lastDoc?.motions !== doc.motions ||
      this.lastDoc?.constraints !== doc.constraints ||
      this.lastDoc?.attachments !== doc.attachments ||
      this.lastDoc?.shots !== doc.shots ||
      this.lastDoc?.physics !== doc.physics ||
      this.lastExplode !== this.time.explode
    // Orbit gestures invalidate the lens, not the assembly or its shadow.
    const dirty = changed || this.wasEditing || this.edit.manipulating
    if (dirty || !this.lastFrame) this.lastFrame = evaluate(doc, this.time.time, this.time.explode)
    else if (this.cameraPreview && (timeChanged || this.lastDoc?.camera !== doc.camera))
      this.lastFrame.camera = cameraAt(doc, this.time.time)
    const frame = this.lastFrame
    if (dirty) this.model.pose(frame.transforms, this.edit.dragging)
    const updateCast =
      this.model.cast.size > 0 &&
      (dirty || timeChanged || this.lastDoc?.camera !== doc.camera || this.rig.interacting)
    if (updateCast)
      this.model.seekLiving(doc, this.time.time, (this.cameraPreview ? frame.camera : doc.camera).position)
    if (this.lastDoc?.climate !== doc.climate || this.lastDoc?.lighting !== doc.lighting)
      atmosphere(this.scene, doc.climate, doc.lighting.background)
    this.lastTime = this.time.time
    this.wasEditing = this.edit.manipulating
    this.lastGeneration = this.model.generation
    if (
      dirty ||
      updateCast ||
      this.lastDoc?.lighting !== doc.lighting ||
      this.lastShading !== this.edit.shading
    )
      this.renderer.shadowMap.needsUpdate = true
    this.lastShading = this.edit.shading
    this.collisions(doc, frame)
    if (
      this.lastDoc?.nodes !== doc.nodes ||
      this.lastDoc?.motions !== doc.motions ||
      this.lastDoc?.constraints !== doc.constraints ||
      this.lastDoc?.attachments !== doc.attachments ||
      this.lastDoc?.physics !== doc.physics ||
      this.lastDoc?.lighting !== doc.lighting ||
      this.lastExplode !== this.time.explode
    ) {
      this.lights.update(doc.lighting, this.model.stage(doc, this.time.explode))
      this.lastExplode = this.time.explode
    }
    if (cameraTracksChanged(this.lastDoc, doc)) this.cameraPreview = true
    this.rig.write(this.cameraPreview ? frame.camera : doc.camera, this.width / this.height)
    if (this.model.cast.size)
      this.lights.focus(
        this.rig.interacting ? this.rig.read() : this.cameraPreview ? frame.camera : doc.camera,
      )
    this.lights.outside(doc.climate, this.time.time)
    this.lastDoc = doc
    this.edit.render()
    this.dirty = false
    if (this.measure) {
      const { geometries, textures } = this.renderer.info.memory
      document.dispatchEvent(
        new CustomEvent('kinetic-frame', {
          detail: {
            time: this.time.time,
            playing: this.time.playing,
            revision: doc.revision,
            level: this.previewLevel,
            generation: this.model.generation,
            cast: this.model.cast.size,
            geometries,
            textures,
            width: this.canvas.width,
            height: this.canvas.height,
          },
        }),
      )
    }
  }
  viewState = () => {
    const d = this.sample()
    return {
      stage: (doc: SceneDocument, explode?: number) => {
        const box = this.model.stage(doc, explode)
        return box.isEmpty() ? undefined : { min: box.min.toArray(), max: box.max.toArray() }
      },
      aspect: this.width / this.height,
      following: this.cameraPreview && !this.rig.interacting && directedCamera(d),
      camera: this.rig.interacting ? this.rig.read() : d.camera,
    }
  }
  capture = (plan: ShotPlan, signal: AbortSignal) =>
    this.photographer.take(plan, this.sample(), signal, true, plan.explode ?? undefined)
  inspectPhoto = (plan: ShotPlan, d: SceneDocument, signal: AbortSignal, explode?: number) =>
    this.thumbnails.take(plan, d, signal, false, explode)
  still = async (
    width: number,
    signal: AbortSignal,
    options?: {
      height: number
      time: number
      explode?: number
      camera?: SceneDocument['camera']
      background?: string
      doc: SceneDocument
      quality?: 'draft' | 'standard' | 'high'
      thumbnail?: boolean
    },
  ) => {
    const original = options?.doc ?? this.sample()
    const d = options?.background
      ? {
          ...original,
          lighting: {
            ...original.lighting,
            background: options?.background ?? original.lighting.background,
          },
        }
      : original
    const timeline = options ?? this.time
    const plan = planShots(
      d,
      { inline: true, width, height: options?.height, time: options?.time, camera: options?.camera },
      this.viewState(),
      timeline,
      this.model.diagnostics,
      true,
    )
    const camera = options?.thumbnail ? this.thumbnails : this.photographer
    return (await camera.take(plan, d, signal, false, timeline.explode, options?.quality)).image
  }
  dispose() {
    this.disposed = true
    if (this.measure) document.removeEventListener('kinetic-inventory', this.reportInventory)
    this.photographer.dispose()
    this.thumbnails.dispose()
    this.renderer.setAnimationLoop(null)
    this.fence?.reset()
    this.resize.disconnect()
    this.unsubscribe()
    this.edit.dispose()
    this.releaseWires()
    this.rig.dispose()
    this.lights.dispose()
    this.renderer.dispose()
  }
}
