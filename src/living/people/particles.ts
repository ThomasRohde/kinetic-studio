import type { Vector3 } from 'three'
import { clamp, deg, frame, localPoint, rot, vec, type Frame } from './math'
import type { Simulation } from './schema'

export type Weather = { direction: number; sample: (seconds: number) => number; key: string }
export type Grid = {
  id: string
  parent: string
  columns: number
  rows: number
  point: (u: number, v: number) => Vector3
  tint: (u: number, v: number) => string
  /** Project a local point and report the penetration before correction. */
  collide: (point: Vector3, margin: number) => number
  drag: number
}

export const clothRate = 60
type Edge = { a: number; b: number; length: number; kind: 'warp' | 'weft' | 'shear' | 'bend' }
type Copy = { previous: Frame; now: Frame; samples: Float64Array }
const cloneFrame = (f: Frame) => frame(f.point.clone(), f.turn.clone())

/** Fixed-step position-based dynamics in the moving attachment frame.
 * The state includes two attachment poses so restoring a checkpoint also
 * restores the inertial forcing on the very next step. */
export class Panel {
  readonly grid: Grid
  readonly rest: Vector3[] = []
  readonly names: string[] = []
  readonly positions: Vector3[] = []
  readonly previous: Vector3[] = []
  readonly normals: Vector3[] = []
  private velocities: Vector3[] = []
  private edges: Edge[] = []
  private warp: Edge[] = []
  private weft: Edge[] = []
  private old = frame(vec())
  private last = frame(vec())
  private touch: boolean[] = []
  private readonly config: Simulation
  private readonly iterations: number

  constructor(grid: Grid, config: Simulation, light: boolean) {
    this.grid = grid
    this.config = config
    this.iterations = light ? 3 : 7
    const { columns: c, rows: r } = grid
    const edge = (a: number, b: number, kind: Edge['kind']) =>
      this.edges.push({ a, b, length: this.rest[a].distanceTo(this.rest[b]), kind })
    for (let j = 0; j <= r; j++)
      for (let i = 0; i <= c; i++) {
        const index = this.rest.length
        const position = grid.point(i / c, j / r)
        this.rest.push(position)
        this.positions.push(position.clone())
        this.previous.push(position.clone())
        this.velocities.push(vec())
        this.touch.push(false)
        this.names.push(grid.id + '_' + j + '_' + i)
        if (i) edge(index - 1, index, 'weft')
        if (j) edge(index - c - 1, index, 'warp')
        if (i && j) {
          edge(index - c - 2, index, 'shear')
          edge(index - c - 1, index - 1, 'shear')
        }
        if (i > 1) edge(index - 2, index, 'bend')
        if (j > 1) edge(index - 2 * (c + 1), index, 'bend')
      }
    for (let i = 0; i < this.rest.length; i++) this.normals.push(this.normal(this.rest, i))
    this.warp = this.edges.filter((edge) => edge.kind === 'warp')
    this.weft = this.edges.filter((edge) => edge.kind === 'weft' && edge.a > c)
  }

  normal(values: Vector3[], i: number) {
    const { columns: c, rows: r } = this.grid
    const x = i % (c + 1),
      row = Math.floor(i / (c + 1))
    const across = values[x === c ? i : i + 1].clone().sub(values[x === 0 ? i : i - 1])
    const down = values[row === r ? i : i + c + 1].clone().sub(values[row === 0 ? i : i - c - 1])
    return across.cross(down).normalize()
  }

  start(at: Frame) {
    this.old = cloneFrame(at)
    this.last = cloneFrame(at)
    for (let i = 0; i < this.rest.length; i++) {
      this.positions[i].copy(this.rest[i])
      this.previous[i].copy(this.rest[i])
      this.velocities[i].set(0, 0, 0)
      this.touch[i] = false
    }
  }

  save(): Copy {
    const samples = new Float64Array(this.positions.length * 9)
    for (let i = 0; i < this.positions.length; i++) {
      this.positions[i].toArray(samples, i * 9)
      this.previous[i].toArray(samples, i * 9 + 3)
      this.velocities[i].toArray(samples, i * 9 + 6)
    }
    return { previous: cloneFrame(this.old), now: cloneFrame(this.last), samples }
  }

  restore(copy: Copy) {
    this.old = cloneFrame(copy.previous)
    this.last = cloneFrame(copy.now)
    for (let i = 0; i < this.positions.length; i++) {
      this.positions[i].fromArray(copy.samples, i * 9)
      this.previous[i].fromArray(copy.samples, i * 9 + 3)
      this.velocities[i].fromArray(copy.samples, i * 9 + 6)
    }
  }

