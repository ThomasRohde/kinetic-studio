import { describe, expect, test } from 'vitest'
import {
  clearFinishCache,
  finishChannels,
  finishKinds,
  finishes,
  generateFinish,
  heightMasks,
  projectMasks,
  previewFinish,
  proceduralSchema,
  resolveWeather,
  synthesizeFinish,
  thumbnailSize,
  type FinishInput,
  type FinishMaps,
  type Weather,
} from './index'
import { cell, field } from './fields'

const size = 64
const n = size * size
const input = { size }
const bytesEqual = (a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray) =>
  a.length === b.length && a.every((v, i) => v === b[i])
const delta = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
  a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length
const mean = (a: Uint8ClampedArray) => a.reduce((sum, v, i) => sum + (i % 4 ? 0 : v), 0) / (a.length / 4)

describe('bounded procedural finishes', () => {
  test('validates compact declarative recipes and bounded, matching input buffers', () => {
    for (const recipe of [
      { kind: 'script' },
      { kind: 'woven', seed: -1 },
      { kind: 'canvas', resolution: 2048 },
      { kind: 'floor', source: 'unknown input' },
      { kind: 'knurled', weather: { oil: 2 } },
      { kind: 'oxidation', weather: { style: 'severe' } },
    ])
      expect(proceduralSchema.safeParse(recipe).success).toBe(false)
    expect(() => synthesizeFinish({ kind: 'plain' }, { size: 1025 })).toThrow(/1024/)
    expect(() => synthesizeFinish({ kind: 'plain' }, { edge: new Uint8Array(13) })).toThrow(/mask/)
    expect(() =>
      synthesizeFinish({ kind: 'plain' }, { size, maps: { baseColor: new Uint8Array(n) } }),
    ).toThrow(/RGBA/)
    expect(resolveWeather({ style: 'service', dust: 0, oil: undefined })).toMatchObject({
      dust: 0,
      oil: 0.34,
    })
  })

  test('all surfaces produce coherent RGBA maps, periodic relief, and repeatable thumbnails', () => {
    const names = new Set<string>()
    for (const kind of finishKinds) {
      const def = finishes[kind]
      names.add(def.name)
      expect(def.tileMm).toBeGreaterThan(1)
      const recipe = { kind, seed: 54356 }
      const take = synthesizeFinish(recipe, input)
      expect(take.size).toBe(size)
      expect(take.height.length).toBe(n)
      expect(take.thumbnail.length).toBe(thumbnailSize ** 2 * 4)
      expect(bytesEqual(take.thumbnail, previewFinish(take))).toBe(true)
      for (const key of finishChannels) {
        const map = take.maps[key]
        expect(map).toBeInstanceOf(Uint8ClampedArray)
        expect(map.length).toBe(4 * n)
        expect(map.every((x, i) => i % 4 !== 3 || x === 255)).toBe(true)
      }
      const { normal, baseColor } = take.maps
      let min = 2,
        max = 0
      for (let i = 0; i < normal.length; i += 4) {
        const length = Math.hypot(normal[i] - 127.5, normal[i + 1] - 127.5, normal[i + 2] - 127.5) / 127.5
        min = Math.min(min, length)
        max = Math.max(max, length)
      }
      expect(min).toBeGreaterThan(0.991)
      expect(max).toBeLessThan(1.009)
      const again = synthesizeFinish(recipe, input)
      for (const key of finishChannels) expect(bytesEqual(take.maps[key], again.maps[key])).toBe(true)
      if (kind !== 'plain') {
        const variant = synthesizeFinish({ ...recipe, seed: 54357 }, input)
        expect(delta(variant.maps.baseColor, baseColor), kind).toBeGreaterThan(0.02)
        expect(Math.max(...take.height) - Math.min(...take.height), kind).toBeGreaterThan(1)
      }
    }
    expect(names.size).toBe(21)
  }, 20000)

  test('keeps the clean source and packed channels when no effect is selected', () => {
    const maps = {} as FinishMaps
    for (const key of finishChannels)
      maps[key] = Uint8ClampedArray.from({ length: 4 * n }, (_, i) => (i * 31 + 73) % 256)
    const source = { size, color: '#ffffff', metalness: 1, roughness: 1, maps }
    const result = synthesizeFinish({ kind: 'plain', weather: { style: 'factory' } }, source)
    const untouched = synthesizeFinish({ kind: 'plain', weather: { style: 'abandoned', age: 0 } }, source)
    for (const key of finishChannels) {
      expect(result.maps[key].buffer).not.toBe(maps[key].buffer)
      expect(bytesEqual(maps[key], result.maps[key])).toBe(true)
      expect(bytesEqual(maps[key], untouched.maps[key])).toBe(true)
    }
    const altered = synthesizeFinish({ kind: 'plain', weather: { style: 'service' } }, source)
    expect(delta(altered.maps.baseColor, maps.baseColor)).toBeGreaterThan(2)
    expect(altered.maps.baseColor.every((x, i) => i % 4 !== 3 || x === maps.baseColor[i])).toBe(true)
    const clean = synthesizeFinish(
      { kind: 'plain' },
      { size, color: '#4070ae', roughness: 0.27, metalness: 0.78 },
    )
    expect([...clean.maps.baseColor.subarray(0, 4)]).toEqual([64, 112, 174, 255])
    expect(clean.maps.roughness[1]).toBe(69)
    expect(clean.maps.metalness[2]).toBe(199)
    expect([...clean.maps.normal.subarray(0, 4)]).toEqual([128, 128, 255, 255])
  })

  test('lattice, warped grain and weather fields wrap at the repeat boundaries', () => {
    const point = (u: number, v: number) => {
      const sample = { radius: 0, seam: 0, variant: 0 }
      cell(sample, u, v, 773, 7)
      return [sample.radius, sample.seam, sample.variant, field(u, v, 485, 9, 47)]
    }
    for (const x of [-0.87, -0.25, 0, 0.129, 0.93, 1.0]) {
      const a = point(x, 0.94),
        b = point(x + 1, -0.06)
      for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 9)
    }
    // Pixel centres are half a texel from the mathematical boundary.
    // The change across each seam should be comparable to an ordinary step.
    for (const kind of finishKinds) {
      const result = synthesizeFinish({ kind, seed: 479, weather: { style: 'service' } }, { size: 128 })
      for (const map of [result.maps.baseColor, result.maps.normal]) {
        let seams = 0,
          all = 0
        for (let y = 0; y < 128; y++)
          for (let x = 0; x < 128; x++)
            for (let c = 0; c < 3; c++) {
              const a = map[4 * (128 * y + x) + c]
              const dx = Math.abs(a - map[4 * (128 * y + ((x + 1) % 128)) + c])
              const dy = Math.abs(a - map[4 * (128 * ((y + 1) % 128) + x) + c])
              if (x === 127) seams += dx
              if (y === 127) seams += dy
              all += dx + dy
            }
        expect((seams * 128) / all, kind).toBeLessThan(2.4)
      }
    }
  }, 15000)
})

