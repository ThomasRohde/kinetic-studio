import { SceneError, invalid } from '../../core/errors'
import { checkInput } from './envelope'
import type { Prepared } from './decode'
import type { ModelAsset, ModelInfo } from './schema'

// Cache only by a Blob object we validated ourselves. A string supplied by
// the project is neither a capability nor a cache key.
const cache = new WeakMap<Blob, Promise<Prepared>>()
const canonical = new WeakMap<object, string>()
function key(v: unknown): string {
  if (!v || typeof v !== 'object') return JSON.stringify(v)
  const hit = canonical.get(v)
  if (hit) return hit
  const serial = Array.isArray(v)
    ? '[' + v.map(key).join(',') + ']'
    : '{' +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + key((v as Record<string, unknown>)[k]))
        .join(',') +
      '}'
  if (Object.isFrozen(v)) canonical.set(v, serial)
  return serial
}
export function equivalentInfo(a: ModelInfo, b: ModelInfo) {
  return a === b || key(a) === key(b)
}

function start(input: Blob, companions?: readonly File[], signal?: AbortSignal): Promise<Prepared> {
  signal?.throwIfAborted()
  checkInput(input, companions)
  // Originals are checked in a dedicated, time-bounded worker before publication.
  // Capture, validation and export run in their own disposable workers. Decode
  // their immutable snapshots there too. A nested worker would require a
  // separate script fetch on hosts that cannot load subworkers offline.
  if (typeof Worker === 'undefined' || (typeof document === 'undefined' && 'WorkerGlobalScope' in globalThis))
    return import('./decode').then((m) => m.prepare(input, companions))
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./model.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic model preflight',
    })
    const stop = () => {
      worker.terminate()
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
    const fail = (reason: unknown) => {
      stop()
      reject(reason)
    }
    const cancel = () => fail(signal?.reason ?? new SceneError('cancelled', 'Model import cancelled.'))
    const timer = setTimeout(
      () =>
        fail(
          new SceneError(
            'worker_timeout',
            'Model preflight timed out after 30 seconds. Try smaller textures or split the model.',
          ),
        ),
      30_000,
    )
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () =>
      fail(
        new SceneError(
          'worker_failed',
          'Model worker stopped. The previous scene is intact. Retry with a valid file.',
        ),
      )
    worker.onmessage = ({ data }: MessageEvent<Prepared | { error: string }>) => {
      if ('error' in data) return fail(new SceneError('invalid', data.error))
      stop()
      resolve(data)
    }
    try {
      worker.postMessage({ input, companions })
    } catch (e) {
      fail(e)
    }
  })
}

export async function inspectModel(input: Blob, companions?: readonly File[], signal?: AbortSignal) {
  const data = await start(input, companions, signal)
  signal?.throwIfAborted()
  cache.set(data.record.blob, Promise.resolve(data))
  return data.record
}

export async function preparedModel(blob: Blob, asset: ModelAsset, signal?: AbortSignal) {
  signal?.throwIfAborted()
  let task = cache.get(blob)
  if (!task) {
    task = start(blob, undefined, signal)
    cache.set(blob, task)
    task.catch(() => {
      if (cache.get(blob) === task) cache.delete(blob)
    })
  }
  const data = await task
  signal?.throwIfAborted()
  if (data.record.hash !== asset.hash || !equivalentInfo(asset.model, data.record.model))
    invalid('Model no longer matches the imported bytes.')
  return data
}
