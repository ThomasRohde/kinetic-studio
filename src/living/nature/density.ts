import { clamp, hash, smooth } from './mesh'
import type { DensityMask, Terrain, V2 } from './schema'
import type { Layer } from './scatter'

type Zone = Terrain['exclusions'][number]

/** A click counts as one disc. Each following segment has round ends. */
export function masks(path: V2[], radius: number, layer: Zone['layer']): Zone[] {
  return path.length === 1
    ? [{ center: path[0], radius, layer }]
    : path.slice(1).map((to, i) => ({ center: path[i], to, radius, layer }))
}

export function distanceSquared(z: Zone, x: number, y: number) {
  let dx = x - z.center[0],
    dy = y - z.center[1]
  if (z.to) {
    const vx = z.to[0] - z.center[0],
      vy = z.to[1] - z.center[1]
    const len = vx * vx + vy * vy
    const t = clamp((dx * vx + dy * vy) / Math.max(0.0001, len))
    dx -= t * vx
    dy -= t * vy
  }
  return dx * dx + dy * dy
}

/** Return the fraction to keep, normalized by distance to the stroke.
 * Falloff is a fraction of its radius. Zero keeps a hard edge. */
export function retainedAt(mask: DensityMask, distance: number) {
  if (distance > mask.radius) return 1
  if (mask.falloff === 0 || distance <= mask.radius * (1 - mask.falloff)) return mask.retain
  const edge = smooth(1 - mask.falloff, 1, distance / mask.radius)
  return mask.retain + (1 - mask.retain) * edge
}

const salt = { tree: 19033, cover: 38791, rock: 59131 }

/** The same independent sample is used for every stroke affecting an ID.
 * Thus the strongest stroke wins. Retracing, adding a path vertex or
 * changing the order of the strokes cannot thin a stand twice. */
export function densityFilter(seed: number, strokes?: DensityMask[]) {
  if (!strokes?.length) return
  const zones = strokes.flatMap((stroke) =>
    masks(stroke.path, stroke.radius, stroke.layer).map((zone) => {
      const [x, y] = zone.center
      const [u, v] = zone.to ?? zone.center
      const r = zone.radius
      return {
        zone,
        stroke,
        left: Math.min(x, u) - r,
        right: Math.max(x, u) + r,
        bottom: Math.min(y, v) - r,
        top: Math.max(y, v) + r,
      }
    }),
  )
  return (x: number, y: number, layer: Layer, index: number) => {
    let pick = -1
    for (const { zone, stroke, left, right, bottom, top } of zones) {
      if (x < left || x > right || y < bottom || y > top) continue
      if (zone.layer !== 'all' && layer !== zone.layer) continue
      const d = distanceSquared(zone, x, y)
      if (d > zone.radius * zone.radius) continue
      if (pick < 0) pick = hash(seed, index, salt[layer])
      if (pick >= retainedAt(stroke, Math.sqrt(d))) return true
    }
    return false
  }
}
