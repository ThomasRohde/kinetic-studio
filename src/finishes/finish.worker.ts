import type { FinishRequest, FinishReply } from './types'
import { synthesizeFinish } from './synthesize'

function reply(result: FinishReply, transfer: Transferable[] = []) {
  postMessage(result, { transfer })
}
onmessage = ({ data: { recipe, input } }: MessageEvent<FinishRequest>) => {
  try {
    const result = synthesizeFinish(recipe, input)
    reply(
      result,
      [
        ...Object.values(result.maps),
        result.height,
        result.thumbnail,
        ...(result.depthMm ? [result.depthMm] : []),
      ].map((v) => v.buffer),
    )
  } catch (e) {
    reply({ error: e instanceof Error ? e.message : 'Unable to generate this finish.' })
  }
}
