import { complexion, skinPeriod } from './complexion'
import { clamp, directions, rot, sideName, smooth, vec, type Measures, type Side } from './math'
import type { Rig } from './rig'
import type { Person, Point } from './schema'
import { shade, Surface, tint, type Row } from './surface'

// Meridians through chin, jaw, cheek, brow, temples and occiput. Fit
// width, front and back independently. A change in the depth of the skull
// must not leave a horizontal kink across both cheeks.
const profile: [number, number, number, number][] = [
  [-1, 0, 48, 48],
  [0.5, 13, 63, 31],
  [4, 24, 70, 16],
  [9, 33, 75, 3],
  [15, 41, 78.6, -13],
  [22, 48, 80.1, -34],
  [31, 54.1, 80.7, -48],
  [42, 58.8, 81.6, -60],
  [56, 62, 81.9, -74],
  [72, 65.6, 81.6, -86],
  [89, 71.2, 80.9, -98],
  [104, 73.2, 80.4, -105],
  [119, 73.5, 80.3, -110],
  [138, 76, 80.9, -115],
  [161, 77, 79.7, -120],
  [182, 73.3, 72.7, -118],
  [195, 68, 64, -114],
  [208, 59, 53, -103],
  [219, 43, 35, -83],
  [225, 31, 20, -66],
  [229, 17, 4, -48],
  [230, 0, -22, -22],
]
const rings = [
  -1, 0.5, 2, 4, 6, 9, 12, 15, 19, 23, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 62, 63, 64, 65, 66, 67,
  68, 69, 70, 71, 72.5, 74, 76, 78, 80, 82, 85, 88, 91, 94, 97, 100, 103, 106, 109, 112, 115, 118, 121, 124,
  127, 131, 135, 140, 146, 153, 161, 171, 182, 189, 195, 201, 208, 214, 219, 223, 225, 228, 229, 230,
]
function slope(j: number, axis: number) {
  const gradient = (i: number) =>
    (profile[i + 1][axis] - profile[i][axis]) / (profile[i + 1][0] - profile[i][0])
  if (!j) return gradient(0)
  if (j === profile.length - 1) return gradient(j - 1)
  const a = gradient(j - 1),
    b = gradient(j)
  return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
}
const derivatives = profile.map((row, j) => row.map((_, axis) => slope(j, axis)))
function section(z: number) {
  const j = Math.max(
    1,
    profile.findIndex((row) => row[0] >= Math.min(z, 230)),
  )
  const a = profile[j - 1],
    b = profile[j],
    span = b[0] - a[0]
  const u = clamp((z - a[0]) / span, 0, 1),
    v = 1 - u
  const at = (axis: number) =>
    v * v * ((1 + 2 * u) * a[axis] + u * span * derivatives[j - 1][axis]) +
    u * u * ((1 + 2 * v) * b[axis] - v * span * derivatives[j][axis])
  const front = at(2),
    back = at(3)
  return { rx: at(1), ry: (front - back) * 0.5, mid: (front + back) * 0.5 }
}
const bell = (v: number, mid: number, width: number) => Math.exp(-(((v - mid) / width) ** 2))

/** One shared facial surface for the features, orbital folds, lips and
 * hairline. The shoulders and skull remain independently proportioned. */
