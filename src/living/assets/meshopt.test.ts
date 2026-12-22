import { readFileSync } from 'node:fs'
import { MeshoptEncoder } from 'meshoptimizer'
import { describe, expect, it } from 'vitest'
import type { SkinnedMesh } from 'three'
import { AssetPool } from '../../assets'
import type { Row } from './check'
import { materialize, readModelInput } from './envelope'
import { makeModel } from './model'

// Re-encode the published Stag from its real geometry, inverse binds and
// animation. Nothing external is fetched. The encoder is a test dependency.
async function packed(codec: string) {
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

describe('bounded meshopt worker normalization', () => {
  it.each(['KHR_meshopt_compression', 'EXT_meshopt_compression'])(
    'preserves Stag at rest and in motion with %s',
    async (codec) => {
      const f = await packed(codec)
      const pool = new AssetPool()
      const base = await pool.registerModel(f.original, 'Original')
      const blob = f.glb()
      const other = await pool.registerModel(blob, 'Packed')
      expect(blob.size).toBeLessThan(f.original.size)
      expect(other.model.extensions).toEqual([codec])
      expect(other.model.dimensions).toEqual(base.model.dimensions)
      expect(other.model.clips).toEqual(base.model.clips)
      expect(other.model.triangles).toEqual(base.model.triangles)
      expect(await pool.blob(other).arrayBuffer()).toEqual(await blob.arrayBuffer())
      const a = await makeModel({ assetId: base.id }, pool, base)
      const b = await makeModel({ assetId: other.id }, pool, other)
      const mesh = (actor: typeof a) => actor.root.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh
      for (const seconds of [0.41, 0, 0.81, 0.41]) {
        a.seek(seconds)
        b.seek(seconds)
        expect(mesh(b).skeleton.boneMatrices).toEqual(mesh(a).skeleton.boneMatrices)
        expect(mesh(b).geometry.getAttribute('position').array).toEqual(
          mesh(a).geometry.getAttribute('position').array,
        )
      }
      a.dispose()
      b.dispose()
      if (process.env.KINETIC_MODEL_CORPUS)
        console.log(JSON.stringify({ codec, bytes: other.size, views: f.chunks.length, hash: other.hash }))
    },
  )
  it('rejects invalid codec streams, ranges and placeholders before registering the next valid file', async () => {
    const codec = 'KHR_meshopt_compression',
      pool = new AssetPool()
    const f = await packed(codec)
    const view = f.d.bufferViews[0],
      entry = view.extensions[codec]
    for (const change of [
      { filter: 'UNKNOWN' },
      { count: 9_000_000 },
      { mode: 'OTHER' },
      { byteLength: 2 },
      { byteOffset: -1 },
      { buffer: 1 },
      { byteStride: 256 },
    ]) {
      view.extensions[codec] = { ...entry, ...change }
      await expect(pool.registerModel(f.glb(), 'Damaged')).rejects.toThrow(/meshopt/i)
    }
    view.extensions[codec] = entry
    f.d.extensionsRequired = []
    await expect(pool.registerModel(f.glb(), 'No required codec')).rejects.toThrow(/placeholder/)
    f.d.extensionsRequired = [codec]
    const good = await pool.registerModel(f.glb(), 'Recovered')
    expect(good.model.bones).toBeGreaterThan(0)
  })
})
