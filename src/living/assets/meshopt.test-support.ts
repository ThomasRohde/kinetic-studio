import { readFileSync } from 'node:fs'
import { MeshoptEncoder } from 'meshoptimizer'
import type { Row } from './check'
import { materialize, readModelInput } from './envelope'

// Re-encode the published Stag from its real geometry, inverse binds and
// animation. Nothing external is fetched. The encoder is a test dependency.
export async function packed(codec: string) {
  const original = new Blob([Uint8Array.from(readFileSync('public/living/Stag.glb'))])
  const { json, binary } = await readModelInput(original)
  const d = json as Row
  const chunks: Uint8Array[] = []
  let total = 0
  await MeshoptEncoder.ready
  for (const [i, v] of d.bufferViews.entries()) {
    const source = new Uint8Array(binary!, v.byteOffset, v.byteLength)
    const { count, componentType } = d.accessors.find((a: Row) => a.bufferView === i)
    const byteStride = v.byteLength / count
    const mode = componentType === 5123 ? 'TRIANGLES' : 'ATTRIBUTES'
    const bytes = MeshoptEncoder.encodeGltfBuffer(
      source,
      count,
      byteStride,
      mode,
      codec === 'EXT_meshopt_compression' ? 0 : 1,
    )
    v.buffer = 1
    v.extensions = {
      [codec]: { buffer: 0, byteOffset: total, byteLength: bytes.length, count, byteStride, mode },
    }
    total += (bytes.length + 3) & ~3
    chunks.push(bytes)
  }
  d.extensionsUsed = [codec]
  d.extensionsRequired = [codec]
  d.buffers = [
    { byteLength: total },
    { byteLength: d.buffers[0].byteLength, extensions: { [codec]: { fallback: true } } },
  ]
  return { d, chunks, original, glb: () => new Blob([materialize(d, chunks, total)]) }
}
