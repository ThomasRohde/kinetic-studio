import * as T from 'three'
import type { V3 } from './schema'

export const TAU = Math.PI * 2
export const DEG = Math.PI / 180
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(x, b))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, v: number) {
  const x = clamp((v - a) / (b - a))
  return x * x * (3 - 2 * x)
}

// Integer noise with separate channels. A rejected point, shorter branch or
// hidden animal must never consume the next one's random numbers.
export function hash(seed: number, x: number, y = 0) {
  let n = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x7f4a7c15)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
export function noise(seed: number, x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y)
  const u = smooth(0, 1, x - i),
    v = smooth(0, 1, y - j)
  return mix(
    mix(hash(seed, i, j), hash(seed, i + 1, j), u),
    mix(hash(seed, i, j + 1), hash(seed, i + 1, j + 1), u),
    v,
  )
}

export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
export function radial(angle: number, r: number, z = 0) {
  return vec(Math.cos(angle) * r, Math.sin(angle) * r, z)
}
export function color(hex: string | number | T.Color, light = 1) {
  return new T.Color(hex).multiplyScalar(light)
}
export type Weight = [primary: number, secondary?: number, secondaryWeight?: number]
export type Ring = {
  p: T.Vector3
  radius: number
  aspect?: number
  axis?: T.Vector3
  tint: T.Color
  weight?: Weight
  flex?: number
}
type Extras = (ring: number, side: number, point: T.Vector3, shade: T.Color) => void

/** Open, indexed render surfaces. Colour inputs are linear, with an optional
 * local bending weight in mm per m/s or two-joint skin weights. */
export class Surface {
  points: number[] = []
  colors: number[] = []
  uv: number[] = []
  faces: number[] = []
  flex: number[] = []
  joint: number[] = []
  weights: number[] = []
  private seams: [number, number][] = []
  private patches: [number, number][] = []

  point(p: T.Vector3, shade: T.Color, u = 0, v = 0, flex = 0, weight?: Weight) {
    const index = this.points.length / 3
    this.points.push(p.x, p.y, p.z)
    this.colors.push(clamp(shade.r), clamp(shade.g), clamp(shade.b))
    this.uv.push(u, v)
    this.flex.push(flex)
    if (weight) {
      const [a, b = 0, w = 0] = weight
      this.joint.push(a, b, 0, 0)
      this.weights.push(1 - w, w, 0, 0)
    }
    return index
  }

  // A parallel-transport frame avoids the arbitrary flips of Frenet frames at
  // inflections. Opposite tangents preserve the prior radial axis. Repeated
  // points use the last radius, and a collapsed end has one vertex per tip.
  sweep(source: Ring[], sides: number, detail?: Extras, firstAxis = vec(1)) {
    const path: Ring[] = []
    for (const row of source) {
      if (path.length && path[path.length - 1].p.distanceToSquared(row.p) < 1e-10) path[path.length - 1] = row
      else path.push(row)
    }
    if (path.length < 2) return
    const normal = firstAxis.clone().normalize()
    const previous = vec()
    let along = 0
    let last = -1,
      prevTip = false
    for (let i = 0; i < path.length; i++) {
      const row = path[i],
        p = row.p
      const tangent = vec()
      if (i) {
        const d = p.clone().sub(path[i - 1].p)
        along += d.length()
        tangent.copy(d.normalize())
      }
      if (i + 1 < path.length) {
        const next = path[i + 1].p.clone().sub(p).normalize()
        tangent.add(next)
        if (tangent.lengthSq() < 1e-8) tangent.copy(next)
      }
      if (row.axis && row.axis.lengthSq() > 1e-8) tangent.copy(row.axis)
      tangent.normalize()
      if (i && previous.dot(tangent) > -0.99999)
        normal.applyQuaternion(new T.Quaternion().setFromUnitVectors(previous, tangent))
      normal.addScaledVector(tangent, -normal.dot(tangent))
      if (normal.lengthSq() < 1e-8)
        normal.crossVectors(tangent, Math.abs(tangent.z) < 0.9 ? vec(0, 0, 1) : vec(0, 1, 0))
      normal.normalize()
      const other = vec().crossVectors(tangent, normal)
      previous.copy(tangent)
      const start = this.points.length / 3
      const tip = row.radius < 1e-5
      for (let j = 0; j <= (tip ? 0 : sides); j++) {
        const theta = (TAU * (j % sides)) / sides
        const world = p
          .clone()
          .addScaledVector(normal, row.radius * Math.cos(theta))
          .addScaledVector(other, row.radius * (row.aspect ?? 1) * Math.sin(theta))
        const shade = row.tint.clone()
        detail?.(i, j % sides, world, shade)
        this.point(world, shade, j / sides, along / 1000, row.flex, row.weight)
      }
      if (!tip) this.seams.push([start, start + sides])
      if (last >= 0 && !(tip && prevTip))
        for (let j = 0; j < sides; j++) {
          if (prevTip) this.faces.push(last, start + j + 1, start + j)
          else if (tip) this.faces.push(last + j, last + j + 1, start)
          else this.faces.push(last + j, last + j + 1, start + j, last + j + 1, start + j + 1, start + j)
        }
      last = start
      prevTip = tip
    }
  }