  advance(seconds: number, attachment: Frame, weather: Weather) {
    const { stretch, bend, friction, thickness, damping, wind: response } = this.config
    const { columns, drag } = this.grid
    const { positions: p, previous: before, velocities: v } = this
    const inverse = attachment.turn.clone().invert()
    const gravity = vec(0, 0, -9810 / (clothRate * clothRate)).applyQuaternion(inverse)
    const direction = weather.direction * deg
    const magnitude = clamp(weather.sample(seconds), 0, 35)
    const gust = vec(-Math.sin(direction), -Math.cos(direction), 0.035).applyQuaternion(inverse)
    const air = drag * response * Math.min(6.5, 0.075 * magnitude * magnitude + 0.32 * magnitude)
    const acceleration = vec(),
      d = vec(),
      previousSupport = vec(),
      currentSupport = vec()
    for (let i = columns + 1; i < p.length; i++) {
      before[i].copy(p[i])
      const support = this.rest[i]
      acceleration
        .copy(support)
        .applyQuaternion(this.last.turn)
        .add(this.last.point)
        .multiplyScalar(2)
        .sub(previousSupport.copy(support).applyQuaternion(this.old.turn).add(this.old.point))
        .sub(currentSupport.copy(support).applyQuaternion(attachment.turn).add(attachment.point))
        .applyQuaternion(inverse)
        .clampLength(0, 6)
      const wave = Math.sin(seconds * 4.8 + 0.01 * support.x + 0.017 * support.z)
      const eddy = Math.sin(seconds * 7.9 - 0.008 * support.y + 0.013 * support.z)
      v[i]
        .multiplyScalar(1 - damping)
        .add(gravity)
        .addScaledVector(acceleration, 0.72)
        .addScaledVector(gust, air * (0.83 + 0.24 * wave))
      v[i].x += air * 0.19 * eddy
      v[i].y += air * 0.24 * wave
      v[i].z += air * (0.18 + 0.15 * eddy)
      v[i].clampLength(0, 18)
      p[i].add(v[i])
      this.touch[i] = false
    }
    const pinned = columns + 1
    for (let pass = 0; pass < this.iterations; pass++) {
      // Reverse the projection order on alternate sweeps to avoid a bias
      // along the weave. The pinned hem always has zero inverse mass.
      for (let k = 0; k < this.edges.length; k++) {
        const edge = this.edges[pass % 2 ? k : this.edges.length - 1 - k]
        const { a, b, length, kind } = edge
        const fixedA = a < pinned,
          fixedB = b < pinned
        if (fixedA && fixedB) continue
        d.copy(p[b]).sub(p[a])
        const span = d.length()
        if (span < 1e-8) continue
        const stiffness = kind === 'bend' ? bend : kind === 'shear' ? stretch * 0.48 : stretch
        const f = ((span - length) / span) * stiffness * (fixedA || fixedB ? 1 : 0.5)
        if (!fixedA) p[a].addScaledVector(d, f)
        if (!fixedB) p[b].addScaledVector(d, -f)
      }
      for (let i = pinned; i < p.length; i++) {
        if (this.grid.collide(p[i], thickness) > 0) this.touch[i] = true
      }
    }
    // Strain limiting is directed from the fixed seam toward the hem.
    // This lets a short webbing strip carry its own load without needing
    // dozens of sweeps to propagate tension up a long chain.
    const cap = 1.008 + (1 - stretch) * 0.12
    for (let sweep = 0; sweep < 3; sweep++) {
      for (const { a, b, length } of this.warp) {
        d.copy(p[b]).sub(p[a])
        const n = d.length()
        if (n > length * cap) p[b].addScaledVector(d, (length * cap) / n - 1)
      }
      for (const { a, b, length } of this.weft) {
        d.copy(p[b]).sub(p[a])
        const n = d.length()
        if (n <= length * cap) continue
        const weight = (1 - (length * cap) / n) * 0.5
        p[a].addScaledVector(d, weight)
        p[b].addScaledVector(d, -weight)
      }
      for (let i = pinned; i < p.length; i++) if (this.grid.collide(p[i], thickness) > 0) this.touch[i] = true
    }
    for (let i = pinned; i < p.length; i++) {
      v[i].copy(p[i]).sub(before[i])
      if (this.touch[i]) v[i].multiplyScalar(1 - friction)
    }
    this.old = this.last
    this.last = cloneFrame(attachment)
  }

  read(values: Vector3[]) {
    let stretch = 0,
      depth = 0,
      area = 0,
      overlap = 0,
      contact = 0
    const { columns: c, rows: r } = this.grid
    const temp = vec()
    for (const edge of this.edges) {
      if (edge.kind === 'warp' || edge.kind === 'weft')
        stretch = Math.max(stretch, values[edge.a].distanceTo(values[edge.b]) / edge.length - 1)
    }
    for (let i = 0; i < values.length; i++) {
      const probe = this.grid.collide(temp.copy(values[i]), this.config.thickness)
      depth = Math.max(depth, probe)
      const actual = this.grid.collide(temp.copy(values[i]), 0)
      const x = i % (c + 1),
        y = Math.floor(i / (c + 1))
      const a = i + (x === c ? -1 : 1),
        b = i + (y === r ? -c - 1 : c + 1)
      const patch =
        temp.copy(values[a]).sub(values[i]).cross(values[b].clone().sub(values[i])).length() *
        (x === 0 || x === c ? 0.5 : 1) *
        (y === 0 || y === r ? 0.5 : 1)
      area += patch
      if (actual > 0) overlap += patch
      if (probe > 0 || this.grid.collide(temp.copy(values[i]), this.config.thickness + 0.25) > 0)
        contact += patch
    }
    return { id: this.grid.id, count: values.length, stretch, depth, area, overlap, contact }
  }
}

export function asFrame(panel: Panel, points: Vector3[], index: number, mount: Frame): Frame {
  const local = rot().setFromUnitVectors(panel.normals[index], panel.normal(points, index))
  return frame(localPoint(mount, points[index]), mount.turn.clone().multiply(local))
}
