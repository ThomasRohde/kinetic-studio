import type { Terrain, V2, Species, DensityMask } from './schema'
import { densityFilter, retainedAt } from './density'
export { masks } from './density'
import { GroundField, pathX } from './ground'
import { clamp, vec, TAU } from './mesh'
import { recordSize, recordSpecies, recordLayer } from './terrainData'
import { forbidden, type Layer } from './scatter'

export const mapWidth = 560,
  mapHeight = 420
export type Zone = Terrain['exclusions'][number]
export type View = { center: V2; zoom: number }
export const home: View = { center: [0, 0], zoom: 1 }
export function cartography(o: Terrain, view: View) {
  const scale = Math.min((mapWidth - 10) / o.width, (mapHeight - 10) / o.depth) * view.zoom
  const x = (value: number) => mapWidth / 2 + (value - view.center[0]) * scale
  const y = (value: number) => mapHeight / 2 - (value - view.center[1]) * scale
  const world = (u: number, v: number): V2 => [
    clamp(Math.round(view.center[0] + (u - mapWidth / 2) / scale), -o.width / 2, o.width / 2),
    clamp(Math.round(view.center[1] - (v - mapHeight / 2) / scale), -o.depth / 2, o.depth / 2),
  ]
  return { x, y, scale, world }
}
export type Projection = ReturnType<typeof cartography>
const colors: Record<Species, string> = {
  birch: '#c6de86',
  pine: '#103d39',
  oak: '#df9b4f',
  shrub: '#788d41',
  rock: '#b7bcaf',
  grass: '#97bd74',
}
export function paintBase(field: GroundField, o: Terrain, records: Float64Array, proj: Projection) {
  const { x, y, scale } = proj
  const canvas = document.createElement('canvas')
  canvas.width = mapWidth
  canvas.height = mapHeight
  const c = canvas.getContext('2d')!
  c.fillStyle = '#18252b'
  c.fillRect(0, 0, mapWidth, mapHeight)
  const relief = document.createElement('canvas')
  relief.width = mapWidth / 2
  relief.height = mapHeight / 2
  const rc = relief.getContext('2d')!
  const image = rc.createImageData(relief.width, relief.height)
  const normal = vec()
  const step = Math.max(100, 10 ** Math.round(Math.log10(Math.max(100, o.relief / 6))))
  for (let j = 0; j < relief.height; j++)
    for (let i = 0; i < relief.width; i++) {
      const [a, b] = proj.world(i * 2, j * 2)
      const z = field.sample(a, b, normal)
      const contour = Math.abs(z / step - Math.round(z / step)) < 0.037 && o.relief > 0
      const light =
        clamp(0.42 - 0.46 * normal.x + 0.64 * normal.y + (0.28 * z) / Math.max(1, o.relief)) -
        (contour ? 0.17 : 0)
      const k = 4 * (j * relief.width + i)
      image.data[k] = 51 + 98 * light
      image.data[k + 1] = 81 + 71 * light
      image.data[k + 2] = 73 + 31 * light
      image.data[k + 3] = 255
    }
  rc.putImageData(image, 0, 0)
  c.save()
  c.beginPath()
  c.rect(x(-o.width / 2), y(o.depth / 2), o.width * scale, o.depth * scale)
  c.clip()
  c.drawImage(relief, 0, 0, mapWidth, mapHeight)
  if (o.pathWidth > 0) {
    c.beginPath()
    for (let i = 0; i <= 100; i++) {
      const t = (i / 100 - 0.5) * o.depth
      c.lineTo(x(pathX(t)), y(t))
    }
    c.lineWidth = Math.max(2, o.pathWidth * scale)
    c.strokeStyle = '#cbb88c'
    c.stroke()
  }
  if (o.preset === 'industrial') {
    // The muted rectangles are the documented protection zones, not a
    // purported exact plan of an imported machine.
    c.fillStyle = '#18353e55'
    c.fillRect(x(-72500), y(28000), 176500 * scale, 56000 * scale)
    c.strokeStyle = '#e7e9dd99'
    c.lineWidth = 1.5
    c.setLineDash([6, 6])
    c.strokeRect(x(-72500), y(28000), 176500 * scale, 56000 * scale)
    c.setLineDash([])
  }

  if (o.densityMasks) for (const m of o.densityMasks) paintThinning(c, proj, m)
  for (const z of o.exclusions) paintZone(c, proj, z, '#ce866466')
  // Cover sits beneath tree symbols. Every dot comes from the same
  // placement point used by the GPU batches.
  for (let i = records.length - recordSize; i >= 0; i -= recordSize) {
    const a = x(records[i]),
      b = y(records[i + 1])
    if (a < 0 || b < 0 || a > mapWidth || b > mapHeight) continue
    const species = recordSpecies(records, i)
    const r = clamp(1150 * scale * records[i + 6], 2.65, 11)
    if (species === 'grass' || species === 'shrub') {
      c.fillStyle = species === 'grass' ? '#d7e2a123' : '#a2bf54aa'
      c.fillRect(a, b, species === 'grass' ? 1.5 : 3, species === 'grass' ? 1.5 : 3)
      continue
    }
    c.fillStyle = colors[species]
    c.beginPath()
    if (species === 'pine') {
      c.moveTo(a, b - r * 1.52)
      c.lineTo(a - r * 1.26, b + r * 0.86)
      c.lineTo(a + r * 1.26, b + r * 0.86)
      c.closePath()
    } else c.arc(a, b, species === 'rock' ? r * 0.73 : r, 0, TAU)
    c.fill()
    if (records[i + 8] === 1) {
      c.strokeStyle = '#ffffff'
      c.lineWidth = 2
      c.stroke()
    }
  }
  if (o.obstacle) {
    const [a, b, r] = o.obstacle
    c.fillStyle = '#938e7b'
    c.strokeStyle = '#e8dfb8'
    c.lineWidth = 2
    c.beginPath()
    c.arc(x(a), y(b), r * scale, 0, TAU)
    c.fill()
    c.stroke()
  }
  c.restore()

  const bar = 10 ** Math.floor(Math.log10(130 / scale))
  const width = bar * scale < 56 ? bar * 5 : bar
  c.fillStyle = '#17232dc9'
  c.fillRect(12, mapHeight - 53, width * scale + 24, 41)
  c.fillStyle = '#e6eceb'
  c.font = '18px system-ui'
  c.fillText(width >= 1000 ? width / 1000 + ' m' : width + ' mm', 21, mapHeight - 31)
  c.fillRect(21, mapHeight - 22, width * scale, 3)
  c.fillStyle = '#17232dc9'
  c.beginPath()
  c.arc(mapWidth - 36, 36, 24, 0, TAU)
  c.fill()
  c.fillStyle = '#bdeddf'
  c.beginPath()
  c.moveTo(mapWidth - 36, 18)
  c.lineTo(mapWidth - 25, 48)
  c.lineTo(mapWidth - 36, 42)
  c.lineTo(mapWidth - 47, 48)
  c.closePath()
  c.fill()
  return canvas
}
export function paintZone(c: CanvasRenderingContext2D, p: Projection, z: Zone, ink: string) {
  const [a, b] = z.center
  c.strokeStyle = c.fillStyle = ink
  c.beginPath()
  if (z.to) {
    c.lineCap = 'round'
    c.lineWidth = Math.max(1, z.radius * 2 * p.scale)
    c.moveTo(p.x(a), p.y(b))
    c.lineTo(p.x(z.to[0]), p.y(z.to[1]))
    c.stroke()
  } else {
    c.arc(p.x(a), p.y(b), Math.max(1, z.radius * p.scale), 0, TAU)
    c.fill()
  }
}
export function nearest(records: Float64Array, target: V2, layer: Layer) {
  let best = Infinity,
    at = -1
  for (let k = 0; k < records.length; k += recordSize)
    if (recordLayer(records, k) === layer) {
      const d = (records[k] - target[0]) ** 2 + (records[k + 1] - target[1]) ** 2
      if (d < best) {
        best = d
        at = k
      }
    }
  return at
}
export function recordIndex(records: Float64Array, id: string) {
  const [type, n] = id.split('-')
  const index = Number(n)
  if (!/^(tree|rock|cover)-(0|[1-9]\d{0,5})$/.test(id)) return -1
  for (let k = 0; k < records.length; k += recordSize)
    if (records[k + 4] === index && recordLayer(records, k) === type) return k
  return -1
}
// Each band is drawn with one round-joined path. Shared endpoints do
// not receive extra opacity when the user pauses or turns the brush.
export function paintThinning(c: CanvasRenderingContext2D, proj: Projection, m: DensityMask) {
  const { path, radius, falloff } = m
  const bands = falloff ? 10 : 1
  c.save()
  c.lineCap = c.lineJoin = 'round'
  c.strokeStyle = c.fillStyle = '#b5a2ff'
  let opacity = 0
  for (let i = bands - 1; i >= 0; i--) {
    const distance = radius * (1 - falloff + ((i + 0.5) * falloff) / bands)
    const target = 0.65 * (1 - retainedAt(m, distance))
    c.globalAlpha = (target - opacity) / (1 - opacity)
    opacity = target
    c.beginPath()
    const [x, y] = path[0]
    const r = Math.max(0.5, distance * proj.scale)
    if (path.length === 1) {
      c.arc(proj.x(x), proj.y(y), r, 0, TAU)
      c.fill()
    } else {
      c.lineWidth = 2 * r
      c.moveTo(proj.x(x), proj.y(y))
      for (let k = 1; k < path.length; k++) c.lineTo(proj.x(path[k][0]), proj.y(path[k][1]))
      c.stroke()
    }
  }
  c.restore()
}
export function preview(
  records: Float64Array,
  zones: Zone[],
  stroke?: { mask: DensityMask; seed: number },
): { cleared: number; locked: number; hits?: number[] } {
  const thin = stroke && densityFilter(stroke.seed, [stroke.mask])
  const hits = thin ? ([] as number[]) : undefined
  let cleared = 0,
    locked = 0
  if (!zones.length) return { cleared, locked }
  let left = Infinity,
    top = -Infinity,
    right = -Infinity,
    bottom = Infinity
  for (const z of zones)
    for (const p of [z.center, z.to ?? z.center]) {
      left = Math.min(left, p[0] - z.radius)
      right = Math.max(right, p[0] + z.radius)
      top = Math.max(top, p[1] + z.radius)
      bottom = Math.min(bottom, p[1] - z.radius)
    }
  for (let k = 0; k < records.length; k += recordSize) {
    const x = records[k],
      y = records[k + 1]
    if (x < left || x > right || y < bottom || y > top) continue
    const layer = recordLayer(records, k)
    if (thin ? !thin(x, y, layer, records[k + 4]) : !zones.some((z) => forbidden(z, x, y, layer))) continue
    if (records[k + 8] === 1) locked++
    else {
      cleared++
      hits?.push(k)
    }
  }
  return hits ? { cleared, locked, hits } : { cleared, locked }
}
