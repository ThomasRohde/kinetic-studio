import { describe, expect, it } from 'vitest'
import * as T from 'three'
import { GroundField, groundAt } from './ground'
import {
  groundRecipe,
  treeSchema,
  terrainSchema,
  industrialWoodland,
  herdLandscape,
  herdPopulation,
} from './schema'
import { plantGeometry } from './plants'
import { forbidden, lockSpecimen, promoteSpecimen, scatter } from './scatter'
import { makeTerrain, makeTree } from './woodland'
import { windDisplacement } from './wind'

describe('native growth and editable terrain', () => {
  it('retains the main scaffold across levels and modifies only the chosen branch', () => {
    const options = treeSchema.parse({ species: 'birch', seed: 912 })
    const a = plantGeometry(options, 0),
      b = plantGeometry(options, 2)
    expect(a.branches).toEqual(b.branches)
    expect(b.geometry.index!.count).toBeGreaterThan(a.geometry.index!.count)
    const c = plantGeometry({ ...options, branchEdits: [{ index: 3, elevation: 29 }] }, 1)
    expect(c.branches[3].end).not.toEqual(b.branches[3].end)
    expect(c.branches[4]).toEqual(a.branches[4])
    for (const g of [a, b, c]) g.geometry.dispose()
  })
  it('keeps bends and collapsed tips finite and rejects unbounded branching', () => {
    const specimen = makeTree({
      stem: [
        [0, 0, 0, 38],
        [0, 0, 0, 30],
        [20, 0, 60, 8],
        [0, 0, 0, 0],
      ],
      density: 0,
    })
    const g = (specimen.root.children[0] as T.Mesh).geometry
    for (const attr of Object.values(g.attributes)) expect(attr.array.every(Number.isFinite)).toBe(true)
    expect(treeSchema.safeParse({ branches: 900 }).success).toBe(false)
    expect(terrainSchema.safeParse({ trees: 4000 }).success).toBe(false)
    expect(terrainSchema.safeParse({ groundCover: 100001 }).success).toBe(false)
    specimen.dispose()
  })
  it('keeps hero lenticels finite and anchored to the same branches on a leaning stem', () => {
    for (const detail of [2, 3] as const) {
      const o = treeSchema.parse({ species: 'birch', season: 'winter', lean: 13, age: 0.21, seed: 27 })
      const stand = plantGeometry(o, detail, true)
      const atlas = plantGeometry(o, detail)
      expect(stand.branches).toEqual(atlas.branches)
      const g = stand.geometry
      for (const field of Object.values(g.attributes)) expect(field.array.every(Number.isFinite)).toBe(true)
      const cost = (g.index!.count - atlas.geometry.index!.count) / 3
      expect(cost).toBeGreaterThan(300)
      expect(cost).toBeLessThan(1500)
      stand.geometry.dispose()
      atlas.geometry.dispose()
    }
  })
  it('draws all species and responds to growth and season', () => {
    for (const species of ['birch', 'pine', 'oak', 'rock', 'grass', 'shrub'] as const) {
      const o = treeSchema.parse({ species, seed: 48 })
      const adult = plantGeometry(o, 2),
        young = plantGeometry({ ...o, age: 0.14 }, 2)
      const height = (g: T.BufferGeometry) => g.boundingBox!.getSize(new T.Vector3()).z
      expect(height(young.geometry)).toBeLessThan(height(adult.geometry))
      if (species === 'oak' || species === 'birch') {
        const bare = plantGeometry({ ...o, season: 'winter' }, 2)
        expect(bare.geometry.index!.count).toBeLessThan(adult.geometry.index!.count)
        bare.geometry.dispose()
      }
      young.geometry.dispose()
      adult.geometry.dispose()
    }
  })
  it('intersects the same rendered triangles as contact queries', () => {
    const options = { ...herdLandscape, trees: 0, groundCover: 0, rocks: 0 }
    const made = makeTerrain(options)
    const mesh = made.root.children[0]
    for (const [x, y] of [
      [712, 0],
      [-2500, 1950],
      [4400, 8400],
      [0, 0],
    ]) {
      const ray = new T.Raycaster(new T.Vector3(x, y, 100000), new T.Vector3(0, 0, -1))
      const [hit] = ray.intersectObject(mesh)
      const measured = groundAt(options, x, y)
      expect(measured.inside).toBe(true)
      expect(Math.abs(hit.point.z - measured.height)).toBeLessThan(0.001)
      if (x !== 0 && y !== 0)
        expect(hit.face!.normal.dot(new T.Vector3(...measured.normal))).toBeGreaterThan(0.9999)
    }
    made.dispose()
    expect(made.root.children).toHaveLength(0)
  })
  it('keeps stable IDs and transforms outside a swept mask, and permits promotion', () => {
    const options = terrainSchema.parse({ trees: 250, groundCover: 500 })
    const plan = scatter(options)
    const exclusion = {
      layer: 'all' as const,
      center: [-32000, 0] as [number, number],
      to: [35000, 12000] as [number, number],
      radius: 13000,
    }
    const altered = scatter({ ...options, exclusions: [exclusion] })
    expect(altered.items.length).toBeLessThan(plan.items.length)
    expect(altered.items).toEqual(plan.items.filter((p) => !forbidden(exclusion, p.x, p.y, p.layer)))
    const p = plan.items[0]
    const lock = lockSpecimen(p)
    const saved = terrainSchema.parse(JSON.parse(JSON.stringify({ ...options, overrides: [lock] })))
    expect(scatter({ ...saved, seed: 2283 }).items[0]).toMatchObject({
      x: p.x,
      y: p.y,
      scale: p.scale,
      locked: true,
    })
    const promoted = promoteSpecimen(options, p.id)
    expect(scatter({ ...options, overrides: promoted.overrides }).items).toEqual(plan.items.slice(1))
    expect(promoted.position).toEqual([p.x, p.y, p.z])
  })
  it('copies support parameters without planting state and updates heights locally', () => {
    const terrain = terrainSchema.parse(herdLandscape)
    const shape = groundRecipe(terrain)
    expect(shape).not.toHaveProperty('trees')
    expect(shape).not.toHaveProperty('overrides')
    expect(shape.seed).toBe(herdPopulation.terrain!.seed)
    const field = new GroundField(shape)
    const altered = new GroundField(
      groundRecipe({
        ...terrain,
        hills: [...terrain.hills, { center: [220, 130], delta: -1800, radius: 4300 }],
      }),
    )
    expect(altered.sample(220, 130)).toBeLessThan(field.sample(220, 130) - 1500)
    expect(altered.sample(15000, -10000)).toBe(field.sample(15000, -10000))
  })
  it('does not silently fill infeasible density', () => {
    const o = { width: 1000, depth: 1000, trees: 7, spacing: 2000, rocks: 0, groundCover: 0 }
    expect(scatter(o).missing.tree).toBe(6)
  })
  it('keeps the industrial footprint flat and admits full woodland coverage', () => {
    const o = terrainSchema.parse(industrialWoodland)
    const g = new GroundField(o)
    expect(g.sample(20500, -21000)).toBeLessThanOrEqual(0)
    const made = makeTerrain(o)
    made.seek(44, 4, [18500, -24700, 370])
    const report = made.inspect(44)
    expect(report.missing).toEqual({ tree: 0, rock: 0, cover: 0 })
    expect(report.violations).toBe(0)
    expect(report.instances).toBeGreaterThan(51000)
    expect(report.levels.reduce((a, b) => a + b)).toBe(report.instances)
    expect(report.levels[2]).toBeGreaterThan(0)
    const source = made.root.children.find((o) => o instanceof T.InstancedMesh) as T.InstancedMesh
    const saved = source.instanceMatrix.array.slice()
    made.seek(0, 0, [290000, 0, 0])
    expect(made.inspect(0).levels[2]).toBe(0)
    expect(source.instanceMatrix.array).toEqual(saved)
    made.dispose()
  })
  it('evaluates a coherent absolute-time field across seeks with pinned roots', () => {
    const at = (t: number) => windDisplacement([2400, 8400, 500], t, 6, 225, 12)
    const recording = Array.from({ length: 1801 }, (_, i) => at(i / 60))
    for (let i = 0; i < 1801; i++) expect(at(i / 60)).toEqual(recording[i])
    for (let i = 0; i < 20; i++) {
      const j = (i * 461 + 711) % 1801
      expect(at(j / 60)).toEqual(recording[j])
    }
    expect(at(0)[0]).toBeGreaterThan(0)
    expect(at(0)[1]).toBeGreaterThan(0)
    expect(Math.hypot(...windDisplacement([200, 0, 0], 9, 10, 223, 0))).toBe(0)
  })
})
