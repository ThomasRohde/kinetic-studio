import * as T from 'three'
import type { Person } from './schema'

// One UV repeat in millimetres. Threads are resolved in a close shot, then
// filtered to the dye colour at greater distance using ordinary mip levels.
export const weavePeriod = 124
type Textile = Person['textile']
const tile = new Map<Textile, Uint8Array<ArrayBuffer>>()
const size = 256
function weave(kind: Textile) {
  const pixels = new Uint8Array(size * size * 4)
  const knit = kind === 'knit'
  const wax = kind === 'waxed'
  const tau = Math.PI * 2
  let seed = 8121503
  const grain = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296 - 0.5
  }
  const fibre = Float32Array.from({ length: size }, grain)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x * tau) / size,
        v = (y * tau) / size
      const warp = 32 * u + 0.21 * Math.sin(v * 5) + 0.2 * Math.cos(v * 9 + u * 7)
      const weft = 32 * v + 0.29 * Math.cos(u * 6 + v * 3)
      const pile = knit
        ? 8 * Math.sin(warp + Math.sin(weft) * 1.32) + 10 * Math.cos(2 * warp + 0.65 * Math.sin(weft))
        : 8 * Math.sin(warp - weft) + 5 * Math.sin(2 * warp) * Math.cos(2 * weft)
      const dye = 1.6 * Math.cos(9 * u + 3 * Math.sin(v * 3)) + 1.9 * Math.sin(v * 14 - u * 6)
      const strand = 9 * (fibre[x] + fibre[y]) + 16 * grain()
      const value = Math.min(255, Math.round(242 + dye + (wax ? 0.47 : 1) * (pile + strand)))
      const i = 4 * (y * size + x)
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value
      pixels[i + 3] = 255
    }
  return pixels
}
/** Immutable image bytes are cached by weave. Each occurrence owns its
 * sampler and frees it through the same path as an imported texture. */
export function textile(kind: Textile) {
  const pixels = tile.get(kind) ?? weave(kind)
  tile.set(kind, pixels)
  const map = new T.DataTexture(pixels, size, size, T.RGBAFormat)
  map.name = 'Woven ' + kind
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.colorSpace = T.SRGBColorSpace
  map.needsUpdate = true
  return map
}
