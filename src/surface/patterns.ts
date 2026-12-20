import type { Channel, Pattern } from './recipes'

// Periodic, seeded fields. The finite differences wrap at both borders.
// Heights are an artist's relief, not measurements of a physical material.
const N = 384
const pi = Math.PI
const clamp = (v: number) => Math.max(0, Math.min(1, v))
function noise(x: number, y: number, n: number, m = n) {
  let h = (Math.imul(((x % n) + n) % n, 0x23576b1) ^ Math.imul(((y % m) + m) % m, 0x279c1a7)) | 0
  h = Math.imul(h ^ (h >>> 15), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 13), 0x18468cc9)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
function field(u: number, v: number, n: number, m = n) {
  const x = Math.floor(u * n),
    y = Math.floor(v * m)
  let a = u * n - x,
    b = v * m - y
  a *= a * (3 - 2 * a)
  b *= b * (3 - 2 * b)
  return (
    (1 - b) * ((1 - a) * noise(x, y, n, m) + a * noise(x + 1, y, n, m)) +
    b * ((1 - a) * noise(x, y + 1, n, m) + a * noise(x + 1, y + 1, n, m))
  )
}
function grain(u: number, v: number, n: number) {
  let d1 = 10,
    d2 = 10
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) {
      const x = Math.floor(u * n) + i,
        y = Math.floor(v * n) + j
      const a = u * n - x - 0.15 - 0.7 * noise(x, y, n),
        b = v * n - y - 0.15 - 0.7 * noise(x + 17, y + 3, n)
      const d = a * a + b * b
      if (d < d1) {
        d2 = d1
        d1 = d
      } else if (d < d2) d2 = d
    }
  return Math.sqrt(d2) - Math.sqrt(d1)
}

export async function pattern(kind: Exclude<Pattern, 'walnut'>, signal: AbortSignal) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = N
  const ctx = canvas.getContext('2d')!
  const base = ctx.createImageData(N, N),
    rough = ctx.createImageData(N, N),
    metal = ctx.createImageData(N, N)
  const relief = new Float32Array(N * N)
  for (let y = 0; y < N; y++) {
    if (y % 64 === 0) {
      await new Promise((r) => setTimeout(r, 0))
      signal.throwIfAborted()
    }
    for (let x = 0; x < N; x++) {
      const u = x / N,
        v = y / N,
        i = y * N + x,
        n = noise(x, y, N),
        z = n - 0.5
      let r = 0,
        g = 0,
        b = 0,
        h = 0,
        l = 0.65,
        t = 1
      if (kind === 'brush') {
        const f = 0.7 * field(u, v, 3, 259) + 0.3 * field(u, v, 24, 366)
        h = f * 0.27 + 0.05 * z
        l = 0.32 + 0.5 * f + 0.1 * n
      } else if (kind === 'leather') {
        const cell = grain(u + 0.005 * field(u, v, 19), v + 0.005 * field(u, v, 20), 37)
        const pores = 1 - Math.exp(-7 * cell)
        const c = pores * 0.28 + 0.64 + z * 0.1 + 0.1 * field(u, v, 7)
        r = 138 * c
        g = 67 * c
        b = 32 * c
        h = pores * 0.22 + z * 0.04 + 0.23 * field(u, v, 9)
        l = 0.94 - 0.26 * pores
      } else if (kind === 'patina') {
        const q =
          0.4 * field(u, v, 5) +
          0.28 * field(u, v, 13) +
          0.18 * field(u, v, 33) +
          0.14 * field(u, v, 106) +
          0.12 * z
        const a = clamp((q - 0.51) * 22),
          spot = field(u, v, 72),
          d = 0.78 + 0.44 * spot + 0.2 * z
        const cell = grain(u, v, 17)
        r = (196 - 136 * a) * d
        g = (105 + 42 * a) * d
        b = (64 + 72 * a) * d
        h = 0.07 * a + 0.04 * spot + 0.08 * z + 0.45 * (1 - Math.exp(-0.84 * cell))
        l = 0.31 + 0.41 * a + 0.14 * n
        t = 1 - 0.9 * a
      } else if (kind === 'oak') {
        const w = v + 0.023 * field(u, v, 3, 5) + 0.01 * field(u, v, 4, 9) + 0.00085 * z
        const line = (0.5 + 0.5 * Math.sin(2 * pi * (w * 21 + field(u, v, 2, 7)))) ** 4
        const fleck = field(u, w, 14, 297)
        const q = 1.05 - 0.23 * line + 0.18 * (fleck - 0.5) - 0.16 * (fleck > 0.83 ? 1 : 0) + 0.07 * z
        r = 210 * q
        g = 161 * q
        b = 105 * q
        h = 0.07 * fleck - 0.06 * line + 0.045 * z
      } else {
        const a = 12 * (u + v + 1),
          b1 = 12 * (u - v + 1)
        const dir = (Math.floor(a) + Math.floor(b1)) % 4 < 2
        const [across, along] = dir ? [a, b1] : [b1, a]
        const shape = Math.sin(pi * (across % 1)) ** 0.45
        const wave = 0.58 + 0.42 * Math.cos(pi * ((along % 1) - 0.5))
        const f = shape * wave
        const value = 12 + f * (dir ? 55 : 29) + 6 * Math.sin(across * 14 * pi) + 4 * z
        r = value
        g = value + 4
        b = value + 9
        h = 0.34 * f + 0.014 * z
      }
      const o = i * 4
      base.data[o] = r
      base.data[o + 1] = g
      base.data[o + 2] = b
      rough.data[o] = rough.data[o + 1] = rough.data[o + 2] = l * 255
      metal.data[o] = metal.data[o + 1] = metal.data[o + 2] = t * 255
      base.data[o + 3] = rough.data[o + 3] = metal.data[o + 3] = 255
      relief[i] = h
    }
  }
  const normal = ctx.createImageData(N, N)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = 4 * (y * N + x)
      const a = (relief[y * N + ((x + N - 1) % N)] - relief[y * N + ((x + 1) % N)]) * 2
      const b = (relief[((y + 1) % N) * N + x] - relief[((y + N - 1) % N) * N + x]) * 2
      const k = 127.5 / Math.sqrt(1 + a * a + b * b)
      normal.data[i] = 127.5 + a * k
      normal.data[i + 1] = 127.5 + b * k
      normal.data[i + 2] = 127.5 + k
      normal.data[i + 3] = 255
    }
  const result: Partial<Record<Channel, Blob>> = {}
  const add = async (channel: Channel, image: ImageData) => {
    signal.throwIfAborted()
    ctx.putImageData(image, 0, 0)
    result[channel] = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error('Failed to encode texture.')))),
    )
  }
  if (kind !== 'brush') await add('baseColor', base)
  if (kind === 'patina') await add('metalness', metal)
  if (kind !== 'carbon' && kind !== 'oak') await add('roughness', rough)
  await add('normal', normal)
  return result
}
