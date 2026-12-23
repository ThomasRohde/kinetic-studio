import type { Studio } from '../studio'
import type { SceneDocument } from '../core'
import { SceneError } from '../core/errors'
import { Renderer, requestFor } from './client'
import type { Request, Summary, RenderOptions } from './protocol'
import type { AudioAsset } from '../core/schema'
import type { AudioResult } from './mix'
import { baseRate, hasSound, soundDuration } from './schema'
import { audioPlan } from './workload'
import type { Block } from './resample'
import type { TimelineState } from '../agent'

// Soften only the two edges of a user-cut loop. Keep the offline samples
// intact and preserve the section length on the AudioContext clock.
export function softenLoop(data: Float32Array, rate: number, start: number, end: number) {
  const lo = Math.floor(start * rate),
    hi = Math.min(data.length - 1, Math.ceil(end * rate))
  const fade = Math.min(Math.round(rate * 0.003), Math.floor((hi - lo) / 4))
  for (let i = 0; i < fade; i++) {
    const weight = 0.5 - 0.5 * Math.cos((Math.PI * Math.max(0, i - 1)) / fade)
    data[lo + i] *= weight
    data[hi - i] *= weight
  }
}
function buffer(
  ctx: AudioContext,
  pcm: Pick<AudioResult, 'left' | 'right' | 'rate'>,
  loop?: [number, number],
) {
  const result = ctx.createBuffer(2, pcm.left.length, pcm.rate)
  result.getChannelData(0).set(pcm.left)
  result.getChannelData(1).set(pcm.right)
  if (loop) for (let i = 0; i < 2; i++) softenLoop(result.getChannelData(i), pcm.rate, ...loop)
  return result
}
function hush(node?: { source: AudioBufferSourceNode; gain: GainNode }) {
  if (!node) return
  const now = node.source.context.currentTime
  node.gain.gain.cancelScheduledValues(now)
  node.gain.gain.setTargetAtTime(0, now, 0.0024)
  node.source.stop(now + 0.016)
}
export function localTime(t: number, start: number, end: number) {
  return t < start ? start : t < end ? t : start + ((t - start) % (end - start))
}
const cancelled = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** Sound permission belongs to this editor session only. Rendering a file or
 * inspecting contacts never constructs a speaker context. Each compute job
 * has one owner. Only a completed, current take may replace the live bed. */
