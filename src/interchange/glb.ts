// GLTFExporter emits a fresh time and value buffer for every animation
// channel. Gear trains often share exact data. Reuse an existing bufferView
// only after checking every byte. Keep all channel, sampler and accessor IDs.
type View = { byteOffset?: number; byteLength: number; target?: number; byteStride?: number }
type Binary = {
  nodes?: { children?: number[] }[]
  skins?: { skeleton?: number; joints: number[] }[]
  accessors: { bufferView?: number; sparse?: unknown }[]
  bufferViews: View[]
  buffers: { byteLength: number }[]
  images?: { bufferView?: number }[]
  animations?: { samplers: { input: number; output: number }[] }[]
}
const mime = { type: 'model/gltf-binary' }
export function packGlb(bytes: ArrayBuffer, animated: boolean) {
  const ordinary = () => new Blob([bytes], mime)
  const header = new DataView(bytes)
  const length = header.getUint32(12, true)
  const dataOffset = 28 + length
  const gltf: Binary = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
  // Three uses the first palette entry as skeleton. A cape, cable or
  // imported rig can have several root joints. The optional glTF skeleton
  // index is only valid if it is an ancestor of *all* entries.
  if (gltf.skins?.length && gltf.nodes) {
    const parents = new Int32Array(gltf.nodes.length).fill(-1)
    gltf.nodes.forEach((node, i) =>
      node.children?.forEach((child) => {
        parents[child] = i
      }),
    )
    let changed = false
    for (const skin of gltf.skins) {
      if (skin.skeleton === undefined) continue
      const root = skin.skeleton
      if (
        skin.joints.every((joint) => {
          for (let i = joint; i >= 0; i = parents[i]) if (i === root) return true
          return false
        })
      )
        continue
      delete skin.skeleton
      changed = true
    }
    if (changed) {
      const repaired = new TextEncoder().encode(JSON.stringify(gltf))
      if (repaired.byteLength > length) throw Error('Failed to validate GLB skeleton indices.')
      new Uint8Array(bytes, 20, length).fill(0x20).set(repaired)
    }
  }
  if (!animated) return ordinary()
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
