import * as T from 'three'
import { restoreSnapshot, type Snapshot } from '../render/snapshot'
import { embedSurfaces } from '../render/surfaces/export'
import { geometryCost, geometryLimit } from './plan'

export type Piece = {
  owner: string
  name: string
  region?: string
  local: T.Matrix4
  cast: boolean
  receive: boolean
  geometry: T.BufferGeometry
  material: T.MeshStandardMaterial
}
export function triangles(g: T.BufferGeometry) {
  return (g.index?.count ?? g.attributes.position.count) / 3
}
export function cost(g: T.BufferGeometry) {
  return Object.values(g.attributes).reduce(
    (sum, a) => sum + a.array.byteLength,
    g.index?.array.byteLength ?? 0,
  )
}
export function indexOf(g: T.BufferGeometry, i: number) {
  return g.index ? g.index.getX(i) : i
}
export function indexArray(count: number, vertices: number) {
  return vertices > 65535 ? new Uint32Array(count) : new Uint16Array(count)
}
export function createAttribute(a: T.BufferAttribute | T.InterleavedBufferAttribute, vertices: number) {
  const values = new (a.array.constructor as T.TypedArrayConstructor)(a.itemSize * vertices)
  return new T.BufferAttribute(values, a.itemSize, a.normalized)
}

/** Attribute copies always use the source's native component representation.
 * A seam is two separate vertices even when their positions are identical. */
export function compact(g: T.BufferGeometry, indices: ArrayLike<number>) {
  const copy = new T.BufferGeometry()
  const remap = new Map<number, number>()
  for (let i = 0; i < indices.length; i++) if (!remap.has(indices[i])) remap.set(indices[i], remap.size)
  const index = indexArray(indices.length, remap.size)
  for (let i = 0; i < index.length; i++) index[i] = remap.get(indices[i])!
  copy.setIndex(new T.BufferAttribute(index, 1))
  for (const [name, a] of Object.entries(g.attributes)) {
    const attr = createAttribute(a, remap.size)
    const w = a.itemSize
    for (const [old, id] of remap) for (let j = 0; j < w; j++) attr.array[id * w + j] = a.array[old * w + j]
    copy.setAttribute(name, attr)
  }
  return copy
}

function materialGroup(source: T.BufferGeometry, start: number, count: number) {
  if (start === 0 && count === triangles(source) * 3) return source
  const indices = new Uint32Array(count)
  for (let i = 0; i < count; i++) indices[i] = indexOf(source, start + i)
  return compact(source, indices)
}

function portable(g: T.BufferGeometry, material: T.MeshStandardMaterial) {
  let copy = g
  if (material.flatShading) {
    copy = g.index ? g.toNonIndexed() : g.clone()
    copy.computeVertexNormals()
  }
  if (!material.vertexColors && g.hasAttribute('color')) {
    if (g === copy) {
      copy = new T.BufferGeometry()
      copy.setIndex(g.index)
      for (const [name, a] of Object.entries(g.attributes)) copy.setAttribute(name, a)
    }
    copy.deleteAttribute('color')
  }
  return copy
}

/** One material per primitive ensures independent UV mapping, render state
 * and LOD boundaries even when the input uses a multi-material index. */
export async function restorePieces(source: Snapshot, signal: AbortSignal, withSurfaces = true) {
  const privateCopy = restoreSnapshot(source)
  const group = new T.Group()
  const prepared = new Map<string, T.BufferGeometry>()
  const rows: { owner: string; local: T.Matrix4; mesh: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> }[] =
    []
  let bytes = 0
  for (const { owner, local, mesh } of privateCopy.meshes) {
    const materials = [mesh.material].flat()
    const g = mesh.geometry
    const sections =
      Array.isArray(mesh.material) && g.groups.length
        ? g.groups
        : [{ start: 0, count: triangles(g) * 3, materialIndex: 0 }]
    for (const { start, count, materialIndex } of sections) {
      const m = materials[materialIndex ?? 0]
      if (!m?.visible || !count) continue
      if (rows.length >= 24000 || start % 3 || count % 3 || count + start > triangles(g) * 3)
        throw Error(
          'Too many or invalid material regions on "' + owner + '". Simplify its solid before export.',
        )
      const key = [g.id, start, count, m.vertexColors, m.flatShading].join('/')
      let geometry = prepared.get(key)
      if (!geometry) {
        geometry = portable(materialGroup(g, start, count), m)
        if ((bytes += cost(geometry)) > geometryLimit)
          throw Error(
            'GLB exceeds 160 MiB of surface geometry. Reduce the number of unique UVs or flat faces.',
          )
        prepared.set(key, geometry)
      }
      const view = new T.Mesh(geometry, m)
      view.name = mesh.name
      view.userData.kineticRegion = mesh.userData.kineticRegion
      view.castShadow = mesh.castShadow
      view.receiveShadow = mesh.receiveShadow
      group.add(view)
      rows.push({ owner, local, mesh: view })
    }
  }
  if (withSurfaces)
    await embedSurfaces(group, geometryLimit - Math.max(bytes, geometryCost(source).geometry), signal)
  const pieces: Piece[] = rows.map(({ owner, local, mesh }) => ({
    owner,
    local,
    geometry: mesh.geometry,
    material: mesh.material,
    name: mesh.name,
    cast: mesh.castShadow,
    receive: mesh.receiveShadow,
    region: mesh.userData.kineticRegion,
  }))
  return { pieces, dispose: privateCopy.dispose }
}

/** Enforce the vertex cap for an individual large source. An intact
 * triangle always stays in one fragment. Preserve all face attributes. */
export function fragment(g: T.BufferGeometry, maximum: number) {
  if (g.attributes.position.count <= maximum) return [g]
  const fragments: T.BufferGeometry[] = []
  let vertices = new Set<number>(),
    indices: number[] = []
  const length = triangles(g) * 3
  for (let i = 0; i < length; i += 3) {
    if (vertices.size > maximum - 3) {
      fragments.push(compact(g, indices))
      vertices = new Set()
      indices = []
    }
    for (let j = 0; j < 3; j++) {
      const index = indexOf(g, i + j)
      vertices.add(index)
      indices.push(index)
    }
  }
  if (indices.length) fragments.push(compact(g, indices))
  return fragments
}
