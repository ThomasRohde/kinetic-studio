import * as T from 'three'
import { DEG, TAU, Surface, clamp, color, hash, mix, radial, smooth, vec, type Ring } from './mesh'
import type { Tree, V3 } from './schema'

export type BranchInfo = {
  index: number
  start: V3
  end: V3
  elevation: number
  azimuth: number
  length: number
}
export type Detail = 0 | 1 | 2 | 3
const palette = {
  birch: [0xb6c660, 0x829642, 0xd39829, 0x9a8463],
  oak: [0x9eb04c, 0x607838, 0xae501e, 0x67422b],
  pine: [0x547b54, 0x447054, 0x4a6950, 0x64776c],
  shrub: [0x9db755, 0x5c7827, 0xb4652b, 0x807360],
  grass: [0x97b853, 0x819441, 0xa18d51, 0xada891],
  rock: [0x798351, 0x778152, 0x867e50, 0xbbbeb9],
}
// Inspect the exact same seeded scaffold without constructing leaf surfaces.
export function branchRules(o: Tree) {
  const pine = o.species === 'pine',
    shrub = o.species === 'shrub',
    oak = o.species === 'oak'
  const h = o.height * o.age
  const rnd = (i: number, c = 0) => hash(o.seed, i, c)
  const n = Math.max(1, Math.round(o.branches * (0.47 + 0.53 * o.age)))
  const bottom = pine ? 0.095 : oak ? 0.25 : shrub ? 0.04 : 0.29
  const width = h * o.crown * (pine ? 0.225 : oak ? 0.337 : shrub ? 0.63 : 0.208)
  return Array.from({ length: n }, (_, i) => {
    const edit = o.branchEdits.find((e) => e.index === i)
    const u = (i + rnd(i, 50) * 0.5) / n
    const t = mix(bottom, 0.985, u)
    const a =
      edit?.azimuth !== undefined
        ? edit.azimuth * DEG
        : (i * 2.39996323 + 0.48 * rnd(i, 51) + TAU * rnd(0, 92)) % TAU
    const shape = pine ? (1 - u) ** 0.56 : (0.45 + 0.55 * Math.sin(u * Math.PI) ** 0.82) * (1 - u) ** 0.17
    const length = width * shape * mix(0.69, 1.2, rnd(i, 52)) * (edit?.length ?? 1)
    const elevation =
      edit?.elevation ??
      (pine
        ? mix(-9, 27, u) + 17 * rnd(i, 53)
        : shrub
          ? 32 + 24 * rnd(i, 53)
          : oak
            ? 11 + 34 * rnd(i, 53)
            : 13 + 31 * rnd(i, 53))
    return { i, t, u, a, length, elevation, factor: edit?.length ?? 1 }
  })
}
export function defaultColors(o: Tree) {
  const shade =
    o.species === 'pine'
      ? 0x684d3e
      : o.species === 'birch'
        ? 0xd4cbb4
        : o.species === 'rock'
          ? 0x726963
          : 0x655440
  return {
    bark: '#' + shade.toString(16),
    foliage:
      '#' + palette[o.species][['spring', 'summer', 'autumn', 'winter'].indexOf(o.season)].toString(16),
  }
}