function sculpt(p: Person) {
  const lean = Math.sin(p.seed * 1.221)
  const asymmetry = Math.cos(p.seed * 0.648)
  const width = (z: number) =>
    1 + (p.jaw - 1) * (1 - smooth(z, 27, 84)) + (p.cheeks - 1) * bell(z, 82, 18) * 0.4
  const cross = (z: number) => {
    const { rx, ry, mid } = section(z)
    return { rx: rx * width(z), ry, mid }
  }
  const rows: Row[] = rings.map((z) => {
    const { rx, ry, mid } = cross(z)
    return [z, rx, ry, 0, mid]
  })
  const nostril = (x: number, z: number) => {
    const dx = Math.abs(x - lean * 1.14) - 9.4 * p.nose
    return bell(dx, 0, 3.8) * bell(z, 67.1 + dx * 0.21, 1.62)
  }
  const relief = (x: number, z: number) => {
    const u = Math.abs(x)
    const eye = bell(z, 109, 11.6) * bell(u, 32, 18)
    const orbital = bell(z, 125 + lean * x * 0.029, 9.8) * bell(u, 30, 23)
    const cheek = bell(z, 88 + asymmetry * x * 0.031, 24) * bell(u, 37, 22)
    const groove = bell(z, 97, 6.9) * bell(u, 26, 13)
    const nose = x - lean * 1.35 * bell(z, 77, 27)
    const ridge = bell(z, 95, 23) * bell(nose, 0, 10.1)
    const tip = bell(z, 76.8, 8.6) * bell(nose, 0, 10.1)
    const alar = bell(z, 71.8, 6.1) * bell(Math.abs(nose), 12.6 * p.nose, 5.5)
    const column = bell(z, 68, 5.6) * bell(nose, 0, 4.7)
    const philtrum = bell(z, 56, 8) * (bell(u, 4, 2.4) - 0.62 * bell(x, 0, 2.8))
    const corner = bell(z, 43 + asymmetry * x * 0.04, 6) * bell(u, 25, 5.3)
    const chin = bell(z, 15, 10) * bell(x, 0, 22)
    const hollow = bell(z, 56, 17) * bell(u, 43, 13)
    const fold = bell(z, 58, 15) * bell(u, 21 - (z - 58) * 0.42, 4.5)
    return (
      -5.3 * eye +
      3.9 * orbital +
      4.7 * p.cheeks * cheek -
      0.52 * groove +
      (12.7 * ridge + 15.1 * tip + 7.9 * alar + 4.1 * column) * p.nose -
      2.14 * nostril(x, z) +
      0.95 * philtrum -
      1.6 * corner +
      3.2 * chin -
      0.79 * hollow -
      0.77 * fold +
      3.2 * bell(z, 41, 15) * bell(x, 0, 31) -
      1.3 * bell(z, 29, 5) * bell(x, 0, 17)
    )
  }
  const jawOffset = (z: number) => asymmetry * (1 - smooth(z, 0, 55)) * 1.1
  const surface = (a: number, z: number, rx: number, ry: number, mid: number) => {
    const x = rx * Math.cos(a),
      s = Math.sin(a)
    const y = mid + ry * s + (s > 0.04 ? smooth(s, 0.04, 0.42) * relief(x, z) : 0)
    return vec(x + jawOffset(z), y, z)
  }
  // Sample the continuous meridians on both sides of the actual vertex.
  // This avoids bias from the locally denser nostril and eyelid rings.
  const normal = (a: number, z: number, aspect: number) => {
    if (z <= -1) return vec(0, 0, -1)
    if (z >= 230) return vec(0, 0, 1)
    const at = (t: number, h: number) => {
      const { rx, ry, mid } = cross(h)
      const point = surface(t, h, rx, ry, mid)
      point.x *= aspect
      return point
    }
    const da = at(a + 0.009, z).sub(at(a - 0.009, z))
    const dz = at(a, z + 1.12).sub(at(a, z - 1.12))
    return da.cross(dz).normalize()
  }
  const cheekVolume = (x: number, z: number) => bell(z, 87 + x * 0.027, 18) * bell(Math.abs(x), 40, 16)
  const colour = (x: number, z: number, facing: number) => {
    const u = Math.abs(x)
    const warmth =
      facing * (0.27 * cheekVolume(x, z) + 0.14 * bell(z, 75, 11) * bell(x, 0, 15) + 0.055 * bell(z, 129, 24))
    const recess = facing * nostril(x, z)
    const socket = facing * (bell(z, 113, 12) * bell(u, 33, 22) + 0.38 * bell(z, 96, 7) * bell(u, 29, 15))
    const shade =
      1 -
      0.12 * socket -
      0.065 * (1 - smooth(z, 18, 55)) -
      0.09 * facing * bell(z, 66, 4) * bell(u, 10, 9) -
      0.56 * recess
    const base = tint(p.skin, '#b95142', warmth)
    return tint(tint(base, '#844938', socket * 0.09), '#532928', recess * 0.72).multiplyScalar(shade)
  }
  const front = (x: number, z: number) => {
    const { rx, ry, mid } = cross(z)
    return mid + ry * Math.sqrt(Math.max(0, 1 - (x / Math.max(0.001, rx)) ** 2)) + relief(x, z)
  }
  return { rows, lean, asymmetry, front, cross, surface, normal, cheekVolume, colour }
}
type Sculpt = ReturnType<typeof sculpt>

