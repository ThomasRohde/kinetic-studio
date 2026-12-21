import type { Procedural } from './schema'
import type { FinishInput } from './types'
import { hash, field, clouds, cell, fract, tau, saturate, ramp, mix, scratches, type Cell } from './fields'
import { basePigment, empty, expose, tint, layer, store, type Pixel, type Tile } from './pixel'

// Smooth crown of a yarn, with a steep drop to the space between threads.
const yarn = (a: number) => {
  const w = (fract(a) - 0.5) * 2
  return Math.sqrt(Math.max(0, 1 - w * w))
}

function weave(p: Pixel, recipe: Procedural, u: number, v: number, seed: number, z: number) {
  const fabric = recipe.kind
  const basket = fabric === 'technicalFabric'
  const rip = fabric === 'ripstop'
  const flax = fabric === 'canvas'
  const n = rip ? 40 : basket ? 24 : flax ? 32 : 24
  const wobble = flax ? 0.31 : basket ? 0.085 : 0.135
  const x = n * u + wobble * (field(u, v, seed, 11, 7) - 0.5)
  const y = n * v + wobble * (field(u, v, seed + 10, 8, 13) - 0.5)
  const a = Math.floor(x),
    b = Math.floor(y)
  // Two-over-two basket bundles, or single interlocked strands. Alternate
  // lift varies along the thread, keeping a continuous arch between cells.
  const lift = basket
    ? Math.sin((Math.PI * x) / 2) * Math.sin((Math.PI * y) / 2)
    : Math.sin(Math.PI * x) * Math.sin(Math.PI * y)
  const warp = yarn(x),
    weft = yarn(y)
  const twist = Math.sin(tau * (3 * x + 0.5 * y)) * 0.5 + Math.cos(tau * (2 * y - 0.5 * x)) * 0.5
  const wAmp = hash((a + n) % n, 1, seed + 45) - 0.5
  const fAmp = hash(1, (b + n) % n, seed + 44) - 0.5
  const w = warp * (0.82 + 0.34 * lift + wAmp * 0.12)
  const f = weft * (0.82 - 0.34 * lift + fAmp * 0.12)
  const sel = ramp(-0.25, 0.25, w - f)
  const fiber = mix(fAmp, wAmp, sel)
  const crown = Math.max(w, f)
  const cord = rip
    ? Math.max(
        ramp(0.93, 0.18, Math.abs(fract((x - 0.5) / 10 + 0.5) - 0.5) * 10),
        ramp(0.93, 0.18, Math.abs(fract((y - 0.5) / 10 + 0.5) - 0.5) * 10),
      )
    : 0
  const flecks = flax ? field(u, v, seed + 37, 40, 114) - 0.5 : 0
  const dye =
    (0.75 +
      0.27 * crown +
      0.075 * (sel - 0.5) +
      fiber * (flax ? 0.26 : 0.17) +
      z * 0.095 +
      0.041 * twist +
      flecks * 0.22) *
    (1 - cord * 0.23)
  expose(p, dye)
  if (flax) {
    p.b *= 1 - flecks * 0.23
    p.r *= 1 + fiber * 0.043
  }
  p.ao *= 0.7 + 0.3 * saturate(crown)
  p.h =
    (crown - 0.8) * (basket ? 0.245 : rip ? 0.105 : 0.185) +
    twist * 0.008 +
    z * 0.007 +
    cord * 0.079 +
    flecks * 0.014
  p.rough += (1 - crown) * 0.14 + fiber * 0.07 + twist * 0.04 - cord * 0.09
}

