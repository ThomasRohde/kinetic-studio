import { ProfileMath, type Expr } from './profileMath'
import { profileLimits } from './limits'

type XY = [number, number]
type Path = XY[]
interface Profile {
  paths: Path[]
  nested: boolean
}
const single = (path: Path): Profile => ({ paths: [path], nested: false })
const radians = (x: number) => (x * Math.PI) / 180
const zero = (v: number) => (Math.abs(v) < 1e-14 ? 0 : v)
const equal = (a: XY, b: XY) => Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12
const polar = (rx: number, ry: number, a: number, cx = 0, cy = 0): XY => [
  cx + rx * zero(Math.cos(a)),
  cy + ry * zero(Math.sin(a)),
]
const turn = ([x, y]: XY, a: number): XY => {
  const c = zero(Math.cos(a)),
    s = zero(Math.sin(a))
  return [x * c - y * s, x * s + y * c]
}
function push(path: Path, p: XY) {
  if (!path.length || !equal(path[path.length - 1], p)) path.push(p)
}

const small = 'Use fewer segments, smaller patterns, or separate source components.'

/** Array-valued Sculta bindings. Only named declarations are serialized.
 * Charge all intermediate paths too, before allocating a generated array. */
export class ProfileShapes extends ProfileMath {
  readonly shapes = new Map<string, Profile>()
  private generated = 0
  private tests = 0
  smallestEdge = Infinity

  private budget(n: number, offset: number) {
    if (n > profileLimits.points || (this.generated += n) > profileLimits.totalPoints)
      this.fail(
        offset,
        'profile-budget',
        'A profile can use 4,096 points. One source can generate 16,384 points including intermediate paths.',
        small,
      )
  }

  private count(e: Expr, min: number, max = 4096) {
    const n = this.scalar(e)
    if (!Number.isInteger(n) || n < min || n > max)
      this.fail(
        e.offset,
        'profile-count',
        'Expected an integer count from ' + min + ' to ' + max + '.',
        small,
      )
    return n
  }

  private positive(e: Expr) {
    const n = this.scalar(e)
    if (n <= 0)
      this.fail(
        e.offset,
        'profile-dimension',
        'This dimension must be positive.',
        'Give the profile a positive dimension in millimetres.',
      )
    return n
  }

  private path(e: Expr) {
    const p = this.profile(e)
    if (p.nested)
      this.fail(
        e.offset,
        'profile-type',
        'Expected one path here.',
        'Use a single profile. Pass a set of loops as holes= on extrude2d.',
      )
    return p.paths[0]
  }