function faceLayers(rig: Rig) {
  return {
    skin: new Surface(rig.index, skinPeriod),
    eyes: new Surface(rig.index),
    hair: new Surface(rig.index),
    helmet: new Surface(rig.index),
    trim: new Surface(rig.index),
  }
}
type Layers = ReturnType<typeof faceLayers>

function eyelid(layers: Layers, p: Person, m: Measures, side: Side, s: Sculpt) {
  const scale = m.skull
  const n = sideName(side) + 'Eye'
  const center = 32 * side
  const point = (x: number, z: number, y: number) =>
    vec(x * m.face, y, z)
      .multiplyScalar(scale)
      .add(vec(0, 0, m.chin))
  const upper = 4.64 + side * s.lean * 0.31
  const lower = 4.04 - side * s.lean * 0.22
  const at = (u: number, v: number) => {
    const x = center + u * 14.75
    const base = 108.34 + side * (u * 0.81 + s.asymmetry * 0.51)
    const w = Math.max(0, 1 - u * u) ** 0.73
    const z = base + (-lower + v * (upper + lower)) * w
    const shut = base - 1.6 * w
    const relief = 0.45 + 3.1 * w
    const y = s.front(x, z) + relief + 0.46 * w * Math.sin(v * Math.PI)
    return {
      x,
      z,
      base,
      w,
      relief,
      point: point(x, z, y),
      morph: {
        blink: vec(0, s.front(x, shut) + relief - y, shut - z).multiplyScalar(scale),
        smile: vec(0, 0.35 * w, 0.7 * w).multiplyScalar(scale),
      },
    }
  }

  // A single continuous eye patch. The iris, limbus, pupil and catchlight
  // are colours on that patch. Only the inner patch follows the eyeball.
  // Its entire edge is welded to the matching lid morph at every blink.
  const columns = 50
  layers.eyes.sheet(
    columns,
    20,
    (u, v) => {
      const sample = at(2 * u - 1, v)
      const x = sample.x - center
      const z = sample.z - sample.base - 0.45
      const angle = Math.atan2(z, x)
      const radius = Math.hypot(x, z)
      const fibre =
        0.93 + 0.18 * Math.cos(angle * 23 + radius * 0.8) + 0.12 * Math.sin(angle * 41 - radius * 1.7)
      const light =
        bell(x, -1.86, 0.79) * bell(z, 1.91, 0.77) + 0.26 * bell(x, 2.4, 0.51) * bell(z, -1.69, 0.67)
      const white = tint('#d8cebf', p.skin, 0.35 * Math.abs(2 * u - 1) ** 3)
      const paint = shade(tint(p.eyes, '#654731', 0.14), fibre * (1.21 - 0.072 * z))
      const limbus = tint(paint, '#211d1e', smooth(radius, 4.6, 5.75))
      const pupil = tint('#131419', limbus, smooth(radius, 2.42, 2.97))
      const shell = tint(pupil, white, smooth(radius, 5.5, 6.18))
      const weight = (1 - smooth(Math.abs(x), 3.7, 13.4)) * Math.sin(v * Math.PI) ** 0.8
      return {
        point: sample.point,
        morph: sample.morph,
        skin: ['Head', n, weight],
        color: tint(shell, '#fffada', Math.min(1, light * 1.24)),
        strength: 0.68 + 0.23 * Math.sin(Math.PI * v) - 0.23 * smooth(v, 0.66, 1),
      }
    },
    false,
    true,
  )

  for (const direction of directions) {
    const top = direction === 1
    layers.skin.sheet(
      columns,
      11,
      (u, v) => {
        const sample = at(2 * u - 1, top ? 1 : 0)
        const width = sample.w ** 0.68
        const x = sample.x + v * (2 * u - 1) * 3 * width
        const end = sample.base + direction * (top ? 13 : 12.6) * width
        const z = sample.z + (end - sample.z) * v
        const fold = top ? bell(v, 0.53, 0.17) : bell(v, 0.36, 0.25)
        const relief =
          sample.relief * (1 - v) ** 1.68 +
          width * (0.55 * Math.sin(Math.PI * v) - (top ? 0.31 : 0.17) * fold) * smooth(v, 0, 0.24) -
          0.35 * smooth(v, 0.68, 1)
        const pigment = s.colour(x, z, 1)
        const rim = tint(pigment, '#a04d40', (top ? 0.13 : 0.12) * (1 - v))
        const lash = 0.72 * (1 - smooth(v, 0.001, 0.12)) * smooth(width, 0, 0.5)
        const color = top ? tint(rim, p.hair, lash) : rim
        const strength = top ? 0.94 + 0.06 * v - 0.082 * fold : 0.976 + 0.024 * v - 0.024 * fold
        const cheek = s.cheekVolume(x, z)
        const smile = vec(0, cheek * 1.5, cheek * (2.5 + x * 0.009)).multiplyScalar(scale)
        // Blend the lid margin into the exact normal of the underlying
        // orbital surface. Both keep the same tangent at the outer edge.
        const normal = s.normal(Math.acos(clamp(x / s.cross(z).rx, -1, 1)), z, m.face)
        const slope = (top ? 0.76 : 0.49) * (1 - smooth(v, 0.07, 0.69))
        normal.z += normal.y * direction * (slope - (top ? 0.34 : 0.1) * fold) * width
        return {
          point: point(x, z, s.front(x, z) + relief),
          normal,
          skin: 'Head',
          color,
          strength,
          morph: {
            blink: sample.morph.blink.multiplyScalar(1 - v),
            smile: sample.morph.smile.lerp(smile, smooth(v, 0, 0.74)),
          },
        }
      },
      false,
      top,
    )
  }
  // Taper the brow and break its silhouette into fine directional tufts.
  layers.hair.sheet(
    60,
    7,
    (u, v) => {
      const phase = side * 0.82 + s.asymmetry
      const tuft = 0.24 * Math.sin(91 * u + phase - 1.2 * v) + 0.18 * Math.cos(53 * u + phase + 1.7 * v)
      const x = (10.5 + 43.5 * u + 0.73 * v) * side
      const thickness = (1 - 0.59 * u) * smooth(u, -0.02, 0.087) * (1 - smooth(u, 0.81, 1.02))
      const z =
        122.5 +
        3.5 * Math.sin(3.2 * u) +
        (v - 0.5) * 5.85 * thickness -
        2.8 * u +
        side * s.lean * 1.45 +
        side * s.asymmetry * 1.4 * u +
        tuft * thickness
      const density =
        (0.87 + 0.079 * Math.cos(131 * u - 3.6 * v + phase) + 0.04 * Math.cos(73 * u - 3.1 * v)) *
        smooth(u, -0.04, 0.078) *
        (1 - smooth(u, 0.83, 1.08)) *
        (0.39 + 0.61 * Math.sin(v * Math.PI) ** 0.45)
      return {
        point: point(x, z, s.front(x, z) + 0.62 + 0.39 * Math.sin(Math.PI * v) * thickness),
        skin: 'Head',
        color: tint(shade(p.skin, 0.84), shade(p.hair, 0.78), density),
        morph: { smile: vec(0, 0, scale * (1.05 + side * 0.35)) },
      }
    },
    false,
    side === 1,
  )
}