function grainMetal(p: Pixel, kind: Procedural['kind'], u: number, v: number, s: number, z: number) {
  const al = kind === 'brushedAluminium',
    anodized = kind === 'anodized'
  const pass = v + (field(u, v, s, 3, 7) - 0.5) * (al ? 0.0026 : 0.00092)
  const drag = field(u, pass, s + 6, 3, al ? 89 : 137) - 0.5
  const cut = field(u, pass, s + 14, 11, al ? 171 : 231) - 0.5
  const stria = field(u, pass, s + 29, 4, 43) - 0.5
  const rolling = field(u, pass, s + 31, 3, 11) - 0.5
  const nick = ramp(0.31, 0.48, drag) * ramp(-0.31, 0.23, cut)
  const scratch = 0.58 * drag + 0.34 * cut + 0.18 * stria
  const contrast = anodized ? 0.52 : al ? 0.73 : 1
  p.h = contrast * (scratch * 0.046 + z * 0.0067 - nick * 0.011)
  p.rough += contrast * (scratch * 0.39 + stria * 0.071 + rolling * 0.065 + z * 0.04)
  expose(p, 1 + contrast * (0.31 * scratch + 0.042 * rolling + 0.035 * z - 0.055 * nick))
  if (anodized) {
    const dye = field(u, v, s + 47, 5, 16) - 0.5
    p.b += dye * 8
    p.g += dye * 5
    p.rough += dye * 0.064
  }
}

function diamond(p: Pixel, u: number, v: number, s: number, z: number) {
  const x = 12 * u,
    y = 8 * v
  const cutA = Math.abs(fract(x + y) - 0.5)
  const cutB = Math.abs(fract(x - y) - 0.5)
  const d = 0.5 - Math.max(cutA, cutB)
  const peak = Math.min(0.402, d)
  const root = ramp(0.126, 0, d)
  const crown = ramp(0.32, 0.44, d)
  const stem = field(u, v, s, 18) - 0.5
  expose(p, 0.99 + 0.064 * crown - 0.17 * root + 0.067 * z + 0.043 * stem)
  p.h = (peak - 0.157) * 0.87 + 0.007 * z
  p.rough += 0.14 * root - 0.13 * crown + 0.065 * stem + 0.05 * z
  p.ao *= 1 - root * 0.27
}

function lathe(p: Pixel, u: number, v: number, s: number, z: number) {
  // Concentric feed marks fade to the surrounding stock near the edge
  // of the workpiece. This keeps both the position and slope periodic.
  const r = Math.hypot(u - 0.5, v - 0.5)
  const stock = field(u, v, s, 6, 118) - 0.5
  const milling = ramp(0.494, 0.447, r)
  const angle = tau * (r * 68 + 0.025 * field(u, v, s + 2, 9))
  const line = Math.sin(angle)
  const floor = Math.sin(tau * r * 11 + 0.07 * line)
  const groove = (0.5 + 0.5 * line) ** 3
  const chatter = field(u, v, s + 14, 48) - 0.5
  const lip = ramp(0.0037, 0, Math.abs(r - 0.445))
  p.h = mix(stock * 0.019, 0.017 * line + 0.012 * floor - 0.052 * lip, milling) + 0.003 * z
  p.rough += mix(0.2 * stock, 0.045 * line + 0.14 * groove + 0.068 * floor + 0.072 * lip, milling)
  expose(
    p,
    1 +
      mix(0.15 * stock, 0.047 * line - 0.054 * groove + 0.039 * floor - 0.14 * lip, milling) +
      0.032 * z +
      0.024 * chatter,
  )
}

