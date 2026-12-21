import * as T from 'three'
import type { SceneNode } from '../../core/schema'
type Shading = NonNullable<SceneNode['shading']>
export interface NormalSet {
  model: T.Group
  bytes: number
  dispose(): void
}
export const creaseOf = (s: Shading) => (s.mode === 'flat' ? 0 : (s.crease ?? 32))
const width = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(8, 1.6 * n)))
const hash = (x: number, y: number, z = 0) =>
  Math.imul(x, 0x85ebca6b) ^ Math.imul(y, 0x9e3779b1) ^ Math.imul(z, 0xc2b2ae35)
const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1)

/** Exact coordinates join authored UV splits, without spatial tolerances
 * that could fuse a narrow gap. Join corners only across a common edge
 * and only inside the requested dihedral threshold. Isolated point
 * contacts remain separate. The render stream preserves triangle order. */
async function smooth(g: T.BufferGeometry, crease: number, signal: AbortSignal) {
  const pos = g.getAttribute('position'),
    n = pos.count
  if (!n || n % 3 !== 0 || n > 1200000)
    throw Error('Use a triangulated solid with up to 400,000 faces for smoothing.')
  const coords = pos.array as Float32Array
  const bits = new Uint32Array(coords.buffer, coords.byteOffset, coords.length)
  const representative = new Uint32Array(n),
    parent = new Uint32Array(n)
  const table = new Uint32Array(width(n)),
    mask = table.length - 1
  const face = new Float32Array(n),
    angles = new Float32Array(n)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const ab = new T.Vector3(),
    ac = new T.Vector3(),
    normal = new T.Vector3()
  let then = performance.now()
  // Keep the open-address tables bounded even on a pathological input.
  let probes = 0
  const maxProbes = 128 * n + 32768
  function countProbe() {
    if (++probes > maxProbes)
      throw Error(
        'This mesh has too many coincident edges for automatic smoothing. Use source normals or separate the repeated solids.',
      )
  }
  async function pause() {
    await new Promise((resolve) => setTimeout(resolve, 0))
    signal.throwIfAborted()
    then = performance.now()
  }
  // Coordinates here are unquantized float32 positions from Sculta's GLB.
  if (!(coords instanceof Float32Array) || pos.itemSize !== 3)
    throw Error('Smoothing needs unpacked float32 positions.')
  for (let i = 0; i < n; i++) {
    if (!(i % 16384) && performance.now() - then > 8) await pause()
    const p = i * 3
    const x = coords[p],
      y = coords[p + 1],
      z = coords[p + 2]
    const key = hash(x === 0 ? 0 : bits[p], y === 0 ? 0 : bits[p + 1], z === 0 ? 0 : bits[p + 2])
    let slot = (key ^ (key >>> 16)) & mask
    let id = i
    while (table[slot]) {
      countProbe()
      const j = table[slot] - 1,
        k = j * 3
      if (x === coords[k] && y === coords[k + 1] && z === coords[k + 2]) {
        id = j
        break
      }
      slot = (slot + 1) & mask
    }
    table[slot] = id + 1
    representative[i] = id
    parent[i] = i
  }
  table.fill(0)
  const root = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const join = (x: number, y: number) => {
    parent[root(x)] = root(y)
  }
  const cos = Math.cos((crease * Math.PI) / 180) - 1e-7
  for (let i = 0; i < n; i += 3) {
    if (!(i % 12288) && performance.now() - then > 8) await pause()
    a.fromBufferAttribute(pos, i)
    b.fromBufferAttribute(pos, i + 1)
    c.fromBufferAttribute(pos, i + 2)
    ab.subVectors(b, a)
    ac.subVectors(c, a)
    normal.crossVectors(ab, ac)
    const area = normal.length()
    if (!area) continue
    normal.divideScalar(area).toArray(face, i)
    angles[i] = Math.atan2(area, ab.dot(ac))
    angles[i + 1] = Math.atan2(area, ab.lengthSq() - ab.dot(ac))
    angles[i + 2] = Math.max(0, Math.PI - angles[i] - angles[i + 1])
    for (let j = i; j < i + 3; j++) {
      const k = next(j),
        x = representative[j],
        y = representative[k]
      if (x === y) continue
      const h = hash(Math.min(x, y), Math.max(x, y))
      let slot = (h ^ (h >>> 16)) & mask
      while (table[slot]) {
        countProbe()
        const left = table[slot] - 1,
          right = next(left)
        if (representative[left] === y && representative[right] === x) {
          const offset = left - (left % 3)
          if (normal.x * face[offset] + normal.y * face[offset + 1] + normal.z * face[offset + 2] >= cos) {
            join(j, right)
            join(k, left)
          }
          break
        }
        slot = (slot + 1) & mask
      }
      table[slot] = j + 1
    }
  }
  const sums = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    if (!(i % 32768) && performance.now() - then > 8) await pause()
    const at = root(i) * 3,
      f = i - (i % 3)
    for (let c = 0; c < 3; c++) sums[at + c] += angles[i] * face[f + c]
  }
  const out = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    if (!(i % 32768) && performance.now() - then > 8) await pause()
    normal.fromArray(sums, root(i) * 3)
    if (normal.lengthSq() < 1e-14) normal.fromArray(face, i - (i % 3))
    normal.normalize().toArray(out, 3 * i)
  }
  g.setAttribute('normal', new T.BufferAttribute(out, 3))
}
export async function shadeGeometry(source: T.BufferGeometry, crease: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const g = source.index ? source.toNonIndexed() : source.clone()
  try {
    g.name = source.name
    g.deleteAttribute('tangent')
    if (!crease) g.computeVertexNormals()
    else await smooth(g, crease, signal)
    signal.throwIfAborted()
    return g
  } catch (e) {
    g.dispose()
    throw e
  }
}
export async function shade(
  model: T.Group,
  crease: number,
  available: number,
  signal: AbortSignal,
): Promise<NormalSet> {
  const result = model.clone()
  const parts: T.Mesh[] = []
  result.traverse((o) => {
    if (o instanceof T.Mesh) parts.push(o)
  })
  const owned = new Map<T.BufferGeometry, T.BufferGeometry>()
  const dispose = () => {
    for (const g of owned.values()) g.dispose()
    owned.clear()
  }
  let bytes = 0
  try {
    for (const part of parts) {
      const g = part.geometry as T.BufferGeometry
      if (!owned.has(g)) {
        const perVertex = Object.entries(g.attributes).reduce(
          (s, [key, a]) =>
            s + (['normal', 'tangent'].includes(key) ? 0 : a.itemSize * a.array.BYTES_PER_ELEMENT),
          12,
        )
        bytes += perVertex * (g.index?.count ?? g.attributes.position.count)
        if (bytes > available)
          throw Error(
            'Render buffers exceed 160 MiB. Share crease settings, lower segment counts or use source normals.',
          )
        owned.set(g, await shadeGeometry(g, crease, signal))
      }
      part.geometry = owned.get(g)!
    }
    return { model: result, bytes, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
