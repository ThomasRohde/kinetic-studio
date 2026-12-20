import { inspectBytes } from './image'

globalThis.onmessage = async ({ data }: MessageEvent<Blob>) => {
  try {
    globalThis.postMessage(await inspectBytes(data))
  } catch (error) {
    globalThis.postMessage({ error: error instanceof Error ? error.message : 'Image validation failed.' })
  }
}
