import * as T from 'three'
import type { SourceRange } from '../../runtime/format'
import type { Hierarchy } from './hierarchy'
import { cost, createAttribute, fragment, indexArray, indexOf, triangles, type Piece } from './geometry'
import { geometryLimit } from './plan'
import { instances, decisions, type Policy } from './optimize'

type Group = { frame: T.Group; parts: Piece[]; size: number }

function signature(piece: Piece, frame: T.Group) {
  const { geometry, material, cast, receive } = piece
  const attributes = Object.keys(geometry.attributes)
    .sort()
    .map((key) => {
      const a = geometry.attributes[key]
      return [key, a.itemSize, a.array.constructor.name, a.normalized]
    })
  return JSON.stringify([frame.id, material.uuid, cast, receive, attributes])
}

function drawGroups(dest: Hierarchy['dest'], sources: Piece[], cap: number, all: boolean) {
  const groups = new Map<string, Group>()
  const fragments = new Map<T.BufferGeometry, T.BufferGeometry[]>()
  let draws = 0
  for (const piece of sources) {
    const d = dest.get(piece.owner)
    if (!d) throw Error('Missing local frame for "' + piece.owner + '". Refresh the scene before export.')
    const { geometry, material } = piece
    const independent =
      all || material.transparent || (material instanceof T.MeshPhysicalMaterial && material.transmission > 0)
    // A solid can itself have children. Keep its material editable even
    // when an unprotected child uses precisely the same material.
    const key = independent ? 'individual/' + draws : signature(piece, d.frame) + (d.separate ? '/owner' : '')
    const group = groups.get(key) ?? { frame: d.frame, parts: [], size: 0 }
    const local = piece.local.clone().premultiply(d.matrix)
    if (!fragments.has(geometry)) fragments.set(geometry, all ? [geometry] : fragment(geometry, cap))
    for (const part of fragments.get(geometry)!) {
      if (++draws > 64000)
        throw Error('Too many mesh fragments. Increase the batch size or export fewer solids.')
      group.parts.push({ ...piece, geometry: part, local })
      group.size += part.attributes.position.count
    }
    groups.set(key, group)
  }
  return groups.values()
}

function center(piece: Piece) {
  const g = piece.geometry
  if (!g.boundingBox) g.computeBoundingBox()
  return g.boundingBox!.getCenter(new T.Vector3()).applyMatrix4(piece.local)
}

/** Spatial partitions are made within a motion frame. Bisect oversized
 * draws on the longest local axis. Large sparse groups get one additional
 * separation at an empty gap to avoid one world-size culling volume. */
function partition(group: Group, cap: number, emit: (parts: Piece[]) => void, splitGap = true) {
  if (group.parts.length < 2 || (group.size <= cap && (!splitGap || group.parts.length < 128))) {
    emit(group.parts)
    return
  }
  const centroids = group.parts.map((piece) => ({ piece, p: center(piece) }))
  const span = new T.Box3().setFromPoints(centroids.map((c) => c.p)).getSize(new T.Vector3())
  const axis = span.x >= span.y && span.x >= span.z ? 'x' : span.y >= span.z ? 'y' : 'z'
  centroids.sort((a, b) => a.p[axis] - b.p[axis])
  let at = 0,
    size = 0,
    gap = 0,
    gapIndex = 0,
    gapSize = 0
  for (let i = 1; i < centroids.length; i++) {
    size += centroids[i - 1].piece.geometry.attributes.position.count
    if (!at && size >= group.size * 0.5) at = i
    const separation = centroids[i].p[axis] - centroids[i - 1].p[axis]
    if (separation > gap) {
      gap = separation
      gapIndex = i
      gapSize = size
    }
  }
  if (splitGap && gap > span[axis] * 0.22) at = gapIndex
  else if (group.size <= cap) {
    emit(group.parts)
    return
  }
  if (!at) at = centroids.length - 1
  const parts = centroids.map(({ piece }) => piece)
  const left = parts.slice(0, at)
  size = at === gapIndex ? gapSize : left.reduce((n, p) => n + p.geometry.attributes.position.count, 0)
  partition({ frame: group.frame, parts: left, size }, cap, emit, false)
  partition({ frame: group.frame, parts: parts.slice(at), size: group.size - size }, cap, emit, false)
}

/** The local transform may contain shear from rotated nonuniform scales.
 * Transform normals with the inverse transpose, tangents with the linear
 * transform and correct both the winding and handedness on reflection. */
function combine(parts: Piece[], vertices: number, faces: number) {
  const result = new T.BufferGeometry()
  const index = indexArray(3 * faces, vertices)
  result.setIndex(new T.BufferAttribute(index, 1))
  for (const [name, attr] of Object.entries(parts[0].geometry.attributes))
    result.setAttribute(name, createAttribute(attr, vertices))
  let start = 0,
    cursor = 0
  const normalMatrix = new T.Matrix3(),
    v = new T.Vector3()
  for (const { geometry, local } of parts) {
    const count = geometry.attributes.position.count
    const reversed = local.determinant() < 0
    normalMatrix.getNormalMatrix(local)
    for (const [name, src] of Object.entries(geometry.attributes)) {
      const dst = result.attributes[name]
      if (name !== 'position' && name !== 'normal' && name !== 'tangent') {
        dst.array.set(src.array, start * src.itemSize)
        continue
      }
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(src, i)
        if (name === 'position') v.applyMatrix4(local)
        else if (name === 'normal') v.applyNormalMatrix(normalMatrix)
        else {
          v.transformDirection(local)
          dst.setW(start + i, src.getW(i) * (reversed ? -1 : 1))
        }
        dst.setXYZ(start + i, v.x, v.y, v.z)
      }
    }
    for (let i = 0, end = triangles(geometry) * 3; i < end; i += 3) {
      index[cursor++] = start + indexOf(geometry, i)
      index[cursor++] = start + indexOf(geometry, reversed ? i + 2 : i + 1)
      index[cursor++] = start + indexOf(geometry, reversed ? i + 1 : i + 2)
    }
    start += count
  }
  return result
}

