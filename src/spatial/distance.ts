import { Ray, Triangle, Vector3 } from 'three'
import { boxGap, treeFor, type Branch, type Surface, type Witness, type HitPoint } from './model'

export class Budget {
  tests = 0
  bounds = 0
  box() {
    if (++this.bounds > 24000000)
      throw Error('24 million face bounds. Narrow the pairs or sample fewer times.')
  }
  use() {
    if (++this.tests > 6000000)
      throw Error('Six million triangle comparisons. Narrow the pairs or sample fewer times.')
  }
}

// Scratch vectors are private to the synchronous worker. No allocation per
// triangle pair. Distances use the rendered mesh in world millimetres.
const p = new Vector3(),
  u = new Vector3(),
  v = new Vector3(),
  w = new Vector3()
const ray = new Ray(),
  bary = new Vector3(),
  a = new Triangle(),
  b = new Triangle()
const x = [a.a, a.b, a.c],
  y = [b.a, b.b, b.c]
function read(s: Surface, i: number, to: Vector3[]) {
  const offset = s.order![i] * 3
  for (let n = 0; n < 3; n++) to[n].fromArray(s.points, 3 * s.index[offset + n])
}
const eps = 1e-7
function hit(start: Vector3, end: Vector3, t: Triangle) {
  ray.origin.copy(start)
  const length = ray.direction.subVectors(end, start).length()
  if (length <= eps) return false
  ray.direction.divideScalar(length)
  if (!ray.intersectTriangle(t.a, t.b, t.c, false, p) || p.distanceToSquared(start) > length * length)
    return false
  // After a common rigid rotation, nominally parallel faces can produce
  // a near-zero ray determinant. Verify the witness in full world space.
  return (
    Math.abs(t.getNormal(v).dot(ray.direction)) > 1e-10 &&
    t.closestPointToPoint(p, w).distanceToSquared(p) <= eps * eps
  )
}
function interior(point: Vector3, t: Triangle) {
  t.getBarycoord(point, bary)
  return Math.min(bary.x, bary.y, bary.z) > 1e-8
}
// The constrained closest points lie either inside both edges, at a
// vertex/triangle pair, or on an edge passing through the other triangle.
function edgeInterior(i: number, j: number, pair?: [Vector3, Vector3]) {
  const a = x[i],
    b = y[j]
  u.subVectors(x[(i + 1) % 3], a)
  v.subVectors(y[(j + 1) % 3], b)
  w.subVectors(a, b)
  const A = u.dot(u),
    B = u.dot(v),
    C = v.dot(v),
    D = u.dot(w),
    E = v.dot(w)
  const den = A * C - B * B
  if (den <= 1e-14 * A * C) return Infinity
  const s = (B * E - C * D) / den,
    t = (A * E - B * D) / den
  if (s <= 0 || s >= 1 || t <= 0 || t >= 1) return Infinity
  if (pair) {
    pair[0].copy(a).addScaledVector(u, s)
    pair[1].copy(b).addScaledVector(v, t)
  }
  return w.addScaledVector(u, s).addScaledVector(v, -t).lengthSq()
}
// Negative is a transverse crossing. Zero includes coincident surfaces.
function distance2(best: number) {
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3
    if (hit(x[i], x[j], b)) {
      if (p.distanceTo(x[i]) > eps && p.distanceTo(x[j]) > eps && interior(p, b)) return -1
      best = 0
    }
    if (hit(y[i], y[j], a)) {
      if (p.distanceTo(y[i]) > eps && p.distanceTo(y[j]) > eps && interior(p, a)) return -1
      best = 0
    }
  }
  if (!best) return 0
  for (let i = 0; i < 3; i++) {
    best = Math.min(
      best,
      a.closestPointToPoint(y[i], p).distanceToSquared(y[i]),
      b.closestPointToPoint(x[i], p).distanceToSquared(x[i]),
    )
    for (let j = 0; j < 3; j++) best = Math.min(best, edgeInterior(i, j))
  }
  return best
}

