import * as T from 'three'
import { evaluate, type SceneStore, type SceneDocument } from '../core'
import type { TimelineState } from '../agent'
import { Rig, type presets } from './rig'
import type { Assembly } from './assembly'
import { LightStage } from './lights'
import { Editing } from './editing'
import { PlaybackBudget, playbackAt, stillDimensions } from './preview'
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
  readonly edit: Editing
  onError: (e: unknown) => void = console.error
  readonly scene = new T.Scene()
  readonly renderer: T.WebGLRenderer
  readonly rig: Rig
  readonly lights: LightStage
  private resize: ResizeObserver
  private dirty = true
  private lastDoc?: SceneDocument
  private lastExplode?: number
  private last = performance.now()
  private budget = new PlaybackBudget()
  private previewLevel = 0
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
    r.toneMapping = T.ACESFilmicToneMapping
    r.toneMappingExposure = 1.02
    this.scene.add(model.root)
    this.lights = new LightStage(this.scene, r)
    this.rig = new Rig(canvas, this.invalidate, (c) => {
      this.cameraPreview = false
      store.setCamera(c)
    })
    this.edit = new Editing(this)
    this.unsubscribe = store.subscribe(this.invalidate)
    this.resize = new ResizeObserver(this.resizeToCanvas)
    this.resize.observe(canvas)
    this.resizeToCanvas()
    r.setAnimationLoop(this.tick)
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
    if (patch.playing || patch.time !== undefined) this.cameraPreview = true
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
      this.dirty = true
    }
    if (this.dirty) {
      this.previewLevel = this.budget.sample(dt, this.time.playing, !document.hidden)
      const ratio = Math.min(2, window.devicePixelRatio) * [1, 0.75, 0.5][this.previewLevel]
      if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio)
      this.lights.preview(this.previewLevel)
      this.draw()
    }
  }
  draw() {
    const doc = this.sample()
    if (doc.timeline.duration < this.time.time) this.control({ time: doc.timeline.duration })
    const frame = evaluate(doc, this.time.time, this.time.explode)
    this.model.pose(frame.transforms, this.edit.dragging)
    this.collisions(doc, frame)
    if (
      this.lastDoc?.nodes !== doc.nodes ||
      this.lastDoc?.lighting !== doc.lighting ||
      this.lastExplode !== this.time.explode
    ) {
      this.lights.update(doc.lighting, this.model.bounds())
      this.lastExplode = this.time.explode
    }
    if (this.lastDoc?.motions !== doc.motions) {
      const tracks = (d?: SceneDocument) => JSON.stringify(d?.motions.filter((m) => m.targetId === '$camera'))
      if (tracks(this.lastDoc) !== tracks(doc)) this.cameraPreview = true
    }
    this.rig.write(this.cameraPreview ? frame.camera : doc.camera, this.width / this.height)
    this.lastDoc = doc
    this.edit.render()
    this.dirty = false
  }
  capture = async (requested: number, signal: AbortSignal, time?: number) => {
    signal.throwIfAborted()
    this.draw()
    const r = this.renderer
    const dpr = r.getPixelRatio()
    const { width, height } = stillDimensions(requested, this.width / this.height)
    const wasClean = this.edit.clean
    try {
      this.lights.preview(0)
      r.setPixelRatio(1)
      r.setSize(width, height, false)
      this.edit.clean = true
      if (this.wires) this.wires.visible = false
      if (time !== undefined) {
        const sampled = evaluate(this.sample(), time, this.time.explode)
        this.model.pose(sampled.transforms)
        this.rig.write(sampled.camera, this.width / this.height, true)
      }
      this.edit.render()
      return this.canvas.toDataURL('image/png')
    } finally {
      this.edit.clean = wasClean
      this.lights.preview(this.previewLevel)
      r.setPixelRatio(dpr)
      this.resizeToCanvas()
      this.draw()
    }
  }
  dispose() {
    this.renderer.setAnimationLoop(null)
    this.resize.disconnect()
    this.unsubscribe()
    this.edit.dispose()
    this.releaseWires()
    this.rig.dispose()
    this.lights.dispose()
    this.renderer.dispose()
  }
}
