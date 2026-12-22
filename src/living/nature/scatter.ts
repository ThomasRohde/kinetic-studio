import * as T from 'three'
import { GroundField, moorLane, pathX } from './ground'
import { crawlerGap } from './protection'
import { densityFilter, distanceSquared } from './density'
import { DEG, TAU, clamp, hash, mix, noise } from './mesh'
import {
  terrainSchema,
  type TerrainInput,
  type Species,
  type Terrain,
  type TreeInput,
  type TreeFamily,
  type SpeciesStyle,
  type V2,
} from './schema'

export type Layer = 'tree' | 'rock' | 'cover'
export type Specimen = {
  id: string
  layer: Layer
  species: Species
  x: number
  y: number
  z: number
  scale: number
  angle: number
  variant: number
  locked: boolean
}

export function forbidden(z: Terrain['exclusions'][number], x: number, y: number, layer: Layer) {
  if (z.layer !== 'all' && z.layer !== layer) return false
  return distanceSquared(z, x, y) <= z.radius * z.radius
}

// Uniform cells for true point-to-point separation. A candidate competes
// with at most its neighbours, never the entire population.
class Spacing {
  cells = new Map<string, V2[]>()
  private readonly cell: number
  constructor(
    private minimum: number,
    private reportOnly = false,
  ) {
    // At extreme coordinates, a submicron pitch can otherwise produce
    // cell indices so large that adding one no longer advances the loop.
    // The true separation test below still uses the requested distance.
    this.cell = Math.max(0.0001, minimum)
  }
  private key(x: number, y: number) {
    return x + ',' + y
  }
  add(x: number, y: number) {
    const m = this.minimum
    if (!m) return true
    const a = Math.floor(x / this.cell),
      b = Math.floor(y / this.cell)
    let accepted = true
    neighbours: for (let i = a - 1; i <= a + 1; i++)
      for (let j = b - 1; j <= b + 1; j++) {
        const row = this.cells.get(this.key(i, j))
        if (row)
          for (const p of row)
            if ((x - p[0]) ** 2 + (y - p[1]) ** 2 < m * m) {
              if (!this.reportOnly) return false
              accepted = false
              break neighbours
            }
      }
    const key = this.key(a, b)
    const row = this.cells.get(key)
    if (row) row.push([x, y])
    else this.cells.set(key, [[x, y]])
    return accepted
  }
}
export function forest(o: Terrain, r: number): Species {
  const [a, b, c] = o.speciesWeights
  const p = r * (a + b + c)
  return p < a ? 'birch' : p < a + b ? 'pine' : 'oak'
}
export function clear(o: Terrain, x: number, y: number, layer: Layer) {
  if (Math.abs(x) > o.width / 2 || Math.abs(y) > o.depth / 2) return false
  if (o.pathWidth > 0 && Math.abs(x - pathX(y)) < o.pathWidth / 2) return false
  if (layer === 'cover') return o.preset !== 'industrial' || Math.hypot(x - 18500, y + 24700) > 720
  if (o.preset === 'industrial') {
    // Never grow adult trees through the crane or the wheel envelope.
    if (layer === 'tree' && x >= -72500 && x <= 104000 && Math.abs(y) < 28000) return false
    if (layer === 'rock' && Math.abs(x) <= 22000 && Math.abs(y) < 22800) return false
  }
  if (o.preset === 'meadow') {
    if (Math.abs(y) < 43000 && Math.abs(x - moorLane(y, o.obstacle)) < 15500) return false
    if (o.obstacle && Math.hypot(x - o.obstacle[0], y - o.obstacle[1]) < o.obstacle[2] + 1800) return false
  }
  return true
}
function candidate(o: Terrain, layer: Layer, seed: number, k: number): V2 {
  const u = hash(seed, k, 1),
    v = hash(seed, k, 2),
    region = hash(seed, k, 3)
  if (layer === 'cover') {
    if (o.preset === 'industrial') {
      if (region < 0.29 && o.width >= 68000 && o.depth >= 66000)
        return [21000 + (u - 0.5) * 24500, -23500 + (v - 0.5) * 17400]
      if (region < 0.51 && o.width >= 78000 && o.depth >= 78000) return [(u - 0.5) * 74000, (v - 0.5) * 74000]
    } else if (o.preset === 'meadow' && region < 0.73) {
      const y = (v - 0.5) * Math.min(72000, o.depth)
      return [moorLane(y, o.obstacle) + (u - 0.5) * Math.min(33500, o.width), y]
    }
  }
  return [(u - 0.5) * o.width, (v - 0.5) * o.depth]
}

