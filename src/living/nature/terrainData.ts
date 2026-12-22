import * as T from 'three'
import { GroundField, landBuffers } from './ground'
import { TAU, hash, mix, vec } from './mesh'
import { forbidden, clear, forest } from './scatter'
import { crawlerGap } from './protection'
import { densityFilter } from './density'
import { scatterPlan, plantingBasis, plantingColor, siteKey, type Specimen, type Layer } from './scatter'
import type { Terrain, Species, V3 } from './schema'

export type PlantBatch = {
  species: Species
  variant: number
  ids: string[]
  matrices: Float32Array
  colors: Float32Array
  center: V3
  size: number
}
export function generateTerrain(o: Terrain) {
  const field = new GroundField(o)
  const land = landBuffers(field, o)
  const { items, missing, removed, failed } = scatterPlan(o, field)
  const groups = new Map<string, { key: number; item: Specimen }[]>()
  const bySpecies: Partial<Record<Species, number>> = {}
  for (const item of items) {
    // Keep near-structure crowns and gap plants on their own detail centres
    // so distant specimens cannot force a close-up into a sparse silhouette.
    const near =
      o.preset === 'industrial' &&
      item.species === 'birch' &&
      item.x > 10500 &&
      item.x < 34000 &&
      item.y < -25000 &&
      item.y > -41500
    const lane = item.id.startsWith('cover-201') && Number(item.id.slice(6)) >= 201000
    const patch = near ? '-edge' : lane ? '-gap-' + Math.sign(item.x) + '-' + Math.sign(item.y) : ''
    const key = item.species + '-' + item.variant + patch
    let list = groups.get(key)
    if (!list) {
      list = []
      groups.set(key, list)
    }
    list.push({ key: siteKey(o, item), item })
    bySpecies[item.species] = (bySpecies[item.species] ?? 0) + 1
  }
  const batches: PlantBatch[] = []
  const mat = new T.Matrix4(),
    pos = vec(),
    tilt = new T.Quaternion(),
    spin = new T.Quaternion()
  const normal = vec(),
    scale = vec(),
    tint = new T.Color()
  // Morton ordering keeps a fixed-capacity draw spatially coherent without
  // losing dense patches or issuing a call for every empty tile.
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.key - b.key)
    const { species, variant } = rows[0].item
    const capacity = species === 'grass' ? 472 : species === 'rock' || species === 'shrub' ? 64 : 19
    for (let start = 0; start < rows.length; start += capacity) {
      const count = Math.min(capacity, rows.length - start)
      const section = rows.slice(start, start + count)
      const box = new T.Box3()
      for (const { item } of section) box.expandByPoint(pos.set(item.x, item.y, item.z))
      const center = box.getCenter(vec()).toArray()
      const size = Math.min(box.getSize(vec()).length() * 0.42, species === 'grass' ? 3700 : 13900)

      // An occasional long Morton step crosses the entire valley. Subdivide
      // broad canopy groups spatially but keep their original detail centre.
      // Frustum culling then discards more hidden crowns without changing the
      // detail, transition time or identity of any visible instance.
      function append(group: typeof section, depth: number) {
        if (depth > 0 && group.length > 3) {
          const box = new T.Box3()
          for (const { item } of group) box.expandByPoint(pos.set(item.x, item.y, item.z))
          const span = box.getSize(vec())
          const axis = span.x > span.y ? 'x' : 'y'
          if (span[axis] > 23000) {
            group.sort((a, b) => a.item[axis] - b.item[axis])
            const middle = group.length >>> 1
            append(group.slice(0, middle), depth - 1)
            append(group.slice(middle), depth - 1)
            return
          }
        }
        const ids: string[] = []
        const matrices = new Float32Array(group.length * 16)
        const colors = new Float32Array(group.length * 3)
        for (let j = 0; j < group.length; j++) {
          const { item, key } = group[j]
          ids.push(item.id)
          plantingBasis(field, item, tilt, normal, spin)
          pos.set(item.x, item.y, item.z)
          mat.compose(pos, tilt, scale.setScalar(item.scale)).toArray(matrices, j * 16)
          plantingColor(o.seed, key, species, tint).toArray(colors, j * 3)
        }
        batches.push({ species, variant, ids, matrices, colors, center, size })
      }
      const depth =
        species === 'grass'
          ? 0
          : species === 'rock' || species === 'shrub' || o.trees > 700
            ? 1
            : species === 'pine'
              ? 3
              : 2
      append(section, depth)
    }
  }
  return {
    land,
    batches,
    bySpecies,
    instances: items.length,
    removed,
    missing,
    violations: failed.length,
    examples: failed.slice(0, 8),
    specimen: items.slice(0, 4).map(({ id, species, x, y, z }) => ({ id, species, position: [x, y, z] })),
  }
}

