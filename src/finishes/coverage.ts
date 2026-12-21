import type { RGBA } from './types'
import { ramp, saturate } from './fields'

export type ExposureMasks = {
  edge: Uint8Array<ArrayBuffer>
  cavity: Uint8Array<ArrayBuffer>
  exposure: Uint8Array<ArrayBuffer>
  up: Uint8Array<ArrayBuffer>
  normal: RGBA
}

/** Analyze a unique, top-origin height chart in millimetres. This also
 * supports relief projected from a mesh onto a planar panel. Values outside
 * the chart clamp to its border, rather than wrapping to the opposite side.
 * Up is expressed in the tangent frame (right, image up, toward viewer).
 * A repeated procedural tile has no unique mapping to mesh edges. */
export function heightMasks(
  heightMm: Float32Array,
  size: number,
  tileMm: number,
  upDirection: readonly [number, number, number] = [0, 0, 1],
): ExposureMasks {
  if (!Number.isInteger(size) || size < 16 || size > 1024 || heightMm.length !== size * size)
    throw Error('Use one height per texel at a size from 16 to 1024.')
  if (!(tileMm > 0) || !Number.isFinite(tileMm) || !heightMm.every(Number.isFinite))
    throw Error('Use finite heights and a positive chart width in millimetres.')
  const len = Math.hypot(...upDirection)
  if (!Number.isFinite(len) || !len) throw Error('Use a non-zero up vector.')
  const [ux, uy, uz] = upDirection
  const pixels = size * size,
    unit = tileMm / size
  const edge = new Uint8Array(pixels),
    cavity = new Uint8Array(pixels)
  const exposure = new Uint8Array(pixels),
    up = new Uint8Array(pixels)
  const normal = new Uint8ClampedArray(pixels * 4)
  const max = size - 1
  const at = (x: number, y: number) =>
    heightMm[(y < 0 ? 0 : y > max ? max : y) * size + (x < 0 ? 0 : x > max ? max : x)]
  const axes = [
    [1, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
  ]
  const limit = Math.max(2, Math.round(size * 0.128))
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x,
        h = heightMm[i]
      const a = (at(x - 1, y) - at(x + 1, y)) / (2 * unit)
      const b = (at(x, y + 1) - at(x, y - 1)) / (2 * unit)
      const nz = 1 / Math.sqrt(1 + a * a + b * b)
      normal[4 * i] = 127.5 + 127.5 * a * nz
      normal[4 * i + 1] = 127.5 + 127.5 * b * nz
      normal[4 * i + 2] = 127.5 + 127.5 * nz
      normal[4 * i + 3] = 255
      up[i] = Math.round(255 * saturate((nz * (ux * a + uy * b + uz)) / len))
      let convex = 0,
        hollow = 0,
        shade = 0
      // Opposed samples cancel the slope of a flat, tilted panel. Local
      // curvature identifies lips. More distant slopes occlude the horizon.
      for (const [dx, dy] of axes) {
        const step = unit * (dx && dy ? Math.SQRT2 : 1)
        let forward = 0,
          back = 0
        for (let d = 1; d <= limit; d *= 2) {
          const q = (at(x + dx * d, y + dy * d) - h) / (d * step)
          const r = (at(x - dx * d, y - dy * d) - h) / (d * step)
          if (d <= Math.max(3, Math.floor(size / 65))) {
            convex = Math.max(convex, -q - r)
            hollow = Math.max(hollow, q + r)
          }
          forward = Math.max(forward, q)
          back = Math.max(back, r)
        }
        shade += forward / Math.sqrt(1 + forward * forward) + back / Math.sqrt(1 + back * back)
      }
      const blocked = shade / 8
      edge[i] = Math.round(255 * ramp(0.043, 0.61, convex))
      cavity[i] = Math.round(255 * saturate(0.77 * ramp(0.048, 0.79, hollow) + blocked * 0.8))
      exposure[i] = Math.round(255 * saturate(1 - blocked))
    }
  return { edge, cavity, exposure, up, normal }
}
