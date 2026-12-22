import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import * as T from 'three'
import {
  terrainSchema,
  treeSchema,
  industrialWoodland,
  herdLandscape,
  groundRecipe,
  type DensityMask,
} from './schema'
import { specimenRecipe, styleFamily, scatter, promoteSpecimen, lockSpecimen } from './scatter'
import { plantGeometry } from './plants'
import { densityFilter, retainedAt, masks } from './density'
import { preview } from './map'
import { makeTerrain } from './woodland'
import { generateTerrain, mapRecords, recordSize, replant } from './terrainData'

const plot = terrainSchema.parse({
  width: 42000,
  depth: 47000,
  spacing: 1140,
  trees: 180,
  rocks: 60,
  groundCover: 2000,
  speciesWeights: [1, 1, 1],
  seed: 853,
})
describe('landscape editing', () => {
  it('keeps the existing seed, recipes, colours, frame and draw grouping without styling or thinning', () => {
    const hash = createHash('sha256')
    for (const o of [
      terrainSchema.parse({}),
      terrainSchema.parse(industrialWoodland),
      terrainSchema.parse(herdLandscape),
      plot,
    ]) {
      hash.update(JSON.stringify(o))
      for (const species of ['birch', 'pine', 'oak', 'grass', 'shrub', 'rock'] as const) {
        for (let k = 0; k < 4; k++)
          hash.update(JSON.stringify(treeSchema.parse(specimenRecipe(o, species, k))))
      }
    }
    const plan = generateTerrain(plot)
    for (const b of plan.batches) {
      hash.update(b.ids.join(','))
      hash.update(new Uint8Array(b.matrices.buffer))
      hash.update(new Uint8Array(b.colors.buffer))
    }
    expect(hash.digest('hex')).toBe('75492256c00696c987fe35f9e90f9829ec845556d8ae54c2ab5744950eb05719')
  })
})