// A signed ray count also works for overlapping, consistently wound
// subparts. Retry rays that pass exactly through a mesh edge. Both
// directions must classify the sample inside to reject boundary contact.
const direction = new Vector3(0.57731, 0.339711, 0.74201).normalize()
function inside(s: Surface, point: Vector3, budget: Budget) {
  if (!s.box.containsPoint(point)) return false
  ray.origin.copy(point)
  let count = 0,
    ambiguous = false
  function countHits(node: Branch) {
    if (ambiguous || !ray.intersectsBox(node.box)) return
    if (node.a && node.b) {
      countHits(node.a)
      countHits(node.b)
      return
    }
    for (let i = node.first; i < node.end; i++) {
      budget.use()
      read(s, i, x)
      if (!ray.intersectTriangle(a.a, a.b, a.c, false, p)) continue
      if (p.distanceToSquared(point) <= eps * eps || !interior(p, a)) {
        ambiguous = true
        return
      }
      count += a.getNormal(v).dot(ray.direction) > 0 ? 1 : -1
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    ray.direction.copy(direction)
    if (pass) ray.direction.set(0.828719, -0.46411, 0.2859).normalize()
    ambiguous = false
    for (let j = 0; j < 2; j++) {
      count = 0
      countHits(treeFor(s))
      if (ambiguous) break
      if (!count) return false
      ray.direction.negate()
    }
    if (!ambiguous) return true
  }
  return false
}
function samplesInside(s: Surface, other: Surface, budget: Budget) {
  const q = new Vector3()
  // Samples are deliberately bounded. Interior points are evidence of
  // overlap, a missed sample cannot establish non-intersection.
  const stride = Math.max(1, Math.floor(s.index.length / 3 / 24))
  for (let i = 0; i < s.index.length / 3; i += stride) {
    read(s, i, y)
    if (inside(other, q.copy(b.a), budget) || inside(other, b.getMidpoint(q), budget)) return true
  }
  return false
}

// Recover the actual feature on just the winning face pair. BVH order is
// independent of original face order and each merged submesh has its own
// local face numbers. Re-read before any solid-interior ray mutates scratch.
type Closest = { gap: number; evidence: string; witness?: Witness }
function where(surface: Surface, sorted: number, pos: Vector3): HitPoint {
  const face = surface.order![sorted]
  const index = surface.components?.findIndex((row) => row.end > face) ?? -1
  const part = index < 0 ? undefined : surface.components![index]
  return {
    point: pos.toArray(),
    face: face - (index > 0 ? surface.components![index - 1].end : 0),
    ...(part ? { component: part.name } : {}),
  }
}
function locate(A: Surface, B: Surface, first: number, second: number, crossing: boolean): Witness {
  read(A, first, x)
  read(B, second, y)
  const left = new Vector3(),
    right = new Vector3()
  const finish = () => ({ a: where(A, first, left), b: where(B, second, right) })
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3
    for (const dir of [true, false]) {
      const vertices = dir ? x : y,
        other = dir ? b : a
      if (!hit(vertices[i], vertices[j], other)) continue
      if (
        crossing &&
        !(p.distanceTo(vertices[i]) > eps && p.distanceTo(vertices[j]) > eps && interior(p, other))
      )
        continue
      left.copy(p)
      right.copy(p)
      return finish()
    }
  }
  let best = Infinity
  function retain(q: Vector3, r: Vector3) {
    const d = q.distanceToSquared(r)
    if (d < best) {
      best = d
      left.copy(q)
      right.copy(r)
    }
  }
  const ends: [Vector3, Vector3] = [new Vector3(), new Vector3()]
  for (let i = 0; i < 3; i++) {
    retain(a.closestPointToPoint(y[i], p), y[i])
    retain(x[i], b.closestPointToPoint(x[i], p))
    for (let j = 0; j < 3; j++) if (edgeInterior(i, j, ends) < best) retain(...ends)
  }
  return finish()
}

// Open searches do not return a finding for a gap beyond the requested
// threshold. Prune separated faces early, still testing for containment.
export function closest(A: Surface, B: Surface, budget: Budget): Closest
export function closest(A: Surface, B: Surface, budget: Budget, limit: number): Closest | undefined
export function closest(A: Surface, B: Surface, budget: Budget, limit = Infinity): Closest | undefined {
  const trace = A.open || B.open
  let first = -1,
    second = -1
  let best = (limit + eps) ** 2
  function visit(left: Branch, right: Branch, gap: number) {
    if (best < 0 || gap * gap > best + eps * eps) return
    const swap = right.a && (!left.a || right.end - right.first > left.end - left.first)
    const branch = swap ? right : left
    if (branch.a && branch.b) {
      const fixed = swap ? left : right
      const u = branch.a,
        v = branch.b
      const near = boxGap(u.box, fixed.box),
        far = boxGap(v.box, fixed.box)
      function descend(child: Branch, d: number) {
        if (swap) visit(fixed, child, d)
        else visit(child, fixed, d)
      }
      if (near <= far) {
        descend(u, near)
        descend(v, far)
      } else {
        descend(v, far)
        descend(u, near)
      }
      return
    }
    for (let i = left.first; i < left.end; i++) {
      read(A, i, x)
      const xmin = Math.min(a.a.x, a.b.x, a.c.x),
        xmax = Math.max(a.a.x, a.b.x, a.c.x)
      const ymin = Math.min(a.a.y, a.b.y, a.c.y),
        ymax = Math.max(a.a.y, a.b.y, a.c.y)
      const zmin = Math.min(a.a.z, a.b.z, a.c.z),
        zmax = Math.max(a.a.z, a.b.z, a.c.z)
      for (let j = right.first; j < right.end; j++) {
        budget.box()
        read(B, j, y)
        const dx = Math.max(0, xmin - Math.max(b.a.x, b.b.x, b.c.x), Math.min(b.a.x, b.b.x, b.c.x) - xmax)
        const dy = Math.max(0, ymin - Math.max(b.a.y, b.b.y, b.c.y), Math.min(b.a.y, b.b.y, b.c.y) - ymax)
        const dz = Math.max(0, zmin - Math.max(b.a.z, b.b.z, b.c.z), Math.min(b.a.z, b.b.z, b.c.z) - zmax)
        if (dx * dx + dy * dy + dz * dz > best + eps * eps) continue
        budget.use()
        const next = distance2(best)
        if (trace && next < best) {
          first = i
          second = j
        }
        best = next
        if (best < 0) return
      }
    }
  }
  visit(treeFor(A), treeFor(B), 0)
  const record = first >= 0 && best <= limit * limit ? { witness: locate(A, B, first, second, best < 0) } : {}
  if (best < 0) return { gap: 0, evidence: 'triangle crossing' as const, ...record }
  // A loose coat, a leaf or an imported character has no certified solid
  // interior. Never infer volume containment from an open living surface.
  if (
    !A.open &&
    !B.open &&
    A.box.intersectsBox(B.box) &&
    (samplesInside(A, B, budget) || samplesInside(B, A, budget))
  )
    return { gap: 0, evidence: 'interior sample' as const }
  return best > limit * limit
    ? undefined
    : { gap: Math.sqrt(best), evidence: 'surface distance' as const, ...record }
}