function tint(o: Tree) {
  return color(o.foliage ?? defaultColors(o).foliage)
}
function stone(s: Surface, o: Tree, l: Detail) {
  // Radius irregularity and split facets follow the same seeded surface
  // at all levels. Lichen gathers on the exposed upper caps.
  const sides = [8, 13, 22, 32][l],
    rings = [5, 8, 14, 20][l]
  const h = o.height * o.age * 0.73
  const shade = color(o.bark ?? defaultColors(o).bark)
  const moss = tint(o)
  const path: Ring[] = []
  for (let i = 0; i <= rings; i++) {
    const t = i / rings
    path.push({
      p: vec(h * (t - 0.5) * 0.45, 0, h * (0.35 - 0.62 * Math.cos(t * Math.PI))),
      radius: Math.sin(t * Math.PI) ** 0.69 * o.diameter * 0.5 * o.age,
      aspect: 0.78,
      tint: shade,
    })
  }
  s.sweep(path, sides, (i, j, p, c) => {
    const irregular =
      0.11 * Math.sin((3 * TAU * j) / sides) +
      0.061 * Math.cos((4 * TAU * j) / sides + i * 0.5) +
      (hash(o.seed, j, 44) - 0.5) * 0.11 +
      (hash(o.seed, i, j) - 0.5) * 0.09
    // Three intersecting planes shear off corners of the parent mass.
    // Ratios stay independent of absolute size and tessellation level.
    const span = 0.5 * o.diameter * o.age
    p.x *= 1 + irregular
    p.y *= 1 + irregular
    p.z += irregular * h * 0.34 + 0.17 * p.x - 0.077 * p.y
    const u = p.x / span,
      v = p.y / span
    const ceiling = Math.min(
      0.91 + 0.14 * u - 0.074 * v,
      1.12 - 0.43 * u + 0.178 * v,
      1.24 + 0.19 * u + 0.69 * v,
    )
    p.z = Math.min(p.z, h * (ceiling + 0.017 * irregular))
    const bevel = u - 0.56 * v - (0.84 + 0.19 * hash(o.seed, 5))
    if (bevel > 0) {
      p.x -= span * bevel * 0.74
      p.y += span * bevel * 0.41
    }
    const fleck = hash(o.seed + 524, i, j)
    const cap = smooth(0.46, 0.93, p.z / h + irregular + fleck * 0.21)
    c.lerp(moss, cap * clamp(o.density) * (0.32 + 0.26 * fleck)).multiplyScalar(
      (1.17 + 0.98 * hash(o.seed + 9, i, j)) * (0.36 + 0.75 * smooth(-0.1, 0.42, p.z / h)),
    )
    if (Math.abs(p.z / h - ceiling) < 0.01) c.multiplyScalar(1.13)
  })
}
function meadow(s: Surface, o: Tree, l: Detail) {
  const size = o.height * o.age
  const amount = Math.max(3, Math.round([4, 8, 16, 36][l] * o.density))
  const grass = tint(o)
  for (let i = 0; i < amount; i++) {
    const r = (c: number) => hash(o.seed, i, c)
    const a = TAU * r(2),
      h = size * mix(0.45, 1.3, r(3))
    const p = radial(a, size * Math.sqrt(r(4)) * 0.47, -size * 0.053)
    const bent = radial(a, size * (0.21 + 0.53 * r(5)), h)
    const tip = p.clone().add(bent)
    const side = radial(a + 1.57, size * [0.078, 0.049, 0.023, 0.016][l] * (1 + r(6)))
    const base = grass
      .clone()
      .lerp(color(0x697339), 0.42)
      .multiplyScalar(0.39 + 0.17 * r(7))
    const top = grass
      .clone()
      .lerp(color(0xdac98c), r(9) * 0.35)
      .multiplyScalar(0.8 + 0.55 * r(8))
    const flex = h * 0.039
    const a0 = s.point(p.clone().sub(side), base, 0, 0)
    const a1 = s.point(p.clone().add(side), base, 1, 0)
    const a2 = s.point(tip, top, 0.5, 1, flex)
    if (l < 2) s.faces.push(a0, a1, a2)
    else {
      const halfway = p
        .clone()
        .lerp(tip, 0.47)
        .add(radial(a, -h * 0.147, h * 0.19))
      const a3 = s.point(halfway.clone().sub(side.clone().multiplyScalar(0.62)), grass, 0, 0.62, flex * 0.39)
      const a4 = s.point(halfway.clone().add(side.clone().multiplyScalar(0.62)), grass, 1, 0.62, flex * 0.39)
      s.faces.push(a0, a1, a3, a1, a4, a3, a3, a4, a2)
      if (i % 11 === 5 && o.season !== 'winter') {
        const stalk = p.clone().add(radial(a, 0.23 * h, h * 1.41))
        const wheat = color(o.season === 'spring' ? 0xd4e1b5 : 0xdec38b)
        s.blade(p, stalk, side.clone().multiplyScalar(0.36), vec(), top, flex, undefined, 0, false)
        for (let j = 0; j < 5; j++)
          s.blade(
            stalk.clone().lerp(p, 0.025 * j),
            stalk.clone().add(radial(a + j * 2.39, h * 0.065, h * (0.13 - 0.03 * j))),
            radial(a + j * 2.39 + 1.57, h * 0.027),
            vec(),
            wheat,
            flex * 1.16,
            undefined,
            flex,
            false,
          )
      }
    }
  }
}

