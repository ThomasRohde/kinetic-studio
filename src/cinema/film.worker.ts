import { FilmStage, type FrameRequest, type FrameReply } from './stage'

let stage: FilmStage | undefined
self.onmessage = async ({ data: { film, exposure } }: MessageEvent<FrameRequest>) => {
  let frame: VideoFrame | undefined
  try {
    if (film) {
      if (typeof VideoFrame === 'undefined' || typeof OffscreenCanvas === 'undefined')
        throw Error('Worker video frames are unavailable.')
      Object.freeze(film.doc.nodes)
      Object.freeze(film.doc.motions)
      stage = new FilmStage(film)
    }
    if (!stage) throw Error('Missing movie stage.')
    frame = await stage.expose(exposure)
    postMessage({ frame } satisfies FrameReply, { transfer: [frame] })
  } catch (error) {
    frame?.close()
    postMessage({
      error: error instanceof Error ? error.message : 'Cannot render the next frame.',
      unavailable: !stage || !!frame,
    } satisfies FrameReply)
  }
}
