import { createHash } from 'node:crypto'
import * as T from 'three'
import { expect } from 'vitest'

// Measure the world deformation a downstream engine sees. Comparing animation
// key buffers would miss the inverse bind, parenting and unit conversion.
export function meshes(root: T.Object3D) {
  const values: T.Mesh[] = []
  root.traverseVisible((o) => {
    if (o instanceof T.Mesh) values.push(o)
  })
  return values
}

function maximum() {
  return { value: 0, time: 0, target: '' }
}

export function probes() {
  const result = {
    poses: 0,
    joints: 0,
    vertices: 0,
    weights: 0,
    jointMm: maximum(),
    angleDeg: maximum(),
    vertexMm: maximum(),
    morph: maximum(),
  }
  function record(worst: ReturnType<typeof maximum>, value: number, time: number, target: string) {
    if (!Number.isFinite(value)) throw Error('Non-finite pose for ' + target)
    if (value > worst.value) Object.assign(worst, { value, time, target })
  }
  const pa = new T.Vector3(),
    pb = new T.Vector3(),
    qa = new T.Quaternion(),
    qb = new T.Quaternion()
  function pose(pairs: { source: T.Mesh; target: T.Mesh; id: string }[], time: number) {
    result.poses++
    const visited = new Set<T.Bone>()
    for (const { source: a, target: b, id } of pairs) {
      if (a instanceof T.SkinnedMesh && b instanceof T.SkinnedMesh) {
        for (const [j, bone] of a.skeleton.bones.entries()) {
          if (visited.has(bone)) continue
          visited.add(bone)
          const other = b.skeleton.bones[j],
            name = id + '/' + bone.name
          const mm = pa
            .setFromMatrixPosition(bone.matrixWorld)
            .distanceTo(pb.setFromMatrixPosition(other.matrixWorld))
          bone.matrixWorld.decompose(pa, qa, pb)
          other.matrixWorld.decompose(pa, qb, pb)
          record(result.jointMm, mm, time, name)
          record(result.angleDeg, T.MathUtils.radToDeg(qa.normalize().angleTo(qb.normalize())), time, name)
          result.joints++
        }
      }
      for (const [i, value] of (a.morphTargetInfluences ?? []).entries()) {
        record(result.morph, Math.abs(value - b.morphTargetInfluences![i]), time, id + '/' + a.name + '#' + i)
        result.weights++
      }
      const n = a.geometry.attributes.position.count,
        count = Math.min(n, 32)
      for (let k = 0; k < count; k++) {
        const i = Math.floor((k * (n - 1)) / Math.max(1, count - 1))
        a.getVertexPosition(i, pa).applyMatrix4(a.matrixWorld)
        b.getVertexPosition(i, pb).applyMatrix4(b.matrixWorld)
        record(result.vertexMm, pa.distanceTo(pb), time, id + '/' + a.name + '#' + i)
        result.vertices++
      }
    }
  }
  return { pose, result }
}

function maps(material: T.Material) {
  return Object.fromEntries(
    Object.entries(material).flatMap(([name, value]) => {
      if (!(value instanceof T.Texture)) return []
      const { width, height, data } = value.image as { width: number; height: number; data: Uint8Array }
      const pixels = createHash('sha256').update(data).digest('hex')
      const { channel, wrapS, wrapT, colorSpace, flipY, minFilter, magFilter, rotation, offset, repeat } =
        value
      return [
        [
          name,
          {
            width,
            height,
            pixels,
            channel,
            wrapS,
            wrapT,
            colorSpace,
            flipY,
            minFilter,
            magFilter,
            rotation,
            offset: offset.toArray(),
            repeat: repeat.toArray(),
          },
        ],
      ]
    }),
  )
}

function signature(material: T.Material) {
  const m = material as T.MeshPhysicalMaterial
  const {
    type,
    side,
    transparent,
    alphaTest,
    opacity,
    metalness,
    roughness,
    anisotropy,
    anisotropyRotation,
  } = m
  return {
    type,
    side,
    transparent,
    alphaTest,
    opacity,
    metalness,
    roughness,
    anisotropy,
    anisotropyRotation,
    clearcoat: m.clearcoat,
    clearcoatRoughness: m.clearcoatRoughness,
    clearcoatNormalScale: m.clearcoatNormalMap ? m.clearcoatNormalScale.toArray() : undefined,
    emissiveIntensity: m.emissiveIntensity,
    aoMapIntensity: m.aoMapIntensity,
    ior: m.ior,
    transmission: m.transmission,
    attenuationColor: m.attenuationColor?.toArray(),
    specularColor: m.specularColor?.toArray(),
    specularIntensity: m.specularIntensity,
    emissive: m.emissive?.toArray(),
    color: m.color?.toArray(),
    normalScale: m.normalMap ? m.normalScale.toArray() : undefined,
    maps: maps(material),
  }
}

export function checkMesh(a: T.Mesh, b: T.Mesh) {
  expect(b instanceof T.SkinnedMesh).toBe(a instanceof T.SkinnedMesh)
  if (a instanceof T.SkinnedMesh && b instanceof T.SkinnedMesh) {
    expect(b.skeleton.bones).toHaveLength(a.skeleton.bones.length)
    for (const [i, m] of a.skeleton.boneInverses.entries()) {
      const file = b.skeleton.boneInverses[i].elements
      expect(Math.max(...m.elements.map((v, k) => Math.abs(file[k] - v)))).toBeLessThan(1e-5)
    }
  }
  expect(b.morphTargetInfluences?.length).toBe(a.morphTargetInfluences?.length)
  expect(b.morphTargetDictionary).toEqual(a.morphTargetDictionary)
  const src = a.geometry,
    dst = b.geometry
  expect(dst.index?.count).toBe(src.index?.count)
  if (src.index && dst.index) {
    for (let i = 0; i < src.index.count; i++) {
      if (src.index.getX(i) !== dst.index.getX(i)) throw Error('Topology differs at index ' + i)
    }
  }
  for (const name of ['position', 'tangent', 'uv', 'uv1', 'uv2', 'uv3', 'color', 'skinIndex', 'skinWeight']) {
    const x = src.attributes[name],
      y = dst.attributes[name]
    expect(y?.count).toBe(x?.count)
    if (!x || !y) continue
    expect(y.itemSize).toBe(x.itemSize)
    for (let i = 0; i < x.count; i++) {
      for (let j = 0; j < x.itemSize; j++) {
        // Unused palette entries may be cleared during export for validation.
        if (name === 'skinIndex' && !src.attributes.skinWeight.getComponent(i, j)) continue
        if (!(Math.abs(x.getComponent(i, j) - y.getComponent(i, j)) < 1e-5))
          throw Error(name + ' differs at vertex ' + i + '/' + j + ' on ' + a.name)
      }
    }
  }
  const normalA = src.attributes.normal,
    normalB = dst.attributes.normal
  expect(normalB?.count).toBe(normalA?.count)
  if (normalA && normalB) {
    // Exporters can renormalize decoded normals without changing direction.
    const na = new T.Vector3(),
      nb = new T.Vector3()
    for (let i = 0; i < normalA.count; i++) {
      na.fromBufferAttribute(normalA, i).normalize()
      nb.fromBufferAttribute(normalB, i).normalize()
      if (!(na.distanceTo(nb) < 1e-5)) throw Error('Normal differs at vertex ' + i + ' on ' + a.name)
    }
  }
  expect([b.material].flat().map(signature)).toEqual([a.material].flat().map(signature))
}

export function randomTimes() {
  let state = 0x2410
  return Array.from({ length: 100 }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  })
}