function polymer(p: Pixel, kind: Procedural['kind'], u: number, v: number, s: number, z: number, site: Cell) {
  const rubber = kind === 'rubber',
    emboss = kind === 'stippledPolymer'
  if (emboss) {
    const j = field(u, v, s, 126) - 0.5
    cell(site, u + 0.0025 * j, v + 0.0025 * z, s + 5, 35)
    const gap = ramp(0.21, 0.006, site.seam)
    const rise = ramp(0.49 + 0.12 * site.variant, 0.053, site.radius) * (1 - 0.43 * gap)
    p.h = (rise - 0.43) * 0.137 + j * 0.006
    p.ao *= 1 - gap * 0.12
    p.rough += gap * 0.051 - rise * 0.13 + j * 0.055
    expose(p, 0.87 + 0.21 * rise - 0.05 * gap + 0.13 * z + 0.083 * site.variant)
  } else if (rubber) {
    const t = fract(5 * u + 3 * v) - 0.5
    const d = Math.abs(t)
    const groove = ramp(0.083, 0.027, d)
    const ridge = ramp(0.033, 0.002, Math.abs(d - 0.082))
    const pore = ramp(0.69, 0.93, field(u, v, s + 17, 111))
    const bloom = field(u, v, s + 11, 8) - 0.5
    p.h = 0.014 + ridge * 0.016 - groove * 0.121 - pore * 0.012 + z * 0.009
    p.ao *= 1 - 0.15 * groove
    p.rough += 0.13 * z + 0.13 * bloom + 0.098 * pore - 0.135 * ridge
    expose(p, 1 + 0.083 * bloom + 0.155 * z - 0.16 * groove + 0.08 * ridge - 0.081 * pore)
  } else {
    const warp = field(u, v, s + 24, 3) - 0.5
    const flow = field(u, v + 0.08 * warp, s, 7, 36) - 0.5
    const matte = field(u, v, s + 46, 62) - 0.5
    const dot = ramp(0.71, 0.91, field(u, v, s + 7, 85))
    p.h = 0.006 * flow + 0.019 * matte + 0.009 * z - 0.015 * dot
    p.rough += 0.056 * flow + 0.074 * matte + 0.116 * z + 0.027 * warp
    expose(p, 1 + 0.057 * flow + 0.065 * z + 0.054 * matte - 0.062 * dot)
  }
}

function paint(p: Pixel, recipe: Procedural, u: number, v: number, s: number, z: number, cut: number) {
  const powder = recipe.kind === 'powderCoat'
  const orange = field(u, v, s, 54) - 0.5
  const spray = field(u, v, s + 5, 9, 13) - 0.5
  const speck = field(u, v, s + 27, 96) - 0.5
  p.h = (orange * 0.025 + z * 0.007 + speck * 0.018) * (powder ? 2.45 : 1) + spray * 0.009
  p.rough += (powder ? 0.125 : 0.056) * orange + 0.046 * spray + speck * 0.108 + 0.05 * z
  expose(p, 1 + 0.067 * spray + (powder ? 0.094 : 0.057) * speck + 0.025 * z)
  if (recipe.kind === 'camouflage') {
    // Separate stencils. Warp both axes before thresholding each field.
    const a = u + 0.24 * (field(u, v, s + 29, 6) - 0.5) + 0.058 * (field(u, v, s + 13, 19) - 0.5)
    const b = v + 0.15 * (field(u, v, s + 27, 5) - 0.5) + 0.06 * (field(u, v, s + 24, 14) - 0.5)
    const d = clouds(a, b, s + 3, 4),
      m = clouds(a, b, s + 35, 6)
    const earth = ramp(0.488, 0.515, d)
    const dark = ramp(0.555, 0.57, m)
    const sand = ramp(0.607, 0.624, 1 - d + 0.21 * (m - 0.5))
    tint(p, earth, p.r * 0.58 + 8, p.g * 0.59 + 8, p.b * 0.61 + 5)
    tint(p, sand, p.r * 0.92 + 81, p.g * 0.9 + 58, p.b * 0.88 + 50)
    tint(p, dark, p.r * 0.27 + 18, p.g * 0.26 + 17, p.b * 0.31 + 17)
    p.rough += 0.058 * earth - 0.061 * dark + 0.09 * sand
    p.h += 0.005 * (earth + sand + dark)
  }
  if (recipe.kind === 'scratchedPaint') {
    const cloud = clouds(u, v, s + 19, 7)
    const flake = ramp(0.726, 0.785, cloud + 0.092 * z + 0.082 * speck)
    const bare = saturate(cut * 1.12 + flake)
    const rim = ramp(0.666, 0.721, cloud + 0.04 * z) * 0.41
    const metal = 142 + 58 * speck + 31 * z
    layer(p, rim, 81, 60, 54, 0.74, 0.07)
    layer(p, bare, metal, metal + 7, metal + 12, 0.43 + 0.15 * speck, 0.9)
    p.h -= 0.082 * bare
  }
}

