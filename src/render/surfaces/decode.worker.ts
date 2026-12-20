import { readPixels, type DecodeRequest, type DecodeReply } from './pixels'

globalThis.addEventListener('message', async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    const pixels = await readPixels(data)
    globalThis.postMessage({ pixels } satisfies DecodeReply, { transfer: [pixels.data.buffer] })
  } catch (e) {
    globalThis.postMessage({
      error: e instanceof Error ? e.message : 'Could not decode this image.',
    } satisfies DecodeReply)
  }
})
