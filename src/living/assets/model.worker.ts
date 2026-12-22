import { prepare } from './decode'

globalThis.onmessage = async ({ data }: MessageEvent<{ input: Blob; companions: File[] }>) => {
  try {
    const prepared = await prepare(data.input, data.companions)
    globalThis.postMessage(prepared, { transfer: [prepared.normalized] })
  } catch (e) {
    globalThis.postMessage({
      error: e instanceof Error ? e.message.slice(0, 512) : 'Unable to decode the model.',
    })
  }
}