// The inspector receives one transferable array instead of a structured
// clone of up to 106,000 JS objects. Retain float64 for an exact local lock.
const layers: Layer[] = ['tree', 'rock', 'cover']
const species: Species[] = ['birch', 'pine', 'oak', 'shrub', 'rock', 'grass']
export const recordSize = 9
export function mapRecords(o: Terrain) {
  const field = new GroundField(o)
  const { items } = scatterPlan(o, field)
  const data = new Float64Array(items.length * recordSize)
  for (let i = 0; i < items.length; i++) {
    const p = items[i],
      k = recordSize * i
    data[k] = p.x
    data[k + 1] = p.y
    data[k + 2] = layers.indexOf(p.layer)
    data[k + 3] = species.indexOf(p.species)
    data[k + 4] = Number(p.id.split('-')[1])
    data[k + 5] = p.angle
    data[k + 6] = p.scale
    data[k + 7] = p.variant
    data[k + 8] = Number(p.locked)
  }
  return data
}
export function recordAt(rows: Float64Array, k: number, field: GroundField): Specimen {
  const layer = layers[rows[k + 2]]
  const x = rows[k],
    y = rows[k + 1]
  return {
    id: layer + '-' + rows[k + 4],
    layer,
    species: species[rows[k + 3]],
    x,
    y,
    z: field.sample(x, y),
    angle: rows[k + 5],
    scale: rows[k + 6],
    variant: rows[k + 7],
    locked: !!rows[k + 8],
  }
}
export function recordLayer(rows: Float64Array, k: number) {
  return layers[rows[k + 2]]
}
export function recordSpecies(rows: Float64Array, k: number) {
  return species[rows[k + 3]]
}
export type PreparedTerrain = ReturnType<typeof generateTerrain>
export type TerrainPacket = PreparedTerrain | Float64Array
export type TerrainReply = { ok: true; data: TerrainPacket } | { ok: false; error: string }
export function transfers(data: TerrainPacket) {
  const list: ArrayBuffer[] = []
  if (data instanceof Float64Array) list.push(data.buffer as ArrayBuffer)
  else {
    for (const a of Object.values(data.land)) if (typeof a !== 'number') list.push(a.buffer as ArrayBuffer)
    for (const b of data.batches) list.push(b.colors.buffer as ArrayBuffer, b.matrices.buffer as ArrayBuffer)
  }
  return list
}

// Replant only the visible subset covered by the preview. Keep this sparse
// so ordinary undo, file export and WebMCP all use the same override format.
export function replant(o: Terrain, rows: Float64Array, masks: Terrain['exclusions']): Terrain {
  const field = new GroundField(o)
  const patches: Specimen[] = []
  const thin = densityFilter(o.seed, o.densityMasks)
  const occupied: Specimen[] = []
  const edits = new Map(o.overrides.map((p) => [p.id, p]))
  let remaining = 512 - edits.size
  for (let k = 0; k < rows.length; k += recordSize) {
    const layer = recordLayer(rows, k)
    const active =
      !rows[k + 8] && rows[k + 4] < 200000 && masks.some((m) => forbidden(m, rows[k], rows[k + 1], layer))
    if (!active && layer !== 'tree') continue
    const site = recordAt(rows, k, field)
    if (layer === 'tree') occupied.push(site)
    if (active) {
      if (!edits.has(site.id) && --remaining < 0)
        throw Error('This patch would exceed 512 local adjustments. Zoom in or reduce the radius.')
      patches.push(site)
    }
  }
  if (!patches.length)
    throw Error('Pick a patch with unpinned plants. The main obstacle and reserved saplings stay fixed.')
  for (const item of patches) {
    const { layer, id } = item
    const zone = masks.find((m) => forbidden(m, item.x, item.y, layer))!
    const seed = siteKey(o, item) ^ o.seed ^ Math.floor(item.angle * 10000)
    const ordinal = Number(id.slice(layer.length + 1))
    const rnd = (i: number) => hash(seed, ordinal, i)
    const species = layer === 'tree' ? forest(o, rnd(21)) : item.species
    const radius = Math.min(0.62 * zone.radius, layer === 'tree' ? 9500 : layer === 'rock' ? 3200 : 980)
    for (let i = 0; i < 8; i++) {
      const angle = TAU * rnd(i * 2),
        r = radius * Math.sqrt(rnd(2 * i + 1))
      const x = item.x + Math.cos(angle) * r,
        y = item.y + Math.sin(angle) * r
      if (
        !forbidden(zone, x, y, layer) ||
        !clear(o, x, y, layer) ||
        thin?.(x, y, layer, ordinal) ||
        o.exclusions.some((m) => forbidden(m, x, y, layer))
      )
        continue
      if (
        o.preset === 'industrial' &&
        layer === 'cover' &&
        crawlerGap(x, y) < (species === 'grass' ? 690 : 1750) * item.scale
      )
        continue
      if (
        layer === 'tree' &&
        occupied.some((s) => s !== item && (s.x - x) ** 2 + (s.y - y) ** 2 < o.spacing ** 2)
      )
        continue
      item.x = x
      item.y = y
      break
    }
    const rotation = mix(...o.rotationRange, rnd(22))
    const variant = Math.floor(rnd(23) * (layer === 'tree' ? 3 : 2))
    edits.set(id, {
      ...edits.get(id),
      id,
      position: [item.x, item.y],
      rotation,
      variant,
      species,
      locked: false,
      removed: false,
    })
  }
  return { ...o, overrides: [...edits.values()] }
}