  // A folded blade with a central vein. No overlapping cards or alpha fringes.
  blade(
    base: T.Vector3,
    tip: T.Vector3,
    side: T.Vector3,
    bow: T.Vector3,
    tint: T.Color,
    flex: number,
    weight?: Weight,
    baseFlex = 0,
    fold = true,
  ) {
    const mid = base.clone().lerp(tip, 0.5).add(bow)
    const a = this.point(base, tint.clone().multiplyScalar(0.69), 0.5, 0, baseFlex, weight)
    const b = this.point(mid.clone().sub(side), tint, 0, 0.5, mix(baseFlex, flex, 0.46), weight)
    const c = this.point(tip, tint.clone().multiplyScalar(1.13), 0.5, 1, flex, weight)
    const d = this.point(mid.clone().add(side), tint, 1, 0.5, mix(baseFlex, flex, 0.46), weight)
    if (fold) {
      const vein = vec()
        .crossVectors(side, tip.clone().sub(base))
        .normalize()
        .multiplyScalar(side.length() * 0.19)
      const e = this.point(
        mid.add(vein),
        tint.clone().multiplyScalar(1.27),
        0.5,
        0.5,
        mix(baseFlex, flex, 0.46),
        weight,
      )
      this.faces.push(a, b, e, b, c, e, c, d, e, d, a, e)
    } else this.faces.push(a, b, d, b, c, d)
  }

  spray(
    base: T.Vector3,
    tip: T.Vector3,
    side: T.Vector3,
    bow: T.Vector3 | undefined,
    tint: T.Color,
    flex: number,
    baseFlex: number,
    cell: number,
  ) {
    const u = (cell % 2) * 0.5,
      v = Math.floor(cell / 2) * 0.5
    const c = tint.clone().multiplyScalar(0.72)
    const a = this.point(base.clone().sub(side), c, u, v, baseFlex)
    const b = this.point(base.clone().add(side), c, u + 0.5, v, baseFlex)
    const d = this.point(tip.clone().sub(side), tint, u, v + 0.5, flex)
    const e = this.point(tip.clone().add(side), tint, u + 0.5, v + 0.5, flex)
    if (bow) {
      // A folded spray at hero quality catches light from below. Keep the
      // same silhouette, texture coordinates and wind endpoints at distance.
      const mid = base.clone().lerp(tip, 0.5).add(bow)
      const inner = this.point(mid.clone().sub(side), tint, u, v + 0.25, mix(baseFlex, flex, 0.46))
      const outer = this.point(mid.clone().add(side), tint, u + 0.5, v + 0.25, mix(baseFlex, flex, 0.46))
      this.faces.push(a, b, inner, b, outer, inner, inner, outer, d, outer, e, d)
    } else this.faces.push(a, b, d, b, e, d)
    this.patches.push([a, this.uv.length / 2 - 1])
  }

