/** Kinetic bundles use ordinary ZIP with stored entries. A generic ZIP
 * reader can extract them, even offline. The demo only accepts the bounded,
 * flat set of generated files and never writes to the filesystem. */
export const names = [
  'manifest.json',
  'full.glb',
  'medium.glb',
  'distant.glb',
  'collision.glb',
  'motion.kinetic.clip.json',
  'README.txt',
  'CREDITS.md',
  'provenance.json',
] as const
export type EntryName = (typeof names)[number]
export const archiveLimit = 512 * 1024 * 1024
export const entryLimit = 256 * 1024 * 1024
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})
export async function checksum(blob: Blob, signal?: AbortSignal) {
  let n = 0xffffffff
  const block = 4 * 1024 * 1024
  for (let start = 0; start < blob.size; start += block) {
    signal?.throwIfAborted()
    const bytes = new Uint8Array(await blob.slice(start, start + block).arrayBuffer())
    for (const b of bytes) n = (n >>> 8) ^ table[(n ^ b) & 255]
  }
  return (n ^ 0xffffffff) >>> 0
}

export async function readArchive(blob: Blob, signal?: AbortSignal) {
  if (blob.size > archiveLimit) throw Error('This package exceeds 512 MiB. Open one GLB instead.')
  const fail = () => {
    throw Error('Use an intact Studio runtime bundle, or extract and open its individual files.')
  }
  const files = new Map<EntryName, Blob>()
  const read = async (at: number, length: number) => {
    if (at < 0 || at + length > blob.size) return fail()
    return new DataView(await blob.slice(at, at + length).arrayBuffer())
  }
  const end = await read(blob.size - 22, 22)
  const total = end.getUint16(10, true)
  const directory = end.getUint32(16, true)
  if (
    end.getUint32(0, true) !== 0x06054b50 ||
    total > names.length ||
    directory + end.getUint32(12, true) !== blob.size - 22
  )
    fail()
  let at = 0
  for (let n = 0; n < total; n++) {
    const header = await read(at, 30)
    const length = header.getUint32(18, true)
    const nameSize = header.getUint16(26, true)
    if (
      header.getUint32(0, true) !== 0x04034b50 ||
      header.getUint16(6, true) !== 0 ||
      header.getUint16(8, true) !== 0 ||
      header.getUint32(22, true) !== length ||
      length > entryLimit ||
      nameSize > 64 ||
      header.getUint16(28, true) !== 0
    )
      fail()
    const name = new TextDecoder().decode(await read(at + 30, nameSize)) as EntryName
    at += 30 + nameSize
    if (!names.includes(name) || files.has(name) || at + length > directory) fail()
    const data = blob.slice(at, at + length)
    if ((await checksum(data, signal)) !== header.getUint32(14, true)) fail()
    files.set(name, data)
    at += length
  }
  if (at !== directory || !files.has('manifest.json') || !files.has('full.glb')) fail()
  return files
}