  private profile(e: Expr): Profile {
    const { value: name, args: a, offset } = e
    if (e.kind === 'name') {
      const bound = this.shapes.get(name)
      if (!bound)
        this.fail(
          offset,
          'profile-name',
          'Unknown profile “' + name + '”.',
          'Declare profile ' + name + ' on an earlier line, or check its spelling.',
        )
      return bound
    }
    if (e.kind === 'list') {
      this.budget(a.length, offset)
      return single(
        a.map((p) => {
          if (p.kind !== 'pair' || p.args.length !== 2)
            this.fail(
              p.offset,
              'profile-type',
              'Expected an (x, y) pair.',
              'Write [(0,0), (12,0), (6,8)] or combine paths with loops().',
            )
          return [this.scalar(p.args[0]), this.scalar(p.args[1])]
        }),
      )
    }
    if (e.kind !== 'call')
      this.fail(
        offset,
        'profile-type',
        'Expected a profile helper or a path.',
        'Try ellipse(12, 8, 32) or a list of (x, y) pairs.',
      )
    const scalar = (i: number, defaultValue = 0) => (a[i] ? this.scalar(a[i]) : defaultValue)
    const points = (n: number, sample: (i: number) => XY) => {
      this.budget(n, offset)
      return single(Array.from({ length: n }, (_, i) => sample(i)))
    }
    switch (name) {
      case 'ellipse': {
        this.arity(e, 2, 3)
        const x = this.positive(a[0]),
          y = this.positive(a[1]),
          n = a[2] ? this.count(a[2], 3) : 32
        return points(n, (i) => polar(x, y, (2 * Math.PI * i) / n))
      }
      case 'ngon': {
        this.arity(e, 2, 3)
        const n = this.count(a[0], 3),
          r = this.positive(a[1]),
          phase = radians(scalar(2))
        return points(n, (i) => polar(r, r, phase + (2 * Math.PI * i) / n))
      }
      case 'arc': {
        this.arity(e, 4)
        const r = this.positive(a[0]),
          start = scalar(1),
          span = scalar(2) - start,
          n = this.count(a[3], 1, 4095)
        if (!span || Math.abs(span) > 360)
          this.fail(
            offset,
            'profile-arc',
            'Arc needs a nonzero sweep of at most 360 degrees.',
            'Give distinct start and end angles in degrees.',
          )
        return points(n + 1, (i) => polar(r, r, radians(start + (i * span) / n)))
      }
      case 'roundrect':
      case 'slot': {
        const slot = name === 'slot'
        this.arity(e, slot ? 2 : 3, slot ? 3 : 4)
        const w = this.positive(a[0]) / 2,
          h = this.positive(a[1]) / 2,
          r = slot ? h : this.positive(a[2])
        if (r > w || r > h)
          this.fail(
            offset,
            'profile-dimension',
            'Corner radius exceeds half the smaller dimension.',
            slot
              ? 'Use slot(length, width) with length ≥ width.'
              : 'Lower the radius or enlarge the rectangle.',
          )
        const steps = a[slot ? 2 : 3] ? this.count(a[slot ? 2 : 3], 1, slot ? 2047 : 1023) : slot ? 12 : 6
        const corners = slot ? 2 : 4
        this.budget(corners * (steps + 1), offset)
        const path: Path = []
        for (let i = 0; i < corners; i++) {
          const cx = (slot ? i === 0 : i === 0 || i === 3) ? w - r : r - w,
            cy = i < 2 ? h - r : r - h
          for (let j = 0; j <= steps; j++)
            push(
              path,
              polar(r, r, ((i + j / steps) * Math.PI * 2) / corners - (slot ? Math.PI / 2 : 0), cx, cy),
            )
        }
        if (equal(path[0], path[path.length - 1])) path.pop()
        return single(path)
      }
      case 'channel':
      case 'ibeam': {
        const beam = name === 'ibeam'
        this.arity(e, beam ? 4 : 3)
        const x = this.positive(a[0]) / 2,
          y = this.positive(a[1]) / 2,
          t = this.positive(a[2]),
          f = beam ? this.positive(a[3]) : t
        if (t >= 2 * x || f >= y)
          this.fail(
            offset,
            'profile-dimension',
            'Web or flange fills the cross-section.',
            'Use a web thinner than the width and flanges thinner than half the height.',
          )
        this.budget(beam ? 12 : 8, offset)
        const u = beam ? t / 2 : t - x,
          v = y - f
        const path: Path = [
          [-x, -y],
          [x, -y],
          [x, -v],
          [u, -v],
          [u, v],
          [x, v],
          [x, y],
          [-x, y],
        ]
        if (beam) path.push([-x, v], [-u, v], [-u, -v], [-x, -v])
        return single(path)
      }
      case 'sample':
      case 'periodic': {
        this.arity(e, 5)
        const wrap = name === 'periodic',
          n = this.count(a[0], wrap ? 3 : 2),
          start = scalar(1),
          end = scalar(2)
        return points(n, (i) => {
          const t = start + ((end - start) * i) / (wrap ? n : n - 1)
          return [zero(this.scalar(a[3], t)), zero(this.scalar(a[4], t))]
        })
      }
      case 'join':
      case 'loops': {
        this.arity(e, 1, 128)
        const paths = a.map((p) => this.path(p))
        this.budget(
          paths.reduce((n, p) => n + p.length, 0),
          offset,
        )
        if (name === 'loops') return { paths, nested: true }
        const path: Path = []
        for (const ps of paths) for (const p of ps) push(path, p)
        return single(path)
      }
      case 'shift':
      case 'rotate':
      case 'scale': {
        this.arity(e, name === 'rotate' ? 2 : 3)
        const path = this.path(a[0]),
          x = scalar(1),
          y = scalar(2)
        return points(path.length, (i) => {
          const [u, v] = path[i]
          if (name === 'rotate') return turn([u, v], radians(x))
          return name === 'scale' ? [x * u, y * v] : [x + u, y + v]
        })
      }
      case 'close': {
        this.arity(e, 1)
        const path = this.path(a[0])
        if (path.length < 2 || equal(path[0], path[path.length - 1])) return single(path)
        this.budget(path.length + 1, offset)
        return single([...path, path[0]])
      }
      case 'symmetric': {
        this.arity(e, 2)
        const half = this.path(a[0]),
          axis = a[1].value
        if (a[1].kind !== 'name' || (axis !== 'x' && axis !== 'y'))
          this.fail(a[1].offset, 'profile-axis', 'Expected x or y.', 'Choose the axis to reflect across.')
        this.budget(2 * half.length, offset)
        const path = [...half]
        for (let i = half.length - 1; i >= 0; i--) {
          const [x, y] = half[i]
          push(path, axis === 'x' ? [x, -y] : [-x, y])
        }
        if (path.length > 1 && equal(path[0], path[path.length - 1])) path.pop()
        return single(path)
      }
      case 'radial':
      case 'bolt_circle': {
        const bolt = name === 'bolt_circle'
        this.arity(e, 3, bolt ? 5 : 4)
        const n = this.count(a[bolt ? 0 : 1], 1, profileLimits.copies),
          r = this.positive(a[bolt ? 1 : 2]),
          phase = radians(scalar(bolt ? 4 : 3))
        let base: Path
        if (bolt) {
          const hole = this.positive(a[2]),
            segs = a[3] ? this.count(a[3], 3) : 16
          if (n > 1 && hole >= r * Math.sin(Math.PI / n))
            this.fail(
              offset,
              'profile-overlap',
              'Adjacent bolt holes touch or overlap.',
              'Reduce hole radius or count, or increase the pitch radius.',
            )
          base = points(segs, (i) => polar(hole, hole, (2 * Math.PI * i) / segs)).paths[0]
        } else base = this.path(a[0])
        this.budget(n * base.length, offset)
        const paths = Array.from({ length: n }, (_, i) =>
          base.map(([x, y]) => turn([r + x, y], phase + (2 * Math.PI * i) / n)),
        )
        return { paths, nested: true }
      }
      default:
        return this.fail(
          offset,
          'profile-function',
          'Unknown profile helper “' + name + '”.',
          'Choose a helper from the profile guide or reference an earlier profile.',
        )
    }
  }

