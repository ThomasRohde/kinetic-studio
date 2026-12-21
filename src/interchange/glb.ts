// GLTFExporter emits a fresh time and value buffer for every animation
// channel. Gear trains often share exact data. Reuse an existing bufferView
// only after checking every byte. Keep all channel, sampler and accessor IDs.
type View = { byteOffset?: number; byteLength: number; target?: number; byteStride?: number }
type Binary = {
  accessors: { bufferView?: number; sparse?: unknown }[]
  bufferViews: View[]
  buffers: { byteLength: number }[]
  images?: { bufferView?: number }[]
  animations?: { samplers: { input: number; output: number }[] }[]
}
const mime = { type: 'model/gltf-binary' }
export function packGlb(bytes: ArrayBuffer, animated: boolean) {
  const ordinary = () => new Blob([bytes], mime)
  if (!animated) return ordinary()
  const header = new DataView(bytes)
  const length = header.getUint32(12, true)
  const dataOffset = 28 + length
  const gltf: Binary = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
  if (!gltf.animations?.length || gltf.buffers.length !== 1 || gltf.accessors.some((a) => a.sparse))
    return ordinary()
  const candidates = new Set<number>()
  for (const a of gltf.animations)
    for (const { input, output } of a.samplers)
      for (const id of [input, output]) {
        const view = gltf.accessors[id].bufferView
        if (view !== undefined) candidates.add(view)
      }
  const payload = new Uint8Array(bytes, dataOffset)
  const views: View[] = [],
    parts: Uint8Array<ArrayBuffer>[] = []
  const remap: number[] = []
  const stored = new Map<string, number[]>()
  let offset = 0
  for (const [index, v] of gltf.bufferViews.entries()) {
    const start = v.byteOffset ?? 0
    const padded = Math.ceil(v.byteLength / 4) * 4
    if (start % 4 || start + padded > payload.length) return ordinary()
    const block = payload.subarray(start, start + padded)
    if (candidates.has(index) && v.target === undefined && v.byteStride === undefined) {
      // The checksum is a lookup hint only. Equality is exact.
      let check = 0
      for (const value of block) check = (Math.imul(check, 31) + value) | 0
      const key = v.byteLength + '/' + check
      const prior = stored.get(key) ?? []
      const same = prior.find((i) => block.every((b, j) => b === parts[i][j]))
      if (same !== undefined) {
        remap.push(same)
        continue
      }
      if (prior.length < 8) prior.push(parts.length)
      stored.set(key, prior)
    }
    remap.push(views.length)
    views.push({ ...v, byteOffset: offset })
    parts.push(block)
    offset += padded
  }
  if (views.length === gltf.bufferViews.length) return ordinary()
  for (const a of [...gltf.accessors, ...(gltf.images ?? [])])
    if (a.bufferView !== undefined) a.bufferView = remap[a.bufferView]
  gltf.bufferViews = views
  gltf.buffers[0].byteLength = offset
  const json = new TextEncoder().encode(JSON.stringify(gltf))
  const pad = new Uint8Array((4 - (json.length % 4)) % 4).fill(0x20)
  const size = json.length + pad.length
  const start = bytes.slice(0, 20)
  new DataView(start).setUint32(8, 28 + size + offset, true)
  new DataView(start).setUint32(12, size, true)
  const bin = bytes.slice(dataOffset - 8, dataOffset)
  new DataView(bin).setUint32(0, offset, true)
  return new Blob([start, json, pad, bin, ...parts], mime)
}
