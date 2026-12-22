import { describe, expect, it } from 'vitest'
import type { SkinnedMesh } from 'three'
import { AssetPool } from '../../assets'
import { makeModel } from './model'
import { packed } from './meshopt.test-support'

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