const style = {
  crown: 1.65,
  bark: '#634328',
  foliage: '#7a7c39',
  seed: 136,
  branches: 12,
  branchEdits: [
    { index: 4, length: 0 },
    { index: 6, elevation: 61 },
  ],
}
describe('family recipes', () => {
  it('changes just one tree family, preserves the placement stream and freezes a promoted recipe', () => {
    const first = styleFamily(plot, 'pine', { height: 18900 })
    const edited = styleFamily(first, 'birch', style)
    const saved = terrainSchema.parse(JSON.parse(JSON.stringify(edited)))
    expect(saved).toEqual(edited)
    expect(groundRecipe(saved)).toEqual(groundRecipe(plot))
    const plan = scatter(plot)
    expect(scatter(saved)).toEqual(plan)
    const birch = plan.items.find((p) => p.species === 'birch')!
    const selected = promoteSpecimen(saved, birch.id)
    expect(treeSchema.parse(selected.tree)).toMatchObject({ ...style, seed: expect.any(Number) })
    const after = styleFamily(saved, 'birch', { crown: 0.74 })
    expect(selected.tree.crown).toBe(1.65)
    const reduced = styleFamily(after, 'birch', null)
    expect(reduced).toEqual(first)
    expect(JSON.stringify(styleFamily(reduced, 'pine', null))).toEqual(JSON.stringify(plot))
    expect(specimenRecipe(saved, 'pine', 0)).toEqual({ ...specimenRecipe(plot, 'pine', 0), height: 18900 })
    expect(specimenRecipe(saved, 'oak', 2)).toEqual(specimenRecipe(plot, 'oak', 2))
    expect(specimenRecipe(saved, 'grass', 0)).toEqual(specimenRecipe(plot, 'grass', 0))
    const variants = new Set<number>()
    for (const k of [0, 1, 2]) {
      const o = treeSchema.parse(specimenRecipe(saved, 'birch', k))
      variants.add(o.seed)
      expect(specimenRecipe(saved, 'birch', k)).toEqual(specimenRecipe({ ...saved, seed: 555 }, 'birch', k))
      for (const level of [0, 1, 2] as const) {
        const { geometry, branches } = plantGeometry(o, level)
        expect(branches).toHaveLength(11)
        expect(branches.find((a) => a.index === 4)).toBeUndefined()
        expect(branches.find((a) => a.index === 6)?.elevation).toBe(61)
        geometry.dispose()
      }
    }
    expect(variants.size).toBe(3)
  })
  it('uses the family mesh in real batches at all distances with finite wind bounds', () => {
    const o = styleFamily(
      { ...plot, trees: 12, groundCover: 0, rocks: 0, speciesWeights: [1, 0, 0] },
      'birch',
      style,
    )
    const terrain = makeTerrain(o)
    const row = terrain.root.children.find((n) => n instanceof T.InstancedMesh) as T.InstancedMesh
    const site = scatter(o).items.find((p) => p.id === row.userData.planting[0])!
    const recipe = treeSchema.parse(specimenRecipe(o, site.species, site.variant))
    // Use this batch's group centre for the close view.
    const draw = generateTerrain(o).batches.find((b) => b.ids.includes(site.id))!
    const matrix = new T.Matrix4(),
      sphere = new T.Sphere()
    for (const [level, d] of [
      [0, 100000],
      [1, 43000],
      [2, 0],
      [0, 100000],
    ] as const) {
      terrain.seek(4, 18, [draw.center[0], draw.center[1], draw.center[2] + d])
      const expected = plantGeometry(recipe, level).geometry
      expect(row.geometry.name).toBe(expected.name)
      expect(row.geometry.getAttribute('position').array).toEqual(expected.getAttribute('position').array)
      expect(row.geometry.getAttribute('color').array).toEqual(expected.getAttribute('color').array)
      for (let j = 0; j < row.count; j++) {
        row.getMatrixAt(j, matrix)
        sphere.copy(expected.boundingSphere!).applyMatrix4(matrix)
        const needed = row.boundingSphere!.center.distanceTo(sphere.center) + sphere.radius
        expect(needed).toBeLessThanOrEqual(row.boundingSphere!.radius + 1e-8)
      }
      expected.dispose()
    }
    terrain.dispose()
  })
  it('keeps sapling geometry inside the track-gap envelope when styling adult birches', () => {
    const source = terrainSchema.parse(industrialWoodland)
    const o = styleFamily(source, 'birch', { ...style, lean: 27, height: 58000 })
    expect(specimenRecipe(o, 'birch', 3)).toEqual({
      ...specimenRecipe(source, 'birch', 3),
      bark: style.bark,
      foliage: style.foliage,
    })
  })
})
const stroke: DensityMask = {
  path: [
    [-14400, -5000],
    [7000, -5000],
    [7000, 14700],
  ],
  radius: 7900,
  retain: 0.2,
  falloff: 0.6,
  layer: 'cover',
}
describe('painted thinning', () => {
  it('has a uniform core and smooth edge with a precise hard-edge option', () => {
    expect(retainedAt(stroke, 0)).toBe(0.2)
    expect(retainedAt(stroke, 0.4 * stroke.radius)).toBe(0.2)
    expect(retainedAt(stroke, 0.7 * stroke.radius)).toBeCloseTo(0.6, 12)
    expect(retainedAt(stroke, stroke.radius)).toBe(1)
    expect(retainedAt({ ...stroke, falloff: 0 }, stroke.radius)).toBe(0.2)
    expect(retainedAt({ ...stroke, falloff: 0 }, stroke.radius + 0.001)).toBe(1)
    expect(densityFilter(plot.seed)).toBeUndefined()
  })
  it('matches preview, preserves pins and keeps overlapping strokes, order and reload deterministic', () => {
    const initial = scatter(plot)
    const thin = densityFilter(plot.seed, [stroke])!
    const pin = initial.items.find((p) => thin(p.x, p.y, p.layer, Number(p.id.split('-')[1])))!
    const source = { ...plot, overrides: [lockSpecimen(pin)] }
    const rows = mapRecords(source)
    const zones = masks(stroke.path, stroke.radius, stroke.layer)
    const marked = preview(rows, zones, { seed: plot.seed, mask: stroke })
    const edited = { ...source, densityMasks: [stroke] }
    const after = scatter(edited)
    expect(marked.locked).toBe(1)
    expect(marked.cleared).toBeGreaterThan(170)
    expect(marked.cleared).toBeLessThan(preview(rows, zones).cleared)
    expect(after.removed).toEqual({ tree: 0, rock: 0, cover: marked.cleared })
    const projected = new Set(marked.hits)
    expect(after.items).toEqual(scatter(source).items.filter((_, k) => !projected.has(k * recordSize)))
    expect(after.failed).toEqual([])
    expect(scatter(JSON.parse(JSON.stringify(edited)))).toEqual(after)
    expect(scatter({ ...source, densityMasks: [stroke, stroke] })).toEqual(after)
    const split = zones.map((z) => ({ ...stroke, path: [z.center, z.to!] }))
    expect(scatter({ ...source, densityMasks: split.reverse() })).toEqual(after)
    expect(scatter({ ...source, densityMasks: [{ ...stroke, retain: 1 }] })).toEqual(scatter(source))
  })
  it('keeps thinning alive across replant and preserves an existing explicit scale', () => {
    const mask: DensityMask = { path: [[0, 0]], layer: 'cover', radius: 3500, falloff: 0, retain: 0 }
    const o = { ...plot, densityMasks: [mask] }
    const eligible = scatter(o).items.find((p) => p.layer === 'cover' && Math.hypot(p.x, p.y) < 4450)!
    const source = { ...o, overrides: [{ id: eligible.id, scale: 0.7, locked: false, removed: false }] }
    const patch = masks([[0, 0]], 6900, 'cover')
    const after = scatter(replant(source, mapRecords(source), patch))
    expect(after.items.length).toBe(scatter(source).items.length)
    expect(after.items.find((p) => p.id === eligible.id)?.scale).toBe(0.7)
    expect(after.items.some((p) => p.layer === 'cover' && Math.hypot(p.x, p.y) <= 3500)).toBe(false)
  })
  it('caps work by total segments and rejects unknown styles and malformed masks', () => {
    const path = Array.from({ length: 34 }, () => [0, 0])
    expect(
      terrainSchema.safeParse({
        densityMasks: [
          { ...stroke, path },
          { ...stroke, path },
        ],
      }).success,
    ).toBe(false)
    for (const patch of [{ path: [] }, { retain: 1.02 }, { radius: 0 }, { falloff: -1 }, { layer: 'leaf' }])
      expect(terrainSchema.safeParse({ densityMasks: [{ ...stroke, ...patch }] }).success).toBe(false)
    for (const v of [
      { fir: style },
      { birch: { height: 80000 } },
      { pine: { species: 'oak' } },
      { oak: { branchEdits: [{ index: 9, length: -1 }] } },
    ])
      expect(terrainSchema.safeParse({ speciesStyles: v }).success).toBe(false)
  })
})

