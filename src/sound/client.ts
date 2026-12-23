import { isAudio, type Camera, type SceneDocument } from '../core/schema'
import type { Studio } from '../studio'
import type { RenderOptions, Request, Reply, Response } from './protocol'
import { productionDuration, soundDuration } from './schema'
import type { Bank } from './mix'
import type { Recordings } from './tracks'
import type { Measures } from './materials'

export function requestFor(
  studio: Studio,
  doc: SceneDocument,
  o: RenderOptions,
  eventsOnly = false,
  cache = false,
  view?: Camera,
  production?: 'stream' | 'measure' | 'check' | 'cues',
) {
  const start = o.start ?? 0,
    duration = o.duration ?? doc.timeline.duration - start
  if (
    !Number.isFinite(start + duration) ||
    start < 0 ||
    duration < 0.001 ||
    start + duration > productionDuration + 0.00001 ||
    (!o.audition && start + duration > doc.timeline.duration + 0.00001)
  )
    throw Error('Choose a sound range inside the first ' + productionDuration + ' seconds of the timeline.')
  if (!production && !eventsOnly && duration > soundDuration + 1e-5)
    throw Error(
      'Live and analysis buffers support ' +
        soundDuration +
        ' seconds. Choose a section or export a longer WAV or movie.',
    )
  const measures: Measures = Object.create(null)
  const clips: Bank = new Map(),
    recordings: Recordings = new Map()
  const uses = new Set<string>()
  for (const s of doc.sound?.sources ?? []) {
    const d = studio.model.diagnostics(s.targetId)
    if (d) measures[s.targetId] = { size: d.size, volume: d.volume }
    if (s.clip) uses.add(s.clip.assetId)
  }
  const music = new Set(
    o.audition ? [] : (doc.sound?.tracks ?? []).filter((t) => !t.mute).map((t) => t.assetId),
  )
  const request: Request = {
    mode: production ?? (eventsOnly ? 'events' : 'render'),
    doc,
    measures,
    clips,
    recordings,
    stem: o.stem,
    start,
    duration,
    rate: o.rate,
    until: start + duration,
    cache,
    audition: o.audition,
    frictionIndex: o.frictionIndex,
    view: view ?? o.view,
    explode: o.explode === undefined ? studio.view.timeline().explode : (o.explode ?? undefined),
  }
  return async () => {
    if (!eventsOnly && production !== 'cues')
      for (const a of doc.assets ?? []) {
        if (!isAudio(a)) continue
        if (uses.has(a.id)) clips.set(a.id, await studio.assets.samples(a, o.signal))
        if (music.has(a.id)) recordings.set(a.id, await studio.assets.stereo(a, o.signal))
      }
    o.signal.throwIfAborted()
    return request
  }
}
export class Renderer {
  private worker?: Worker
  private pending?: () => void
  private static count = 0
  static get live() {
    return this.count
  }
  dispose() {
    this.pending?.()
    if (this.worker) {
      this.worker.terminate()
      this.worker = undefined
      Renderer.count--
    }
  }
  call(q: Request, signal: AbortSignal, progress?: (f: number) => void): Promise<Response> {
    signal.throwIfAborted()
    if (this.pending) throw Error('A sound render is already using this worker.')
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
        type: 'module',
        name: 'Kinetic sound',
      })
      Renderer.count++
    }
    const w = this.worker
    return new Promise((resolve, reject) => {
      const done = () => {
        w.onmessage = w.onerror = w.onmessageerror = null
        clearTimeout(timer)
        this.pending = undefined
        signal.removeEventListener('abort', cancel)
      }
      const fail = (reason: unknown) => {
        done()
        reject(reason)
        this.dispose()
      }
      // Extend the watchdog only on actual worker progress. Pull-based
      // production has no timer while waiting for a movie encoder.
      const stalled = () => fail(Error('Audio stopped responding for 60 seconds. Retry a shorter range.'))
      let timer = setTimeout(stalled, 60000)
      const cancel = (this.pending = () =>
        fail(signal.reason ?? new DOMException('Stopped sound rendering.', 'AbortError')))
      signal.addEventListener('abort', cancel, { once: true })
      w.onerror = w.onmessageerror = () =>
        fail(Error('Could not load the audio worker. Reload the studio to retry.'))
      w.onmessage = ({ data: r }: MessageEvent<Reply>) => {
        if ('progress' in r) {
          clearTimeout(timer)
          timer = setTimeout(stalled, 60000)
          progress?.(r.progress)
          return
        }
        if ('error' in r) {
          fail(Error(r.error))
          return
        }
        done()
        resolve(r)
      }
      try {
        w.postMessage(q)
      } catch (e) {
        fail(e)
      }
    })
  }
}
