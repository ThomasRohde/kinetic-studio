import { invalid } from '../core/errors'
import type { ImageAsset } from '../core/schema'
import { assertDimensions, assertImageSize } from './limits'

type Header = Pick<ImageAsset, 'mime' | 'width' | 'height'>
export type ImageDataRecord = Header & { blob: Blob; hash: string }
function malformed(): never {
  return invalid('Damaged or incomplete image. Choose a valid PNG, JPEG or WebP file.')
}
function animated(): never {
  return invalid('Animated images are unsupported. Export a single frame for the texture.')
}
function tag(view: DataView, p: number) {
  return String.fromCharCode(
    view.getUint8(p),
    view.getUint8(p + 1),
    view.getUint8(p + 2),
    view.getUint8(p + 3),
  )
}

// Validate chunk boundaries and dimensions before handing any pixels to a decoder.
// PNG lengths exclude the type and CRC. Each chunk's CRC covers its type and data.
const pngCrc = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function png(view: DataView): Header {
  if (
    view.byteLength < 33 ||
    view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 ||
    tag(view, 12) !== 'IHDR'
  )
    malformed()
  const width = view.getUint32(16),
    height = view.getUint32(20)
  assertDimensions(width, height)
  let data = false
  for (let offset = 8; offset + 12 <= view.byteLength;) {
    const size = view.getUint32(offset)
    const type = tag(view, offset + 4)
    if (offset + size + 12 > view.byteLength || (offset !== 8 && type === 'IHDR')) malformed()
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') animated()
    if (type === 'IDAT' && size > 0) data = true
    let crc = 0xffffffff
    for (let p = offset + 4; p < offset + 8 + size; p++)
      crc = pngCrc[(crc ^ view.getUint8(p)) & 255] ^ (crc >>> 8)
    if (~crc >>> 0 !== view.getUint32(offset + 8 + size)) malformed()
    offset += size + 12
    if (type === 'IEND') {
      if (size || !data || offset !== view.byteLength) malformed()
      return { mime: 'image/png', width, height }
    }
  }
  return malformed()
}

// T.81 frame and scan headers are big-endian. Skip variable-length metadata
// rather than searching for SOF bytes inside EXIF previews or ICC profiles.
function jpeg(view: DataView): Header {
  if (view.getUint16(view.byteLength - 2) !== 0xffd9) malformed()
  let header: Header | undefined
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset++) !== 0xff) malformed()
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++
    if (offset + 3 > view.byteLength) malformed()
    const marker = view.getUint8(offset++)
    const size = view.getUint16(offset)
    if (size < 2 || offset + size > view.byteLength) malformed()
    if (marker === 0xda) {
      if (!header || size < 6 || offset + size + 2 >= view.byteLength) malformed()
      return header
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (header || size < 8) malformed()
      const height = view.getUint16(offset + 3),
        width = view.getUint16(offset + 5)
      assertDimensions(width, height)
      header = { mime: 'image/jpeg', width, height }
    }
    offset += size
  }
  return malformed()
}

function webp(view: DataView): Header {
  if (view.byteLength < 20 || tag(view, 8) !== 'WEBP' || view.getUint32(4, true) !== view.byteLength - 8)
    malformed()
  let canvas: Header | undefined, image: Header | undefined
  const u24 = (p: number) => view.getUint16(p, true) + 65536 * view.getUint8(p + 2)
  let offset = 12
  while (offset + 8 <= view.byteLength) {
    const kind = tag(view, offset),
      size = view.getUint32(offset + 4, true)
    const p = offset + 8
    offset = p + size + (size & 1)
    if (offset > view.byteLength) malformed()
    if (kind === 'ANIM' || kind === 'ANMF') animated()
    if (kind === 'VP8X') {
      if (p !== 20 || size !== 10) malformed()
      if (view.getUint8(p) & 2) animated()
      canvas = { mime: 'image/webp', width: u24(p + 4) + 1, height: u24(p + 7) + 1 }
      assertDimensions(canvas.width, canvas.height)
    } else if (kind === 'VP8 ') {
      if (image || size < 10 || u24(p + 3) !== 0x2a019d) malformed()
      image = {
        mime: 'image/webp',
        width: view.getUint16(p + 6, true) & 0x3fff,
        height: view.getUint16(p + 8, true) & 0x3fff,
      }
    } else if (kind === 'VP8L') {
      if (image || size < 5 || view.getUint8(p) !== 0x2f) malformed()
      const fields = view.getUint32(p + 1, true)
      image = { mime: 'image/webp', width: (fields & 0x3fff) + 1, height: ((fields >>> 14) & 0x3fff) + 1 }
    }
  }
  if (
    !image ||
    offset !== view.byteLength ||
    (canvas && (canvas.width !== image.width || canvas.height !== image.height))
  )
    malformed()
  assertDimensions(image.width, image.height)
  return image
}

export function inspectImage(bytes: ArrayBuffer): Header {
  const view = new DataView(bytes)
  if (view.byteLength < 8) malformed()
  if (view.getUint32(0) === 0x89504e47) return png(view)
  if (view.getUint16(0) === 0xffd8) return jpeg(view)
  if (tag(view, 0) === 'RIFF') return webp(view)
  return invalid('Unsupported image. Choose a PNG, JPEG or WebP still image.')
}

export async function inspectBytes(input: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  assertImageSize(input.size)
  const bytes = await input.arrayBuffer()
  signal?.throwIfAborted()
  const header = inspectImage(bytes)
  const declared = input.type
    .toLowerCase()
    .split(';')[0]
    .replace(/^image\/(?:jpg|pjpeg)$/, 'image/jpeg')
  if (declared && declared !== 'application/octet-stream' && declared !== header.mime)
    invalid('The declared image format does not match the file contents.')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  signal?.throwIfAborted()
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  // Detach from the File only after checking its contents. A later change
  // on disk must not alter an undo entry, save or portable project.
  return { blob: new Blob([bytes], { type: header.mime }), header, hash }
}

/** Use the platform's EXIF orientation, exactly as with the rendering decoder.
 * Never keep a decoded bitmap here. */
export async function decodeImage(
  input: Awaited<ReturnType<typeof inspectBytes>>,
  signal?: AbortSignal,
): Promise<ImageDataRecord> {
  signal?.throwIfAborted()
  const { blob, hash, header } = input
  const bitmap = await createImageBitmap(blob).catch(() => malformed())
  try {
    signal?.throwIfAborted()
    const { width, height } = bitmap
    assertDimensions(width, height)
    if (!(
      (width === header.width && height === header.height) ||
      (width === header.height && height === header.width)
    ))
      malformed()
    return { blob, hash, mime: header.mime, width, height }
  } finally {
    bitmap.close()
  }
}
