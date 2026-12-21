import { BufferTarget, StreamTarget } from 'mediabunny'
import { fileLimit, memoryLimit, storageAdvice, type moviePlan } from './workload'

export interface MovieFile {
  blob: Blob
  cleanup?: () => Promise<void>
}
export interface MovieSink {
  target: BufferTarget | StreamTarget
  storage: 'memory' | 'file'
  limit: number
  complete: (type: string) => Promise<MovieFile>
  discard: () => Promise<void>
}

// One private, temporary file per render. Distinct filenames across tabs.
// Only remove our expired files, including interrupted worker/browser jobs.
async function expired(directory: FileSystemDirectoryHandle) {
  if (!('keys' in directory) || typeof directory.keys !== 'function') return
  const older = Date.now() - 24 * 60 * 60 * 1000
  for await (const name of directory.keys() as AsyncIterable<string>) {
    const m = /^take-(\d{13})-[0-9a-f-]{36}\.tmp$/.exec(name)
    if (m && Number(m[1]) < older) await directory.removeEntry(name).catch(() => {})
  }
}

async function fileSink(bytes: number, signal: AbortSignal): Promise<MovieSink> {
  const root = await navigator.storage.getDirectory()
  const directory = await root.getDirectoryHandle('kinetic-film-cache', { create: true })
  await expired(directory).catch(() => {})
  const estimate = await navigator.storage.estimate?.()
  const remaining =
    estimate?.quota !== undefined && estimate.usage !== undefined ? estimate.quota - estimate.usage : Infinity
  if (remaining < bytes * 1.25 + 8 * 1024 ** 2)
    throw Error('Free some browser storage or lower the movie bitrate.')
  signal.throwIfAborted()
  const name = 'take-' + Date.now() + '-' + crypto.randomUUID() + '.tmp'
  const handle = await directory.getFileHandle(name, { create: true })
  let removed = false
  const cleanup = async () => {
    if (removed) return
    await directory.removeEntry(name)
    removed = true
  }
  let stream: FileSystemWritableFileStream | undefined
  const discard = async () => {
    if (stream && !stream.locked) await stream.abort().catch(() => {})
    await cleanup().catch(() => {})
  }
  try {
    stream = await handle.createWritable()
    signal.throwIfAborted()
    const target = new StreamTarget(stream, { chunked: true, chunkSize: 1024 ** 2 })
    return {
      target,
      storage: 'file',
      limit: fileLimit,
      discard,
      async complete(type) {
        // StreamTarget closes the writer on finalization. A slice of this
        // immutable File stays backed by the browser's private storage.
        const file = await handle.getFile()
        if (!file.size || file.size > fileLimit) throw Error('The movie file is empty or over 4 GiB.')
        return { blob: file.slice(0, file.size, type), cleanup }
      },
    }
  } catch (error) {
    await discard()
    throw error
  }
}

export async function movieSink(plan: ReturnType<typeof moviePlan>, signal: AbortSignal): Promise<MovieSink> {
  signal.throwIfAborted()
  if (plan.storage === 'file') {
    try {
      return await fileSink(plan.estimatedBytes, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (plan.estimatedBytes > memoryLimit)
        throw Error(
          'Movie storage unavailable. ' + (error instanceof Error ? error.message + ' ' : '') + storageAdvice,
        )
    }
  }
  if (plan.estimatedBytes > memoryLimit)
    throw Error('Movie exceeds the 160 MiB memory limit. ' + storageAdvice)
  const target = new BufferTarget()
  return {
    target,
    storage: 'memory',
    limit: memoryLimit,
    discard: async () => {},
    async complete(type) {
      if (!target.buffer?.byteLength || target.buffer.byteLength > memoryLimit)
        throw Error('Movie is empty or over the 160 MiB memory limit. ' + storageAdvice)
      return { blob: new Blob([target.buffer], { type }) }
    },
  }
}
