import * as T from 'three'
import { describe, it, expect, vi } from 'vitest'
import { terrainSchema } from './schema'
import { GroundField } from './ground'
import { scatter, lockSpecimen, promoteSpecimen } from './scatter'
import { generateTerrain, mapRecords, recordAt, recordSize, transfers, replant } from './terrainData'
import { makeTerrain, makeTerrainAsync } from './woodland'
import { prepareTerrain } from './prepareTerrain'
import { cartography, masks, nearest, preview, recordIndex } from './map'

const options = terrainSchema.parse({
  width: 41000,
  depth: 33000,
  trees: 64,
  rocks: 85,
  groundCover: 1330,
  slope: -6.2,
})

describe('terrain worker and brush', () => {
  it('transfers buffers intact and uses the same placement in the synchronous fallback', async () => {
    const source = generateTerrain(options)
    const snapshot = structuredClone(source, { transfer: transfers(source) })
    expect(source.land.positions.byteLength).toBe(0)
    expect(source.batches[0].matrices.byteLength).toBe(0)
    const restored = await prepareTerrain(options)
    expect(snapshot).toEqual(restored)
    const records = await prepareTerrain(options, undefined, true)
    const copy = structuredClone(records, { transfer: transfers(records) })
    expect(records.byteLength).toBe(0)
    expect(copy).toEqual(mapRecords(options))
    expect(copy.length).toBe(snapshot.instances * recordSize)
    const direct = makeTerrain(options)
    const async = await makeTerrainAsync(options)
    expect(async.inspect(0)).toEqual(direct.inspect(0))
    direct.dispose()
    async.dispose()
  })
  it('keeps large jobs inside an offline photo or film worker, even where nested workers exist', async () => {
    const heavy = { ...options, groundCover: 3320 }
    const launch = vi.fn(() => {
      throw new Error('Second terrain script requested offline')
    })
    vi.stubGlobal('Worker', launch)
    try {
      expect(typeof document).toBe('undefined')
      const prepared = await prepareTerrain(heavy)
      const records = await prepareTerrain(heavy, undefined, true)
      expect(prepared.instances * recordSize).toBe(records.length)
      expect(launch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('honours cancellation before launch and between async generation and attachment', async () => {
    const controller = new AbortController()
    const result = makeTerrainAsync(options, controller.signal)
    controller.abort()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await expect(makeTerrainAsync(options, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('maps zoomed coordinates, selects real IDs and accurately previews overlapping strokes around a lock', () => {
    const plan = scatter(options)
    const first = plan.items[0]
    const o = { ...options, overrides: [lockSpecimen(first)] }
    const field = new GroundField(o)
    const rows = mapRecords(o)
    const { x, y } = first
    const p = cartography(o, { zoom: 4, center: [x, y] })
    expect(p.world(p.x(-1579), p.y(3222))).toEqual([-1579, 3222])
    expect(recordIndex(rows, 'tree-0')).toBe(nearest(rows, [x, y], 'tree'))
    expect(recordIndex(rows, 'tree-100000')).toBe(-1)
    expect(recordAt(rows, recordIndex(rows, 'tree-0'), field)).toMatchObject({ x, y, locked: true })
    const zones = masks(
      [
        [x, y],
        [0, y],
        [0, 0],
        [x, 0],
        [x, y],
      ],
      6200,
      'all',
    )
    const after = scatter({ ...o, exclusions: zones })
    const delta = plan.items.length - after.items.length
    expect(delta).toBeGreaterThan(10)
    expect(preview(rows, zones)).toEqual({ cleared: delta, locked: 1 })
    expect(after.failed).toContainEqual({ id: 'tree-0', reason: 'locked inside exclusion' })
    const cover = masks([[0, 0]], 6200, 'cover')
    expect(preview(rows, cover).cleared).toBe(scatter({ ...o, exclusions: cover }).removed.cover)
  })
  it('replants only the marked patch, preserving locked IDs, paths and tree spacing', () => {
    const source = terrainSchema.parse({
      ...options,
      trees: 108,
      groundCover: 1430,
      spacing: 1400,
      pathWidth: 1800,
    })
    const first = scatter(source).items.find(
      (p) => p.layer === 'tree' && Math.abs(p.x) < 12500 && Math.abs(p.y) < 10500,
    )!
    const o = { ...source, overrides: [lockSpecimen(first)] }
    const rows = mapRecords(o)
    const zones = masks([[first.x, first.y]], 8000, 'all')
    const edited = replant(o, rows, zones)
    expect(replant(o, rows, zones)).toEqual(edited)
    expect(edited.overrides.length).toBeGreaterThan(15)
    const old = scatter(o).items
    const next = scatter(edited)
    expect(next.failed).toEqual([])
    expect(next.items.length).toEqual(old.length)
    let moved = 0
    for (const [index, s] of old.entries()) {
      if (s.locked || Math.hypot(s.x - first.x, s.y - first.y) > 8000) expect(next.items[index]).toEqual(s)
      else if (s.x !== next.items[index].x || s.y !== next.items[index].y) moved++
    }
    expect(moved).toBeGreaterThan(12)
    expect(() => replant(o, rows, masks([[0, 0]], 62000, 'all'))).toThrow('512')
  })
  it('preserves local tilt, heading, tint and height when breaking a specimen out of a batch', () => {
    const source = generateTerrain(options)
    const promoted = promoteSpecimen(options, 'tree-0')
    const batch = source.batches.find((b) => b.ids.includes('tree-0'))!
    const index = batch.ids.indexOf('tree-0')
    const angles = promoted.rotation.map(T.MathUtils.degToRad)
    const transform = new T.Matrix4().compose(
      new T.Vector3(...promoted.position),
      new T.Quaternion().setFromEuler(new T.Euler(angles[0], angles[1], angles[2], 'XYZ')),
      new T.Vector3(...promoted.scale),
    )
    expect(Float32Array.from(transform.elements)).toEqual(batch.matrices.slice(16 * index, 16 * index + 16))
    expect(Float32Array.from(promoted.tree.tone)).toEqual(batch.colors.slice(3 * index, 3 * index + 3))
  })
})