function plate(p: Pixel, u: number, v: number, s: number, z: number) {
  // Raised lozenges are sheared from a single rolled sheet. The narrow edges
  // slope back into the sheet, while contact polishes the raised centres.
  const a = u * 6,
    b = v * 6
  const x = fract(a) - 0.5,
    y = fract(b) - 0.5
  const dir = (Math.floor(a) + Math.floor(b)) & 1 ? 1 : -1
  const across = Math.abs(x + y * dir),
    along = Math.abs(x - y * dir)
  const width = 1 - (along / 0.679) ** 2.1
  const d = width * 0.158 - across
  const lip = ramp(-0.044, 0.036, d)
  const tread = ramp(-0.009, 0.12, d)
  const shadow = ramp(0.059, 0.004, Math.abs(d + 0.023))
  const roll = field(u, v, s, 12, 72) - 0.5
  const wear = field(u, v, s + 5, 24) - 0.5
  p.h = 0.19 * lip + 0.063 * tread + 0.017 * wear + 0.009 * z
  p.ao *= 1 - 0.15 * shadow
  expose(p, 0.96 + 0.135 * tread - 0.078 * shadow + 0.137 * roll + 0.132 * wear + 0.103 * z)
  p.rough += 0.14 * roll + 0.102 * wear - 0.22 * tread
}

function concrete(p: Pixel, u: number, v: number, s: number, z: number, site: Cell) {
  const slab = clouds(u, v, s + 2, 4) - 0.5
  const cream = field(u, v, s + 22, 21) - 0.5
  const grit = field(u, v, s + 7, 88) - 0.5
  const wood = field(u, v, s, 4, 125) - 0.5
  cell(site, u + grit * 0.014, v + z * 0.003, s + 3, 25)
  const voids = ramp(0.58, 0.93, site.variant)
  const pin = voids * ramp(0.168, 0.055, site.radius + 0.049 * grit)
  const rim = voids * ramp(0.082, 0, Math.abs(site.radius - 0.179))
  cell(site, u + 0.002 * wood, v + 0.002 * grit, s + 31, 62)
  const stone = (site.variant - 0.5) * ramp(0.44, 0.19, site.radius)
  const chip = stone * mix(0.24, 1, ramp(-0.15, 0.12, cream))
  const flesh = slab * 0.53 + cream * 0.115 + grit * 0.127 + wood * 0.049 + z * 0.087 + chip * 0.49
  expose(p, 1 + flesh - 0.48 * pin + 0.13 * rim)
  p.r += 7 * cream + 11 * chip
  p.b -= 9 * slab + 7 * chip
  p.rough += chip * 0.15 + cream * 0.11 + 0.08 * z
  p.h = 0.15 * slab + 0.028 * cream + 0.038 * chip + 0.017 * grit + 0.007 * z - 0.135 * pin + 0.031 * rim
  p.ao *= 1 - 0.38 * pin
}

function silt(p: Pixel, u: number, v: number, s: number, z: number, site: Cell) {
  const cloud = clouds(u, v, s + 20, 5) - 0.5
  const w = v + 0.081 * field(u, v, s + 3, 5) + 0.013 * field(u, v, s + 9, 13)
  const ridge = Math.cos(tau * (17 * w + 4 * u))
  const ripple = Math.max(0, ridge) ** 3
  const wind = field(u, w, s + 10, 7, 34) - 0.5
  cell(site, u, v, s + 15, 55)
  const pea = ramp(0.21, 0.006, site.radius) * ramp(0.52, 0.96, site.variant)
  expose(p, 1 + 0.42 * cloud + 0.15 * wind + 0.093 * z - 0.21 * pea + 0.052 * ripple)
  p.r += 0.064 * cloud * p.r
  p.b -= 0.144 * cloud * p.b
  p.rough += 0.076 * z + 0.057 * wind - 0.21 * pea
  p.h = 0.22 * cloud + 0.065 * wind + 0.044 * ripple + 0.013 * z + 0.09 * pea
}

