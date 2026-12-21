import type { SceneDocument } from '../core/schema'
import type { Assembly } from '../render/assembly'
import { snapshot } from '../render/snapshot'
import { settings } from './plan'
import type { GameOptions, ExportContext } from './schema'
import type { Request, GameResult } from './run'

export { gamePreflight, type GamePreflight } from './plan'
export { gameOptionsSchema, type GameOptions, type ExportContext, type GameProfile } from './schema'
export type { GameResult, GameReport, LevelReport } from './run'

function workerRun(request: Request, context: ExportContext) {
  return new Promise<GameResult>((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic GLB',
    })
    const { signal } = context
    const budget = request.options.profile === 'bundle' ? 300_000 : 180_000
    const timer = setTimeout(
      () =>
        fail(
          new Error(
            'Export exceeded ' + budget / 1000 + ' seconds. Try one detail level or a shorter animation.',
          ),
        ),
      budget,
    )
    function stop() {
      clearTimeout(timer)
      worker.terminate()
      signal.removeEventListener('abort', abort)
    }
    function fail(error: unknown) {
      stop()
      reject(error)
    }
    function abort() {
      fail(signal.reason ?? new DOMException('Export cancelled', 'AbortError'))
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) {
      abort()
      return
    }
    worker.onmessage = ({ data }) => {
      if (data.value) {
        stop()
        resolve(data.value)
      } else if (typeof data.error === 'string') fail(new Error(data.error))
      else context.progress?.(data.progress, data.stage)
    }
    worker.onerror = (e) => {
      e.preventDefault()
      fail(new Error(e.message || 'The GLB worker stopped. Reduce detail and try again.'))
    }
    worker.onmessageerror = () =>
      fail(new Error('Could not read the export result. Reduce its size and try again.'))
    // No transfer list. Studio continues to own and render all buffers.
    try {
      worker.postMessage(request)
    } catch (e) {
      fail(e)
    }
  })
}

export async function exportGame(
  doc: SceneDocument,
  model: Assembly,
  input: GameOptions,
  context: ExportContext,
  legacy = false,
): Promise<GameResult> {
  const started = performance.now()
  const { time, explode, signal, progress } = context
  signal.throwIfAborted()
  const options = settings(doc, input)
  const source = options.profile === 'clip' ? undefined : snapshot(model)
  const request: Request = { doc, options, source, time, explode, legacy }
  progress?.(0.02, 'Captured revision ' + doc.revision)
  signal.throwIfAborted()
  const result =
    typeof Worker === 'undefined' || (source?.textures.length && typeof OffscreenCanvas === 'undefined')
      ? await (await import('./run')).runExport(request, signal, progress)
      : await workerRun(request, context)
  signal.throwIfAborted()
  result.report.elapsedMs = performance.now() - started
  return result
}
