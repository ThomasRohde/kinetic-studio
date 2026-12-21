import type { SceneDocument } from '../core/schema'
import { SceneError } from '../core/errors'
import type { Assembly } from '../render/assembly'
import { prepare } from './client'
import { studyLimits, type Runner } from './study'
import type { verify } from './verify'

/** One revision and one channel, with no overlapping requests. Recreate on
 * abort or timeout. The worker only ever holds a stripped pose document. */
export function studyWorker(model: Assembly, doc: SceneDocument, explode?: number) {
  let worker: Worker | undefined, pose: SceneDocument | undefined
  const stop = () => {
    worker?.terminate()
    worker = undefined
  }
  const run: Runner = async (_c, { spec, scope }, signal) => {
    signal.throwIfAborted()
    const request = prepare(model, doc, spec, 0, explode, scope, pose)
    pose = request.doc
    const initial = !worker
    const channel = (worker ??= new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'Clearance study',
    }))
    return new Promise<ReturnType<typeof verify>>((resolve, reject) => {
      function finish(error?: unknown) {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        channel.onmessage = channel.onerror = channel.onmessageerror = null
        if (error) {
          stop()
          reject(error)
        }
      }
      const cancel = () => finish(signal.reason ?? new SceneError('cancelled', 'Validation cancelled.'))
      const timer = setTimeout(
        () =>
          finish(
            new SceneError('worker_timeout', 'Spatial partition exceeded 20 s. Reduce triangle density.'),
          ),
        studyLimits.chunkTimeoutMs,
      )
      signal.addEventListener('abort', cancel, { once: true })
      channel.onmessage = ({ data }) => {
        finish()
        if (data.error) reject(new SceneError('invalid', data.error))
        else resolve(data.report)
      }
      channel.onerror = channel.onmessageerror = () =>
        finish(
          new SceneError('worker_failed', 'The clearance worker stopped. Resume the last complete chunk.'),
        )
      try {
        channel.postMessage(initial ? request : { ...request, doc: undefined })
      } catch (error) {
        finish(error)
      }
    })
  }
  return { run, stop }
}
