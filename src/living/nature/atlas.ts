import * as T from 'three'
import { hash, mix, clamp, noise, smooth } from './mesh'

// An original, deterministic cutout atlas. Rasterise elliptical pairs of
// leaflets and tapered twigs in memory. Works in a worker without a canvas.
// The lower-left quadrant stays solid for stems, grass blades and stones.
let pixels: Uint8Array | undefined
function samples() {
  const size = 512
  const p = new Uint8Array(size * size * 4).fill(255)
  // Keep the edge RGB through premultiplied-alpha canvas PNG export.
  // One byte of coverage still falls far below the alpha-test threshold.
  for (let i = 0; i < size * size; i++) if (i % size >= 256 || i / size >= 256) p[i * 4 + 3] = 1
  for (let cell = 1; cell < 4; cell++) {
    const pine = cell === 3,
      oak = cell === 2
    const base = (cell % 2) * 256 + Math.floor(cell / 2) * 256 * size
    function oval(x: number, y: number, a: number, length: number, width: number, light: number) {
      const c = Math.cos(a),
        s = Math.sin(a)
      const w = Math.ceil(Math.abs(c) * length + Math.abs(s) * width)
      const h = Math.ceil(Math.abs(s) * length + Math.abs(c) * width)
      for (let j = Math.max(7, Math.floor(y - h)); j < Math.min(249, y + h); j++) {
        for (let i = Math.max(7, Math.floor(x - w)); i < Math.min(249, x + w); i++) {
          const u = ((i - x) * c + (j - y) * s) / length
          const v = (-(i - x) * s + (j - y) * c) / width
          const d = u * u + v * v
          if (d > 1) continue
          const k = (base + j * size + i) * 4
          const vein = Math.abs(v) < 0.07
          const L = clamp(light * (0.79 + 0.18 * Math.sqrt(1 - d) + 0.12 * u + (vein ? 0.15 : 0)), 0.36, 1)
          p[k] = 255 * L
          p[k + 1] = 255 * L
          p[k + 2] = 247 * L
          p[k + 3] = 255
        }
      }
    }
    function shoot(x: number, y: number, a: number, length: number, r: number, L: number) {
      oval(x + Math.cos(a) * length * 0.5, y + Math.sin(a) * length * 0.5, a, length * 0.57, r, L)
    }
    shoot(127, 0, Math.PI / 2, 233, 4, 0.63)
    let id = 1
    for (let b = 0; b < 10; b++)
      for (const side of [-1, 1]) {
        const r = () => hash(77227, cell, id++)
        const t = (b + 0.1) / 10
        const x = 127,
          y = 26 + t * 180
        const a = Math.PI / 2 + side * (0.66 + 0.48 * r())
        const length = (106 + 0.22 * y) * (1 - 0.68 * t) * mix(0.8, 1.15, r())
        shoot(x, y, a, length, 2.4, 0.74)
        for (let j = 0; j < (pine ? 15 : 7); j++) {
          const d = (length * (j + 0.3)) / (pine ? 15 : 7)
          const phi = a + (j % 2 ? 1 : -1) * mix(0.34, 1.26, r())
          const size = pine ? mix(12, 24, r()) : oak ? mix(25, 41, r()) : mix(17, 35, r())
          const shade = mix(0.73, 1.2, r())
          const u = x + d * Math.cos(a),
            v = y + d * Math.sin(a)
          shoot(u, v, phi, size, pine ? 2.45 : oak ? 11 : 7.8, shade)
          if (oak)
            for (const d of [-1, 1])
              shoot(
                u + 0.3 * size * Math.cos(phi),
                v + 0.3 * size * Math.sin(phi),
                phi + d * 0.68,
                size * 0.59,
                6.6,
                shade,
              )
        }
      }
  }
  // A mineral swatch shares the solid quarter. Leave a white strip for
  // bark and blades, plus a gutter so mipmaps do not stain the foliage.
  for (let y = 64; y < 247; y++)
    for (let x = 10; x < 246; x++) {
      const warp = noise(102, x * 0.037, y * 0.047) * 22
      const fleck = hash(458, x, y),
        grain = noise(98, x * 0.44, y * 0.33)
      const line = noise(215, x * 0.026, (y + x * 0.13 + warp) * 0.115)
      const cleft = 1 - smooth(0.002, 0.047, Math.abs(line - 0.45))
      const amber = noise(84, x * 0.17, y * 0.2)
      const lum = clamp(
        0.65 + 0.13 * grain + 0.16 * fleck + 0.07 * line - 0.16 * cleft + (fleck > 0.94 ? 0.14 : 0),
        0.38,
        1,
      )
      const k = 4 * (x + y * size)
      p[k] = 255 * clamp(lum + amber * 0.05)
      p[k + 1] = 255 * lum
      p[k + 2] = 255 * clamp(lum + 0.035 - 0.125 * amber)
    }
  return p
}
export function foliageAtlas() {
  pixels ??= samples()
  const map = new T.DataTexture(pixels, 512, 512)
  map.name = 'Procedural sprays • birch • oak • pine • granite'
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}