export function stemProfile(o: Tree) {
  const pine = o.species === 'pine',
    oak = o.species === 'oak'
  const h = o.height * o.age,
    lean = Math.tan(o.lean * DEG)
  const radius = (o.diameter / 2) * o.age ** 1.25 * (oak ? 1.72 : pine ? 1.21 : 1)
  const rnd = (i: number, c = 0) => hash(o.seed, i, c)
  // Independent of the polygon budget, so a change of detail preserves the
  // branch origins and centerlines, plus the timing of the bend.
  function center(t: number) {
    if (o.stem) {
      const u = clamp(t) * (o.stem.length - 1)
      const i = Math.min(o.stem.length - 2, Math.floor(u))
      return vec()
        .fromArray(o.stem[i])
        .lerp(vec().fromArray(o.stem[i + 1]), u - i)
    }
    const sway = (pine ? 0.009 : oak ? 0.057 : 0.022) * h
    return vec(
      lean * h * t + sway * t * Math.sin(7 * t + TAU * rnd(2, 78)),
      sway * Math.sin(9 * t + TAU * rnd(2, 79)) * t,
      t * h,
    )
  }
  function girth(t: number) {
    if (o.stem) {
      const u = clamp(t) * (o.stem.length - 1)
      const i = Math.min(o.stem.length - 2, Math.floor(u))
      return mix(o.stem[i][3], o.stem[i + 1][3], u - i)
    }
    return radius * (1 - clamp(t)) ** o.taper * (1 + 0.58 * Math.exp(-20 * t))
  }
  return { center, girth, radius }
}

// Follow the transported trunk rings, even on a leaning stem. Short strokes
// stay on one face. Longer ones split at the same seam as the paper bark
// and inherit its exact bend weight to avoid peeling away during gusts.
function paperBark(s: Surface, offset: number, path: Ring[], sides: number, count: number, seed: number) {
  const segments = path.length - 1
  const at = (i: number, j: number) => vec().fromArray(s.points, 3 * (offset + i * (sides + 1) + (j % sides)))
  for (let k = 0; k < count; k++) {
    const rnd = (id: number) => hash(seed, k, id)
    const t = 0.024 + 0.74 * rnd(27) ** 1.65
    const row = Math.floor(t * segments)
    const base = Math.floor(sides * rnd(28))
    const lower = path[row],
      upper = path[row + 1]
    const fraction = t * segments - row
    const torn = rnd(30) < 0.15 + 0.21 * (1 - smooth(0.03, 0.2, t))
    const long = rnd(29) < (torn ? 0.81 : 0.42)
    const start = 0.04 + 0.49 * rnd(31)
    const end = long ? 1.18 + rnd(32) * 0.81 : 0.67 + 0.3 * rnd(32)
    const relative = mix(lower.radius, upper.radius, fraction) / lower.p.distanceTo(upper.p)
    const width = Math.min(0.12, relative * (torn ? 0.033 + 0.082 * rnd(33) : 0.01 + 0.022 * rnd(33)))
    const tilt = width * (rnd(34) - 0.5)
    const tint = color(torn ? 0x56493d : 0x72604d, 0.38 + rnd(35))
    let previous = -1
    for (const column of long ? [start, 1, end] : [start, end]) {
      const col = Math.floor(column)
      const j = base + col
      const a = at(row, j).lerp(at(row, j + 1), column - col)
      const b = at(row + 1, j).lerp(at(row + 1, j + 1), column - col)
      const u = clamp(fraction + tilt * (column - start), width * 2, 1 - width * 2)
      const id = column === start ? 40 : column === end ? 44 : 48
      const first = s.points.length / 3
      for (const side of [-1, 1]) {
        const height = width * (0.16 + rnd(id + side) * 0.99 + (column === 1 ? 0.55 : 0))
        const v = u + side * height
        const center = lower.p.clone().lerp(upper.p, v)
        const p = a.clone().lerp(b, v).lerp(center, -0.009)
        const flex = mix(lower.flex ?? 0, upper.flex ?? 0, v)
        s.point(p, tint.clone().multiplyScalar(side < 0 ? 0.72 : 1.24), 0, 0, flex)
      }
      if (previous >= 0) s.faces.push(previous, first, previous + 1, previous + 1, first, first + 1)
      previous = first
    }
  }
}

