// All lattice periods are positive integers. Coordinates may extend beyond
// [0,1] during domain warps. Sample and filter across both seams.
export const tau = Math.PI * 2
export const saturate = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const fract = (x: number) => x - Math.floor(x)
export const smooth = (x: number) => x * x * (3 - 2 * x)
export const ramp = (a: number, b: number, x: number) => smooth(saturate((x - a) / (b - a)))
export const wrap = (i: number, n: number) => (i < 0 ? ((i % n) + n) % n : i < n ? i : i % n)

// Integer avalanche for repeatable lattice coordinates and stroke placement.
export function hash(x: number, y: number, seed: number) {
  let h = (Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495) ^ Math.imul(seed, 0x6c8e9cf5)) | 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function field(u: number, v: number, seed: number, n: number, m = n) {
  const x = u * n,
    y = v * m,
    ix = Math.floor(x),
    iy = Math.floor(y)
  const a = wrap(ix, n),
    b = wrap(iy, m),
    c = a + 1 === n ? 0 : a + 1,
    d = b + 1 === m ? 0 : b + 1
  const p = smooth(x - ix),
    q = smooth(y - iy)
  return mix(mix(hash(a, b, seed), hash(c, b, seed), p), mix(hash(a, d, seed), hash(c, d, seed), p), q)
}
export function clouds(u: number, v: number, seed: number, n: number) {
  return (
    0.49 * field(u, v, seed, n) +
    0.28 * field(u, v, seed + 7, 2 * n + 1) +
    0.15 * field(u, v, seed + 17, 4 * n + 3) +
    0.08 * field(u, v, seed + 37, 8 * n + 5)
  )
}

// Return the distance to the nearest grain, its color key and the distance
// between the first two sites. A caller-owned scratch record avoids a per-
// texel allocation and leaves each synthesis independent.
export type Cell = { radius: number; seam: number; variant: number }
export function cell(out: Cell, u: number, v: number, seed: number, n: number) {
  const x = u * n,
    y = v * n,
    i = Math.floor(x),
    j = Math.floor(y)
  let near = 9,
    far = 9,
    key = 0
  for (let a = i - 1; a <= i + 1; a++)
    for (let b = j - 1; b <= j + 1; b++) {
      const ca = wrap(a, n),
        cb = wrap(b, n)
      const dx = x - a - 0.12 - 0.76 * hash(ca, cb, seed)
      const dy = y - b - 0.12 - 0.76 * hash(ca, cb, seed + 21)
      const dist = dx * dx + dy * dy
      if (dist < near) {
        far = near
        near = dist
        key = hash(ca, cb, seed + 1)
      } else if (dist < far) far = dist
    }
  out.radius = Math.sqrt(near)
  out.seam = Math.sqrt(far) - out.radius
  out.variant = key
}

// Rasterize an oriented, tapered mark along its centreline, wrapping the
// footprint itself rather than clipping endpoints to the square. A subpixel
// cut keeps its coverage when a thumbnail uses a coarser grid.
function stroke(
  dst: Uint8Array,
  size: number,
  x: number,
  y: number,
  angle: number,
  length: number,
  radius: number,
  amount: number,
  bend: number,
  tail: boolean,
) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const steps = Math.ceil(length / Math.max(0.7, radius * 0.16))
  const extent = Math.max(1, Math.ceil(radius + 0.5))
  for (let i = 0; i <= steps; i++) {
    const w = i / steps,
      t = w - 0.5,
      z = 1 - 4 * t * t,
      b = bend * z
    const px = x + length * t * c - b * s,
      py = y + length * t * s + b * c
    const u = Math.floor(px),
      v = Math.floor(py)
    const width = tail ? radius * (1 - w * 0.83) : radius
    const gain = 255 * amount * (tail ? 1 - w : w < 0.16 || w > 0.84 ? z * 1.7 : 1)
    for (let j = v - extent; j <= v + extent; j++) {
      const row = wrap(j, size) * size,
        dy = j + 0.5 - py
      for (let k = u - extent; k <= u + extent; k++) {
        const dx = k + 0.5 - px,
          d = Math.sqrt(dx * dx + dy * dy)
        if (d > width + 0.6) continue
        const hit = gain * saturate((width + 0.6 - d) / Math.max(1, width * 0.72))
        const index = row + wrap(k, size)
        if (hit > dst[index]) dst[index] = Math.min(255, Math.round(hit))
      }
    }
  }
}

export function scratches(size: number, seed: number, scale = 1) {
  const dst = new Uint8Array(size * size)
  const groups = Math.ceil(47 / Math.pow(scale, 1.3))
  for (let i = 0; i < groups; i++) {
    const rand = (k: number) => hash(i, k, seed)
    const x = rand(1) * size,
      y = rand(2) * size
    const angle = (rand(3) - 0.5) * Math.PI
    const count = 1 + Math.floor(rand(4) ** 2 * 7)
    const length = (0.018 + 0.25 * rand(5) ** 3) * scale * size
    for (let k = 0; k < count; k++) {
      const u = 10 + k * 8
      const r = size * scale * (0.0007 + 0.0023 * rand(u) ** 3)
      stroke(
        dst,
        size,
        x + (rand(u + 2) - 0.5) * length * 0.16,
        y + (rand(u + 3) - 0.5) * length * 0.16,
        angle + (rand(u + 4) - 0.5) * 0.24,
        length * (0.53 + 0.47 * rand(u + 5)),
        r,
        (0.45 + 0.55 * rand(u + 1)) * Math.min(1, r * 3.2),
        length * (rand(u + 6) - 0.5) * 0.075,
        false,
      )
    }
  }
  return dst
}

export function streaks(size: number, seed: number, scale: number, degrees: number) {
  const dst = new Uint8Array(size * size)
  const groups = Math.ceil(39 / Math.pow(scale, 1.4))
  const direction = (degrees * Math.PI) / 180
  for (let i = 0; i < groups; i++) {
    const rand = (k: number) => hash(i, k, seed)
    const x = rand(1) * size,
      y = rand(2) * size
    const angle = direction + (rand(3) - 0.5) * 0.115
    const count = 1 + Math.floor(rand(4) * 4)
    const length = (0.061 + 0.27 * rand(5) ** 2) * scale * size
    for (let k = 0; k < count; k++) {
      const u = 10 + k * 7
      const r = size * scale * (0.0017 + 0.017 * rand(u) ** 3)
      stroke(
        dst,
        size,
        x + (rand(u + 2) - 0.5) * length * 0.18,
        y + (rand(u + 3) - 0.5) * length * 0.18,
        angle + (rand(u + 4) - 0.5) * 0.065,
        length * (0.64 + 0.44 * rand(u + 5)),
        r,
        0.44 + 0.56 * rand(u + 1),
        length * (rand(u + 6) - 0.5) * 0.028,
        true,
      )
    }
  }
  return dst
}
