import * as T from 'three'
import { worldMatrices } from '../core/motion'
import type { ProxyShape, XYZ } from '../../runtime/format'
import type { Semantic } from './schema'
import type { ExportScene } from './encode'
import { proxyPlan } from './proxyPlan'
import { linearScale, simplify, simplifier } from './detail'
import { indexOf, triangles, type Piece } from './geometry'

type Owner = Pick<ProxyShape, 'id' | 'category' | 'moving' | 'body'>
type Manual = NonNullable<Semantic['proxies']>[number]
const zero: XYZ = [0, 0, 0]
const min = 1e-5
const x90 = new T.Matrix4().makeRotationX(Math.PI / 2)

function pointsOf(pieces: Piece[], visit: (v: T.Vector3) => void) {
  const v = new T.Vector3()
  for (const p of pieces) {
    const position = p.geometry.attributes.position
    for (let i = 0; i < position.count; i++) visit(v.fromBufferAttribute(position, i).applyMatrix4(p.local))
  }
}

function box(owner: Owner, bounds: T.Box3): ProxyShape {
  const size = bounds
    .getSize(new T.Vector3())
    .max(new T.Vector3(min, min, min))
    .toArray()
  return { ...owner, kind: 'box', size, offset: bounds.getCenter(new T.Vector3()).toArray(), rotation: zero }
}

/** Fit a capsule along the longest component axis. For a chosen outer
 * radius, find the shortest straight span that contains every vertex. */
function round(owner: Owner, bounds: T.Box3, pieces: Piece[], kind: 'capsule' | 'sphere'): ProxyShape {
  const center = bounds.getCenter(new T.Vector3())
  const size = bounds.getSize(new T.Vector3()).toArray()
  const axis = size.indexOf(Math.max(...size))
  const radial = (v: T.Vector3) => Math.max(0, v.lengthSq() - v.getComponent(axis) ** 2)
  let r2 = min * min,
    half = min
  pointsOf(pieces, (v) => {
    v.sub(center)
    r2 = Math.max(r2, kind === 'sphere' ? v.lengthSq() : radial(v))
  })
  const radius = Math.sqrt(r2)
  const base = { ...owner, kind, offset: center.toArray(), radius }
  if (kind === 'sphere') return { ...base, rotation: zero }
  pointsOf(pieces, (v) => {
    v.sub(center)
    half = Math.max(half, Math.abs(v.getComponent(axis)) - Math.sqrt(Math.max(0, r2 - radial(v))))
  })
  const rotation: XYZ = axis === 0 ? [0, 90, 0] : axis === 1 ? [-90, 0, 0] : zero
  return { ...base, length: 2 * half, rotation }
}

/** Compound boxes follow disconnected solids, even when Sculta packed
 * them into the same primitive. Weld positions only for connectivity. */
function islands(piece: Piece) {
  const g = piece.geometry,
    position = g.attributes.position
  const boxes = new Map<number, T.Box3>()
  const representative = new Map<string, number>()
  const parent = new Uint32Array(position.count)
  const root = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const p = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    const key = p.x + '/' + p.y + '/' + p.z
    if (!representative.has(key)) representative.set(key, i)
    parent[i] = representative.get(key)!
  }
  for (let i = 0, end = triangles(g) * 3; i < end; i += 3) {
    const a = root(indexOf(g, i))
    parent[root(indexOf(g, i + 1))] = a
    parent[root(indexOf(g, i + 2))] = a
  }
  for (let i = 0; i < position.count; i++) {
    const id = root(i)
    if (!boxes.has(id)) boxes.set(id, new T.Box3())
    if (boxes.size > 32) break
    boxes.get(id)!.expandByPoint(p.fromBufferAttribute(position, i).applyMatrix4(piece.local))
  }
  return [...boxes.values()]
}

function fromManual(owner: Owner, m: Manual): ProxyShape {
  const { position, rotation, ...shape } = m
  return { ...owner, ...shape, offset: position ?? zero, rotation: rotation ?? zero }
}