describe('weather layers', () => {
  const specimen = (weather: Weather, extra: FinishInput = {}) =>
    synthesizeFinish({ kind: 'paintedSteel', weather, seed: 77 }, { size, ...extra }).maps
  test('each layer responds independently, and age zero restores the original substrate', () => {
    const clean = specimen({})
    for (const key of [
      'dust',
      'grime',
      'edgeWear',
      'chips',
      'scratches',
      'oxidation',
      'fade',
      'oil',
      'deposits',
    ]) {
      const changed = specimen({ [key]: 1 })
      expect(delta(clean.baseColor, changed.baseColor), key).toBeGreaterThan(0.1)
      expect(delta(clean.roughness, changed.roughness), key).toBeGreaterThan(0.01)
    }
    const used = specimen({ style: 'service' })
    const derelict = specimen({ style: 'abandoned' })
    const dirt = (maps: FinishMaps) => delta(clean.baseColor, maps.baseColor)
    expect(dirt(used)).toBeGreaterThan(1)
    expect(dirt(derelict)).toBeGreaterThan(dirt(used))
    expect(dirt(specimen({ style: 'abandoned', age: 0 }))).toBe(0)
    expect(mean(specimen({ oil: 1 }).roughness)).toBeLessThan(mean(clean.roughness))
    expect(mean(specimen({ dust: 1 }).roughness)).toBeGreaterThan(mean(clean.roughness))
    expect(mean(specimen({ chips: 1 }).metalness)).toBeGreaterThan(mean(clean.metalness))
  })

  test('supports directional streaks, mineral color and substrate interaction', () => {
    const base = specimen({ deposits: 1, dust: 0.66 })
    expect(
      delta(base.baseColor, specimen({ deposits: 1, dust: 0.66, direction: -45 }).baseColor),
    ).toBeGreaterThan(0.4)
    expect(
      delta(base.baseColor, specimen({ deposits: 1, dust: 0.66, color: '#ead7ef' }).baseColor),
    ).toBeGreaterThan(1)
    expect(delta(base.baseColor, specimen({ deposits: 1, dust: 0.66, scale: 2 }).baseColor)).toBeGreaterThan(
      0.25,
    )
    const textile = (interaction: number) =>
      synthesizeFinish({ kind: 'canvas', weather: { oxidation: 1, interaction } }, input)
    expect(delta(textile(1).maps.baseColor, textile(0).maps.baseColor)).toBeGreaterThan(2)
  })

  test('external edge, cavity, exposure and up masks direct different effects', () => {
    const on = new Uint8Array(n).fill(255),
      off = new Uint8Array(n)
    const a = specimen({ edgeWear: 0.9 }, { edge: on }),
      b = specimen({ edgeWear: 0.9 }, { edge: off })
    expect(mean(a.metalness)).toBeGreaterThan(mean(b.metalness) + 65)
    const c = specimen({ grime: 0.8 }, { cavity: on }),
      d = specimen({ grime: 0.8 }, { cavity: off })
    expect(mean(c.baseColor)).toBeLessThan(mean(d.baseColor) - 25)
    expect(
      delta(
        specimen({ fade: 1 }, { exposure: on }).baseColor,
        specimen({ fade: 1 }, { exposure: off }).baseColor,
      ),
    ).toBeGreaterThan(3)
    expect(mean(specimen({ dust: 1 }, { up: on }).roughness)).toBeGreaterThan(
      mean(specimen({ dust: 1 }, { up: off }).roughness) + 15,
    )
  })
  test('a raised panel protects adjacent recesses and exposes the outer lip', () => {
    const height = Float32Array.from({ length: n }, (_, i) => (i % size < 32 ? 12 : 0))
    const data = heightMasks(height, size, 64, [1, 0, 0])
    expect(data.edge[31]).toBe(255)
    expect(data.edge[12]).toBe(0)
    expect(data.cavity[32]).toBe(255)
    expect(data.exposure[32]).toBeLessThan(data.exposure[12])
    expect(data.up[31]).toBeGreaterThan(240)
    expect(data.up[12]).toBe(0)
    expect(data.normal[31 * 4]).toBeGreaterThan(240)
    const { normal, ...masks } = data
    const result = specimen({ edgeWear: 0.91 }, { ...masks, maps: { normal } })
    expect(result.metalness[31 * 4]).toBeGreaterThan(result.metalness[12 * 4])
  })
})

