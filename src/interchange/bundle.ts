import { archiveLimit, checksum, entryLimit, type EntryName } from '../../runtime/archive'

/** One DOS epoch timestamp and deterministic entry order keep identical
 * packages comparable. Store without compression to bound decode costs. */
export async function bundle(files: Map<EntryName, Blob>, signal: AbortSignal) {
  const local: BlobPart[] = [],
    directory: BlobPart[] = []
  let offset = 0,
    size = 0
  for (const [filename, blob] of files) {
    if (blob.size > entryLimit || offset + blob.size + 2048 > archiveLimit)
      throw Error('Bundle exceeds 512 MiB. Export individual GLBs or use smaller texture maps.')
    const name = new TextEncoder().encode(filename)
    const crc = await checksum(blob, signal)
    const header = new DataView(new ArrayBuffer(30))
    header.setUint32(0, 0x04034b50, true)
    header.setUint16(4, 20, true)
    header.setUint16(12, 33, true)
    header.setUint32(14, crc, true)
    header.setUint32(18, blob.size, true)
    header.setUint32(22, blob.size, true)
    header.setUint16(26, name.length, true)
    const index = new DataView(new ArrayBuffer(46))
    index.setUint32(0, 0x02014b50, true)
    index.setUint16(4, 20, true)
    new Uint8Array(index.buffer).set(new Uint8Array(header.buffer, 4), 6)
    index.setUint32(42, offset, true)
    local.push(header, name, blob)
    directory.push(index, name)
    offset += 30 + name.length + blob.size
    size += 46 + name.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.size, true)
  end.setUint16(10, files.size, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return new Blob([...local, ...directory, end], { type: 'application/zip' })
}