export function scatterPlan(o: Terrain, field: GroundField) {
  const overrides = new Map(o.overrides.map((v) => [v.id, v]))
  const thin = densityFilter(o.seed, o.densityMasks)
  const items: Specimen[] = []
  const missing = { tree: 0, rock: 0, cover: 0 }
  const removed = { tree: 0, rock: 0, cover: 0 }
  const failed: { id: string; reason: string }[] = []
  const spacing = new Spacing(o.spacing)
  const audit = new Spacing(o.spacing, true)
  function add(item: Specimen) {
    const edit = overrides.get(item.id)
    if (edit) overrides.delete(item.id)
    if (o.preset === 'industrial' && item.layer === 'cover' && item.species !== 'birch') {
      // Preserve the original placement sequence. Only an under-track
      // tuft draws from this independent, bounded stream of new sites.
      const margin = (item.species === 'grass' ? 690 : 1750) * item.scale
      const seed = o.seed + 78541
      const key = Number(item.id.split('-')[1])
      let k = 0
      while (crawlerGap(item.x, item.y) < margin && k < 20) {
        const [x, y] = candidate(o, 'cover', seed, key * 20 + k++)
        if (clear(o, x, y, 'cover')) {
          item.x = x
          item.y = y
        }
      }
      if (crawlerGap(item.x, item.y) < margin && !edit?.position) {
        missing.cover++
        return
      }
    }
    if (edit) {
      if (edit.position) [item.x, item.y] = edit.position
      if (edit.species) item.species = edit.species
      if (edit.variant !== undefined) item.variant = edit.variant
      if (edit.rotation !== undefined) item.angle = edit.rotation * DEG
      if (edit.scale !== undefined) item.scale = edit.scale
      item.locked = edit.locked
    }
    const { x, y, id, layer } = item
    const outside = !field.inside(x, y)
    const excluded = o.exclusions.some((row) => forbidden(row, x, y, layer))
    if (outside && edit?.locked && !edit.removed) failed.push({ id, reason: 'locked outside surface' })
    if (
      edit?.removed ||
      outside ||
      (!item.locked && (excluded || (thin && thin(x, y, layer, Number(id.slice(layer.length + 1))))))
    ) {
      removed[layer]++
      return
    }
    if (excluded) failed.push({ id, reason: 'locked inside exclusion' })
    if (layer === 'tree' && !audit.add(x, y)) failed.push({ id, reason: 'tree spacing after override' })
    if (
      o.preset === 'industrial' &&
      edit &&
      !edit.removed &&
      (crawlerGap(x, y) <= 0 || (layer === 'tree' && !clear(o, x, y, layer)))
    )
      failed.push({ id, reason: 'override inside industrial protection zone' })
    item.z = field.sample(x, y)
    items.push(item)
  }
  function populate(layer: Layer, count: number, seed: number) {
    let n = 0
    // Resolve the original planting order before excluding or overriding.
    // A brush is a sparse edit, never a request to refill the whole forest.
    const limit = layer === 'cover' ? count * 5 : count * 28
    for (let k = 0; k < limit && n < count; k++) {
      const [x, y] = candidate(o, layer, seed, k)
      if (!clear(o, x, y, layer)) continue
      const patch = noise(seed, x / 3800, y / 3800)
      if (hash(seed, k, 5) > 0.34 + 0.87 * patch) continue
      if (layer === 'tree' && !spacing.add(x, y)) continue
      const pick = hash(seed, k, 7)
      const species: Species =
        layer === 'tree'
          ? forest(o, pick)
          : layer === 'rock'
            ? 'rock'
            : pick < (o.preset === 'meadow' ? 0.003 : 0.012)
              ? 'shrub'
              : 'grass'
      const nearGrass =
        o.preset === 'industrial' && layer === 'cover' && Math.hypot(x - 18500, y + 24700) < 9200
      const scale =
        (nearGrass ? 0.69 : 1) *
        mix(o.scaleRange[0], o.scaleRange[1], hash(seed, k, 8)) *
        (layer === 'rock' ? 0.23 + 2.6 * hash(seed, k, 10) ** 2 : layer === 'cover' ? 0.66 + patch * 0.65 : 1)
      const angle = DEG * mix(o.rotationRange[0], o.rotationRange[1], hash(seed, k, 11))
      const variant = Math.floor(hash(seed, k, 12) * (layer === 'tree' ? 3 : 2))
      add({ id: layer + '-' + n, layer, species, x, y, scale, angle, variant, z: 0, locked: false })
      n++
    }
    missing[layer] += count - n
  }
  populate('tree', o.trees, o.seed)
  populate('rock', o.rocks, o.seed + 1403)
  populate('cover', o.groundCover, o.seed + 791)
  // Seeded saplings in the 812 mm gaps between paired track shoes. Keep
  // these separate from the adult tree exclusion and spacing contract.
  if (o.preset === 'industrial' && o.trees > 0 && o.width > 52000 && o.depth > 48000) {
    for (let i = 0; i < 8; i++) {
      const sign = i & 1 ? -1 : 1
      const x = (i & 2 ? -13000 : 13000) + (i & 4 ? 4900 : -4600) + hash(o.seed, i, 84) * 1200
      const y = sign * (15700 + (hash(o.seed, i, 85) - 0.5) * 98)
      add({
        id: 'cover-' + (200000 + i),
        layer: 'cover',
        species: 'birch',
        x,
        y,
        z: 0,
        angle: TAU * hash(o.seed, i, 86),
        variant: 3,
        scale: 0.095 + 0.12 * hash(o.seed, i, 87),
        locked: false,
      })
    }
  }
  // Narrow grass islands in the four 812 mm gaps. Root offsets contract
  // with blade scale, reserving room for full wind motion on both sides.
  if (o.preset === 'industrial' && o.width > 52000 && o.depth > 48000) {
    const total = Math.min(128, Math.floor(o.groundCover / 300))
    for (let lane = 0; lane < 4; lane++)
      for (let j = 0; j < total; j++) {
        const i = 128 * lane + j
        const rnd = (c: number) => hash(o.seed + 8503, i, c)
        const scale = 0.23 + 0.3 * rnd(2)
        const x = (lane & 1 ? -1 : 1) * (4500 + ((j + rnd(1)) * 17000) / total)
        const y = (lane & 2 ? -1 : 1) * (15700 + (2 * rnd(3) - 1) * (397 - 690 * scale))
        if (!clear(o, x, y, 'cover')) continue
        add({
          id: 'cover-' + (201000 + i),
          layer: 'cover',
          species: 'grass',
          x,
          y,
          z: 0,
          scale,
          angle: TAU * rnd(5),
          variant: Math.floor(rnd(4) * 2),
          locked: false,
        })
      }
  }
  if (o.obstacle) {
    const [x, y, r] = o.obstacle
    if (r > 0)
      add({
        id: 'rock-200000',
        layer: 'rock',
        species: 'rock',
        x,
        y,
        z: 0,
        angle: 0.56,
        variant: 1,
        scale: r / 750,
        locked: false,
      })
  }
  // A pin made by the editor carries a complete local transform. Keep it
  // even when a smaller population or a tighter spacing rule no longer
  // reaches its ordinal. Never invent a transform for a partial override.
  for (const edit of overrides.values()) {
    if (!edit.locked || edit.removed) continue
    const { id, position, species, variant, scale, rotation } = edit
    const layer = id.split('-')[0] as Layer
    if (
      !position ||
      !species ||
      variant === undefined ||
      scale === undefined ||
      rotation === undefined ||
      !/^(tree|rock|cover)-(0|[1-9]\d{0,5})$/.test(id)
    ) {
      failed.push({ id, reason: 'locked planting unavailable' })
      continue
    }
    add({
      id,
      layer,
      species,
      variant,
      scale,
      angle: rotation * DEG,
      x: position[0],
      y: position[1],
      z: 0,
      locked: true,
    })
  }
  return { items, missing, removed, failed }
}

