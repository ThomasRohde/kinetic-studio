import type { Request } from './model'
import { verify } from './verify'
onmessage = ({ data }: MessageEvent<Request>) => {
  try {
    postMessage({ report: verify(data) })
  } catch (error) {
    postMessage({
      error: error instanceof Error ? error.message : 'Validation failed. Check the sample scope.',
    })
  }
}
