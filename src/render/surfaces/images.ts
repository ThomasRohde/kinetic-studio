import * as T from 'three'
import type { ImageAsset } from '../../core'
import { readPixels, type DecodeRequest, type DecodeReply, type Pixels } from './pixels'

import { sceneMeshLimits } from '../../geometry/limits'
export const maxTexturePixels = sceneMeshLimits.texturePixels
export type ReadImage = (asset: ImageAsset, signal: AbortSignal) => Promise<Blob>

function decode(request: DecodeRequest, signal: AbortSignal) {
  // Readback of large rasters and alpha detection can block interaction.
  // Keep the worker short-lived so cancellation frees its native surfaces.
  if (
    request.width * request.height <= 512 * 512 ||
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined'
  )
    return readPixels(request)
  return new Promise<Pixels>((resolve, reject) => {
    const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic image',
    })
    const stop = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    const fail = (reason: unknown) => {
      stop()
      reject(reason)
    }
    const abort = () => fail(signal.reason)
    const timer = setTimeout(() => fail(Error('Decoding timed out. Try a smaller image.')), 20_000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = worker.onmessageerror = () =>
      fail(Error('The image decoder failed. Try a smaller PNG or JPEG.'))
    worker.onmessage = ({ data }: MessageEvent<DecodeReply>) => {
      if ('error' in data) fail(Error(data.error))
      else {
        stop()
        resolve(data.pixels)
      }
    }
    try {
      worker.postMessage(request)
    } catch (e) {
      fail(e)
    }
  })
}

function configure(texture: T.DataTexture, color: boolean, alpha: boolean) {
  texture.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  // Top-origin data and coordinates throughout, including glTF export.
  texture.flipY = false
  texture.matrixAutoUpdate = false
  texture.userData.alpha = alpha
  texture.needsUpdate = true
  return texture
}

export function pixelsTexture(pixels: Pixels, color: boolean) {
  return configure(new T.DataTexture(pixels.data, pixels.width, pixels.height), color, pixels.alpha)
}

/** Texture.clone() marks its shared Source dirty. That forces a full raster
 * upload on a UV-only edit. Initialise the sampler's own version first and
 * then reference the immutable source without touching its content version. */
export function textureView(texture: T.Texture) {
  if (!(texture instanceof T.DataTexture) || texture.matrixAutoUpdate) return texture.clone()
  const view = configure(
    new T.DataTexture(),
    texture.colorSpace === T.SRGBColorSpace,
    Boolean(texture.userData.alpha),
  )
  view.source = texture.source
  view.wrapS = texture.wrapS
  view.wrapT = texture.wrapT
  view.matrix.copy(texture.matrix)
  return view
}

export async function loadTexture(
  asset: ImageAsset,
  color: boolean,
  read: ReadImage | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  if (!read) throw Error('Open the project package containing “' + asset.name + '”.')
  const blob = await read(asset, signal)
  signal.throwIfAborted()
  try {
    const pixels = await decode({ blob, width: asset.width, height: asset.height, color }, signal)
    signal.throwIfAborted()
    return pixelsTexture(pixels, color)
  } catch (e) {
    signal.throwIfAborted()
    throw Error(
      'Could not decode “' + asset.name + '”. ' + (e instanceof Error ? e.message : 'Choose another image.'),
    )
  }
}
