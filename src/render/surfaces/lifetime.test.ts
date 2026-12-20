import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as T from 'three'
import { SurfacePool, loadPreviewFinish } from '.'
import { installImageFixture, paintFixture } from './fixtures'
import { createFinish } from './material'
import { applyCommands, createDocument, isImage, type Material } from '../../core'

beforeAll(() => installImageFixture())
afterAll(() => vi.unstubAllGlobals())

const signal = new AbortController().signal
const source = () => new T.Group().add(new T.Mesh(new T.BoxGeometry(20, 30, 40)))
const blank: Material = { color: '#c6b8a2', metalness: 0.3, roughness: 0.5 }

describe('Surface ownership', () => {
  it('checks combined color, data and wrap variants before a large image is read', () => {
    const { assets, read } = paintFixture()
    const large = { ...assets[0], width: 4096, height: 4096 }
    const material = { ...blank, maps: { baseColor: large.id, roughness: large.id } }
    const doc = applyCommands(createDocument('Budget', 'budget'), [
      { op: 'asset', asset: large },
      { op: 'create', node: { id: 'a', name: 'A', geometry: { kind: 'sphere', radius: 8 }, material } },
      {
        op: 'create',
        node: {
          id: 'b',
          name: 'B',
          sourceId: 'a',
          material: { ...material, mapping: { mode: 'box', mirror: true } },
        },
      },
    ])
    const pool = new SurfacePool(doc.assets?.filter(isImage), read)
    expect(() => pool.preflight(doc.nodes)).toThrow('50,331,648 pixels')
    expect(read).not.toHaveBeenCalled()
    pool.dispose()
  })

  it('shares charts, GPU uploads and explicitly shared finishes independently', async () => {
    const { assets, read } = paintFixture()
    const model = source()
    const live = new SurfacePool()
    const next = new SurfacePool(assets, read)
    const recipe = { ...blank, maps: { baseColor: 'mask', ao: 'mask' }, shared: 'copper' }
    const a = await next.bind('a', model, recipe, signal, live)
    const b = await next.bind(
      'b',
      model,
      { ...recipe, maps: { ao: 'mask', baseColor: 'mask' } },
      signal,
      live,
    )
    const c = await next.bind('c', model, { ...recipe, shared: undefined, color: '#2271c9' }, signal, live)
    const d = await next.bind(
      'd',
      model,
      { ...recipe, shared: undefined, mapping: { mode: 'box', rotation: 26 } },
      signal,
      live,
    )
    const e = await next.bind(
      'e',
      model,
      { ...recipe, shared: undefined, mapping: { mode: 'box', mirror: true } },
      signal,
      live,
    )
    expect(a.finish).toBe(b.finish)
    expect(a.finish).not.toBe(c.finish)
    expect(a.finish!.map).toBe(c.finish!.map)
    expect(a.finish!.map).not.toBe(d.finish!.map)
    expect(a.finish!.map!.source).toBe(d.finish!.map!.source)
    expect(a.finish!.map!.source).toBe(e.finish!.map!.source)
    expect(a.finish!.map!.source).not.toBe(a.finish!.aoMap!.source)
    expect(a.finish!.map!.colorSpace).toBe(T.SRGBColorSpace)
    expect(a.finish!.aoMap!.colorSpace).toBe(T.NoColorSpace)
    expect(a.finish!.map!.flipY).toBe(false)
    expect(a.finish!.map!.generateMipmaps).toBe(true)
    expect(a.finish!.map!.wrapS).toBe(T.RepeatWrapping)
    expect(e.finish!.map!.wrapS).toBe(T.MirroredRepeatWrapping)
    expect(read).toHaveBeenCalledTimes(2)
    for (const result of [b, c, d, e]) expect(result.model).toBe(a.model)
    expect(next.stats()).toMatchObject({
      images: 2,
      textures: 6,
      uploads: 4,
      texturePixels: 4,
      charts: 1,
      finishes: 4,
    })
    next.dispose()
  })

  it('changes a UV matrix at commit without invalidating the shared pixel source or an active sampler', async () => {
    const { assets, read } = paintFixture()
    const model = source()
    const first = new SurfacePool(assets, read)
    const recipe = { ...blank, maps: { baseColor: 'print' } }
    const before = await first.bind('a', model, recipe, signal, new SurfacePool())
    const old = before.finish!.map!
    const released = vi.fn()
    old.addEventListener('dispose', released)
    const version = old.source.version
    const matrix = old.matrix.clone()
    const stale = new SurfacePool(assets, read)
    await stale.bind('a', model, recipe, signal, first)
    const next = new SurfacePool(assets, read)
    const change = { ...recipe, mapping: { mode: 'box' as const, rotation: 90 } }
    const after = await next.bind('a', model, change, signal, first)
    const desired = after.finish!.map!.matrix.clone()
    expect(old.matrix.equals(matrix)).toBe(true)
    expect(old.matrix.equals(desired)).toBe(false)
    next.adoptSamplers(first)
    first.dispose(next)
    stale.dispose(next)
    expect(after.finish!.map).toBe(old)
    expect(after.finish!.map!.matrix.equals(desired)).toBe(true)
    expect(old.source.version).toBe(version)
    expect(released).not.toHaveBeenCalled()
    const moved = new SurfacePool(assets, read)
    expect((await moved.bind('a', model, change, signal, next)).finish).toBe(after.finish)
    moved.dispose(next)
    next.dispose()
    expect(released).toHaveBeenCalledTimes(1)
  })

  it('disposes only abandoned maps and keeps the original untextured mesh intact', async () => {
    const { assets, read, image } = paintFixture()
    const model = source()
    const recipe = { ...blank, maps: { baseColor: 'print' } }
    const first = new SurfacePool(assets, read)
    const previous = await first.bind('a', model, recipe, signal, new SurfacePool())
    const geometry = (previous.model.children[0] as T.Mesh).geometry
    const releaseChart = vi.fn(),
      releaseTexture = vi.fn(),
      releaseFinish = vi.fn(),
      releaseSource = vi.fn()
    geometry.addEventListener('dispose', releaseChart)
    previous.finish!.map!.addEventListener('dispose', releaseTexture)
    previous.finish!.addEventListener('dispose', releaseFinish)
    ;(model.children[0] as T.Mesh).geometry.addEventListener('dispose', releaseSource)
    expect(previous.finish!.transparent).toBe(true)

    const trial = new SurfacePool(assets, read)
    const same = await trial.bind('a', model, recipe, signal, first)
    const scratch = await trial.bind(
      'b',
      model,
      { ...recipe, mapping: { mode: 'box', rotation: 90 } },
      signal,
      first,
    )
    const abandoned = vi.fn()
    scratch.finish!.map!.addEventListener('dispose', abandoned)
    trial.dispose(first)
    expect(abandoned).toHaveBeenCalledTimes(1)
    expect(same.finish).toBe(previous.finish)
    expect(read).toHaveBeenCalledTimes(1)
    expect(releaseChart).not.toHaveBeenCalled()
    expect(releaseTexture).not.toHaveBeenCalled()
    expect(releaseFinish).not.toHaveBeenCalled()

    const revised = new SurfacePool([image('print', [42, 81, 170, 255])], read)
    const replaced = await revised.bind('a', model, recipe, signal, first)
    expect(replaced.model).toBe(previous.model)
    expect(replaced.finish!.map!.source).not.toBe(previous.finish!.map!.source)
    expect(replaced.finish!.transparent).toBe(false)
    first.dispose(revised)
    expect(read).toHaveBeenCalledTimes(2)
    expect(releaseTexture).toHaveBeenCalledTimes(1)
    expect(releaseFinish).toHaveBeenCalledTimes(1)
    expect(releaseChart).not.toHaveBeenCalled()

    const restored = new SurfacePool(assets, read)
    const original = await restored.bind('a', model, null, signal, revised)
    expect(original.model).toBe(model)
    expect(original.finish).toBeUndefined()
    revised.dispose(restored)
    revised.dispose()
    expect(releaseChart).toHaveBeenCalledTimes(1)
    expect(releaseSource).not.toHaveBeenCalled()
    expect(restored.stats()).toMatchObject({
      textures: 0,
      texturePixels: 0,
      charts: 0,
      chartBytes: 0,
      finishes: 0,
    })
  })

  it('rejects missing and malformed images, and allows cancellation while reading a replacement', async () => {
    const { assets, material, read } = paintFixture()
    const pool = new SurfacePool()
    const g = source()
    const bad = new SurfacePool([{ ...assets[0], height: 3 }, ...assets.slice(1)], read)
    const missing = new SurfacePool([], read)
    await expect(missing.bind('a', g, material, signal, pool)).rejects.toThrow('Missing image')
    await expect(bad.bind('a', g, material, signal, pool)).rejects.toThrow('dimensions')
    const controller = new AbortController()
    const trial = new SurfacePool(assets, async (a) => {
      controller.abort()
      return read(a)
    })
    await expect(trial.bind('a', g, material, controller.signal, pool)).rejects.toMatchObject({
      name: 'AbortError',
    })
    for (const p of [trial, missing, bad]) {
      p.dispose(pool)
      expect(p.stats()).toMatchObject({ textures: 0, images: 0, charts: 0, finishes: 0 })
    }
  })

  it('uses the same color and wrapping rules for a swatch and releases its views', async () => {
    const { assets, material, read } = paintFixture()
    const preview = await loadPreviewFinish(
      { ...material, mapping: { mode: 'box', mirror: true } },
      assets,
      read,
      signal,
    )
    const texture = preview.material.map!
    expect(texture.colorSpace).toBe(T.SRGBColorSpace)
    expect(texture.wrapS).toBe(T.MirroredRepeatWrapping)
    expect(new T.Vector2(0.3, 0.2).applyMatrix3(texture.matrix).toArray()).toEqual([0.3, 0.8])
    const released = vi.fn()
    texture.addEventListener('dispose', released)
    preview.dispose()
    preview.dispose()
    expect(released).toHaveBeenCalledTimes(1)
  })

  it('keeps plain finishes lightweight and uses physical controls on a glass finish', () => {
    const plain = createFinish(blank)
    expect(plain).not.toBeInstanceOf(T.MeshPhysicalMaterial)
    expect(plain.depthWrite).toBe(true)
    const glass = createFinish({ ...blank, transmission: 0.9, ior: 1.55, clearcoat: 0.6 })
    expect(glass).toBeInstanceOf(T.MeshPhysicalMaterial)
    expect(glass).toMatchObject({ transmission: 0.9, ior: 1.55, clearcoat: 0.6, transparent: false })
    plain.dispose()
    glass.dispose()
  })
})
