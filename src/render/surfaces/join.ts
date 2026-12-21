const depthAxis = [2, 2, 0, 0, 1, 1]
const rightAxis = [0, 0, 1, 1, 0, 0]
const verticalAxis = [1, 1, 2, 2, 2, 2]
const rightSign = [1, -1, 1, -1, -1, 1]
const baseFace = [2, 4, 0]

/** Bake a soft triplanar transition where two depth views see the same
 * inclined surface. A depth test rejects samples across a step or an
 * occluder. Stay in texture space so the GLB and mobile shaders need
 * only ordinary samplers. Tangent-space detail stays with its own face. */
export async function joinCharts(
  depth: Float32Array[],
  layers: Uint8Array[],
  size: number,
  span: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const unit = size / span
  const origin = (size - 1) / 2
  const p = [0, 0, 0]
  const starts = depthAxis.map((_, face) => ((face % 3) + Math.floor(face / 3) * size * 3) * size)
  const work = new Uint8Array(size * size * 24)
  let then = performance.now()
  // Adjacent faces see a reprojected surface point in local pixel units.
  function sample(axis: number, direction: number) {
    const t = baseFace[axis] + (direction < 0 ? 1 : 0)
    const u = Math.round(p[rightAxis[t]] * rightSign[t] + origin),
      v = Math.round(origin - p[verticalAxis[t]])
    if (u < 0 || v < 0 || u >= size || v >= size) return -1
    const err = Math.abs(depth[t][v * size + u] * unit - p[axis] * (direction < 0 ? -1 : 1))
    return err <= 1.45 ? 4 * (starts[t] + v * size * 3 + u) : -1
  }
  for (const layer of layers) {
    work.set(layer)
    for (let i = 0; i < 6; i++) {
      const table = depth[i],
        u = rightAxis[i],
        v = verticalAxis[i],
        axis = depthAxis[i]
      for (let y = 1; y < size - 1; y++) {
        if ((y & 15) === 0 && performance.now() - then > 9) {
          await new Promise((resolve) => setTimeout(resolve, 0))
          signal.throwIfAborted()
          then = performance.now()
        }
        p[v] = origin - y
        for (let x = 1; x < size - 1; x++) {
          const k = y * size + x
          if (!Number.isFinite(table[k])) continue
          // The depth derivatives give projection weights. Large jumps
          // indicate unrelated geometry visible in the same footprint.
          const a = (table[k - 1] - table[k + 1]) * unit * 0.5 * rightSign[i]
          const b = (table[k + size] - table[k - size]) * unit * 0.5
          const ha = Math.abs(a),
            hb = Math.abs(b)
          const aa = ha > 0.25 && ha <= 2.4,
            bb = hb > 0.25 && hb <= 2.4
          if (!aa && !bb) continue
          p[axis] = table[k] * unit * (i % 2 ? -1 : 1)
          p[u] = (x - origin) * rightSign[i]
          const l = aa ? sample(u, a) : -1,
            r = bb ? sample(v, b) : -1
          if (l < 0 && r < 0) continue
          const wl = l < 0 ? 0 : a * a * a * a,
            wr = r < 0 ? 0 : b * b * b * b
          const one = 1 / (1 + wl + wr)
          const d = 4 * (starts[i] + 3 * y * size + x)
          for (let c = 0; c < 4; c++)
            layer[d + c] = Math.round(
              (work[d + c] + (wl ? wl * work[l + c] : 0) + (wr ? wr * work[r + c] : 0)) * one,
            )
        }
      }
    }
  }
}