function tree(s: Surface, o: Tree, l: Detail, branches: BranchInfo[], closeBirch: boolean) {
  const pine = o.species === 'pine',
    birch = o.species === 'birch',
    shrub = o.species === 'shrub',
    oak = o.species === 'oak'
  const detailed = closeBirch && birch && l > 1
  const h = o.height * o.age
  const bark = color(o.bark ?? defaultColors(o).bark)
  const foliage = tint(o)
  const bare = o.season === 'winter' && !pine
  const rnd = (i: number, c = 0) => hash(o.seed, i, c)
  const { center, girth, radius } = stemProfile(o)
  const flex = (t: number) => h * (pine ? 0.0011 : shrub ? 0.017 : 0.00165) * clamp(t) ** 1.85
  const path: Ring[] = []
  const segments = o.stem ? o.stem.length - 1 : [5, 9, 22, 44][l]
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const p = center(t)
    if (i === 0 && !o.stem) p.z -= h * 0.027
    const shade = bark.clone().multiplyScalar(mix(0.45, 1, smooth(0, 0.29, t)))
    path.push({ p, radius: girth(t), tint: shade, flex: flex(t) })
  }
  const radialSteps = [4, 6, 9, 14][l] + (detailed ? 4 : 0)
  const trunk = s.points.length / 3
  s.sweep(path, radialSteps, (i, j, p, c) => {
    const variation = 0.74 + 0.25 * rnd(j, 63) + 0.14 * rnd(i, j)
    c.multiplyScalar(variation)
    if (birch && rnd(i, j + 101) < 0.13) c.multiplyScalar(0.25)
    if (path[i].radius > 0) p.lerp(path[i].p, 0.08 * (rnd(j + 23, 4) - 0.5))
  })
  if (l > 1 && !o.stem && !shrub) {
    const root = bark.clone().multiplyScalar(0.42)
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8 + rnd(i, 7) * 0.4
      const length = radius * (2 + 3 * rnd(i, 8))
      s.sweep(
        [
          { p: radial(a, radius * 0.65, radius * 1.77), radius: radius * 0.43, tint: root },
          { p: radial(a, radius * 1.34, radius * 0.44), radius: radius * 0.63, tint: root },
          { p: radial(a, length, -radius * 0.55), radius: radius * 0.16, tint: root },
        ],
        5,
      )
    }
    if (detailed) paperBark(s, trunk, path, radialSteps, l === 2 ? 298 : 364, o.seed)
    else if (birch) {
      // Narrow transverse lenticels break up the pale paper bark. They are
      // curved into the same local axis as the underlying stem.
      const standard = l === 2 ? 107 : 210
      for (let j = 0; j < standard; j++) {
        const t = 0.045 + 0.73 * rnd(j, 27)
        const i = Math.floor(t * segments)
        const p = path[i].p.clone().lerp(path[i + 1].p, t * segments - i)
        const a = TAU * rnd(j, 28),
          r = girth(t) * 1.062
        const base = p.clone().add(radial(a, r))
        const arc = 0.11 + 0.51 * rnd(j, 29)
        const width = 0.016 + rnd(j, 30) * 0.12
        s.blade(
          p.clone().add(radial(a - arc, r)),
          p.clone().add(radial(a + arc, r)),
          vec(0, 0, r * width * 1.72),
          radial(a, r * (1 - Math.cos(arc))),
          color(0x453e35),
          flex(t),
          undefined,
          flex(t),
          false,
        )
        if (rnd(j, 31) < 0.15)
          s.blade(
            base,
            base.clone().add(vec(0, 0, r * 0.5)),
            radial(a + 1.57, r * 0.12),
            vec(),
            color(0x76604d),
            flex(t),
            undefined,
            flex(t),
            false,
          )
      }
    }
  }
  for (const { i, t, u, a, length, elevation } of branchRules(o)) {
    if (length === 0) continue
    const start = center(t)
    const end = start
      .clone()
      .add(radial(a, length * Math.cos(elevation * DEG), length * Math.sin(elevation * DEG)))
    branches.push({
      index: i,
      start: start.toArray(),
      end: end.toArray(),
      elevation,
      azimuth: a / DEG,
      length,
    })
    const bend = radial(
      a + 1.57,
      length * (rnd(i, 54) - 0.5) * 0.27,
      (pine ? -0.09 : birch ? 0.135 : 0.088) * length,
    )
    const mid = start.clone().lerp(end, 0.52).add(bend)
    const girth0 = Math.max(girth(t) * (0.19 + 0.23 * rnd(i, 47)), 0.014 * length)
    const tint0 = bark.clone().multiplyScalar(birch ? 0.42 : 0.77)
    const bend0 = flex(t),
      bend1 = bend0 + length * 0.004
    const ring0 = { p: start, radius: girth0, tint: tint0, flex: bend0 }
    const ring1 = { p: mid, radius: girth0 * 0.59, tint: tint0, flex: mix(bend0, bend1, 0.45) }
    const ring2 = { p: end, radius: 0, tint: tint0, flex: bend1 }
    if (l > 0 || bare || o.density === 0)
      s.sweep(l < 2 ? [ring0, ring2] : [ring0, ring1, ring2], [3, 3, 5, 7][l])
    const count = pine ? [2, 5, 9, 12][l] : [1, 3, 7, 9][l]
    for (let k = 0; k < count; k++) {
      const key = i * 157 + k * 13
      const v = count === 1 ? 0.59 : mix(0.19, 0.97, k / (count - 1))
      const base = v <= 0.52 ? start.clone().lerp(mid, v / 0.52) : mid.clone().lerp(end, (v - 0.52) / 0.48)
      const azimuth = a + (k % 2 ? 1 : -1) * mix(0.48, 1.65, rnd(key, 55))
      const twig = length * (pine ? 0.28 : 0.36) * (0.52 + 0.61 * rnd(key, 56))
      const anchor =
        count === 1
          ? base.clone()
          : base.clone().add(radial(azimuth, twig, twig * (pine ? 0.17 : shrub ? 0.22 : oak ? 0.71 : 0.36)))
      const f0 = mix(bend0, bend1, v)
      const f1 = f0 + twig * 0.006
      if (l >= 2 || (bare && l > 0))
        s.sweep(
          [
            { p: base, radius: girth0 * 0.26, tint: tint0, flex: f0 },
            { p: anchor, radius: 0, tint: tint0, flex: f1 },
          ],
          3,
        )
      if (bare || o.density === 0) continue
      const leafCount = Math.ceil(
        (pine ? [5, 9, 16, 24][l] : [4, 6, 10, 19][l]) * o.density * (detailed && o.crown > 0.5 ? 1.31 : 1),
      )
      const bladeLength =
        length * (pine ? [1.05, 0.75, 0.54, 0.39][l] : [0.89, 0.59, 0.395, 0.27][l]) * (shrub ? 0.87 : 1)
      const shade = foliage.clone().multiplyScalar((0.71 + 0.41 * u) * (0.86 + 0.51 * rnd(key, 57)))
      for (let j = 0; j < leafCount; j++) {
        const q = key * 53 + j
        const phi = TAU * rnd(q, 58)
        const rise = pine
          ? -0.43 + 1.51 * rnd(q, 59)
          : birch
            ? -0.83 + 1.11 * rnd(q, 59)
            : -0.17 + 1.04 * rnd(q, 59)
        const size = bladeLength * (0.56 + 0.61 * rnd(q, 60))
        const axis = radial(phi, size, rise * size)
        const spread = o.leafShape === 'round' ? 0.71 : o.leafShape === 'lance' ? 0.17 : 0.51
        const side = radial(
          phi + 1.57,
          spread * size * (0.6 + 0.7 * rnd(q, 61)),
          size * (rnd(q, 62) - 0.5) * 0.58,
        )
        const origin = anchor.clone().addScaledVector(axis, -0.18)
        const tip = anchor.clone().add(axis)
        const bow = l === 3 ? vec(0, 0, size * (pine ? 0.11 : birch ? 0.06 : 0.16)) : undefined
        const tone = shade.clone().multiplyScalar(0.67 + 0.71 * rnd(q, 64))
        s.spray(origin, tip, side, bow, tone, f1 + size * 0.009, f1, pine ? 3 : oak ? 2 : 1)
        // Fine tips around the main clusters read as individual leaves
        // close to camera and share their parent shoot's bending weight.
        if (l === 3)
          for (let f = 0; f < 3; f++) {
            const beta = phi + TAU * rnd(q, f + 65)
            const b = tip.clone().lerp(anchor, 0.36 * rnd(q, f + 68))
            const len = size * 0.2
            s.blade(
              b,
              b.clone().add(radial(beta, len, -len * rnd(q, f + 71))),
              radial(beta + 1.57, len * spread),
              vec(),
              tone,
              f1 + size * 0.013,
              undefined,
              f1 + size * 0.009,
              false,
            )
          }
      }
    }
  }
}

export function plantGeometry(o: Tree, l: Detail, closeBirch = false) {
  const surface = new Surface()
  const branches: BranchInfo[] = []
  if (o.species === 'rock') stone(surface, o, l)
  else if (o.species === 'grass') meadow(surface, o, l)
  else tree(surface, o, l, branches, closeBirch)
  const geometry = surface.finish('plant', o.species === 'rock')
  geometry.name = o.species + ' • ' + o.seed + ' • L' + l
  return { geometry, branches }
}
