import type { Request } from './model'
import { verify } from './verify'
import { PoseCache } from './reuse'
let pose: Request['doc'] | undefined
const cache = new PoseCache()
onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    if (data.study) {
      if (data.doc) pose = data.doc
      if (!pose) throw Error('Missing validation pose. Resume to rebuild the worker.')
      data.doc = pose
    }
    postMessage({ report: verify(data, data.study ? cache : undefined) })
  } catch (error) {
    postMessage({
      error: error instanceof Error ? error.message : 'Validation failed. Check the sample scope.',
    })
  }
}
