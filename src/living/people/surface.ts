import * as T from 'three'
import { basisFromAxis, clamp, vec } from './math'
import type { Point } from './schema'

export type Skin = string | [string, string, number]
type Paint = T.Color | string
export type Row = [number, number, number, number?, number?, number?]
type Sample = {
  point: T.Vector3
  color: Paint
  normal?: T.Vector3
  coveredBy?: 'helmet' | 'jacket' | 'gloves'
  skin?: Skin
  strength?: number
  morph?: Record<string, T.Vector3>
  u?: number
  v?: number
}
type Index = ReadonlyMap<string, number>
const cache = new Map<string, T.Color>()
function pigment(paint: Paint) {
  if (typeof paint !== 'string') return paint
  if (cache.size > 512) cache.clear()
  const color = cache.get(paint) ?? new T.Color(paint)
  cache.set(paint, color)
  return color
}
export const shade = (paint: Paint, scale: number) => pigment(paint).clone().multiplyScalar(scale)
export const tint = (a: Paint, b: Paint, u: number) => pigment(a).clone().lerp(pigment(b), u)
export function power(x: number, n: number) {
  return Math.sign(x) * Math.abs(x) ** n
}

/** One draw per physical material. Weld across longitude for the normal
 * calculation but keep both UVs. Skin indices are stable semantic names
 * until a concrete skeleton is selected at construction. */
export class Surface {
  private positions: number[] = []
  private uv: number[] = []
  private colors: number[] = []
  private triangles: number[] = []
  private joints: number[] = []
  private weights: number[] = []
  private morphs = new Map<string, number[]>()
  private seams: [number, number][] = []
  private normals: [number, T.Vector3][] = []
  private coverage: Sample['coveredBy'][] = []

  get count() {
    return this.positions.length / 3
  }

  constructor(
    private index?: Index,
    private repeatMm?: number,
  ) {}

