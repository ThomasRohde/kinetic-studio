import type { Procedural } from './schema'
import { finishes, resolveWeather } from './schema'
import type { FinishInput } from './types'
import { empty, expose, tint, layer, store, read, pigment, type Tile } from './pixel'
import { clouds, field, mix, ramp, saturate, scratches, streaks, wrap } from './fields'

// A signed relief residual estimates exposed ridges and recessed channels
// on two length scales. This is a local property of the clean height field.
// Separate mesh-derived masks can override it where a chart has unique UVs.
export function residual(base: Float32Array, n: number, i: number, x: number, y: number, d: number) {
  return (
    base[i] -
    0.25 *
      (base[y * n + wrap(x - d, n)] +
        base[y * n + wrap(x + d, n)] +
        base[wrap(y - d, n) * n + x] +
        base[wrap(y + d, n) * n + x])
  )
}

export function weather(target: Tile, recipe: Procedural, input: FinishInput) {
  const w = resolveWeather(recipe.weather)
  if (
    !w.age ||
    !(
      w.dust ||
      w.grime ||
      w.edgeWear ||
      w.chips ||
      w.scratches ||
      w.oxidation ||
      w.fade ||
      w.oil ||
      w.deposits
    )
  )
    return
  const s = (recipe.seed ?? 1) ^ 0x42c7e02d
  const { size: n } = target
  const cuts = w.scratches ? scratches(n, s + 89, w.scale) : undefined
  const tracks = w.deposits || w.oil ? streaks(n, s + 57, w.scale, w.direction) : undefined
  const color = pigment(w.color)
  const p = empty()
  const original = target.relief.slice()
  const fine = Math.max(1, Math.round(n / 128)),
    wide = Math.max(2, Math.round(n / 38))
  const f = Math.max(2, Math.round(6 / w.scale))
  const coarse = Math.max(2, Math.round(3 / w.scale))
  const family = finishes[recipe.kind].family
  const dye = family === 'Textile'
  const stone = recipe.kind === 'concrete' || recipe.kind === 'dust'
  const soft = dye || family === 'Polymer' || stone
  const steel =
    recipe.kind === 'paintedSteel' ||
    recipe.kind === 'powderCoat' ||
    recipe.kind === 'scratchedPaint' ||
    recipe.kind === 'camouflage' ||
    recipe.kind === 'brushedSteel' ||
    recipe.kind === 'floor' ||
    recipe.kind === 'oxidation'
  const alloy = recipe.kind === 'brushedAluminium' || recipe.kind === 'anodized'
  const plain = recipe.kind === 'plain'
  const response = w.interaction
  const coat = mix(1, soft ? 0.28 : 1, response)
  const mineral = mix(1, soft ? 0.075 : alloy ? 0.12 : steel ? 1 : plain ? 0.75 : 0.62, response)
  const shift = (0.5 - w.distribution) * 0.29
  return (y: number) => {
    const v = (y + 0.5) / n
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        u = (x + 0.5) / n
      const age = input.coverage ? (w.age * input.coverage[i]) / 255 : w.age
      if (age === 0) continue
      read(target, p, i)
      const ridge = 0.43 * residual(original, n, i, x, y, fine) + 0.57 * residual(original, n, i, x, y, wide)
      const top = input.up ? input.up[i] / 255 : 0.55
      const shadow = input.cavity ? input.cavity[i] / 255 : saturate(-ridge * 5.8 + (1 - p.ao) * 1.3)
      const openness = input.exposure
        ? input.exposure[i] / 255
        : saturate(0.89 + 0.95 * ridge - 0.47 * shadow)
      const bare = field(u, v, s + 13, 5 * f) - 0.5
      // Combine offset grain scales. A single oversampled lattice leaves
      // visible square blocks on a large, deeply oxidized surface.
      const powder =
        0.51 * (field(u, v, s + 19, 127) - 0.5) +
        0.46 * (field(u, v, s + 23, 263) - 0.5) +
        0.37 * (field(u, v, s + 43, 509) - 0.5) +
        0.29 * (field(u, v, s + 12, 853) - 0.5)
      const silhouette = clouds(u, v, s + 9, f)
      const stain = clouds(u, v, s + 62, coarse)
      const fieldA = clouds(u, v, s + 33, f * 2)
      const fleck = powder * 0.047 + bare * 0.086
      const fracture = silhouette + fleck - shift
      const wind = tracks ? (tracks[i] / 255) * (0.71 + 0.45 * bare + 0.24 * powder) : 0
      const weathered = saturate(0.35 + openness * 0.54 + top * 0.23)
      const edge = input.edge
        ? input.edge[i] / 255
        : saturate(
            ridge * 7.4 +
              0.42 * ramp(0.043, 0.008, Math.abs(silhouette - 0.49)) * ramp(0.44, 0.67, fieldA + fleck),
          )
      const weight = saturate(shadow * 0.95 + 0.46 * (1 - openness))
      const originalMetal = p.metal
      // Ultraviolet bleaching raises the diffuse floor, reducing saturation
      // on exposed paint and textile while bare metal resists this layer.
      if (w.fade) {
        const a = saturate(
          age *
            w.fade *
            (0.38 + 0.75 * stain + bare * 0.12 - shift) *
            weathered *
            mix(1, 1 - 0.84 * originalMetal, response),
        )
        const l = 0.23 * p.r + 0.7 * p.g + 0.07 * p.b
        tint(p, a, l * 0.78 + 64, l * 0.79 + 59, l * 0.8 + 52)
        p.rough += a * 0.16
      }
      // High points burnish first. A damaged coating reveals primer around
      // a smaller metallic core. Thresholds move with age at the same sites.
      const polish = saturate(age * w.edgeWear * edge * (0.95 + fieldA + bare * 0.44))
      const torn = fracture + 0.136 * edge + 0.065 * weight
      const area = age * w.chips * coat
      const chip = area ? ramp(0.83 - 0.29 * area, 0.91 - 0.29 * area, torn) * Math.min(1, area * 4) : 0
      const rim = area ? ramp(0.78 - 0.29 * area, 0.835 - 0.29 * area, torn) * Math.min(1, area * 3.2) : 0
      const cut = cuts ? saturate((cuts[i] / 255) * age * w.scratches * 1.52 * (0.91 + 0.67 * fieldA)) : 0
      if (polish + chip + cut + rim > 0) {
        const peel = saturate(chip + cut * 0.86 + polish * 0.79)
        const steelValue = 149 + bare * 37 + powder * 32
        const base = soft ? mix(1, 0.15, response) : 1
        const substrate = base * (plain ? 0.73 : 0.89)
        const abrasion = 0.18 + 0.11 * (1 - openness)
        tint(p, 0.58 * rim, 86 + bare * 26, 68 + bare * 16, 51)
        if (soft) {
          const fiber = dye ? 24 : stone ? -13 : 12
          tint(p, peel * response, p.r + fiber, p.g + fiber, p.b + fiber)
          p.rough += peel * response * (stone || dye ? 0.09 : -0.19)
        }
        layer(
          p,
          peel * base,
          steelValue,
          steelValue + 6,
          steelValue + 10,
          0.46 + bare * 0.12 - polish * abrasion,
          substrate,
        )
        p.h -= (chip * 0.068 + cut * 0.024 + polish * 0.019) * coat
      }
      // Rust starts at exposed metal, flaked paint and sheltered boundaries.
      // Anodized alloys and nonmetals receive little oxide at full interaction.
      if (w.oxidation) {
        const strength = age * w.oxidation * mineral
        const source = saturate(
          chip + 0.39 * rim + 0.76 * cut + 0.75 * polish + weight * 0.39 + originalMetal * 0.42,
        )
        const area = fieldA + 0.083 * bare + 0.24 * (stain - 0.5) + 0.22 * source + powder * 0.064 - shift
        const oxide =
          ramp(0.795 - 0.219 * strength, 0.869 - 0.219 * strength, area) * Math.min(1, strength * 3)
        const bloom = ramp(0.649 - 0.2 * strength, 0.756 - 0.2 * strength, area) * strength
        const red = field(u + 0.007 * bare, v + 0.009 * powder, s + 74, f * 6)
        const value = 0.8 + 0.36 * red + 0.28 * powder
        tint(p, 0.28 * bloom, 131 * value, 71 * value, 38 * value)
        layer(
          p,
          oxide,
          (76 + 102 * red) * value,
          (44 + 44 * red) * value,
          (30 + 19 * red) * value,
          0.86 + powder * 0.1,
          0.035,
        )
        p.h += oxide * (0.029 + 0.061 * powder + 0.039 * bare)
      }
      if (w.grime) {
        const dirt = saturate(
          age * w.grime * (0.13 + 0.73 * ramp(0.39, 0.71, stain + fleck - shift) + weight * 0.87),
        )
        tint(p, 0.81 * dirt, 40 + powder * 18, 37 + powder * 18, 32 + powder * 18)
        p.rough = mix(p.rough, 0.82, dirt * 0.78)
        p.metal *= 1 - 0.88 * dirt
        p.h += dirt * 0.014
      }
      if (w.oil) {
        const pooled = ramp(
          0.64,
          0.735,
          stain + 0.16 * (silhouette - 0.5) + 0.19 * weight + bare * 0.062 - shift,
        )
        const slick = saturate(w.oil * age * (pooled * 0.94 + wind * 0.84 + weight * 0.36))
        expose(p, 1 - slick * 0.48)
        tint(p, slick * 0.22, 75, 54, 30)
        p.rough = mix(p.rough, 0.137, slick)
        p.metal *= 1 - 0.67 * slick
        p.h += slick * 0.012
      }
      if (w.dust || w.deposits) {
        const bank = ramp(0.25, 0.78, 0.62 * silhouette + 0.38 * (1 - stain) + fleck - shift)
        const settle = w.dust * (0.09 + 0.91 * top + 0.28 * weight) * (0.11 + bank + 0.25 * powder)
        const drift = w.deposits * wind * (0.54 + 0.53 * openness) * (0.73 + 0.38 * powder + 0.41 * bank)
        const cover = saturate(age * (settle + drift) * (1 - 0.28 * polish))
        const value = 0.95 + 0.083 * bare + 0.142 * powder
        layer(p, cover, color.r * value, color.g * value, color.b * value, 0.92 + 0.08 * powder, 0.01)
        p.h += cover * (0.031 + 0.018 * powder)
      }
      store(target, p, i, target.maps.baseColor[4 * i + 3])
    }
  }
}
