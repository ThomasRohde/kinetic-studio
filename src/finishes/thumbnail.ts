import type { FinishResult, RGBA } from './types'
import { thumbnailSize } from './types'
import { ramp, saturate } from './fields'

const decode = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255
  return v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
})
function encode(l: number) {
  // Soft shoulder leaves room for the highlight over a silver substrate.
  const v = l < 0.76 ? l : 0.76 + 0.24 * (1 - Math.exp(-4.16667 * (l - 0.76)))
  return 255 * (v < 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
}

/** A gently bowed test coupon reflects a wide studio strip and a cool
 * return card. This CPU-only thumbnail responds to all five PBR channels.
 * The editor's live 3D preview remains the reference for scene lighting. */
export function previewFinish(result: Pick<FinishResult, 'maps' | 'size'>, size = thumbnailSize): RGBA {
  if (!Number.isInteger(size) || size < 1 || size > 1024) throw Error('Use a preview size from 1 to 1024.')
  const {
    size: n,
    maps: { baseColor, normal, metalness, roughness, ao },
  } = result
  const pixels = new Uint8ClampedArray(size * size * 4)
  const count = Math.max(1, Math.min(4, Math.ceil(n / size)))
  const scale = 1 / (count * count)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let j = 0; j < count; j++)
        for (let i = 0; i < count; i++) {
          const u = (x + (i + 0.5) / count) / size,
            v = (y + (j + 0.5) / count) / size
          const k = 4 * (Math.floor(u * n) + Math.floor(v * n) * n)
          const rough = roughness[k + 1] / 255,
            m = metalness[k + 2] / 255,
            occ = ao[k] / 255
          const ax = (normal[k] - 128) / 127 + (u - 0.5) * 0.81
          const ay = (normal[k + 1] - 128) / 127 + (0.51 - v) * 0.68
          const az = Math.max(0.026, normal[k + 2] / 127 - 1)
          const mag = 1 / Math.sqrt(ax * ax + ay * ay + az * az)
          const nx = ax * mag,
            ny = ay * mag,
            nz = az * mag
          const direct = saturate(-nx * 0.62 + ny * 0.48 + 0.62 * nz)
          const diffuse = (0.51 + 0.74 * direct + 0.08 * saturate(nx * 0.8 + 0.3 * nz)) * (1 - m) * occ
          const soften = 0.046 + 0.51 * rough * rough
          const strip =
            ramp(0.134 + soften, 0.081 - soften, Math.abs(nx + 0.34 * ny + 0.162)) *
            ramp(-0.43 - soften, 0.06, ny - 0.28 * nx)
          const rim = ramp(0.082 + soften, 0.027 - soften, Math.abs(nx - 0.343 - 0.23 * ny))
          const fresnel = 0.04 + 0.96 * (1 - nz) ** 5
          const lamp = 0.55 + 0.49 * ny + strip * (1.81 - rough * 1.12)
          const glint = (1.03 - 0.52 * rough) * rim
          const gloss = occ * (0.98 - 0.34 * rough)
          const luster = (1 - m) * fresnel
          r +=
            (diffuse * decode[baseColor[k]] +
              gloss * (m * decode[baseColor[k]] + luster) * (lamp * 1.02 + glint * 0.76)) *
            scale
          g +=
            (diffuse * decode[baseColor[k + 1]] +
              gloss * (m * decode[baseColor[k + 1]] + luster) * (lamp + glint * 0.9)) *
            scale
          b +=
            (diffuse * decode[baseColor[k + 2]] +
              gloss * (m * decode[baseColor[k + 2]] + luster) * (lamp * 0.99 + glint * 1.07)) *
            scale
          a += baseColor[k + 3] * scale
        }
      const o = (y * size + x) * 4
      pixels[o] = encode(r)
      pixels[o + 1] = encode(g)
      pixels[o + 2] = encode(b)
      pixels[o + 3] = a
    }
  return pixels
}