  // Measure each course and column in the rest pose. Averaging over a
  // row keeps the warp parallel even where adjacent rings have different
  // circumferences. A common yarn pitch survives scaling a garment.
  private pattern(cols: number, rows: number, mm: number) {
    const stride = cols + 1
    const start = this.count - stride * (rows + 1)
    const warp = new Float32Array(stride)
    const weft = new Float32Array(rows + 1)
    const a = vec(),
      b = vec()
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const idx = (start + j * stride + i) * 3
        a.fromArray(this.positions, idx)
        if (i) warp[i] += a.distanceTo(b.fromArray(this.positions, idx - 3)) / (mm * (rows + 1))
        if (j) weft[j] += a.distanceTo(b.fromArray(this.positions, idx - stride * 3)) / (mm * stride)
      }
    for (let i = 1; i <= cols; i++) warp[i] += warp[i - 1]
    for (let j = 1; j <= rows; j++) weft[j] += weft[j - 1]
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const idx = (start + j * stride + i) * 2
        this.uv[idx] = warp[i]
        this.uv[idx + 1] = weft[j]
      }
  }

  private vertex(s: Sample, u: number, v: number) {
    const n = this.count
    if (s.coveredBy) this.coverage[n] = s.coveredBy
    if (s.normal) this.normals.push([n, s.normal])
    const c = pigment(s.color),
      gain = s.strength ?? 1
    this.positions.push(s.point.x, s.point.y, s.point.z)
    this.colors.push(clamp(c.r * gain, 0, 1), clamp(c.g * gain, 0, 1), clamp(c.b * gain, 0, 1))
    this.uv.push(s.u ?? u, s.v ?? v)
    if (this.index) {
      const blend = s.skin ?? 'Hips'
      const [a, b, t] = typeof blend === 'string' ? ([blend, blend, 0] as const) : blend
      const first = this.index.get(a),
        second = this.index.get(b)
      if (first === undefined || second === undefined)
        throw new Error('Undefined skin influence ' + a + '/' + b)
      const weight = clamp(t, 0, 1)
      this.joints.push(first, second, 0, 0)
      this.weights.push(1 - weight, weight, 0, 0)
    }
    for (const [name, values] of this.morphs) {
      const d = s.morph?.[name]
      values.push(d?.x ?? 0, d?.y ?? 0, d?.z ?? 0)
    }
    if (s.morph)
      for (const [name, d] of Object.entries(s.morph)) {
        if (!this.morphs.has(name)) {
          const arr = new Array<number>(n * 3).fill(0)
          arr.push(d.x, d.y, d.z)
          this.morphs.set(name, arr)
        }
      }
  }

  sheet(
    cols: number,
    rows: number,
    f: (a: number, b: number, i: number, j: number) => Sample,
    wrap = false,
    flip = false,
    // Cells beyond the inseam have no fabric. Only their common boundary
    // remains so the left and right panels can be sewn without overlap.
    omitCell?: (column: number, row: number) => boolean,
  ) {
    for (let j = 0; j <= rows; j++) {
      const seam = this.count
      for (let i = 0; i <= cols; i++) {
        const a = i / cols,
          b = j / rows
        this.vertex(f(a, b, i, j), a, b)
        if (i > 0 && j > 0 && !omitCell?.(i - 1, j - 1)) {
          const d = this.count - 1,
            c = d - 1,
            b = d - cols - 1,
            a = b - 1
          if (flip) this.triangles.push(a, c, b, b, c, d)
          else this.triangles.push(a, b, c, b, d, c)
        }
      }
      if (wrap) this.seams.push([seam, this.count - 1])
    }
    if (this.repeatMm) this.pattern(cols, rows, this.repeatMm)
  }

  /** Rows in ascending z as [height, x radius, y radius, cx, cy,
   * superellipse exponent]. A row may vary by angle for folds or seams. */
  loft(
    rows: Row[],
    cols: number,
    paint: Paint,
    skin?: Skin,
    adjust?: (v: Sample, angle: number, j: number) => void,
  ) {
    this.sheet(
      cols,
      rows.length - 1,
      (u, _v, _i, j) => {
        const [z, w, d, x = 0, y = 0, p = 1] = rows[j]
        const a = u * Math.PI * 2
        const v: Sample = {
          point: vec(x + w * power(Math.cos(a), p), y + d * power(Math.sin(a), p), z),
          color: paint,
          skin,
        }
        adjust?.(v, a, j)
        return v
      },
      true,
    )
  }

  oval(
    center: Point,
    radii: Point,
    paint: Paint,
    skin?: Skin,
    cols = 12,
    rows = 8,
    adjust?: (v: Sample, angle: number, t: number) => void,
    turn?: T.Quaternion,
  ) {
    const c = vec(...center)
    this.sheet(
      cols,
      rows,
      (a, b) => {
        const phi = (b - 0.5) * Math.PI,
          angle = a * Math.PI * 2,
          width = Math.cos(phi)
        const point = vec(
          radii[0] * width * Math.cos(angle),
          radii[1] * width * Math.sin(angle),
          radii[2] * Math.sin(phi),
        )
        if (turn) point.applyQuaternion(turn)
        const v: Sample = { point: point.add(c), color: paint, skin }
        adjust?.(v, angle, b)
        return v
      },
      true,
    )
  }

  box(center: Point, size: Point, paint: Paint, skin?: Skin, bevel = 1.5, turn?: T.Quaternion) {
    const [x, y, z] = size.map((v) => v * 0.5)
    const b = Math.min(bevel, x * 0.8, y * 0.8, z * 0.8)
    const origin = vec(...center)
    this.loft(
      [
        [-z, 0, 0],
        [-z, x - b, y - b, 0, 0, 0.12],
        [-z + b, x, y, 0, 0, 0.12],
        [z - b, x, y, 0, 0, 0.12],
        [z, x - b, y - b, 0, 0, 0.12],
        [z, 0, 0],
      ],
      12,
      paint,
      skin,
      (v) => {
        if (turn) v.point.applyQuaternion(turn)
        v.point.add(origin)
      },
    )
  }

  rod(
    a: Point,
    b: Point,
    r: number,
    paint: Paint,
    skin?: Skin,
    n = 10,
    end = r,
    adjust?: (sample: Sample, t: number) => void,
  ) {
    const origin = vec(...a),
      d = vec(...b).sub(origin),
      length = d.length()
    if (length < 1e-8) return
    const rotate = basisFromAxis(d)
    const bevel = Math.min(length * 0.24, 0.12 * Math.min(r, end))
    this.loft(
      [
        [0, 0, 0],
        [0, r * 0.88, r * 0.88],
        [bevel, r, r],
        [length - bevel, end, end],
        [length, end * 0.88, end * 0.88],
        [length, 0, 0],
      ],
      n,
      paint,
      skin,
      (v) => {
        const t = v.point.z / length
        v.point.applyMatrix4(rotate).add(origin)
        adjust?.(v, t)
      },
    )
  }

  tube(points: Point[], r: number, paint: Paint, skin?: Skin, sides = 8) {
    if (points.length < 2) return
    const nodes = points.map((point) => vec(...point))
    let previous = vec(0, 0, 1)
    const rings = nodes.map((point, i) => {
      const start = nodes[Math.max(0, i - 1)],
        end = nodes[Math.min(i + 1, nodes.length - 1)]
      const axis = end.clone().sub(start).normalize()
      const a = previous.clone().projectOnPlane(axis)
      if (a.lengthSq() < 1e-8) a.copy(vec(1)).projectOnPlane(axis)
      previous = a.normalize()
      return { point, a, b: axis.clone().cross(a) }
    })
    this.sheet(
      sides,
      points.length - 1,
      (u, _v, _i, j) => {
        const { point, a, b } = rings[j]
        return {
          point: point
            .clone()
            .addScaledVector(a, r * Math.cos(u * 2 * Math.PI))
            .addScaledVector(b, r * Math.sin(u * 2 * Math.PI)),
          color: paint,
          skin,
        }
      },
      true,
    )
  }

  torus(
    center: Point,
    radius: number,
    section: number,
    paint: Paint,
    skin?: Skin,
    turn?: T.Quaternion,
    sides = 48,
    n = 10,
    arc = 2 * Math.PI,
  ) {
    const c = vec(...center)
    this.sheet(
      sides,
      n,
      (u, v) => {
        const a = u * arc,
          b = v * 2 * Math.PI,
          r = radius + section * Math.cos(b)
        const point = vec(Math.cos(a) * r, Math.sin(a) * r, Math.sin(b) * section)
        if (turn) point.applyQuaternion(turn)
        return { point: point.add(c), color: paint, skin }
      },
      Math.abs(arc - Math.PI * 2) < 1e-8,
    )
  }

  geometry() {
    const g = new T.BufferGeometry()
    const attr = (name: string, data: number[], size = 3) =>
      g.setAttribute(name, new T.Float32BufferAttribute(data, size))
    attr('position', this.positions)
    attr('color', this.colors)
    attr('uv', this.uv, 2)
    if (this.index) {
      g.setAttribute('skinIndex', new T.Uint16BufferAttribute(this.joints, 4))
      attr('skinWeight', this.weights, 4)
    }
    if (this.morphs.size) {
      g.morphTargetsRelative = true
      g.morphAttributes.position = Array.from(this.morphs, ([name, data]) => {
        const attribute = new T.Float32BufferAttribute(data, 3)
        attribute.name = name
        return attribute
      })
    }
    // Zero-radius poles intentionally meet at a single point. Keep the
    // adjacent triangle and omit the zero-area half of its quad.
    const indices: number[] = []
    const masked: Record<string, number> = {}
    const a = vec(),
      b = vec(),
      c = vec()
    for (let i = 0; i < this.triangles.length; i += 3) {
      const x = this.triangles[i],
        y = this.triangles[i + 1],
        z = this.triangles[i + 2]
      a.fromArray(this.positions, x * 3)
      b.fromArray(this.positions, y * 3).sub(a)
      c.fromArray(this.positions, z * 3).sub(a)
      if (b.cross(c).lengthSq() <= 1e-14) continue
      // Keep every source vertex and morph index. Clip only triangles
      // strictly inside one covered region. The edge ring stays intact.
      const owner = this.coverage[x]
      if (owner && owner === this.coverage[y] && owner === this.coverage[z]) {
        masked[owner] = (masked[owner] ?? 0) + 1
      } else indices.push(x, y, z)
    }
    if (Object.keys(masked).length) g.userData.maskedTriangles = masked
    g.setIndex(indices)
    g.computeVertexNormals()
    const normal = g.getAttribute('normal')
    // A continuous surface can supply its own tangent-frame normal where
    // the mesh has very different sample spacing on either side of a ring.
    for (const [index, n] of this.normals) {
      if (n.lengthSq() < 1e-10) continue
      n.normalize()
      normal.setXYZ(index, n.x, n.y, n.z)
    }
    for (const [i, j] of this.seams) {
      const v = a.fromBufferAttribute(normal, i).add(b.fromBufferAttribute(normal, j)).normalize()
      normal.setXYZ(i, v.x, v.y, v.z)
      normal.setXYZ(j, v.x, v.y, v.z)
    }
    for (let i = 0; i < this.count; i++) {
      if (a.fromBufferAttribute(normal, i).lengthSq() < 1e-8) normal.setXYZ(i, 0, 0, 1)
    }
    return g
  }
}

/** Batched rigid props with explicit visible material names. */
export class Hardware {
  base = new Surface()
  steel = new Surface()
  rubber = new Surface()
  enamel = new Surface()
  marks = new Surface()
  luminous = new Surface()
  finish(name: string, parent?: T.Object3D) {
    const group = new T.Group()
    group.name = name
    for (const [part, s, roughness, metalness] of [
      ['Paint', this.base, 0.6, 0.18],
      ['Steel', this.steel, 0.37, 0.79],
      ['Rubber', this.rubber, 0.8, 0.02],
      ['Enamel', this.enamel, 0.33, 0.32],
      ['Markings', this.marks, 0.58, 0.04],
      ['Signal', this.luminous, 0.25, 0.12],
    ] as const) {
      if (!s.count) continue
      const mat = new T.MeshStandardMaterial({ vertexColors: true, roughness, metalness })
      mat.name = name + ' • ' + part
      if (s === this.luminous) mat.emissive.setHex(0x318846)
      const mesh = new T.Mesh(s.geometry(), mat)
      mesh.name = mat.name
      mesh.castShadow = mesh.receiveShadow = s !== this.luminous
      group.add(mesh)
    }
    parent?.add(group)
    return group
  }
}