export function scatter(input: TerrainInput) {
  const o = terrainSchema.parse(input)
  return scatterPlan(o, new GroundField(o))
}
export function lockSpecimen(item: Specimen): Terrain['overrides'][number] {
  if (!Number.isFinite(item.scale) || item.scale < 0.01 || item.scale > 16)
    throw Error('A pin requires a scale between 0.01 and 16.')
  return {
    id: item.id,
    locked: true,
    position: [item.x, item.y],
    species: item.species,
    scale: item.scale,
    variant: item.variant,
    rotation: clamp(item.angle / DEG, -360, 360),
    removed: false,
  }
}

/** Patch one family without serializing inherited defaults or modifying
 * its neighbours. Null restores the whole family to the built-in recipe. */
export function styleFamily(o: Terrain, family: TreeFamily, patch: SpeciesStyle | null): Terrain {
  const styles = { ...o.speciesStyles }
  const next = patch === null ? {} : { ...styles[family], ...patch }
  const entries = Object.entries(next).filter(([, v]) => v !== undefined && (!Array.isArray(v) || v.length))
  if (entries.length) styles[family] = Object.fromEntries(entries)
  else delete styles[family]
  return { ...o, speciesStyles: Object.keys(styles).length ? styles : undefined }
}

export function specimenRecipe(o: Terrain, species: Species, variant: number): TreeInput {
  const size: Record<Species, V2> = {
    birch: [11400, 315],
    pine: [14900, 495],
    oak: [9800, 690],
    grass: [o.preset === 'meadow' ? 187 : 260, 8],
    shrub: [720, 36],
    rock: [855, 1440],
  }
  const [height, diameter] = size[species]
  // Slender, upright juvenile crown. Mature birch envelopes cannot fit
  // inside the clearance between paired trucks.
  const sapling = species === 'birch' && variant === 3
  const recipe: TreeInput = {
    species,
    height,
    diameter,
    seed: Math.floor(hash(o.seed + 173, variant, species.charCodeAt(0)) * 0x7fffffff),
    season: o.season,
    quality: o.quality,
    windResponse: o.windResponse,
    branches: species === 'pine' ? 31 : species === 'oak' ? 16 : species === 'shrub' ? 8 : 19,
    ...(sapling
      ? { crown: 0.35, lean: 0, diameter: 395, branches: 31, density: 1.55, leafShape: 'round' as const }
      : {}),
  }
  const style =
    species === 'birch' || species === 'oak' || species === 'pine' ? o.speciesStyles?.[species] : undefined
  if (!style) return recipe
  if (sapling) {
    // The sheltered track gap has a calibrated geometry envelope. Only
    // the surface palette follows adult birches here.
    if (style.bark) recipe.bark = style.bark
    if (style.foliage) recipe.foliage = style.foliage
  } else {
    for (const [k, v] of Object.entries(style))
      if (v !== undefined && k !== 'seed') Object.assign(recipe, { [k]: v })
    if (style.seed !== undefined)
      recipe.seed = Math.floor(hash(style.seed + 173, variant, species.charCodeAt(0)) * 0x7fffffff)
  }
  return recipe
}