export function assemble(h: Hierarchy, sources: Piece[], cap: number, all = false, policy?: Policy) {
  const choices = decisions()
  const shared = new Map<string, T.BufferGeometry>()
  const unique = new Set<T.BufferGeometry>()
  const materials = new Set<T.Material>()
  const owners = new Set<string>()
  let geometryBytes = 0,
    draws = 0,
    faces = 0,
    vertices = 0
  const matrix = new T.Matrix4(),
    p = new T.Vector3(),
    q = new T.Quaternion(),
    s = new T.Vector3()
  for (const group of drawGroups(h.dest, sources, cap, all)) {
    partition(group, cap, (parts) => {
      if (policy && !all) {
        parts = instances(parts, policy, choices, (items) => {
          const first = items[0],
            g = first.geometry
          const mesh = new T.InstancedMesh(g, first.material, items.length)
          const count = g.attributes.position.count,
            nf = triangles(g)
          if (!unique.has(g)) {
            geometryBytes += cost(g)
            unique.add(g)
          }
          if (geometryBytes + choices.instanceBytes > geometryLimit)
            throw Error('Instance data exceeds 160 MiB. Reduce the export selection.')
          mesh.name = first.name + ' × ' + items.length
          mesh.castShadow = first.cast
          mesh.receiveShadow = first.receive
          mesh.userData.kineticInstances = true
          mesh.userData.kineticShadows = [first.cast, first.receive]
          mesh.userData.sourceRanges = items.map(({ owner, region, local }, i) => {
            mesh.setMatrixAt(i, local)
            owners.add(owner)
            const r: SourceRange = [owner, 0, count, 0, nf]
            if (region) r.push(region)
            return r
          })
          group.frame.add(mesh)
          materials.add(first.material)
          draws++
          faces += nf * items.length
          vertices += count * items.length
        })
        if (!parts.length) return
      }
      if (parts.length > 1) choices.rigidDraws++
      else choices.retainedDraws++
      const first = parts[0],
        local = first.local
      const ranges: SourceRange[] = []
      let nv = 0,
        nf = 0
      for (const { owner, geometry, region } of parts) {
        const count = geometry.attributes.position.count,
          faces = triangles(geometry)
        const range: SourceRange = [owner, nv, count, nf, faces]
        if (region) range.push(region)
        ranges.push(range)
        owners.add(owner)
        nv += count
        nf += faces
      }
      // A single instance with an exact TRS can keep shared source buffers.
      // glTF has no shear channel. In that case bake the complete matrix.
      let direct = parts.length === 1 && local.determinant() > 0
      if (direct) {
        local.decompose(p, q, s)
        matrix.compose(p, q, s)
        direct = local.elements.every(
          (x, i) => Math.abs(x - matrix.elements[i]) <= 1e-10 * Math.max(1, Math.abs(x)),
        )
      }
      let g = first.geometry
      if (!direct) {
        const key = parts.map((part) => part.geometry.id + ':' + part.local.elements.join(',')).join('|')
        if (!shared.has(key)) {
          const estimate = parts.reduce((sum, p) => sum + cost(p.geometry), 0)
          if (estimate + geometryBytes > geometryLimit)
            throw Error(
              'Batched geometry exceeds 160 MiB. Keep repeated parts separate or use articulated GLB.',
            )
          shared.set(key, combine(parts, nv, nf))
        }
        g = shared.get(key)!
      }
      if (!unique.has(g)) {
        geometryBytes += cost(g)
        unique.add(g)
        if (geometryBytes > geometryLimit)
          throw Error('Export exceeds 160 MiB of unique geometry. Reduce detail or hide solids.')
      }
      const mesh = new T.Mesh(g, first.material)
      if (direct) {
        mesh.position.copy(p)
        mesh.scale.copy(s)
        mesh.quaternion.copy(q)
      }
      mesh.name = parts.length === 1 ? first.name : (first.material.name || 'Rigid') + ' · ' + parts.length
      mesh.castShadow = first.cast
      mesh.receiveShadow = first.receive
      mesh.userData.sourceRanges = ranges
      mesh.userData.kineticShadows = [first.cast, first.receive]
      if (parts.length === 1 && first.region) mesh.userData.kineticRegion = first.region
      group.frame.add(mesh)
      materials.add(first.material)
      draws++
      faces += nf
      vertices += nv
    })
  }
  return {
    draws,
    triangles: faces,
    vertices,
    solids: owners.size,
    materials: materials.size,
    geometryBytes: geometryBytes + choices.instanceBytes,
    choices: policy ? choices : undefined,
    geometries: unique.size,
    retained: h.anchors.size,
  }
}
