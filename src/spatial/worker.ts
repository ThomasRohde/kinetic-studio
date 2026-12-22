import type { Request } from './model'
import { verify } from './verify'
import { PoseCache } from './reuse'
let pose: Request['doc'] | undefined
const cache = new PoseCache()
let live: import('./posed').LivingProbe | undefined
onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.study) {
      if (data.doc) pose = data.doc
      if (!pose) throw Error('Missing validation pose. Resume to rebuild the worker.')
      data.doc = pose
    }
    if (data.living?.length) {
      live ??= new (await import('./posed')).LivingProbe()
      await live.prepare(data)
    }
    postMessage({
      report: verify(data, data.study ? cache : undefined, data.living?.length ? live : undefined),
    })
  } catch (error) {
    postMessage({
      error: error instanceof Error ? error.message : 'Validation failed. Check the sample scope.',
    })
  }
}