  private check(path: Path, offset: number, closed: boolean) {
    const repair = 'Check point order, spacing and the intended outline.'
    const invalid = (why: string) => this.fail(offset, 'invalid-profile', why, repair)
    const n = path.length
    if (n < 2) invalid('A path needs at least two points.')
    const repeats = equal(path[0], path[n - 1])
    const m = repeats ? n - 1 : n
    if (closed && m < 3) invalid('A loop needs at least three distinct points.')
    let twiceArea = 0,
      shortest = Infinity,
      partial = false
    const cross = ([x, y]: XY, b: XY, c: XY) => (b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)
    const edges = closed || repeats ? m : m - 1
    for (let i = 0; i < n; i++) {
      const a = path[i]
      if (a.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e7))
        invalid('Profile coordinates must lie within ±10,000,000 mm.')
      if (i >= edges) continue
      const b = path[(i + 1) % m]
      const length = Math.hypot(a[0] - b[0], a[1] - b[1])
      if (equal(a, b)) invalid('The path contains consecutive identical points.')
      this.smallestEdge = Math.min(this.smallestEdge, length)
      shortest = Math.min(shortest, length)
      twiceArea += cross(path[0], a, b)
      // Strict crossings only. Full topology validation stays in Sculta.
      for (let j = i + 2; j < edges; j++) {
        if (this.tests >= 64_000) {
          partial = true
          break
        }
        this.tests++
        const c = path[j],
          d = path[(j + 1) % m]
        if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
          invalid('The profile crosses itself.')
      }
    }
    if ((closed || repeats) && !twiceArea) invalid('The profile has zero area.')
    return { shortest, partial, outline: closed || repeats }
  }

  bind(name: string, expr: Expr, usedAsOutline: boolean) {
    const shape = this.profile(expr)
    const { paths, nested } = shape
    if (expr.kind === 'name')
      this.budget(
        paths.reduce((n, p) => n + p.length, 0),
        expr.offset,
      )
    const closed =
      usedAsOutline ||
      nested ||
      ['ellipse', 'ngon', 'roundrect', 'slot', 'ibeam', 'channel', 'periodic'].includes(expr.value)
    const checks = paths.map((p) => this.check(p, expr.offset, closed))
    this.shapes.set(name, shape)
    const min: XY = [Infinity, Infinity],
      max: XY = [-Infinity, -Infinity]
    for (const path of paths)
      for (const p of path)
        for (const i of [0, 1] as const) {
          min[i] = Math.min(min[i], p[i])
          max[i] = Math.max(max[i], p[i])
        }
    const validation: 'partial' | 'outline' | 'path' = checks.some((c) => c.partial)
      ? 'partial'
      : checks.every((c) => c.outline)
        ? 'outline'
        : 'path'
    const serialize = (path: Path) => '[' + path.map(([x, y]) => '(' + x + ',' + y + ')').join(',') + ']'
    const text = nested ? '[' + paths.map(serialize).join(',') + ']' : serialize(paths[0])
    return {
      text,
      points: paths.reduce((sum, p) => sum + p.length, 0),
      loops: paths.length,
      boundsMm: { min, max },
      minimumEdgeMm: Math.min(...checks.map((c) => c.shortest)),
      validation,
    }
  }
}