export class SoundDesk {
  summary?: Summary
  selectedEvent?: number
  clipId?: string
  picking = false
  clipboard?: import('./schema').SoundPatch
  busy = false
  error = ''
  enabled = false
  shareClips = false
  ms = 0
  meter: [number, number] = [0, 0]
  meterMode: 'off' | 'analyser' | 'worklet' = 'off'
  pcm?: AudioResult
  private context?: AudioContext
  private bus?: GainNode
  private monitor?: AudioWorkletNode
  private fallback?: number
  private listeners = new Set<() => void>()
  private job?: AbortController
  private renderJob?: AbortController
  private auditionJob?: AbortController
  private debounce?: ReturnType<typeof setTimeout>
  private worker = new Renderer()
  private prior?: SceneDocument
  private priorExplode?: number
  private liveBuffer?: AudioBuffer
  private loopKey = ''
  private remixQueued = false
  private analysis?: {
    doc: SceneDocument
    controller: AbortController
    result: Promise<Summary>
    readers: number
  }
  private current?: {
    source: AudioBufferSourceNode
    gain: GainNode
    time: number
    offset: number
    speed: number
    frameClock?: number
  }
  private single?: { source: AudioBufferSourceNode; gain: GainNode }
  private ignoreCameraTrack = false
  private generation = 0
  constructor(private studio: Studio) {}
  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => {
      this.listeners.delete(f)
    }
  }
  readMeter = () => this.meter
  private meterTick = (pair: [number, number]) => {
    if (!this.enabled || this.studio.doc.sound?.mix?.mute) pair = [0, 0]
    if (pair[0] === 0 && pair[1] === 0 && this.meter[0] === 0 && this.meter[1] === 0) return
    this.meter = pair
    for (const f of this.listeners) f()
  }
  get contextState() {
    return this.context?.state ?? 'locked'
  }
  get audible() {
    return !!(this.enabled && this.contextState === 'running' && !this.studio.doc.sound?.mix?.mute)
  }
  get playing() {
    return !!this.current
  }
  get resources() {
    return {
      workers: Renderer.live,
      bufferBytes: (this.pcm?.left.byteLength ?? 0) * 2,
      monitor: this.meterMode,
    }
  }
  private async setup(ctx: AudioContext, bus: GainNode) {
    try {
      if (!ctx.audioWorklet) throw Error('Use analyser.')
      await ctx.audioWorklet.addModule(new URL('./meter.js', import.meta.url))
      if (ctx !== this.context) return
      const node = (this.monitor = new AudioWorkletNode(ctx, 'kinetic-stereo', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      }))
      node.port.onmessage = (e) => this.meterTick(e.data)
      bus.connect(node).connect(ctx.destination)
      this.meterMode = 'worklet'
    } catch {
      if (ctx !== this.context) return
      bus.connect(ctx.destination)
      const split = ctx.createChannelSplitter(2)
      bus.connect(split)
      const both = [ctx.createAnalyser(), ctx.createAnalyser()]
      both.forEach((v, i) => {
        v.fftSize = 2048
        split.connect(v, i)
      })
      const samples = new Float32Array(2048)
      this.fallback = window.setInterval(() => {
        if (ctx.state !== 'running') return
        const peak = (node: AnalyserNode) => {
          node.getFloatTimeDomainData(samples)
          let m = 0
          for (const x of samples) m = Math.max(m, Math.abs(x))
          return m
        }
        this.meterTick([peak(both[0]), peak(both[1])])
      }, 50)
      this.meterMode = 'analyser'
    }
  }
  // This is invoked exclusively from an editor button, never from a site tool.
  enable = async () => {
    if (this.enabled && this.context?.state === 'running') return
    if (typeof AudioContext === 'undefined')
      throw Error('Web Audio is unavailable. Try exporting WAV in a current desktop browser.')
    if (navigator.userActivation && !navigator.userActivation.isActive)
      throw Error('Click Enable sound in the editor first.')
    const context = (this.context ??= new AudioContext({ latencyHint: 'interactive' }))
    const start = context.resume()
    if (!this.bus) {
      const bus = (this.bus = context.createGain())
      bus.gain.value = 0.78
      await this.setup(context, bus)
    }
    await start
    if (context !== this.context) return
    if (context.state !== 'running') throw Error('Sound needs a click in this tab. Try Enable sound again.')
    this.enabled = true
    this.refresh(true)
    this.studio.notify()
  }
  disable = (keepEvents = true) => {
    const needEvents = keepEvents && !!this.prior && hasSound(this.prior) && !this.summary
    this.generation++
    this.remixQueued = false
    clearTimeout(this.debounce)
    this.enabled = false
    this.clear()
    this.job?.abort()
    this.auditionJob?.abort()
    this.worker.dispose()
    this.pcm = this.liveBuffer = undefined
    this.bus?.disconnect()
    this.monitor?.port.postMessage('stop')
    this.monitor?.port.close()
    this.monitor?.disconnect()
    this.bus = this.monitor = undefined
    if (this.fallback !== undefined) clearInterval(this.fallback)
    this.fallback = undefined
    void this.context?.close().catch(() => {})
    this.context = undefined
    this.meterMode = 'off'
    this.meterTick([0, 0])
    this.busy = false
    if (needEvents) this.refresh(true)
    this.studio.notify()
  }
  private clear() {
    hush(this.current)
    hush(this.single)
    this.current = this.single = undefined
  }
  private connect(b: AudioBuffer) {
    const ctx = this.context!
    const source = ctx.createBufferSource(),
      gain = ctx.createGain()
    source.buffer = b
    source.connect(gain)
    gain.connect(this.bus!)
    gain.gain.value = 0
    gain.gain.setTargetAtTime(1, ctx.currentTime, 0.0026)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      if (this.current?.source === source) {
        this.current = undefined
        this.studio.notify()
      }
      if (this.single?.source === source) this.single = undefined
    }
    return { source, gain }
  }
  clock = () => {
    const ctx = this.context,
      a = this.current
    if (!ctx || ctx.state !== 'running') return
    // A slow first mix must not consume the opening beats of Play or Run.
    if (!a) {
      if (this.audible && this.busy && !this.liveBuffer && this.studio.view.timeline().playing)
        return this.studio.view.timeline().time
      return
    }
    // Keep the source clock monotonic. The viewport and replacement
    // sources map it back into the playback section exactly once.
    return a.offset + Math.max(0, ctx.currentTime - a.time) * a.speed
  }
  // Capture the clock that actually drove this frame. A later host read can
  // arrive well into the next video frame, especially on software WebGL.
  sampleFrame = () => {
    const time = this.clock()
    if (this.current) this.current.frameClock = time
    return time
  }
  get frameClock() {
    return this.current?.frameClock
  }
  private prepareBuffer() {
    if (!this.pcm || !this.context) return
    const { loop, loopRange } = this.studio.doc.timeline
    const range = loop && loopRange ? loopRange : undefined
    const key = range?.join('/') ?? ''
    if (!this.liveBuffer || this.loopKey !== key) {
      this.liveBuffer = buffer(this.context, this.pcm, range)
      this.loopKey = key
    }
  }
  private spin(resume?: number) {
    const { playing, time, speed } = this.studio.view.timeline()
    hush(this.current)
    this.current = undefined
    if (!playing || !this.audible || !this.context) return
    this.prepareBuffer()
    if (!this.liveBuffer) return
    const { loop, loopRange, duration } = this.studio.doc.timeline
    const [start, end] = loopRange ?? [0, duration]
    if (this.liveBuffer.duration + 1 / baseRate < duration) return
    const offset = loop ? localTime(resume ?? time, start, end) : (resume ?? time)
    if (offset >= duration) return
    const track = this.connect(this.liveBuffer),
      at = this.context.currentTime
    track.source.playbackRate.value = speed
    track.source.loop = loop
    if (loop) {
      track.source.loopStart = start
      track.source.loopEnd = end
    }
    track.source.start(at, offset)
    this.current = { ...track, time: at, offset, speed }
  }
  transport = (change: Partial<TimelineState>) => {
    const wasPlaying = this.playing
    const posing = this.ignoreCameraTrack && (change.playing || change.time !== undefined)
    if (posing) this.ignoreCameraTrack = false
    this.refresh(false, posing)
    if ('time' in change || 'playing' in change || 'speed' in change) this.spin()
    if (wasPlaying !== this.playing) this.studio.notify()
  }
  private changed(doc: SceneDocument, old?: SceneDocument) {
    return (
      !old ||
      old.id !== doc.id ||
      old.nodes !== doc.nodes ||
      old.motions !== doc.motions ||
      old.attachments !== doc.attachments ||
      old.constraints !== doc.constraints ||
      old.shots !== doc.shots ||
      old.physics?.bake !== doc.physics?.bake ||
      old.physics?.enabled !== doc.physics?.enabled ||
      old.sound !== doc.sound ||
      old.assets !== doc.assets ||
      old.timeline.duration !== doc.timeline.duration ||
      this.priorExplode !== this.studio.view.timeline().explode
    )
  }
  refresh = (force = false, listener = false) => {
    const scene = this.studio.simulation.scene(),
      old = this.prior
    if (old?.id !== scene.id) {
      this.reset()
      this.prior = undefined
    }
    const changed = this.changed(scene, this.prior),
      camera = old?.camera !== scene.camera || listener
    this.prior = scene
    if (old?.assets !== scene.assets) this.shareClips = false
    this.priorExplode = this.studio.view.timeline().explode
    if (!hasSound(scene)) {
      if (old && hasSound(old)) this.stopScore()
      return
    }
    if (!changed && !force && (!camera || !this.enabled)) {
      if (old?.timeline !== scene.timeline) this.spin()
      return
    }
    const previousMix = old?.sound?.mix
    if (changed) {
      this.selectedEvent = undefined
      this.summary = undefined
      this.pcm = undefined
    }
    if (!listener && camera && old?.id === scene.id && old.revision === scene.revision)
      this.ignoreCameraTrack = true
    if (
      old?.motions !== scene.motions ||
      old?.shots !== scene.shots ||
      old?.constraints !== scene.constraints
    )
      this.ignoreCameraTrack = false
    // Orbiting the camera should never cancel an expensive dry render.
    // Coalesce intermediate views and reuse its stems for the last pose.
    if (!force && !changed && camera && this.busy) {
      this.remixQueued = true
      return
    }
    this.remixQueued = false
    if (
      scene.sound?.mix?.mute ||
      (old?.sound !== scene.sound &&
        old?.sound?.sources.some((s) => {
          const fresh = scene.sound?.sources.find((v) => v.targetId === s.targetId)
          return !fresh || s.mute !== fresh.mute || s.solo !== fresh.solo
        }))
    ) {
      this.clear()
      this.liveBuffer = undefined
    }
    if (
      changed &&
      (old?.physics?.bake !== scene.physics?.bake ||
        old?.timeline.duration !== scene.timeline.duration ||
        old?.attachments !== scene.attachments ||
        old?.constraints !== scene.constraints ||
        old?.shots !== scene.shots ||
        old?.motions !== scene.motions)
    ) {
      this.clear()
      this.liveBuffer = undefined
    }
    if (previousMix?.mute && !scene.sound?.mix?.mute) this.clear()
    if (changed) {
      this.auditionJob?.abort()
      hush(this.single)
      this.single = undefined
    }
    this.job?.abort()
    clearTimeout(this.debounce)
    const id = ++this.generation
    const remix = !!(!changed && camera && !force && this.pcm && !this.busy)
    this.busy = true
    this.error = ''
    this.debounce = setTimeout(() => void this.compute(scene, id, remix), camera && !changed ? 80 : 30)
  }
  private async compute(doc: SceneDocument, id: number, remix: boolean) {
    const controller = (this.job = new AbortController()),
      signal = controller.signal
    try {
      const tracked =
        doc.shots?.length ||
        doc.motions.some((m) => m.targetId === '$camera' && m.enabled) ||
        doc.constraints?.some((c) => c.enabled && c.targetId === '$camera')
      const view = !tracked || this.ignoreCameraTrack ? doc.camera : undefined
      const res = await this.worker.call(
        remix
          ? { mode: 'remix', view }
          : await requestFor(this.studio, doc, { rate: baseRate, signal }, !this.enabled, true, view)(),
        signal,
      )
      if (id !== this.generation || signal.aborted) return
      if (res.info) this.summary = res.info
      this.ms = res.ms
      if (this.enabled && res.pcm && this.context) {
        const resume = this.current ? this.clock() : undefined
        this.pcm = res.pcm
        this.liveBuffer = undefined
        this.prepareBuffer()
        this.spin(resume)
      } else this.worker.dispose()
    } catch (e) {
      if (signal.aborted || cancelled(e)) return
      this.error = e instanceof Error ? e.message : String(e)
      this.clear()
      this.pcm = this.summary = this.liveBuffer = undefined
    } finally {
      if (id === this.generation) {
        this.busy = false
        this.job = undefined
        if (this.remixQueued && this.enabled && this.pcm) this.refresh(false, true)
        this.studio.notify()
      }
    }
  }
  private stopScore() {
    this.generation++
    this.remixQueued = false
    this.analysis?.controller.abort()
    this.analysis = undefined
    this.job?.abort()
    this.auditionJob?.abort()
    this.worker.dispose()
    clearTimeout(this.debounce)
    this.clear()
    this.pcm = this.liveBuffer = this.summary = this.selectedEvent = undefined
    this.busy = false
    this.error = ''
    this.ms = 0
  }
  reset() {
    this.stopScore()
    this.shareClips = false
    this.renderJob?.abort()
    this.ignoreCameraTrack = false
    this.clipId = undefined
    this.clipboard = undefined
    this.picking = false
    if (this.enabled || this.context) this.disable(false)
  }
  dispose = () => this.reset()
  private async inspect(doc: SceneDocument, signal: AbortSignal) {
    const r = new Renderer()
    try {
      return (await r.call(await requestFor(this.studio, doc, { signal, rate: baseRate }, true)(), signal))
        .info!
    } finally {
      r.dispose()
    }
  }
  async analyze(doc: SceneDocument, signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.summary && doc === this.prior) return this.summary
    if (this.analysis?.doc !== doc) {
      this.analysis?.controller.abort()
      const controller = new AbortController()
      this.analysis = { doc, controller, result: this.inspect(doc, controller.signal), readers: 0 }
    }
    const read = this.analysis
    read.readers++
    // One cancelled tool call does not kill a parallel reader of this take.
    return new Promise<Summary>((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      read.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    }).finally(() => {
      if (--read.readers === 0 && this.analysis === read) {
        this.analysis = undefined
        read.controller.abort()
      }
    })
  }
  async render(doc: SceneDocument, o: RenderOptions) {
    if (this.renderJob)
      throw new SceneError('conflict', 'A sound export is running. Finish or cancel it first.')
    const task = (this.renderJob = new AbortController())
    const signal = AbortSignal.any([o.signal, task.signal])
    const worker = new Renderer()
    try {
      const request = await requestFor(this.studio, doc, { ...o, signal })()
      const r = await worker.call(request, signal, o.progress)
      signal.throwIfAborted()
      if (r.info?.dropped || r.pcm?.limited)
        throw Error(
          'The soundtrack exceeded its event or voice budget. Reduce overlapping sounds before exporting.',
        )
      if (doc.physics?.enabled && doc.physics.bake?.acoustic?.overflow)
        throw Error(
          'The recording is missing pressure samples. Shorten it and bake again before exporting sound.',
        )
      o.progress?.(1)
      return r.pcm!
    } finally {
      worker.dispose()
      this.renderJob = undefined
    }
  }
  /** One demand-driven worker. A slow encoder cannot queue an entire film
   * of PCM on the UI thread. All outputs check the same absolute sample clock. */
  async *stream(doc: SceneDocument, o: RenderOptions): AsyncGenerator<Block, void> {
    if (this.renderJob)
      throw new SceneError('conflict', 'A sound export is running. Finish or cancel it first.')
    const plan = audioPlan(doc, o)
    if (plan.blockers.length) throw Error(plan.blockers[0])
    const task = (this.renderJob = new AbortController())
    const signal = AbortSignal.any([o.signal, task.signal])
    const worker = new Renderer()
    let frames = 0
    try {
      const request = await requestFor(this.studio, doc, { ...o, signal }, false, false, o.view, 'stream')()
      while (true) {
        const { block } = await worker.call(frames ? { mode: 'next' } : request, signal, o.progress)
        signal.throwIfAborted()
        if (!block) break
        if (
          !block.left.length ||
          block.offset !== frames ||
          block.rate !== plan.rate ||
          block.left.length !== block.right.length ||
          frames + block.left.length > plan.frames
        )
          throw Error('A sound block arrived outside the requested sample range. Render again.')
        frames += block.left.length
        yield block
      }
      if (frames !== plan.frames) throw Error('The rendered stereo mix ended early. Render again.')
      o.progress?.(1)
    } finally {
      worker.dispose()
      this.renderJob = undefined
    }
  }
  async wav(doc: SceneDocument, o: RenderOptions & { bits: 16 | 24 }) {
    const { waveBlocks } = await import('../render/audio')
    return waveBlocks(this.stream(doc, o), o.rate, o.bits, o.signal)
  }
  async measure(doc: SceneDocument, o: RenderOptions) {
    if (this.renderJob)
      throw new SceneError('conflict', 'A sound export is running. Finish or cancel it first.')
    const plan = audioPlan(doc, o)
    if (plan.blockers.length) throw Error(plan.blockers[0])
    const task = (this.renderJob = new AbortController())
    const signal = AbortSignal.any([o.signal, task.signal])
    const worker = new Renderer()
    try {
      const request = await requestFor(this.studio, doc, { ...o, signal }, false, false, o.view, 'measure')()
      const { measured } = await worker.call(request, signal, o.progress)
      signal.throwIfAborted()
      if (!measured || measured.samples !== plan.frames)
        throw Error('Could not measure the full stereo output. Render again.')
      o.progress?.(1)
      return measured
    } finally {
      worker.dispose()
      this.renderJob = undefined
    }
  }
  /** The time of every hit, without any synthesis. */
  async cues(doc: SceneDocument, o: RenderOptions) {
    const worker = new Renderer()
    try {
      const request = await requestFor(this.studio, doc, o, false, false, o.view, 'cues')()
      const { cues } = await worker.call(request, o.signal, o.progress)
      o.signal.throwIfAborted()
      if (!cues) throw Error('Could not list the sound events. Try again.')
      return cues
    } finally {
      worker.dispose()
    }
  }
  /** Measure what a listener would notice, for the mix or for a recording. */
  async check(doc: SceneDocument, o: RenderOptions & { picture?: boolean; asset?: AudioAsset }) {
    if (this.renderJob)
      throw new SceneError('conflict', 'A sound export is running. Finish or cancel it first.')
    const task = (this.renderJob = new AbortController())
    const signal = AbortSignal.any([o.signal, task.signal])
    const worker = new Renderer()
    try {
      const picture = !!o.picture
      const request: Request = o.asset
        ? {
            mode: 'recording',
            ...(await this.studio.assets.stereo(o.asset, signal)),
            rate: baseRate,
            picture,
          }
        : await requestFor(this.studio, doc, { ...o, signal }, false, false, o.view, 'check')()
      if (request.mode === 'check') request.picture = picture
      const { review } = await worker.call(request, signal, o.progress)
      signal.throwIfAborted()
      if (!review) throw Error('Could not check this sound. Try again.')
      return review
    } finally {
      worker.dispose()
      this.renderJob = undefined
    }
  }
  async audition(targetId: string, patch?: import('./schema').AcousticSource, frictionIndex?: number) {
    if (!this.audible) throw Error('Enable sound and unmute the mix first.')
    const scene = this.studio.simulation.scene()
    const source = patch ??
      scene.sound?.sources.find((s) => s.targetId === targetId) ?? { targetId, preset: 'brass' as const }
    if (source.mute) throw Error('Unmute this part to audition it.')
    const doc: SceneDocument = { ...scene, sound: { ...scene.sound, version: 1, sources: [source] } }
    this.auditionJob?.abort()
    const task = (this.auditionJob = new AbortController())
    const worker = new Renderer()
    try {
      const request = await requestFor(this.studio, doc, {
        signal: task.signal,
        rate: baseRate,
        duration: Math.min(soundDuration, source.clip ? 6 : 3),
        audition: targetId,
        frictionIndex,
      })()
      const { pcm } = await worker.call(request, task.signal)
      if (pcm && this.audible && !task.signal.aborted) this.preview(pcm)
    } catch (e) {
      if (!task.signal.aborted) throw e
    } finally {
      worker.dispose()
      if (task === this.auditionJob) this.auditionJob = undefined
    }
  }
  async hearClip(asset: import('../core/schema').AudioAsset) {
    if (!this.audible) throw Error('Enable sound and unmute the mix first.')
    this.auditionJob?.abort()
    const task = (this.auditionJob = new AbortController())
    try {
      const samples = await this.studio.assets.samples(asset, task.signal)
      if (task.signal.aborted || !this.audible) return
      const part = samples.slice(0, baseRate * 6)
      const gain = Math.min(1, 10 ** ((this.studio.doc.sound?.mix?.gain ?? -1.5) / 20)) * 0.68
      for (let i = 0; i < part.length; i++) part[i] *= gain * Math.min(1, i / 96, (part.length - 1 - i) / 480)
      this.preview({ left: part, right: part, rate: baseRate })
    } finally {
      if (task === this.auditionJob) this.auditionJob = undefined
    }
  }
  preview(pcm: Pick<AudioResult, 'left' | 'right' | 'rate'>) {
    if (!this.audible) throw Error('Click Enable sound in the studio to authorize listening.')
    hush(this.single)
    const next = (this.single = this.connect(buffer(this.context!, pcm)))
    next.source.start()
  }
}