test('queued renders can be cancelled, retried and consumed without sharing mutable pixels', async () => {
  clearFinishCache()
  const controller = new AbortController()
  const a = generateFinish({ kind: 'canvas', seed: 179 }, controller.signal, input)
  const late = generateFinish({ kind: 'dust' }, controller.signal, input)
  controller.abort()
  const results = await Promise.allSettled([a, late])
  for (const result of results)
    expect(result).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } })
  const signal = new AbortController().signal
  const recipe = { kind: 'ripstop' as const, seed: 53 }
  const first = await generateFinish(recipe, signal, input)
  const before = first.maps.baseColor[0]
  first.maps.baseColor[0] = 255 - before
  const cached = await generateFinish(recipe, signal, input)
  expect(cached.maps.baseColor[0]).toBe(before)
  await expect(generateFinish(recipe, signal, { ...input, roughness: NaN })).rejects.toThrow(/roughness/)
  const masked = await generateFinish({ ...recipe, weather: { dust: 1 } }, signal, {
    ...input,
    up: new Uint8Array(n).fill(255),
  })
  expect(delta(masked.maps.baseColor, cached.maps.baseColor)).toBeGreaterThan(1)
  clearFinishCache()
})
describe('single planar masks', () => {
  const slab = {
    positions: new Float32Array([
      -20, -18, 0, 20, -18, 0, 20, 18, 0, -20, 18, 0, -7, -6, 9, 7, -6, 9, 7, 6, 9, -7, 6, 9,
    ]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
  }
  test('selects the front height, isolates a raised lip and respects coverage', () => {
    const front = projectMasks(slab, { size, tileMm: 64 })
    const behind = projectMasks(slab, { size, tileMm: 64, side: -1 })
    const center = 32 * size + 32
    expect(front.coverage.filter(Boolean)).toHaveLength(40 * 36)
    expect(front.up[center]).toBe(255)
    expect(front.edge[center + 6]).toBe(255)
    expect(front.cavity[center + 7]).toBe(255)
    expect(behind.up[center]).toBe(0)
    expect(behind.edge[center + 6]).toBe(0)
    expect(front.coverage[0]).toBe(0)
    const clean = synthesizeFinish({ kind: 'paintedSteel' }, input)
    const chipped = synthesizeFinish(
      { kind: 'paintedSteel', weather: { style: 'abandoned' } },
      { ...input, ...front },
    )
    expect(delta(chipped.maps.baseColor, clean.maps.baseColor)).toBeGreaterThan(1)
    expect(
      chipped.maps.baseColor.every((v, i) => front.coverage[i >> 2] || v === clean.maps.baseColor[i]),
    ).toBe(true)
  })
  test('maps all three axes and accepts an unindexed local mesh', () => {
    const xyz = [-5, 0, 0, 3, 0, 0, 3, 0, 8, -5, 0, 0, 3, 0, 8, -5, 0, 8]
    const positions = new Float32Array(xyz)
    const z = projectMasks({ positions }, { size, tileMm: 64 })
    expect(z.coverage.some(Boolean)).toBe(false)
    const y = projectMasks({ positions }, { size, tileMm: 64, axis: 'y', center: [-1, -4], up: [0, -1, 0] })
    expect(y.coverage.filter(Boolean)).toHaveLength(64)
    expect(y.coverage[28 * size + 28]).toBe(255)
    expect(y.coverage[36 * size + 28]).toBe(0)
    expect(y.up[32 * size + 32]).toBe(255)
    const yz = positions.map((v, i) => (i % 3 === 0 ? 0 : i % 3 === 1 ? positions[i - 1] : v))
    const x = projectMasks(
      { positions: yz },
      { size, tileMm: 64, axis: 'x', center: [-1, -4], up: [1, 0, 0] },
    )
    expect(bytesEqual(x.coverage, y.coverage)).toBe(true)
    expect(bytesEqual(x.up, y.up)).toBe(true)
  })
  test('bounds malformed and pathological triangle sets', () => {
    const options = { size, tileMm: 64 }
    expect(() => projectMasks({ ...slab, indices: new Uint32Array([0, 1, 9]) }, options)).toThrow(
      /missing vertex/,
    )
    expect(() => projectMasks({ ...slab, indices: new Uint16Array(7) }, options)).toThrow(/triangular/)
    const many = Uint16Array.from({ length: 3 * 160 }, (_, i) => i % 3)
    expect(() => projectMasks({ ...slab, indices: many }, { size: 1024, tileMm: 64 })).toThrow(
      /raster budget/,
    )
  })
})