  finish(kind: 'plant' | 'skin' | 'static', mineral = false) {
    const g = new T.BufferGeometry()
    if (!this.faces.length) throw Error('The path needs at least two distinct points and a positive radius.')
    g.setAttribute('position', new T.Float32BufferAttribute(this.points, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    if (kind === 'plant') {
      // Map a boulder's exposed face as one oblique patch. Longitude
      // coordinates would pinch the mineral veins into a star at its apex.
      const slab = new T.Box2()
      if (mineral) {
        const sample = new T.Vector2()
        for (let i = 0; i < this.uv.length / 2; i++) {
          const x = this.points[i * 3],
            y = this.points[i * 3 + 1],
            z = this.points[i * 3 + 2]
          sample.set(x - 0.26 * z, y + 0.31 * z)
          sample.toArray(this.uv, 2 * i)
          slab.expandByPoint(sample)
        }
      }
      let patch = 0
      for (let i = 0; i < this.uv.length / 2; i++) {
        if (this.patches[patch]?.[0] === i) {
          i = this.patches[patch++][1]
          continue
        }
        if (mineral) {
          this.uv[2 * i] =
            0.04 + (0.42 * (this.uv[2 * i] - slab.min.x)) / Math.max(1e-8, slab.max.x - slab.min.x)
          this.uv[2 * i + 1] =
            0.158 + (0.29 * (this.uv[2 * i + 1] - slab.min.y)) / Math.max(1e-8, slab.max.y - slab.min.y)
        } else {
          this.uv[2 * i] = 0.15 + 0.2 * (this.uv[2 * i] % 1)
          this.uv[2 * i + 1] = 0.04 + 0.035 * (this.uv[2 * i + 1] % 1)
        }
      }
    }
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    if (kind === 'plant') g.setAttribute('flex', new T.Float32BufferAttribute(this.flex, 1))
    if (kind === 'skin') {
      if (this.joint.length * 3 !== this.points.length * 4) throw Error('Missing wildlife vertex binding.')
      g.setAttribute('skinIndex', new T.Uint16BufferAttribute(this.joint, 4))
      g.setAttribute('skinWeight', new T.Float32BufferAttribute(this.weights, 4))
    }
    g.setIndex(this.faces)
    g.computeVertexNormals()
    const normal = g.getAttribute('normal')
    const n = vec(),
      m = vec()
    for (const [a, b] of this.seams) {
      n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b)).normalize()
      normal.setXYZ(a, n.x, n.y, n.z)
      normal.setXYZ(b, n.x, n.y, n.z)
    }
    // Fall back at a geometrically ambiguous cusp. GLB normals are unit vectors.
    for (let a = 0; a < normal.count; a++)
      if (n.fromBufferAttribute(normal, a).lengthSq() < 1e-8) normal.setXYZ(a, 0, 0, 1)
    g.computeBoundingBox()
    g.computeBoundingSphere()
    if (kind === 'plant') {
      let max = 0
      for (const f of this.flex) max = Math.max(f, max)
      const margin = max * 18.1
      g.boundingBox!.expandByScalar(margin)
      g.boundingSphere!.radius += margin
    }
    return g
  }
}

/** Every instance belongs to one occurrence. Geometry, materials and
 * skeletons can be shared inside that occurrence and are retired once. */
export function release(root: T.Group, additional: Iterable<{ dispose(): void }> = []) {
  const owned = new Set<{ dispose(): void }>(additional)
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      owned.add(o.geometry)
      for (const m of [o.material].flat()) owned.add(m)
      if (o.customDepthMaterial) owned.add(o.customDepthMaterial)
      if (o instanceof T.InstancedMesh) owned.add(o)
      if (o instanceof T.SkinnedMesh) owned.add(o.skeleton)
    }
  })
  for (const item of owned) item.dispose()
  root.clear()
}
export type Eye = V3 | readonly number[] | T.Vector3
export function xyz(eye: Eye) {
  return eye instanceof T.Vector3 ? eye : vec(eye[0], eye[1], eye[2])
}
