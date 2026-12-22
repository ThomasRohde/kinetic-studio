import { invalid } from '../../core/errors'
import { assertDimensions } from '../../assets/limits'
import { codec } from './codec'

// Write RGBA directly, without canvas colour conversion or premultiplication.
// This matters for transparent edges, tangents and packed material channels.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})
function chunk(name: string, bytes: Uint8Array) {
  const block = new Uint8Array(12 + bytes.length)
  const view = new DataView(block.buffer)
  view.setUint32(0, bytes.length)
  block.set(new TextEncoder().encode(name), 4)
  block.set(bytes, 8)
  let crc = 0xffffffff
  for (let i = 4; i < block.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ block[i]) & 255]
  view.setUint32(block.length - 4, crc ^ 0xffffffff)
  return block
}

async function png(bytes: Uint8Array, width: number, height: number) {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 6], 8)
  const stripe = width * 4
  const filtered = new Uint8Array((stripe + 1) * height)
  for (let y = 0; y < height; y++) {
    const offset = y * stripe
    filtered[offset + y] = 1
    for (let i = 0; i < stripe; i++)
      filtered[offset + y + 1 + i] = bytes[offset + i] - (i > 3 ? bytes[offset + i - 4] : 0)
  }
  const stream = new Blob([filtered]).stream().pipeThrough(new CompressionStream('deflate'))
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', compressed),
    chunk('IEND', new Uint8Array()),
  ]).arrayBuffer()
}

export function inspectKtx2(bytes: ArrayBuffer, remaining: number) {
  if (bytes.byteLength < 104) invalid('Incomplete KTX2 header or level table.')
  const view = new DataView(bytes)
  const u32 = (p: number) => view.getUint32(p, true)
  const u64 = (p: number) => Number(view.getBigUint64(p, true))
  if (
    view.getUint32(0) !== 0xab4b5458 ||
    view.getUint32(4) !== 0x203230bb ||
    view.getUint32(8) !== 0x0d0a1a0a
  )
    invalid('Expected a KTX2 texture for KHR_texture_basisu.')
  const width = u32(20),
    height = u32(24),
    levels = u32(40),
    scheme = u32(44)
  assertDimensions(width, height)
  if (width * height > remaining) invalid('KTX2 textures exceed the model pixel budget.')
  if (
    u32(12) !== 0 ||
    u32(16) !== 1 ||
    u32(28) !== 0 ||
    u32(32) !== 0 ||
    u32(36) !== 1 ||
    ![0, 1, 2].includes(scheme)
  )
    invalid(
      'Use 2D KTX2 with ETC1S or UASTC. Arrays, cubes, native GPU data and volume maps are unsupported.',
    )
  const end = 80 + 24 * levels
  if (!levels || levels > 1 + Math.floor(Math.log2(Math.max(width, height))) || end > bytes.byteLength)
    invalid('Invalid KTX2 mip level count.')
  function section(offset: number, size: number) {
    if (offset < end || !size || size > bytes.byteLength - offset) invalid('Invalid KTX2 byte range.')
  }
  section(u32(48), u32(52))
  if (u32(60)) {
    let cursor = u32(56)
    section(cursor, u32(60))
    const limit = cursor + u32(60)
    while (cursor < limit) {
      if (cursor + 4 > limit) invalid('Incomplete KTX2 metadata.')
      const size = u32(cursor)
      cursor += 4
      if (!size || size > limit - cursor) invalid('Invalid KTX2 metadata length.')
      const text = new TextDecoder().decode(new Uint8Array(bytes, cursor, Math.min(32, size)))
      if (text.startsWith('KTXorientation\0') && !/^KTXorientation\0rd\0?$/.test(text))
        invalid('Use the glTF right/down orientation for KTX2.')
      if (text.startsWith('KTXswizzle\0') && !/^KTXswizzle\0rgba\0?$/.test(text))
        invalid('Use identity swizzling for KTX2.')
      cursor += (size + 3) & ~3
    }
  }
  if (u64(72)) section(u64(64), u64(72))
  for (let level = 0; level < levels; level++) {
    const base = 80 + 24 * level
    const compressed = u64(base + 8)
    section(u64(base), compressed)
    const expanded = u64(base + 16)
    const blocks = Math.ceil(Math.max(1, width >> level) / 4) * Math.ceil(Math.max(1, height >> level) / 4)
    if (
      (scheme === 1 && expanded !== 0) ||
      (scheme !== 1 && expanded !== blocks * 16) ||
      (scheme === 0 && compressed !== expanded)
    )
      invalid('KTX2 expanded size disagrees with its block dimensions.')
  }
  return { width, height }
}

export async function makeTranscoder() {
  const basis = await codec('basis')
  return async (bytes: ArrayBuffer, remaining: number) => {
    const { width, height } = inspectKtx2(bytes, remaining)
    const file = new basis.KTX2File(new Uint8Array(bytes))
    try {
      if (
        !file.isValid() ||
        file.getWidth() !== width ||
        file.getHeight() !== height ||
        (!file.isUASTC() && !file.isETC1S()) ||
        file.isHDR?.() ||
        file.getDFDFlags() & 1 ||
        !file.startTranscoding()
      )
        invalid('Invalid KTX2 map. Use straight-alpha ETC1S or UASTC LDR.')
      const rgba32 = 13
      const length = file.getImageTranscodedSizeInBytes(0, 0, 0, rgba32)
      if (length !== width * height * 4) invalid('KTX2 decoded size disagrees with its dimensions.')
      const result = new Uint8Array(length)
      if (!file.transcodeImage(result, 0, 0, 0, rgba32, 0, -1, -1))
        invalid('KTX2 texture transcoding failed.')
      return png(result, width, height)
    } finally {
      file.close()
      file.delete()
    }
  }
}