// Compose the same slope frame for an instance and its promoted occurrence.
const up = new T.Vector3(0, 0, 1)
export function plantingBasis(
  field: GroundField,
  item: Specimen,
  q: T.Quaternion,
  n: T.Vector3,
  spin: T.Quaternion,
) {
  field.sample(item.x, item.y, n)
  if (item.species !== 'grass' && item.species !== 'rock') n.lerp(up, 0.89).normalize()
  return q.setFromUnitVectors(up, n).multiply(spin.setFromAxisAngle(up, item.angle))
}
export function plantingColor(seed: number, key: number, species: Species, target: T.Color) {
  const light = 0.68 + 0.32 * hash(seed, key, 9)
  const hue = 0.83 + 0.17 * hash(seed, key, 10)
  const green = species === 'grass' ? 0.43 + 0.57 * hash(seed, key, 13) : hue
  return target.setRGB(light * green, light, light * (1.8 - hue))
}
function spread(i: number) {
  i = (i | (i << 8)) & 0x00ff00ff
  i = (i | (i << 4)) & 0x0f0f0f0f
  i = (i | (i << 2)) & 0x33333333
  return (i | (i << 1)) & 0x55555555
}
export function siteKey(o: Terrain, item: Specimen) {
  const a = clamp(Math.floor((item.x / o.width + 0.5) * 65535), 0, 65535)
  const b = clamp(Math.floor((item.y / o.depth + 0.5) * 65535), 0, 65535)
  return (spread(a) | (spread(b) << 1)) >>> 0
}

export function promoteSpecimen(input: TerrainInput, id: string) {
  const o = terrainSchema.parse(input)
  const remaining = o.overrides.filter((v) => v.id !== id)
  if (remaining.length >= 512) throw Error('Restore a planting adjustment before promoting another specimen.')
  const field = new GroundField(o)
  const item = scatterPlan(o, field).items.find((v) => v.id === id)
  if (!item) throw Error('Select a visible planting ID in this population.')
  const orientation = plantingBasis(field, item, new T.Quaternion(), new T.Vector3(), new T.Quaternion())
  const { x, y, z } = new T.Euler().setFromQuaternion(orientation, 'XYZ')
  const tone = plantingColor(o.seed, siteKey(o, item), item.species, new T.Color()).toArray() as [
    number,
    number,
    number,
  ]
  return {
    id,
    tree: { ...specimenRecipe(o, item.species, item.variant), tone },
    position: [item.x, item.y, item.z],
    rotation: [x / DEG, y / DEG, z / DEG],
    scale: [item.scale, item.scale, item.scale],
    overrides: [...remaining, { id, removed: true, locked: false }],
  }
}