describe('pinning and promotion bounds', () => {
  it('keeps pins after reducing density, hides off-plot sites and restores them on expansion', () => {
    const sparse = { ...plot, groundCover: 0, rocks: 0 }
    const sites = scatter(sparse).items
    const pins = [sites[91], sites[150]].map(lockSpecimen)
    const source = { ...sparse, overrides: pins, trees: 0 }
    const retained = scatter(source)
    expect(retained.items.map(lockSpecimen)).toEqual(pins)
    const tiny = scatter({ ...source, width: 1000, depth: 1000 })
    expect(tiny.items).toHaveLength(0)
    expect(tiny.failed).toEqual(pins.map(({ id }) => ({ id, reason: 'locked outside surface' })))
    const restored = scatter({ ...sparse, overrides: pins })
    expect(restored.items).toHaveLength(sites.length)
    expect(restored.items.filter((p) => p.locked).map(lockSpecimen)).toEqual(pins)
    const promoted = promoteSpecimen(source, pins[0].id)
    expect(scatter({ ...source, overrides: promoted.overrides }).items).toHaveLength(1)
    expect(() => lockSpecimen({ ...sites[0], scale: 77 })).toThrow('scale')
  })
  it('requires a free slot for a new removal but reuses an existing adjustment on promotion', () => {
    const source = {
      ...plot,
      overrides: Array.from({ length: 512 }, (_, n) => ({ id: 'cover-' + n, locked: false, removed: false })),
    }
    expect(() => promoteSpecimen(source, 'tree-0')).toThrow('Restore')
    const result = promoteSpecimen(source, 'cover-0')
    expect(result.overrides).toHaveLength(512)
    expect(terrainSchema.safeParse({ ...source, overrides: result.overrides }).success).toBe(true)
  })
  it('terminates for microscopic spacing and reports chained overlap conflicts between pins', () => {
    const base = { ...plot, trees: 3, rocks: 0, groundCover: 0 }
    expect(scatter({ ...base, spacing: 1e-22 }).items).toHaveLength(3)
    const overrides = scatter(base).items.map((p, n) => lockSpecimen({ ...p, x: n * 920, y: 0 }))
    const violations = scatter({ ...base, overrides }).failed
    expect(violations).toEqual(
      ['tree-1', 'tree-2'].map((id) => ({ id, reason: 'tree spacing after override' })),
    )
  })
})
