import * as T from 'three'
import type { Axis, Vec3 } from '../core/schema'
import type { GeometryDiagnostics } from '../geometry'
import { machined } from './finish'

type Asset = { model: T.Group; diagnostics: GeometryDiagnostics }

export function reflectedGeometry(input: T.BufferGeometry, reflection: T.Matrix4) {
  const g = input.clone().applyMatrix4(reflection)
  const tangent = g.getAttribute('tangent')
  if (tangent) for (let j = 0; j < tangent.count; j++) tangent.setW(j, -tangent.getW(j))
  // Keep attributes (including discontinuous UVs and vertex colours) attached
  // to their original vertices. Reverse each face within its material group.
  if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i))
  const index = g.index!
  for (let i = 1; i < index.count; i += 3) {
    const j = index.getX(i)
    index.setX(i, index.getX(i + 1))
    index.setX(i + 1, j)
  }
  return g
}

/** Reflect the assembled solid once in its millimetre basis. Conjugate
 * every local transform L by the same F. Interior reflections cancel:
 * (F A F)(F B F)(F v) = F A B v. Even nested instances retain positive
 * scales, and glTF, projection, picking and physics see identical triangles. */
export function reflectedAsset(asset: Asset, axis: Axis): Asset {
  const k = ['x', 'y', 'z'].indexOf(axis)
  const f = new T.Matrix4().makeScale(k === 0 ? -1 : 1, k === 1 ? -1 : 1, k === 2 ? -1 : 1)
  const transform = (m: T.Matrix4) => m.premultiply(f).multiply(f)
  const model = asset.model.clone()
  const buffers = new Map<T.BufferGeometry, T.BufferGeometry>()
  const finishes = new Map<T.Material, T.Material>()
  const material = (m: T.Material) => {
    let copy = finishes.get(m)
    if (!copy) {
      copy = m.clone()
      if (copy instanceof T.MeshStandardMaterial) machined(copy)
      finishes.set(m, copy)
    }
    return copy
  }
  model.traverse((o) => {
    if (o.matrixAutoUpdate) o.updateMatrix()
    transform(o.matrix).decompose(o.position, o.quaternion, o.scale)
    if (!(o instanceof T.Mesh)) return
    const original = o.geometry as T.BufferGeometry
    if (!buffers.has(original)) buffers.set(original, reflectedGeometry(original, f))
    o.geometry = buffers.get(original)!
    o.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material)
    if (o instanceof T.InstancedMesh) {
      const matrix = new T.Matrix4()
      for (let j = 0; j < o.count; j++) {
        o.getMatrixAt(j, matrix)
        o.setMatrixAt(j, transform(matrix))
      }
      o.instanceMatrix.needsUpdate = true
      o.boundingBox = null
      o.boundingSphere = null
    }
  })
  const min: Vec3 = [...asset.diagnostics.min],
    max: Vec3 = [...asset.diagnostics.max]
  ;[min[k], max[k]] = [-max[k], -min[k]]
  return { model, diagnostics: { ...asset.diagnostics, min, max } }
}
