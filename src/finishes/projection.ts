import { heightMasks, type ExposureMasks } from './coverage'

export interface ChartMesh {
  /** Packed local coordinates in millimetres. */
  positions: Float32Array
  /** Optional triangles. Without indices every three vertices form one face. */
  indices?: Uint16Array | Uint32Array
}
export interface MaskProjection {
  size: number
  tileMm: number
  axis?: 'x' | 'y' | 'z'
  side?: 1 | -1
  /** One edge-on face of a box chart may have sub-pixel coverage. */
  allowEmpty?: boolean
  /** Return front depths for baking a continuous multi-view finish. */
  retainDepth?: boolean
  /** Centre in projection coordinates (right, down), before tile scaling. */
  center?: readonly [number, number]
  /** Direction pointing upward in the local XYZ basis. */
  up?: readonly [number, number, number]
}
export type ProjectedMasks = ExposureMasks & {
  coverage: Uint8Array<ArrayBuffer>
  depthMm?: Float32Array<ArrayBuffer>
}

/** Orthographic front surface of one bounded, square chart. This is a
 * depth raster, so an overhang hides its underside and an edge-on face
 * has no footprint. Shared or repeated UV charts cannot resolve distinct
 * wear for two surfaces that land on the same texel. */
export function projectMasks(
  { positions, indices }: ChartMesh,
  {
    size,
    tileMm,
    axis = 'z',
    side = axis === 'y' ? -1 : 1,
    center = [0, 0],
    up = [0, 0, 1],
    retainDepth,
  }: MaskProjection,
): ProjectedMasks {
  if (!Number.isInteger(size) || size < 16 || size > 1024 || !(tileMm > 0) || !Number.isFinite(tileMm))
    throw Error('Use 16 to 1024 pixels and a positive projection width in millimetres.')
  if (
    !['x', 'y', 'z'].includes(axis) ||
    ![-1, 1].includes(side) ||
    center.length !== 2 ||
    !center.every(Number.isFinite) ||
    up.length !== 3 ||
    !up.every(Number.isFinite)
  )
    throw Error('Choose a projection axis, side, centre and local up direction.')
  const vertexCount = positions.length / 3,
    drawCount = indices?.length ?? vertexCount
  if (!Number.isInteger(vertexCount) || vertexCount > 1048576 || drawCount % 3 || drawCount > 262144 * 3)
    throw Error('Use one triangular section with at most 262,144 triangles and 1,048,576 positions.')
  if (!positions.every(Number.isFinite)) throw Error('Use finite chart coordinates.')
  // Mirror the six planar faces used by the Studio mesh projector. The Y
  // projection looks from -Y by default to keep +X to the right.
  const right = axis === 'x' ? 1 : 0,
    vertical = axis === 'z' ? 1 : 2,
    depth = axis === 'z' ? 2 : axis === 'x' ? 0 : 1
  const sign = axis === 'y' ? -side : side
  const origin = size * 0.5 - 0.5,
    scale = size / tileMm
  const pixels = size * size
  const chart = new Float32Array(pixels).fill(-Infinity)
  const coverage = new Uint8Array(pixels)
  let work = 0
  for (let i = 0; i < drawCount; i += 3) {
    const a = indices ? indices[i] : i,
      b = indices ? indices[i + 1] : i + 1,
      c = indices ? indices[i + 2] : i + 2
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount)
      throw Error('A chart triangle points to a missing vertex.')
    // Coordinates use integer pixel centres, including at the chart border.
    const ax = (sign * positions[3 * a + right] - center[0]) * scale + origin
    const ay = (-positions[3 * a + vertical] - center[1]) * scale + origin
    const bx = (sign * positions[3 * b + right] - center[0]) * scale + origin
    const by = (-positions[3 * b + vertical] - center[1]) * scale + origin
    const cx = (sign * positions[3 * c + right] - center[0]) * scale + origin
    const cy = (-positions[3 * c + vertical] - center[1]) * scale + origin
    const lowX = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
    const highX = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx)))
    const lowY = Math.max(0, Math.ceil(Math.min(ay, by, cy)))
    const highY = Math.min(size - 1, Math.floor(Math.max(ay, by, cy)))
    if (lowX > highX || lowY > highY) continue
    const ux = bx - ax,
      uy = by - ay,
      vx = cx - ax,
      vy = cy - ay
    const area = ux * vy - uy * vx
    if (!Number.isFinite(area)) throw Error('Projection scale is too small for this model.')
    if (Math.abs(area) < 1e-10) continue
    work += (highX - lowX + 1) * (highY - lowY + 1)
    if (work > 48000000)
      throw Error('Overlapping chart triangles exceed the raster budget. Reduce the size or select one face.')
    const az = positions[3 * a + depth] * side
    const bz = positions[3 * b + depth] * side - az
    const cz = positions[3 * c + depth] * side - az
    const reciprocal = 1 / area
    for (let y = lowY; y <= highY; y++)
      for (let x = lowX; x <= highX; x++) {
        const u = ((x - ax) * vy - (y - ay) * vx) * reciprocal
        const v = ((y - ay) * ux - (x - ax) * uy) * reciprocal
        if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue
        const z = az + bz * u + cz * v
        const k = y * size + x
        if (z > chart[k]) {
          chart[k] = z
          coverage[k] = 255
        }
      }
  }

  // Put the surrounding empty chart slightly below the lowest visible face
  // so exposed silhouettes can collect a burnished rim, even on a flat plate.
  let low = Infinity
  for (let i = 0; i < pixels; i++) if (coverage[i]) low = Math.min(low, chart[i])
  const empty = Number.isFinite(low) ? low - 2 / scale : 0
  for (let i = 0; i < pixels; i++) if (!coverage[i]) chart[i] = empty
  const maps = heightMasks(chart, size, tileMm, [up[right] * sign, up[vertical], up[depth] * side])
  for (let i = 0; i < pixels; i++)
    if (!coverage[i]) {
      chart[i] = -Infinity
      maps.edge[i] = maps.cavity[i] = maps.exposure[i] = maps.up[i] = 0
      maps.normal[4 * i] = maps.normal[4 * i + 1] = 128
      maps.normal[4 * i + 2] = 255
    }
  return { ...maps, coverage, ...(retainDepth ? { depthMm: chart } : {}) }
}
