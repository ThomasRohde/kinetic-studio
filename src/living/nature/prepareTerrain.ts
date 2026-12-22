import {
  generateTerrain,
  mapRecords,
  type TerrainPacket,
  type TerrainReply,
  type PreparedTerrain,
} from './terrainData'
import type { Terrain } from './schema'

// One speculative heavy job per JS host. An abort terminates a synchronous
// generation immediately, discards uncommitted buffers and frees the slot.
type Request = {
  options: Terrain
  mapOnly: boolean
  signal?: AbortSignal
  resolve: (v: TerrainPacket) => void
  reject: (error: Error) => void
  detach: () => void
}
const pending: Request[] = []
let current: Request | undefined
let worker: Worker | undefined
function pump() {
  if (current || !pending.length) return
  const job = pending.shift()!
  current = job
  try {
    worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic planting',
    })
    worker.onmessage = ({ data }: MessageEvent<TerrainReply>) => {
      if (current !== job) return
      if (data.ok) job.resolve(data.data)
      else job.reject(new Error(data.error))
      finish(job)
    }
    worker.onerror = worker.onmessageerror = () => {
      if (current !== job) return
      job.reject(new Error('The terrain worker failed. Retry or lower the planting counts.'))
      finish(job)
    }
    worker.postMessage({ options: job.options, mapOnly: job.mapOnly })
  } catch (e) {
    job.reject(e instanceof Error ? e : new Error('Failed to launch the terrain worker.'))
    finish(job)
  }
}
function finish(job: Request) {
  job.detach()
  if (current === job) {
    worker?.terminate()
    worker = undefined
    current = undefined
  } else {
    const i = pending.indexOf(job)
    if (i >= 0) pending.splice(i, 1)
  }
  pump()
}
export function prepareTerrain(o: Terrain, signal?: AbortSignal, mapOnly?: false): Promise<PreparedTerrain>
export function prepareTerrain(
  o: Terrain,
  signal: AbortSignal | undefined,
  mapOnly: true,
): Promise<Float64Array>
export async function prepareTerrain(
  o: Terrain,
  signal?: AbortSignal,
  mapOnly = false,
): Promise<TerrainPacket> {
  signal?.throwIfAborted()
  const small = o.trees + o.rocks + o.groundCover < 3200 && (mapOnly || o.width * o.depth < 2_000_000_000)
  // A film, photo or export worker is already isolated. Nested workers
  // can request another script after an offline render has begun.
  if (typeof document === 'undefined' || typeof Worker === 'undefined' || small)
    return mapOnly ? mapRecords(o) : generateTerrain(o)
  if (pending.length >= 16)
    throw Error('Many landscapes are still loading. Wait for the previous edit and try again.')
  return new Promise<TerrainPacket>((resolve, reject) => {
    const cancel = () => {
      reject(signal?.reason ?? new DOMException('Terrain cancelled.', 'AbortError'))
      finish(job)
    }
    const timer = setTimeout(() => {
      reject(new Error('Terrain preparation exceeded 20 seconds. Reduce the population or close other jobs.'))
      finish(job)
    }, 20000)
    const job: Request = {
      options: o,
      mapOnly,
      signal,
      resolve,
      reject,
      detach: () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
      },
    }
    signal?.addEventListener('abort', cancel, { once: true })
    pending.push(job)
    pump()
  })
}
