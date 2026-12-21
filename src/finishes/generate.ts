import type { Procedural } from './schema'
import { proceduralSchema } from './schema'
import type { FinishInput, FinishReply, FinishResult } from './types'
import { buildFinish, validateFinishInput } from './synthesize'

// One short-lived worker per editing session. Serialize full-size requests
// to bound scratch storage even if a document has many shared recipes.
let worker: Worker | undefined, idle: ReturnType<typeof setTimeout> | undefined
let waiting = Promise.resolve()
const cache = new Map<string, FinishResult>()
const budget = 8 * 1024 ** 2
let used = 0
function bytes(result: FinishResult) {
  return result.size ** 2 * 21 + result.thumbnail.byteLength
}
function remember(id: string, result: FinishResult) {
  const count = bytes(result)
  if (count > budget) return
  for (const [key, prior] of cache) {
    if (used + count <= budget) break
    used -= bytes(prior)
    cache.delete(key)
  }
  cache.set(id, structuredClone(result))
  used += count
}
/** Release optional CPU caches. This never interrupts a live job. */
export function clearFinishCache() {
  cache.clear()
  used = 0
  if (idle) {
    clearTimeout(idle)
    idle = undefined
    worker?.terminate()
    worker = undefined
  }
}

async function local(recipe: Procedural, signal: AbortSignal, input?: FinishInput) {
  let start = performance.now()
  for (const it = buildFinish(recipe, input); ;) {
    signal.throwIfAborted()
    const result = it.next()
    if (result.done) return result.value
    if (performance.now() - start > 8) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      start = performance.now()
    }
  }
}

function generate(recipe: Procedural, signal: AbortSignal, input?: FinishInput): Promise<FinishResult> {
  signal.throwIfAborted()
  clearTimeout(idle)
  idle = undefined
  try {
    worker ??= new Worker(new URL('./finish.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic finishes',
    })
  } catch {
    return local(recipe, signal, input)
  }
  const task = worker
  return new Promise((resolve, reject) => {
    const done = (retire = false) => {
      clearTimeout(timer)
      task.onmessage = task.onerror = task.onmessageerror = null
      signal.removeEventListener('abort', cancel)
      if (retire) {
        task.terminate()
        worker = undefined
      } else {
        idle = setTimeout(() => {
          task.terminate()
          worker = idle = undefined
        }, 15000)
      }
    }
    const cancel = () => {
      done(true)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      done(true)
      reject(Error('Texture synthesis stopped responding. Try a smaller resolution.'))
    }, 45000)
    signal.addEventListener('abort', cancel, { once: true })
    task.onmessage = ({ data }: MessageEvent<FinishReply>) => {
      done()
      if ('error' in data) reject(Error(data.error))
      else resolve(data)
    }
    task.onerror = task.onmessageerror = () => {
      done(true)
      resolve(local(recipe, signal, input))
    }
    try {
      // Clone optional inputs. The caller may still need the clean image.
      task.postMessage({ recipe, input })
    } catch (error) {
      done(true)
      reject(error)
    }
  })
}

/** Generation never owns the caller's signal, inputs or returned bytes.
 * Cache only compact scalar recipes. Geometry masks and existing image
 * data have their own external identity and must not alias a scalar recipe. */
export async function generateFinish(
  recipe: Procedural,
  signal: AbortSignal,
  input?: FinishInput,
): Promise<FinishResult> {
  signal.throwIfAborted()
  const parsed = proceduralSchema.parse(recipe)
  // Validate scalar factors before constructing the key. JSON would
  // otherwise represent NaN in the key just like an absent value.
  if (input) validateFinishInput(input, input.size ?? parsed.resolution ?? 256)
  const id =
    input?.projection ||
    input?.maps ||
    input?.edge ||
    input?.cavity ||
    input?.up ||
    input?.exposure ||
    input?.coverage
      ? undefined
      : JSON.stringify([parsed, input?.size, input?.color, input?.roughness, input?.metalness])
  let settle: () => void
  const answer = new Promise<FinishResult>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    settle = () => signal.removeEventListener('abort', cancel)
    waiting = waiting
      .then(async () => {
        if (signal.aborted) return
        const prior = id && cache.get(id)
        if (id && prior) {
          cache.delete(id)
          cache.set(id, prior)
          resolve(structuredClone(prior))
          return
        }
        const result = await generate(parsed, signal, input)
        signal.throwIfAborted()
        if (id) remember(id, result)
        resolve(result)
      })
      .catch(reject)
  })
  return answer.finally(settle!)
}