function primitives() {
  const cube = new T.BoxGeometry(1, 1, 1)
  const ball = new T.SphereGeometry(1, 12, 8)
  const cylinder = new T.CylinderGeometry(1, 1, 1, 12)
  const capsules = new Map<number, T.CapsuleGeometry>()
  return (shape: ProxyShape) => {
    const { size, radius: r = 1, length = 1, height = 1, rotation, offset } = shape
    const [x, y, z] = rotation.map(T.MathUtils.degToRad)
    const local = new T.Matrix4().makeRotationFromEuler(new T.Euler(x, y, z, 'XYZ')).setPosition(...offset)
    if (shape.kind === 'box') return { geometry: cube, local: local.scale(new T.Vector3(...size!)) }
    if (shape.kind === 'sphere') return { geometry: ball, local: local.scale(new T.Vector3(r, r, r)) }
    local.multiply(x90)
    if (shape.kind === 'cylinder')
      return { geometry: cylinder, local: local.scale(new T.Vector3(r, height, r)) }
    const ratio = length / r
    if (!capsules.has(ratio)) capsules.set(ratio, new T.CapsuleGeometry(1, ratio, 4, 12))
    return { geometry: capsules.get(ratio)!, local: local.scale(new T.Vector3(r, r, r)) }
  }
}

async function hull(pieces: Piece[], owner: Owner) {
  const unique = new Map<string, T.Vector3>()
  pointsOf(pieces, (v) => {
    if (unique.size > 8192) return
    const key = v.x + '/' + v.y + '/' + v.z
    if (!unique.has(key)) unique.set(key, v.clone())
  })
  if (unique.size < 4 || unique.size > 8192) return
  // QuickHull needs an initial tetrahedron. Detect flat or collinear
  // proxies before invoking it, including planes away from the origin.
  const points = [...unique.values()]
  const p = points[0],
    tmp = new T.Vector3(),
    axis = new T.Vector3(),
    normal = new T.Vector3()
  for (const q of points) if (tmp.subVectors(q, p).lengthSq() > axis.lengthSq()) axis.copy(tmp)
  const epsilon = axis.length() * 1e-10
  axis.normalize()
  for (const q of points)
    if (tmp.subVectors(q, p).cross(axis).lengthSq() > normal.lengthSq()) normal.copy(tmp)
  if (normal.length() <= epsilon) return
  normal.normalize()
  if (!points.some((q) => Math.abs(tmp.subVectors(q, p).dot(normal)) > epsilon)) return
  const { ConvexGeometry } = await import('three/addons/geometries/ConvexGeometry.js')
  const geometry = new ConvexGeometry(points)
  if (!geometry.attributes.position || triangles(geometry) < 4) return
  let volume = 0
  const attr = geometry.attributes.position,
    a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  for (let i = 0; i < attr.count; i += 3)
    volume += a
      .fromBufferAttribute(attr, i)
      .dot(b.fromBufferAttribute(attr, i + 1).cross(c.fromBufferAttribute(attr, i + 2)))
  if (!Number.isFinite(volume) || Math.abs(volume) < 1e-10) return
  const shape: ProxyShape = { ...owner, kind: 'hull', offset: zero, rotation: zero }
  return { shape, geometry, local: new T.Matrix4() }
}

