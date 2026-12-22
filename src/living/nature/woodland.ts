import * as T from 'three'
import { restoreLand, GroundField } from './ground'
import { release, vec, xyz, type Eye } from './mesh'
import { plantGeometry, type Detail } from './plants'
import { specimenRecipe } from './scatter'
import {
  treeSchema,
  terrainSchema,
  type TreeInput,
  type TerrainInput,
  type Terrain,
  type Quality,
  type Species,
} from './schema'
import { generateTerrain, type PreparedTerrain } from './terrainData'
import { prepareTerrain } from './prepareTerrain'
import { windMaterial } from './wind'

export function makeTree(input: TreeInput = {}) {
  const o = treeSchema.parse(input)
  const detail = o.quality === 'draft' ? 1 : o.quality === 'hero' ? 3 : 2
  const { geometry, branches } = plantGeometry(o, detail, true)
  const breeze = windMaterial(o.windResponse)
  const root = new T.Group()
  root.name = o.species
  if (o.tone) breeze.material.color.fromArray(o.tone)
  const mesh = new T.Mesh(geometry, breeze.material)
  mesh.name = 'Growth • ' + o.species
  mesh.castShadow = mesh.receiveShadow = true
  mesh.customDepthMaterial = breeze.depth
  root.add(mesh)
  return {
    root,
    seek: breeze.seek,
    inspect: (time: number) => ({
      time,
      species: o.species,
      season: o.season,
      seed: o.seed,
      age: o.age,
      triangles: geometry.index!.count / 3,
      method: 'seeded render surface, conservative wind bounds in local mm',
      bounds: [geometry.boundingBox!.min.toArray(), geometry.boundingBox!.max.toArray()],
      branches,
    }),
    dispose: () => release(root, [breeze.map]),
  }
}

function lod(species: Species, d: number, quality: Quality): Detail {
  const limit = quality === 'draft' ? 0.56 : quality === 'hero' ? 1.45 : 1
  const n = d / limit
  if (species === 'grass') return n < 4100 ? 2 : n < 16000 ? 1 : 0
  if (species === 'shrub') return n < 2400 ? 2 : n < 11000 ? 1 : 0
  if (species === 'rock') return n < 10000 ? 2 : n < 44000 ? 1 : 0
  return n < 15500 ? 2 : n < 53000 ? 1 : 0
}

export function makeTerrain(input: TerrainInput = {}) {
  const o = terrainSchema.parse(input)
  return restoreTerrain(o, generateTerrain(o))
}
export async function makeTerrainAsync(input: TerrainInput = {}, signal?: AbortSignal) {
  const o = terrainSchema.parse(input)
  const data = await prepareTerrain(o, signal)
  signal?.throwIfAborted()
  return restoreTerrain(o, data)
}
// Preserve one wind-expanded bound per detail. Repeated shot changes
// otherwise recompute all instance bounds in both the editor and film.
function plantingSphere(draw: T.InstancedMesh) {
  const local = draw.geometry.boundingSphere!
  const m = new T.Matrix4(),
    one = new T.Sphere(),
    box = new T.Box3()
  for (let i = 0; i < draw.count; i++) {
    draw.getMatrixAt(i, m)
    one.copy(local).applyMatrix4(m)
    box.expandByPoint(one.center)
  }
  const center = box.getCenter(vec())
  let radius = 0
  for (let i = 0; i < draw.count; i++) {
    draw.getMatrixAt(i, m)
    one.copy(local).applyMatrix4(m)
    radius = Math.max(radius, center.distanceTo(one.center) + one.radius)
  }
  return new T.Sphere(center, radius)
}
function restoreTerrain(o: Terrain, data: PreparedTerrain) {
  const field = new GroundField(o)
  const land = restoreLand(data.land, o)
  const root = new T.Group()
  root.name = 'Terrain • ' + o.preset
  root.add(land)
  const breeze = windMaterial(o.windResponse)
  const { bySpecies, instances, removed, missing, violations, examples, specimen } = data
  const bank = new Map<string, T.BufferGeometry>()
  const batches: {
    draw: T.InstancedMesh
    center: T.Vector3
    size: number
    species: Species
    variant: number
    level: Detail
    bounds: T.Sphere[]
  }[] = []
  function geometry(species: Species, variant: number, level: Detail) {
    const key = species + '-' + variant + '-' + level
    let g = bank.get(key)
    if (!g) {
      const recipe = treeSchema.parse(specimenRecipe(o, species, variant))
      g = plantGeometry(recipe, level, o.preset === 'industrial').geometry
      bank.set(key, g)
    }
    return g
  }
  for (const batch of data.batches) {
    const { species, variant, ids, matrices, colors, size } = batch
    const draw = new T.InstancedMesh(geometry(species, variant, 0), breeze.material, ids.length)
    draw.name = 'Planting • ' + species + ' ' + variant + ' / ' + ids[0]
    draw.castShadow = draw.receiveShadow = true
    draw.customDepthMaterial = breeze.depth
    draw.userData.planting = ids
    draw.instanceMatrix.array.set(matrices)
    draw.instanceColor = new T.InstancedBufferAttribute(colors, 3)
    root.add(draw)
    batches.push({ draw, center: vec(...batch.center), size, species, variant, level: 0, bounds: [] })
  }
  function seek(t: number, speed = 0, eye?: Eye, direction = 225) {
    breeze.seek(t, speed, eye, direction)
    const p = eye ? xyz(eye) : vec()
    for (const b of batches) {
      const d = Math.max(0, p.distanceTo(b.center) - b.size)
      const level = lod(b.species, d, o.quality)
      if (level !== b.level) {
        b.draw.geometry = geometry(b.species, b.variant, level)
        b.level = level
        b.draw.boundingBox = null
      }
      if (!b.bounds[level]) b.bounds[level] = plantingSphere(b.draw)
      b.draw.boundingSphere = b.bounds[level]
    }
  }
  function inspect(time: number) {
    const levels = [0, 0, 0]
    let triangles = land.geometry.index!.count / 3
    for (const { draw, level } of batches) {
      levels[level] += draw.count
      triangles += (draw.geometry.index!.count / 3) * draw.count
    }
    return {
      time,
      method: 'height grid, planting centres and authored exclusion masks',
      seed: o.seed,
      dimensions: [o.width, o.depth],
      grid: [field.nx, field.ny],
      requested: { tree: o.trees, rock: o.rocks, cover: o.groundCover },
      bySpecies,
      instances,
      removed,
      missing,
      levels,
      triangles,
      draws: batches.length + 1,
      violations,
      examples,
      specimen,
      guidance: 'Use a planting ID in overrides. Removed and masked points do not reseed neighbours.',
    }
  }
  function dispose() {
    release(root, [...bank.values(), breeze.material, breeze.depth, breeze.map, land.material.map!])
    bank.clear()
    batches.length = 0
  }
  seek(0)
  return { root, seek, inspect, dispose, field }
}
