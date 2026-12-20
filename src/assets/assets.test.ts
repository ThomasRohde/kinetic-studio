import { readFileSync } from 'node:fs'
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { SceneStore, createDocument, serializeDocument, type SceneDocument } from '../core'
import { AssetPool, importProject, exportProject, MAX_ASSET_BYTES, assertAssetBudget } from './index'
import { fixture, bitmap } from './fixtures'
import { inspectImage } from './image'

const decoder = vi.fn(async () => bitmap())
beforeEach(() => {
  decoder.mockClear()
  vi.stubGlobal('createImageBitmap', decoder)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function extendedWebP(data: ArrayBuffer, flags = 0) {
  const body = new Uint8Array(data)
  const bytes = new Uint8Array(body.byteLength + 18)
  bytes.set(body.subarray(0, 12))
  bytes.set([86, 80, 56, 88, 10, 0, 0, 0, flags, 0, 0, 0, 2, 0, 0, 1, 0, 0], 12)
  bytes.set(body.subarray(12), 30)
  new DataView(bytes.buffer).setUint32(4, bytes.byteLength - 8, true)
  return bytes
}

async function scene() {
  const pool = new AssetPool()
  const a = await pool.register(fixture('png'), 'Wood', { id: 'wood' })
  const b = await pool.register(fixture('jpeg'), 'Brass', { id: 'brass' })
  const store = new SceneStore(createDocument('Tromsø 🪵', 'example'), (doc) => pool.bind(doc))
  const doc = await store.apply([
    { op: 'asset', asset: a },
    { op: 'asset', asset: b },
    {
      op: 'create',
      node: {
        id: 'plate',
        name: 'Base',
        geometry: { kind: 'box', width: 10, depth: 20, height: 3 },
        material: {
          maps: { baseColor: a.id, normal: b.id },
          mapping: { mode: 'box', size: [12, 34], rotation: 45 },
        },
      },
    },
    {
      op: 'create',
      node: { id: 'copy', name: 'Linked', sourceId: 'plate', material: { maps: { baseColor: b.id } } },
    },
  ])
  return { pool, doc, store, a, b }
}

describe('image ingestion', () => {
  it('uses verified signatures, dimensions and a shared immutable blob for identical bytes', async () => {
    const p = new AssetPool()
    for (const kind of ['png', 'jpeg', 'webp'] as const) {
      const input = fixture(kind)
      const first = await p.register(input, 'surface.' + kind)
      const duplicate = await p.register(new Blob([input]), 'folder/Copy')
      expect(first).toMatchObject({
        width: 3,
        height: 2,
        mime: 'image/' + kind,
        size: input.size,
        hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
      expect(duplicate.name).toBe('Copy')
      expect(duplicate.hash).toBe(first.hash)
      expect(await p.read(first)).toBe(p.blob(duplicate))
      expect(p.blob(duplicate)).not.toBe(input)
    }
    expect(decoder).toHaveBeenCalledTimes(3)
  })
  it('rejects mislabeled, oversized, truncated and animated images before a decoder can allocate pixels', async () => {
    const p = new AssetPool()
    const png = new Uint8Array(await fixture().arrayBuffer())
    const oversized = png.slice()
    new DataView(oversized.buffer).setUint32(16, 4097)
    const crc = png.slice()
    crc[48] ^= 255
    const webp = await fixture('webp').arrayBuffer()
    const animated = extendedWebP(webp, 2)
    const mismatch = extendedWebP(webp)
    mismatch[24] = 12
    const apng = png.slice()
    apng.set(new TextEncoder().encode('acTL'), 37)
    for (const blob of [
      new Blob(),
      new Blob(['<svg>untrusted</svg>'], { type: 'image/png' }),
      new Blob([png], { type: 'image/jpeg' }),
      new Blob([crc]),
      new Blob([oversized]),
      new Blob([apng]),
      new Blob([new ArrayBuffer(MAX_ASSET_BYTES + 1)]),
      new Blob([animated]),
      new Blob([mismatch]),
      ...(['png', 'jpeg', 'webp'] as const).map((f) => fixture(f).slice(0, -1)),
    ])
      await expect(p.register(blob, 'Invalid')).rejects.toThrow()
    expect(decoder).not.toHaveBeenCalled()
    expect(inspectImage(extendedWebP(webp).buffer)).toEqual({ width: 3, height: 2, mime: 'image/webp' })
    // RIFF/VP8L header with packed 14-bit dimensions.
    const lossless = new Uint8Array([
      82, 73, 70, 70, 18, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 5, 0, 0, 0, 47, 2, 64, 0, 0, 0,
    ])
    expect(inspectImage(lossless.buffer)).toEqual({ width: 3, height: 2, mime: 'image/webp' })
  })
  it('handles a decoder rejection, orientation, mismatched dimensions and mid-decode cancellation', async () => {
    const p = new AssetPool(),
      close = vi.fn()
    decoder.mockRejectedValueOnce(Error('decoder'))
    await expect(p.register(fixture(), 'bad')).rejects.toThrow(/damaged/i)
    decoder.mockResolvedValueOnce({ width: 10, height: 20, close })
    await expect(p.register(fixture(), 'bad')).rejects.toThrow(/damaged/i)
    const token = new AbortController()
    decoder.mockImplementationOnce(async () => {
      token.abort()
      return { ...bitmap(), close }
    })
    await expect(p.register(fixture(), 'stop', { signal: token.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    decoder.mockResolvedValueOnce({ width: 2, height: 3, close })
    const oriented = await p.register(fixture(), 'turned')
    expect(oriented).toMatchObject({ width: 2, height: 3 })
    expect(close).toHaveBeenCalledTimes(3)
    await expect(p.read(oriented, token.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('enforces count, byte and pixel ceilings across all referenced images', async () => {
    const a = await new AssetPool().register(fixture(), 'A')
    const manifest = Array.from({ length: 65 }, (_, i) => ({
      ...a,
      id: String(i),
      hash: i.toString(16).padStart(64, '0'),
    }))
    expect(() => assertAssetBudget(manifest)).toThrow(/64/)
    expect(() =>
      assertAssetBudget(manifest.slice(0, 7).map((a) => ({ ...a, size: MAX_ASSET_BYTES }))),
    ).toThrow(/48 MiB/)
    expect(() =>
      assertAssetBudget(manifest.slice(0, 3).map((a) => ({ ...a, width: 4096, height: 4096 }))),
    ).toThrow(/pixels/)
    expect(() => assertAssetBudget([a, { ...a, id: 'b' }])).toThrow(/duplicate image/i)
    expect(() => assertAssetBudget([a, { ...a, hash: '1'.repeat(64) }])).toThrow(/duplicate asset/i)
  })
  it('terminates large validation jobs on cancellation or timeout, then accepts another image', async () => {
    const terminate = vi.fn()
    const token = new AbortController()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        postMessage() {
          if (!token.signal.aborted) token.abort()
        }
      },
    )
    const pool = new AssetPool(),
      input = new Blob([new Uint8Array(512 * 1024)])
    await expect(pool.register(input, 'stop', { signal: token.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    vi.useFakeTimers()
    try {
      const timed = expect(pool.register(input, 'timeout')).rejects.toThrow(/timed out/)
      await vi.advanceTimersByTimeAsync(20000)
      await timed
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    expect(terminate).toHaveBeenCalledTimes(2)
    expect(decoder).not.toHaveBeenCalled()
    expect(await pool.register(fixture(), 'next')).toMatchObject({ name: 'next', mime: 'image/png' })
  })
  it('keeps bytes accessible after schema cloning, undo, redo, rename and material replacement', async () => {
    const { pool, store, a, b } = await scene()
    expect(store.getSnapshot().assets![0]).not.toBe(a)
    const replacement = await pool.register(fixture('webp'), 'Fine wood', { id: a.id })
    await store.apply([{ op: 'asset', asset: replacement }])
    await store.apply([{ op: 'asset', asset: { ...replacement, name: 'Wood II' } }])
    expect(store.historyImageBytes).toBe(a.size + b.size + replacement.size)
    await store.undo()
    expect(pool.blob((await store.undo()).assets![0])).toBe(pool.blob(a))
    expect(pool.blob((await store.redo()).assets![0])).toBe(pool.blob(replacement))
    const previous = store.getSnapshot()
    await expect(store.apply([{ op: 'removeAsset', id: 'brass' }])).rejects.toThrow(/missing image/i)
    await expect(store.apply([{ op: 'asset', asset: { ...b, hash: '0'.repeat(64) } }])).rejects.toThrow(
      /missing image/i,
    )
    expect(store.getSnapshot()).toBe(previous)
    expect(serializeDocument(previous)).not.toContain('base64')
  })
})

function envelope(doc: SceneDocument, images: Blob[]) {
  const text = new Blob([serializeDocument(doc)])
  const h = new DataView(new ArrayBuffer(16))
  new Uint8Array(h.buffer).set(new TextEncoder().encode('KINETIC\0'))
  h.setUint32(8, 1, true)
  h.setUint32(12, text.size, true)
  return new Blob([h.buffer, text, ...images])
}

describe('portable project import', () => {
  it('retains the original v1 Cobalt document via migration and lightweight JSON', async () => {
    const source = readFileSync(new URL('../../docs/examples/Cobalt.kinetic.json', import.meta.url), 'utf8')
    const original = JSON.parse(source)
    expect(original.version).toBe(1)
    const pool = new AssetPool()
    const doc = await importProject(new Blob([source]), pool)
    expect(doc.version).toBe(2)
    expect(doc.nodes.map((n) => n.id)).toEqual(original.nodes.map((n: { id: string }) => n.id))
    const file = exportProject(doc, pool)
    expect(file.ext).toBe('kinetic.json')
    expect(await file.blob.text()).toBe(serializeDocument(doc))
    expect(await importProject(file.blob, new AssetPool())).toEqual(doc)
    expect(decoder).not.toHaveBeenCalled()
  })
  it('reopens a self-contained textured project with no local image cache or browser storage', async () => {
    const { pool, doc, a, b } = await scene()
    const { ext, blob } = exportProject(doc, pool)
    expect(ext).toBe('kinetic')
    expect(blob.size).toBe(16 + new Blob([serializeDocument(doc)]).size + a.size + b.size)
    const fresh = new AssetPool()
    const loaded = await importProject(blob, fresh)
    expect(loaded).toEqual(doc)
    for (const asset of loaded.assets!)
      expect(await fresh.blob(asset).arrayBuffer()).toEqual(await pool.blob(asset).arrayBuffer())
    expect(await exportProject(loaded, fresh).blob.arrayBuffer()).toEqual(await blob.arrayBuffer())
    expect(() => exportProject(doc, new AssetPool())).toThrow(/missing image/i)
  })
  it('rejects a package over the total budget without reading any bytes', async () => {
    const megabyte = new Blob([new ArrayBuffer(1024 ** 2)])
    const file = new Blob([...Array<Blob>(64).fill(megabyte), new Uint8Array(17)])
    const slice = vi.spyOn(file, 'slice')
    await expect(importProject(file, new AssetPool())).rejects.toThrow(/package exceeds/i)
    expect(slice).not.toHaveBeenCalled()
    expect(decoder).not.toHaveBeenCalled()
  })
  it('rejects unsupported, ambiguous and truncated envelopes before image decoding', async () => {
    const { doc, pool, a, b } = await scene()
    const { blob } = exportProject(doc, pool)
    const patch = (n: number, v: number) => {
      const bytes = new Uint8Array(4)
      new DataView(bytes.buffer).setUint32(0, v, true)
      return new Blob([blob.slice(0, n), bytes, blob.slice(n + 4)])
    }
    decoder.mockClear()
    for (const file of [
      patch(8, 99),
      patch(12, 0),
      patch(12, 16 * 1024 ** 2 + 1),
      blob.slice(0, 11),
      blob.slice(0, -1),
      new Blob([blob, 'trailing']),
      new Blob([serializeDocument(doc)]),
      new Blob([Uint8Array.of(0xff, 0xff)]),
      envelope({ ...doc, assets: [a, { ...a, id: b.id }] }, [fixture(), fixture()]),
      envelope({ ...doc, assets: [a] }, [fixture()]),
      envelope({ ...doc, assets: [a, { ...b, height: 5000 }] }, [fixture(), fixture('jpeg')]),
      envelope({ ...doc, assets: [a, { ...b, size: MAX_ASSET_BYTES + 1 }] }, []),
      envelope(createDocument(), []),
    ])
      await expect(importProject(file, new AssetPool())).rejects.toThrow()
    expect(decoder).not.toHaveBeenCalled()
  })
  it('validates hashes even on cache hits and never publishes a valid prefix of a broken package', async () => {
    const { doc, pool, a, b } = await scene()
    const wrap = (second: typeof b) => envelope({ ...doc, assets: [a, second] }, [fixture(), fixture('jpeg')])
    const corrupt = wrap({ ...b, hash: 'f'.repeat(64) })
    const fresh = new AssetPool()
    await expect(importProject(corrupt, fresh)).rejects.toThrow(/hash mismatch/i)
    expect(() => fresh.blob(a)).toThrow(/missing image/i)
    await expect(importProject(corrupt, pool)).rejects.toThrow(/hash mismatch/i)
    const changed = new Uint8Array(await fixture('jpeg').arrayBuffer())
    changed[15] ^= 1
    await expect(importProject(envelope(doc, [fixture(), new Blob([changed])]), pool)).rejects.toThrow(
      /hash mismatch/i,
    )
    await expect(importProject(wrap({ ...b, width: b.width + 1 }), pool)).rejects.toThrow(/does not match/i)
    await expect(importProject(wrap({ ...b, mime: 'image/png' }), pool)).rejects.toThrow(/format/i)
    const aborted = AbortSignal.abort()
    await expect(importProject(wrap(b), fresh, aborted)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
