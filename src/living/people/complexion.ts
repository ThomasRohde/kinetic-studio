import * as T from 'three'

// One metric colour map for all skin tones. Low-contrast, tileable warm
// mottling and fine pores filter down to a neutral base in wide shots.
export const skinPeriod = 92
const size = 256
let image: Uint8Array<ArrayBuffer> | undefined
function grain() {
  const pixels = new Uint8Array(size * size * 4)
  let seed = 414209
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const tau = Math.PI * 2
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (tau * x) / size,
        v = (tau * y) / size
      const tone =
        1.6 * Math.cos(4 * u + 7 * v + Math.cos(6 * u - 2 * v)) +
        1.1 * Math.sin(13 * u + 5 * v + Math.cos(7 * v - 2 * u))
      const pore = 14 * (rng() - 0.5) - 11 * rng() ** 8
      const base = 248 + pore
      const i = 4 * (y * size + x)
      pixels[i] = Math.min(255, base + 0.43 * tone)
      pixels[i + 1] = Math.min(255, base - 1.42 * tone)
      pixels[i + 2] = Math.min(255, base - 1.21 * tone)
      pixels[i + 3] = 255
    }
  for (let j = 0; j < 79; j++) {
    const x = rng() * size,
      y = rng() * size,
      r = 0.78 + 1.68 * rng(),
      contrast = 7 + 22 * rng()
    for (let b = Math.floor(y) - 5; b <= y + 5; b++)
      for (let a = Math.floor(x) - 5; a <= x + 5; a++) {
        const cover = contrast * Math.exp(-((a - x) ** 2 + (b - y) ** 2) / (r * r))
        const i = 4 * (((b + size) % size) * size + ((a + size) % size))
        pixels[i] -= Math.round(0.7 * cover)
        pixels[i + 1] -= Math.round(cover)
        pixels[i + 2] -= Math.round(0.93 * cover)
      }
  }
  return pixels
}

export function complexion() {
  image ??= grain()
  const map = new T.DataTexture(image, size, size, T.RGBAFormat)
  map.name = 'Complexion'
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.colorSpace = T.SRGBColorSpace
  map.needsUpdate = true
  return map
}
