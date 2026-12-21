import type { Viewport } from '../render/viewport'
import { snapshot } from '../render/snapshot'
import { dimensions } from '../core/bounds'
import type { SceneDocument } from '../core/schema'
import { FilmStage, type Exposure, type Film, type FrameRequest, type FrameReply } from './stage'

/** Capture synchronously so navigation or later edits cannot change the gate,
 * meshes, shaders or lighting of an already accepted job. */
export function captureFilm(
  view: Viewport,
  doc: SceneDocument,
  width: number,
  height: number,
  {
    camera,
    background,
    quality,
    explode: requested,
  }: Pick<Film, 'camera' | 'background' | 'quality'> & {
    explode?: number | null
  },
): Film {
  const explode = requested === undefined ? view.timeline().explode : (requested ?? undefined)
  const stage = dimensions(view.model.stage(doc, explode))
  const model = snapshot(view.model)
  return {
    doc,
    model,
    stage,
    explode,
    width,
    height,
    camera,
    background,
    quality,
    toneMapping: view.renderer.toneMapping,
  }
}

/** At most one request outstanding. Offscreen render failures before the
 * first frame can fall back to an isolated local canvas. Never switch GL
 * contexts in the middle of a production. */
export function filmFrames(film: Film, signal: AbortSignal) {
  let worker: Worker | undefined,
    local: FilmStage | undefined,
    started = false
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      worker = new Worker(new URL('./film.worker.ts', import.meta.url), {
        type: 'module',
        name: 'Kinetic film',
      })
    } catch {
      /* Hosts blocking module workers use the same local stage. */
    }
  }
  function frame(w: Worker, request: FrameRequest) {
    return new Promise<FrameReply>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        w.onmessage = w.onerror = w.onmessageerror = null
      }
      const cancel = () => {
        done()
        reject(signal.reason)
      }
      const timer = setTimeout(() => {
        done()
        reject(Error('The movie renderer stopped responding. Retry with a smaller output gate.'))
      }, 120000)
      signal.addEventListener('abort', cancel, { once: true })
      w.onmessage = ({ data }: MessageEvent<FrameReply>) => {
        done()
        resolve(data)
      }
      const unavailable = () => {
        done()
        resolve({ error: 'The movie worker stopped. Try rendering again.', unavailable: true })
      }
      w.onerror = w.onmessageerror = unavailable
      try {
        w.postMessage(request)
      } catch {
        unavailable()
      }
    })
  }
  return {
    get offscreen() {
      return !!worker
    },
    async expose(exposure: Exposure) {
      signal.throwIfAborted()
      if (worker) {
        const reply = await frame(worker, started ? { exposure } : { film, exposure })
        if ('frame' in reply) {
          started = true
          return reply.frame
        }
        if (started || !reply.unavailable) throw Error(reply.error)
        worker.terminate()
        worker = undefined
      }
      local ??= new FilmStage(film)
      return local.expose(exposure)
    },
    dispose() {
      worker?.terminate()
      local?.dispose()
    },
  }
}