function head(layers: Layers, p: Person, m: Measures) {
  const { skin, hair } = layers
  const k = m.skull
  const s = sculpt(p)
  const { front } = s
  const skull = (x: number, y: number, z: number): Point => [x * k * m.face, y * k, m.chin + z * k]
  skin.loft(s.rows, 112, p.skin, 'Head', (v, longitude, j) => {
    // Increase longitudinal sampling around the nose and philtrum.
    const a = longitude + 0.68 * Math.cos(longitude)
    const [z, w, d, , mid] = s.rows[j]
    const facing = smooth(Math.sin(a), 0.04, 0.42)
    const x = w * Math.cos(a)
    const point = s.surface(a, z, w, d, mid!)
    const cheek = facing * s.cheekVolume(x, z)
    const chin = 1 - smooth(z, 18, 45)
    v.point.set(...skull(point.x, point.y, z))
    v.normal = s.normal(a, z, m.face)
    if (p.helmet && z >= 166) v.coveredBy = 'helmet'
    v.color = s.colour(x, z, facing)
    if (cheek > 0 || chin > 0)
      v.morph = {
        smile: vec(0, cheek * 1.5, cheek * (2.5 + x * 0.009)).multiplyScalar(k),
        speech: vec(0, -chin * 2.3, -chin * 6.8).multiplyScalar(k),
      }
  })
  for (const side of directions) {
    eyelid(layers, p, m, side, s)
    // The shallow concha sits inside a rolled helix. The lobe joins the
    // jaw, while the top of the ear tilts back toward the hairline.
    skin.sheet(
      36,
      12,
      (u, v) => {
        const a = u * Math.PI * 2
        const lobe = bell(Math.sin(a), -1, 0.38)
        const helix = bell(v, 0.79, 0.146)
        const inner = bell(v, 0.43, 0.12)
        const radius = v * (0.98 - 0.12 * lobe)
        const z = 91 + 32 * radius * Math.sin(a)
        const y = -5 + 17 * radius * Math.cos(a) - 0.2 * (z - 91)
        const { rx, ry, mid } = s.cross(z)
        const edge = rx * Math.sqrt(Math.max(0, 1 - ((y - mid) / ry) ** 2))
        const arc = Math.sqrt(1 - v * v)
        const x = side * (edge - 1.6 + arc * (7 + 13 * helix + 5 * inner + 3 * lobe))
        return {
          point: vec(...skull(x, y, z)),
          color: tint(p.skin, '#ab503c', 0.19),
          skin: 'Head',
          strength: 0.71 + 0.24 * helix + 0.13 * inner + 0.16 * lobe,
        }
      },
      true,
      side === 1,
    )
    skin.oval(skull(side * 73, 6, 88), [5 * k, 5 * k, 8 * k], shade(p.skin, 0.91), 'Head', 10, 7)
  }
  // Three adjoining sheets share the same mouth corners and the two
  // edges of the aperture through speech and smile. The dim arc of the
  // incisors becomes visible only as the aperture opens.
  const lip = tint(p.skin, '#923933', 0.39)
  for (let i = 0; i < 3; i++) {
    skin.sheet(
      54,
      10,
      (a, b) => {
        const u = 2 * a - 1,
          x = 25.2 * u
        const w = 1 - u * u
        const upper = 4.5 + 1.86 * bell(Math.abs(u), 0.298, 0.229) - 0.83 * bell(u, 0, 0.146)
        const curve =
          41.9 + 1.32 * u * u + u * s.asymmetry * 1.35 + 0.32 * Math.sin(5.4 * u) + 0.41 * bell(u, 0, 0.23)
        const arc = Math.min(1, b / 0.62) * 0.98 + b * 0.02
        const z = curve + w * (i === 0 ? -6.34 * (1 - b) : i === 1 ? 0.68 * arc : upper * b + 0.68)
        const inner = i === 1 ? 1 : i === 0 ? b : 1 - b
        const depth =
          i === 1 ? 1.92 - 0.21 * Math.sin(b * Math.PI) : 1.92 * inner + 1.49 * Math.sin(b * Math.PI)
        const y = front(x, z) + 0.45 + w * depth
        const smile = 6.1 * u * u * (1 + u * s.lean * 0.18)
        const enamel =
          0.58 * smooth(b, 0.53, 0.71) * (1 - smooth(b, 0.89, 1)) * (1 - smooth(Math.abs(u), 0.41, 0.78))
        const teeth = tint('#492328', shade('#d3bda1', 0.92 + 0.08 * Math.cos(0.77 * x)), enamel)
        const margin = smooth(inner, -0.06, 0.31) * smooth(w, 0, 0.36)
        const dyed = tint(p.skin, shade(lip, i === 0 ? 1 : 0.8), margin)
        return {
          point: vec(...skull(x, y, z)),
          skin: 'Head',
          color: i === 1 ? teeth : tint(dyed, '#552824', smooth(inner, 0.84, 1) * 0.49),
          normal: i === 1 ? vec(x * 0.017, 1, -0.07) : undefined,
          strength: 1 - 0.14 * bell(Math.abs(u), 0.96, 0.21),
          morph: {
            smile: vec(1.7 * u, 0.7 * u * u, smile).multiplyScalar(k),
            speech: vec(-1.6 * u, -0.2, w * (i === 0 ? -8.8 : i === 1 ? -8.8 + 9.8 * b : 1)).multiplyScalar(
              k,
            ),
          },
        }
      },
      false,
      true,
    )
  }
  const base = m.shoulder + 31 * m.scale
  skin.loft(
    [
      [base - 57, 75 * k, 72 * k, 0, -6 * k],
      [base, 61 * k, 60 * k, 0, -7 * k],
      [m.chin, 52 * k, 53 * k, 0, -13 * k],
      [m.chin + 35 * k, 54 * k, 54 * k, 0, -19 * k],
      [m.chin + 59 * k, 56 * k, 52 * k, 0, -20 * k],
    ],
    26,
    p.skin,
    'Neck',
    (v, a, j) => {
      if (!j) v.skin = 'Chest'
      else if (j > 1) v.skin = ['Neck', 'Head', Math.min(1, (j - 1) / 2)]
      const cord = bell(Math.abs(Math.cos(a)), 0.32 + j * 0.178, 0.16) * smooth(Math.sin(a), 0, 0.6)
      v.point.y += k * cord * 3.5
      v.strength = 0.94 + 0.052 * cord - 0.19 * smooth(Math.sin(a), -0.2, 1) * smooth(j, 0.5, 3)
    },
  )
  if (p.hairstyle !== 'shaved') {
    // Start each strand directly on its hairline. A continuous contour
    // avoids stair-stepping around the temples on a bare head.
    hair.sheet(
      78,
      20,
      (u, v) => {
        const a = u * Math.PI * 2
        const facing = Math.sin(a)
        const edge =
          57 +
          37 * smooth(facing, -0.8, -0.25) +
          19 * smooth(facing, -0.03, 0.14) +
          51 * smooth(facing, 0.13, 0.61) +
          2 * Math.sin(13 * a) +
          s.lean * 4 * Math.cos(a)
        const h = edge + (230 - edge) * Math.sin((v * Math.PI) / 2)
        const { rx, ry, mid } = s.cross(h)
        const wave = Math.cos(21 * a - 0.06 * h)
        const cover = smooth(v, 0, 0.1)
        const scale = 0.976 + cover * (0.098 + 0.012 * wave)
        const x = rx * Math.cos(a) * scale
        const y = (mid + ry * Math.sin(a) + 13) * scale - 13
        const z = h + cover * (4 + smooth(h, 152, 225) * (7 + s.lean * 2 * Math.cos(a) * (1 - v)))
        return {
          point: vec(...skull(x, y, z)),
          skin: 'Head',
          color: p.hair,
          strength: 0.84 + 0.16 * wave,
          coveredBy: p.helmet && z >= 166 ? 'helmet' : undefined,
        }
      },
      true,
    )
    if (p.hairstyle === 'bun') {
      hair.oval(skull(0, -125, 109), [50 * k, 45 * k, 43 * k], p.hair, 'Head', 21, 15, (v, a, t) => {
        v.strength = 0.88 + 0.16 * Math.cos(14 * a + 9 * t)
      })
    }
    if (p.hairstyle === 'ponytail') {
      hair.oval(skull(0, -111, 108), [32 * k, 33 * k, 25 * k], p.hair, 'Head', 26, 14, (v, a, t) => {
        v.strength = 0.94 + 0.15 * Math.cos(11 * a + 4 * t)
      })
      layers.trim.torus(skull(0, -130, 92), 16 * k, 4 * k, '#394345', 'Head', undefined, 24, 7)
    }
  }
}

