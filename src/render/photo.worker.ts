import { PhotoStudio, type Exposure, type Reply } from './photography'

let studio: PhotoStudio | undefined
self.onmessage = async ({ data }: MessageEvent<Exposure>) => {
  let reply: Reply
  try {
    studio ??= new PhotoStudio()
    reply = { image: await studio.expose(data) }
  } catch (error) {
    reply = {
      error: error instanceof Error ? error.message : 'Unable to render this picture.',
      unavailable: !studio,
    }
  }
  self.postMessage(reply)
}
