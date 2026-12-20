export interface Pixels {
  width: number
  height: number
  data: Uint8Array<ArrayBuffer>
  alpha: boolean
}

export interface DecodeRequest {
  blob: Blob
  width: number
  height: number
  color: boolean
}
export type DecodeReply = { pixels: Pixels } | { error: string }

/** Decode the orientation used by the asset manifest. Take ownership of
 * transferable RGBA bytes, then release both temporary native surfaces. */
export async function readPixels({ blob, width, height, color }: DecodeRequest): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob, {
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    colorSpaceConversion: color ? 'default' : 'none',
  })
  let canvas: HTMLCanvasElement | OffscreenCanvas | undefined
  try {
    if (bitmap.width !== width || bitmap.height !== height)
      throw Error('Decoded image dimensions differ from the asset manifest.')
    canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw Error('No image decoder canvas is available.')
    context.drawImage(bitmap, 0, 0)
    const rgba = context.getImageData(0, 0, width, height).data
    const data = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
    let alpha = false
    if (color)
      for (let i = 3; i < data.length; i += 4)
        if (data[i] < 255) {
          alpha = true
          break
        }
    return { data, width, height, alpha }
  } finally {
    bitmap.close()
    if (canvas) {
      canvas.width = 1
      canvas.height = 1
    }
  }
}