export async function collisions(input: ExportScene, source: Piece[], warnings: Set<string>) {
  const { doc, scope, options, signal } = input
  const groups = new Map<string, Piece[]>()
  for (const p of source) {
    const parts = groups.get(p.owner) ?? []
    parts.push(p)
    groups.set(p.owner, parts)
  }
  const matrix = worldMatrices(doc, input.frame)
  const fixed = new T.MeshStandardMaterial({ color: '#3abdad', roughness: 0.64 })
  const moving = new T.MeshStandardMaterial({ color: '#fa995d', roughness: 0.6 })
  fixed.name = 'Fixed'
  moving.name = 'Moving'
  const primitive = primitives()
  const pieces: Piece[] = [],
    colliders: ProxyShape[] = []
  let fallback = 0,
    converted = 0,
    trianglesTotal = 0
  // Proxy GLBs use solid diagnostic colors. Avoid exporting the primitive
  // generators' unused UVs or inheriting paint attributes from a static mesh.
  const surfaces = new Map<T.BufferGeometry, T.BufferGeometry>()
  function unpainted(g: T.BufferGeometry) {
    let stripped = surfaces.get(g)
    if (!stripped) {
      stripped = new T.BufferGeometry().setIndex(g.index)
      stripped.setAttribute('position', g.attributes.position)
      if (g.attributes.normal) stripped.setAttribute('normal', g.attributes.normal)
      surfaces.set(g, stripped)
    }
    return stripped
  }
  function add(shape: ProxyShape, geometry: Pick<Piece, 'geometry' | 'local'> = primitive(shape)) {
    if (pieces.length >= 24000 || (trianglesTotal += triangles(geometry.geometry)) > 4_000_000)
      throw Error(
        'Collision exceeds 24,000 shapes or 4 million faces. Filter the collider selection or use boxes.',
      )
    const index = colliders.length
    colliders.push(shape)
    pieces.push({
      owner: shape.id,
      name: shape.kind,
      region: 'proxy-' + index,
      cast: false,
      receive: false,
      material: shape.moving ? moving : fixed,
      local: geometry.local,
      geometry: unpainted(geometry.geometry),
    })
  }
  const optCache = new Map<string, T.BufferGeometry>()
  for (const rule of proxyPlan(doc, scope, options, new Set(groups.keys()))) {
    signal.throwIfAborted()
    const { id, semantic, body, category } = rule
    let kind = rule.kind
    const type =
      body?.type === 'dynamic'
        ? 'dynamic'
        : body?.type === 'kinematic' || scope.moving.has(id)
          ? 'kinematic'
          : 'fixed'
    const owner: Owner = { id, category, moving: type !== 'fixed', body: type }
    const parts = groups.get(id) ?? []
    if (kind === 'manual') {
      if (semantic?.proxies?.length) {
        for (const m of semantic.proxies) add(fromManual(owner, m))
        continue
      }
      let needsMesh = false
      for (const m of body?.colliders ?? []) {
        if (m.kind === 'mesh') needsMesh = true
        else add({ ...owner, ...m })
      }
      if (!needsMesh) continue
      kind = 'mesh'
    }
    if (!parts.length) continue
    if (kind === 'mesh' && owner.moving) {
      kind = 'hull'
      converted++
    }
    if (kind === 'mesh') {
      const opt = await simplifier()
      for (const p of parts) {
        const g = p.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        const extent =
          g.boundingBox!.getSize(new T.Vector3()).length() *
          linearScale(matrix.get(id)!.clone().multiply(p.local))
        const budget = options.maxErrorMm === undefined ? 0.03 : options.maxErrorMm / Math.max(min, extent)
        const key = g.id + '/' + budget
        if (!optCache.has(key)) optCache.set(key, simplify(opt, g, options.ratio ?? 0.18, budget).geometry)
        add(
          { ...owner, kind: 'mesh', offset: zero, rotation: zero },
          { geometry: optCache.get(key)!, local: p.local },
        )
      }
      continue
    }
    if (kind === 'hull') {
      const fitted = await hull(parts, owner)
      if (fitted) {
        add(fitted.shape, { geometry: fitted.geometry, local: fitted.local })
        continue
      }
      fallback++
    }
    if (kind === 'compound') {
      const vertices = parts.reduce((n, p) => n + p.geometry.attributes.position.count, 0)
      const boxes = vertices > 500000 ? [] : parts.flatMap(islands)
      if (boxes.length && boxes.length <= 32) {
        for (const bounds of boxes) add(box(owner, bounds))
        continue
      }
      fallback++
    }
    const bounds = new T.Box3()
    pointsOf(parts, (p) => bounds.expandByPoint(p))
    add(kind === 'sphere' || kind === 'capsule' ? round(owner, bounds, parts, kind) : box(owner, bounds))
  }
  if (!pieces.length)
    throw Error('No collision shapes in this selection. Assign manual proxies or choose an automatic shape.')
  if (fallback)
    warnings.add(
      fallback +
        ' proxies use enclosing boxes for degenerate hulls, over 8,192 unique hull points, over 32 islands or over 500,000 compound vertices.',
    )
  if (converted) warnings.add(converted + ' moving triangle meshes converted to convex collision proxies.')
  return { pieces, colliders }
}
