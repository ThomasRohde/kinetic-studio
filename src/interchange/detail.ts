import * as T from 'three'
import { plan } from '../core/graph'
import type { DetailLevel } from './schema'
import type { ExportScene } from './encode'
import { expanded } from './hierarchy'
import { compact, cost, indexOf, triangles, type Piece } from './geometry'
import { geometryLimit, reduction } from './plan'

type Simplifier = typeof import('three/addons/libs/meshopt_simplifier.module.js').MeshoptSimplifier
export async function simplifier() {
  const { MeshoptSimplifier: opt } = await import('three/addons/libs/meshopt_simplifier.module.js')
  if (!opt.supported) throw Error('This browser cannot run the mesh simplifier. Choose full detail.')
  await opt.ready
  return opt
}

/** No welding across coincident hard edges. The simplifier retains original
 * vertices, keeps topology and open boundaries, and scores normal and UV
 * changes alongside the position metric. Never use a sloppy fallback. */
export function simplify(opt: Simplifier, g: T.BufferGeometry, ratio: number, relativeError: number) {
  const count = 3 * triangles(g)
  const target = 3 * Math.max(12, Math.floor((count * ratio) / 3))
  const retain = { geometry: g, relativeError: 0 }
  if (target >= count) return retain
  if (count > 3_000_000)
    throw Error(
      'An individual primitive exceeds one million faces. Preserve this part at full detail or reduce its source.',
    )
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = indexOf(g, i)
  const src = g.attributes.position
  const p =
    src.array instanceof Float32Array && src.itemSize === 3
      ? src.array
      : Float32Array.from({ length: src.count * 3 }, (_, i) => src.getComponent(Math.floor(i / 3), i % 3))
  const scale = opt.getScale(p, 3)
  if (!(scale > 0)) return retain
  const channels: [T.BufferAttribute | T.InterleavedBufferAttribute, number][] = []
  if (g.attributes.normal) channels.push([g.attributes.normal, 0.045])
  if (g.attributes.uv) channels.push([g.attributes.uv, 0.4])
  if (g.attributes.color) channels.push([g.attributes.color, 0.25])
  const weights = channels.flatMap(([a, weight]) => Array<number>(a.itemSize).fill(weight))
  const stride = weights.length
  if (!stride) return retain
  const attributes = new Float32Array(src.count * stride)
  for (let i = 0, k = 0; i < src.count; i++)
    for (const [a] of channels) for (let j = 0; j < a.itemSize; j++) attributes[k++] = a.getComponent(i, j)
  const [out, error] = opt.simplifyWithAttributes(
    indices,
    p,
    3,
    attributes,
    stride,
    weights,
    null,
    target,
    Math.min(relativeError, 1),
    ['LockBorder', 'Regularize'],
  )
  if (out.length < 3 || out.length >= count || error > relativeError + 1e-8) return retain
  return { geometry: compact(g, out), relativeError: error }
}

function scales({ doc, frame, take }: ExportScene) {
  const local = new Map<string, number>(),
    world = new Map<string, number>()
  for (const c of take?.channels ?? [])
    if (c.property === 'scale')
      local.set(
        c.id,
        c.values.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
      )
  for (const n of plan(doc).parentsFirst) {
    const s = Math.max(...frame.transforms.get(n.id)!.scale, local.get(n.id) ?? 0)
    world.set(n.id, s * (n.parentId ? world.get(n.parentId)! : 1))
  }
  return world
}

export function linearScale(m: T.Matrix4) {
  const x = new T.Vector3().setFromMatrixColumn(m, 0),
    y = new T.Vector3().setFromMatrixColumn(m, 1),
    z = new T.Vector3().setFromMatrixColumn(m, 2)
  const max = m.getMaxScaleOnAxis()
  const shear = Math.abs(x.dot(y)) + Math.abs(y.dot(z)) + Math.abs(z.dot(x))
  return shear > max * max * 1e-8 ? Math.sqrt(x.lengthSq() + y.lengthSq() + z.lengthSq()) : max
}

export async function detail(input: ExportScene, source: Piece[], level: DetailLevel) {
  if (level === 'full') return { pieces: source, errorMm: 0, suppressed: 0 }
  const { doc, scope, options, signal } = input
  const opt = await simplifier()
  const { ratio, maxErrorMm } = reduction(options, level)
  const world = scales(input)
  const important = [...(options.preserveIds ?? []), ...(options.separateIds ?? [])]
  for (const a of input.model.actions ?? []) for (const b of a.bindings) important.push(b.partId)
  const omit = [...(options.suppressIds ?? [])]
  for (const n of doc.nodes) {
    const s = n.semantic
    if (
      s?.lod === 'preserve' ||
      s?.interactionId ||
      s?.independent ||
      s?.point ||
      s?.jointAxis ||
      (options.optimization && s?.collision && s.collision !== 'none')
    )
      important.push(n.id)
    if (s?.lod === 'near' || (s?.lod === 'medium' && level === 'distant')) omit.push(n.id)
  }
  const preserve = expanded(doc, important)
  for (const a of doc.attachments ?? []) preserve.add(a.targetId)
  for (const id of scope.targets) preserve.add(id)
  const skip = expanded(doc, omit)
  const suppressed = new Set<string>()
  const cache = new Map<string, ReturnType<typeof simplify>>()
  const pieces: Piece[] = []
  let errorMm = 0,
    bytes = 0
  for (const piece of source) {
    signal.throwIfAborted()
    const { geometry: g, owner } = piece
    if (preserve.has(owner)) {
      pieces.push(piece)
      continue
    }
    if (skip.has(owner)) {
      suppressed.add(owner)
      continue
    }
    if (!g.boundingBox) g.computeBoundingBox()
    const size = g.boundingBox!.getSize(new T.Vector3()).toArray()
    const longest = Math.max(...size)
    const minor = Math.min(...size.filter((x) => x > 0))
    const extent = longest * linearScale(piece.local) * world.get(owner)!
    if (!extent || ratio >= 1 || triangles(g) <= 12) {
      pieces.push(piece)
      continue
    }
    const relative =
      level === 'medium'
        ? Math.min(0.008, (0.06 * minor) / longest)
        : Math.min(0.035, (0.18 * minor) / longest)
    const budget = maxErrorMm === undefined ? relative : Math.min(1, maxErrorMm / extent)
    const key = g.id + '/' + budget
    let result = cache.get(key)
    if (!result) {
      result = simplify(opt, g, ratio, budget)
      cache.set(key, result)
      if (result.geometry !== g && (bytes += cost(result.geometry)) > geometryLimit)
        throw Error(
          'Too many unique reduced meshes. Reduce the number of scales or use the automatic error budget.',
        )
    }
    errorMm = Math.max(errorMm, result.relativeError * extent)
    pieces.push({ ...piece, geometry: result.geometry })
  }
  return { pieces, errorMm, suppressed: suppressed.size }
}