function rust(p: Pixel, u: number, v: number, s: number, z: number, site: Cell) {
  const patch = clouds(u, v, s + 9, 4)
  const rough = field(u, v, s + 12, 49) - 0.5
  const red = patch + 0.14 * rough + 0.083 * z
  const flake = ramp(0.55, 0.65, red)
  const bare = ramp(0.42, 0.34, red)
  cell(site, u + 0.011 * rough, v + 0.003 * z, s + 5, 21)
  const cracked = ramp(0.097, 0.024, site.seam) * flake
  expose(p, 0.66 + 0.53 * patch + 0.35 * rough + 0.28 * z - 0.26 * cracked)
  const color = 0.9 + 0.26 * z + 0.28 * rough
  layer(p, flake, 191 * color, 98 * color, 44 * color, 0.93, 0.01)
  const steel = 98 + z * 28 + rough * 64
  layer(p, bare, steel, steel + 7, steel + 11, 0.49 + 0.16 * rough, 0.89)
  p.h = 0.21 * (patch - 0.5) + 0.055 * flake - 0.061 * bare - 0.072 * cracked + 0.024 * z + 0.055 * rough
  p.ao *= 1 - 0.16 * cracked
}

export function substrate(target: Tile, recipe: Procedural, input: FinishInput) {
  const { size } = target
  const { seed = 1, kind, detail = 1 } = recipe
  const src = basePigment(recipe, input)
  const p = empty()
  const site: Cell = { radius: 0, seam: 0, variant: 0 }
  const marks = kind === 'scratchedPaint' ? scratches(size, seed + 7) : undefined
  return (y: number) => {
    const v = (y + 0.5) / size
    for (let x = 0; x < size; x++) {
      const i = y * size + x,
        u = (x + 0.5) / size
      src(p, i * 4)
      const { r, g, b, rough, metal, ao } = p
      if (kind !== 'plain' && detail) {
        const z = field(u, v, seed + 90, 173) - 0.5
        switch (kind) {
          case 'brushedSteel':
          case 'brushedAluminium':
          case 'anodized':
            grainMetal(p, kind, u, v, seed, z)
            break
          case 'knurled':
            diamond(p, u, v, seed, z)
            break
          case 'machined':
            lathe(p, u, v, seed, z)
            break
          case 'paintedSteel':
          case 'powderCoat':
          case 'camouflage':
          case 'scratchedPaint':
            paint(p, recipe, u, v, seed, z, marks ? marks[i] / 255 : 0)
            break
          case 'rubber':
          case 'stippledPolymer':
          case 'moldedPolymer':
            polymer(p, kind, u, v, seed, z, site)
            break
          case 'woven':
          case 'ripstop':
          case 'canvas':
          case 'technicalFabric':
            weave(p, recipe, u, v, seed, z)
            break
          case 'floor':
            plate(p, u, v, seed, z)
            break
          case 'concrete':
            concrete(p, u, v, seed, z, site)
            break
          case 'dust':
            silt(p, u, v, seed, z, site)
            break
          case 'oxidation':
            rust(p, u, v, seed, z, site)
            break
        }
        if (detail !== 1) {
          p.r = mix(r, p.r, detail)
          p.g = mix(g, p.g, detail)
          p.b = mix(b, p.b, detail)
          p.rough = mix(rough, p.rough, detail)
          p.metal = mix(metal, p.metal, detail)
          p.ao = mix(ao, p.ao, detail)
          p.h *= detail
        }
      }
      store(target, p, i, input.maps?.baseColor?.[i * 4 + 3] ?? 255)
    }
  }
}