function helmet(layers: Layers, p: Person, m: Measures) {
  if (!p.helmet) return
  const { helmet: h, trim } = layers
  const k = m.skull,
    w = m.face * k
  const rows: Row[] = [
    [147, 88, 107, 0, -17],
    [147, 99, 121, 0, -12],
    [151, 101, 123, 0, -11],
    [156, 101, 122, 0, -11],
    [158, 94, 117, 0, -13],
    [165, 92, 116, 0, -15],
    [182, 91, 115, 0, -17],
    [193, 89, 113, 0, -18],
    [205, 85, 110, 0, -19],
    [216, 79.8, 103, 0, -20],
    [226, 72, 94, 0, -21],
    [234, 63.9, 84, 0, -21.5],
    [242, 53, 72, 0, -22],
    [248, 42.5, 59, 0, -22],
    [252, 32, 44, 0, -22],
    [255, 16, 24, 0, -22],
    [256, 0, 0, 0, -22],
  ]
  h.loft(rows, 72, p.helmetColor, 'Head', (v, a, j) => {
    if (j >= 1 && j <= 3) {
      const visor = smooth(Math.sin(a), 0.27, 1)
      v.point.y += 40 * visor
      v.point.z -= 4.2 * visor
    }
    const ridge = (1 - smooth(Math.abs(v.point.x), 6.5, 16.2)) * smooth(v.point.z, 170, 201)
    v.point.y += Math.sin(a) * ridge * 4 * (1 - smooth(v.point.z, 221, 255))
    v.point.z += ridge * 5.7 * smooth(v.point.z, 180, 246)
    v.strength = 0.94 + 0.045 * Math.sin(a) - 0.125 * (1 - smooth(j, 0, 3))
    if (!j) v.color = '#554f49'
    v.point.x *= m.face
    v.point.multiplyScalar(k)
    v.point.z += m.chin
  })
  trim.loft(
    [
      [138, 84, 105, 0, -17],
      [142, 88, 111, 0, -17],
      [148, 88, 112, 0, -17],
    ],
    30,
    '#252828',
    'Head',
    (v) => {
      v.point.x *= m.face
      v.point.multiplyScalar(k)
      v.point.z += m.chin
    },
  )
  // A recessed work light with a ribbed lens and a pair of captive screws.
  // The retainer is moulded into the curved shell, so the lens stands clear
  // of the ridge even in the three-quarter close-up.
  trim.box([0, 99 * k, m.chin + 183 * k], [56 * w, 15 * k, 25 * k], '#263137', 'Head', 3 * k)
  h.box([0, 106 * k, m.chin + 183 * k], [51 * w, 5 * k, 21 * k], '#405760', 'Head', 2 * k)
  trim.box([0, 109 * k, m.chin + 183 * k], [37 * w, 4 * k, 14 * k], '#192628', 'Head', 2 * k)
  h.box([0, 111 * k, m.chin + 183 * k], [33 * w, 2 * k, 9 * k], '#d2b579', 'Head', 1 * k)
  for (let i = -3; i <= 3; i++)
    h.box([i * 4.5 * w, 112.3 * k, m.chin + 183 * k], [2.5 * w, 1.2 * k, 6 * k], '#f2deb4', 'Head', 0.36 * k)
  for (const side of directions) {
    h.oval(
      [side * 21.4 * w, 108.8 * k, m.chin + 183 * k],
      [1.6 * w, 0.9 * k, 1.6 * k],
      '#a3aba9',
      'Head',
      8,
      5,
    )
    // Two arcs of pressure-sensitive tape conform to the helmet curvature.
    // The short trailing bar leaves clearance for the vents at the temples.
    const decal = (start: number, end: number, low: number, height: number, color: string) => {
      h.sheet(
        16,
        2,
        (u, v) => {
          const z = low + height * v
          const rise = (z - 165) / 17
          const a = Math.PI * 0.5 - side * (start + (end - start) * u - 0.019 * v)
          const x = (93.25 - rise) * Math.cos(a)
          const y = -15 - 2 * rise + (117.25 - rise) * Math.sin(a)
          return { point: vec(x * w, y * k, m.chin + z * k), skin: 'Head', color }
        },
        false,
        side === 1,
      )
    }
    decal(0.394, 0.926, 169, 6, p.suit)
    decal(0.394, 0.926, 176, 2.4, '#405660')
    decal(0.965, 1.07, 169, 9.4, '#405660')
    decal(1.11, 1.17, 169, 9.4, p.suit)
    for (let i = 0; i < 4; i++) {
      const y = (-47 + i * 16) * k
      trim.box(
        [side * (90 - Math.abs(i - 2)) * w, y, m.chin + 181 * k],
        [4 * w, 10 * k, 21 * k],
        '#525853',
        'Head',
        2,
        rot(0, -side * 10),
      )
    }
    trim.box([side * 91 * w, -9 * k, m.chin + 146 * k], [14 * w, 25 * k, 38 * k], '#293137', 'Head', 5 * k)
    trim.tube(
      [
        [side * 90 * w, -9 * k, m.chin + 142 * k],
        [side * 99 * w, -9 * k, m.chin + 120 * k],
        [side * 101 * w, -9 * k, m.chin + 98 * k],
      ],
      5 * k,
      '#232a2d',
      'Head',
    )
    trim.oval([side * 86 * w, -10 * k, m.chin + 94 * k], [19 * w, 29 * k, 39 * k], '#2b2c2d', 'Head')
    h.oval([side * 99 * w, -10 * k, m.chin + 94 * k], [12 * w, 24 * k, 32 * k], '#cf5723', 'Head')
    trim.oval([side * 109 * w, -10 * k, m.chin + 94 * k], [5 * w, 14 * k, 19 * k], '#3e4242', 'Head')
    h.rod(
      [side * 112 * w, -10 * k, m.chin + 94 * k],
      [side * 115 * w, -10 * k, m.chin + 94 * k],
      7 * k,
      '#232a2d',
      'Head',
      12,
    )
    h.rod(
      [side * 114 * w, -10 * k, m.chin + 94 * k],
      [side * 116 * w, -10 * k, m.chin + 94 * k],
      3.7 * k,
      '#89908a',
      'Head',
      6,
    )
  }
}

export function face(rig: Rig, p: Person, m: Measures) {
  const kit = faceLayers(rig)
  head(kit, p, m)
  helmet(kit, p, m)
  rig.dress('Skin and lips', kit.skin, { roughness: 0.69, map: complexion() })
  rig.dress('Eyes', kit.eyes, { roughness: 0.26 })
  rig.dress('Hair and brows', kit.hair, { roughness: 0.7 })
  rig.dress('Hard hat and ear cups', kit.helmet, { roughness: 0.41 })
  rig.dress('Headband', kit.trim, { roughness: 0.77 })
}
