import * as T from 'three'
import { generateTangents } from 'three/addons/libs/mikktspace.module.js'
import { cost, createAttribute, indexArray, triangles, type Piece } from './geometry'
import { geometryLimit } from './plan'
import { geometryLimits } from '../geometry/limits'

// MikkTSpace expects one float record per corner. Keep face order intact,
// including on mirrored islands. The exporter works on private UV charts.
function corners(g: T.BufferGeometry, name: string, width: number) {
  const a = g.getAttribute(name)
  if (!a || a.itemSize !== width)
    throw Error('Normal mapping requires positions, normals and UV coordinates.')
  if (!g.index && a instanceof T.BufferAttribute && a.array instanceof Float32Array) return a.array
  const n = g.index?.count ?? a.count,
    data = new Float32Array(n * width)
  for (let i = 0, k = 0; i < n; i++) {
    const j = g.index ? g.index.getX(i) : i
    for (let c = 0; c < width; c++) data[k++] = a.getComponent(j, c)
  }
  return data
}

// UV projection onto an edge can collapse a whole chart to a line. Stay
// orthogonal even on corners for which no UV derivative can be recovered.
function orthogonal(t: T.Vector3, n: T.Vector3) {
  t.addScaledVector(n, -t.dot(n))
  if (!(t.lengthSq() > 1e-14) || !Number.isFinite(t.lengthSq())) {
    if (Math.abs(n.x) < 0.8) t.set(1, 0, 0)
    else t.set(0, 1, 0)
    t.addScaledVector(n, -t.dot(n))
  }
  return t.normalize()
}

export function tangentChart(g: T.BufferGeometry) {
  if (triangles(g) > geometryLimits.triangles)
    throw Error('Split oversized normal-mapped regions before exporting.')
  const p = corners(g, 'position', 3),
    normals = corners(g, 'normal', 3),
    uv = corners(g, 'uv', 2)
  const data = generateTangents(p, normals, uv)
  const t = new T.Vector3(),
    n = new T.Vector3()
  for (let i = 0; i < data.length; i += 12) {
    // Top-origin normal maps. GLTFLoader corrects the green channel only
    // for derivative tangents. Use Three's glTF sign when writing the frame.
    // Degenerate UVs can inherit different signs. Keep one sign per triangle.
    const sign = data[i + 3] + data[i + 7] + data[i + 11] > 0 ? -1 : 1
    for (let k = i; k < i + 12; k += 4) {
      n.fromArray(normals, (3 * k) / 4).normalize()
      orthogonal(t.fromArray(data, k), n).toArray(data, k)
      data[k + 3] = sign
    }
  }
  const out = new T.BufferGeometry()
  out.name = g.name
  out.groups = g.groups.map((group) => ({ ...group }))
  const index = g.index
  const count = g.attributes.position.count
  // Keep the original index whenever possible. A mirrored corner may need
  // a different tangent even if position, UV and normal shared one vertex.
  const first = new Int32Array(count).fill(-1)
  const split: number[] = []
  if (index) {
    for (let i = 0; i < index.count; i++) {
      const v = index.getX(i),
        a = first[v],
        b = i * 4
      if (a < 0) first[v] = b
      else if (
        data[a] !== data[b] ||
        data[a + 1] !== data[b + 1] ||
        data[a + 2] !== data[b + 2] ||
        data[a + 3] !== data[b + 3]
      )
        split.push(i)
    }
  }
  const vertices = count + split.length
  for (const [name, src] of Object.entries(g.attributes)) {
    if (name === 'tangent') continue
    if (!split.length) {
      out.setAttribute(name, src)
      continue
    }
    const a = createAttribute(src, vertices)
    const w = a.itemSize
    for (let i = 0; i < vertices; i++) {
      const j = i < count ? i : index!.getX(split[i - count])
      for (let k = 0; k < w; k++) a.setComponent(i, k, src.getComponent(j, k))
    }
    out.setAttribute(name, a)
  }
  let tangent = data
  out.setIndex(index)
  if (index) {
    if (split.length) {
      const ids = indexArray(index.count, vertices)
      ids.set(index.array)
      for (let i = 0; i < split.length; i++) ids[split[i]] = count + i
      out.setIndex(new T.BufferAttribute(ids, 1))
    }
    tangent = new Float32Array(vertices * 4)
    for (let i = 0; i < vertices; i++) {
      const k = i < count ? first[i] : 4 * split[i - count]
      if (k < 0) {
        n.fromBufferAttribute(g.attributes.normal, i).normalize()
        orthogonal(t.set(0, 0, 0), n).toArray(tangent, 4 * i)
        tangent[4 * i + 3] = 1
      } else {
        for (let j = 0; j < 4; j++) tangent[4 * i + j] = data[k + j]
      }
    }
  }
  out.setAttribute('tangent', new T.BufferAttribute(tangent, 4))
  return out
}

/** Fit after reduction and UV transforms, before slicing and rigid batching.
 * Share the chart across linked users of a finish and across material IDs. */
export async function normalCharts(pieces: Piece[], signal: AbortSignal) {
  const known = new Map<T.BufferGeometry, T.BufferGeometry>()
  const mapped = new Map<T.MeshStandardMaterial, T.MeshStandardMaterial>()
  let bytes = 0,
    last = performance.now()
  const result: Piece[] = []
  for (const piece of pieces) {
    signal.throwIfAborted()
    if (!piece.material.normalMap) {
      result.push(piece)
      continue
    }
    const source = piece.geometry
    let geometry = known.get(source)
    if (!geometry) {
      if (performance.now() - last > 16) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        last = performance.now()
      }
      geometry = tangentChart(source)
      if ((bytes += cost(geometry)) > geometryLimit)
        throw Error(
          'Normal-mapped geometry exceeds 160 MiB. Share UV settings, lower surface detail or export fewer parts.',
        )
      known.set(source, geometry)
    }
    let material = mapped.get(piece.material)
    if (!material) {
      material = piece.material.clone()
      // Tangent.w now carries the chart orientation. The negative Y scale
      // belongs only to the live derivative shader. Keeping it would cause
      // GLTFExporter to try a second green flip on an unencoded DataTexture.
      material.normalScale.y = Math.abs(material.normalScale.y)
      mapped.set(piece.material, material)
    }
    result.push({ ...piece, geometry, material })
  }
  return result
}
