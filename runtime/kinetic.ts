import * as T from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { Model, Part, SourceRange, Trs, XYZ } from './format'
import { entryLimit } from './archive'
import { values, validTrs, validateTiming, capabilities } from './checks'

/** These examples work with self-contained Kinetic GLB files. Do not fetch
 * remote buffers or images when the user drops a local model. */
export async function readGlb(blob: Blob, signal?: AbortSignal) {
  if (blob.size < 24 || blob.size > entryLimit) throw Error('Open a GLB up to 256 MiB.')
  const bytes = await blob.arrayBuffer()
  signal?.throwIfAborted()
  const header = new DataView(bytes)
  const length = header.getUint32(12, true)
  if (
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== blob.size ||
    length > 64 * 1024 * 1024 ||
    length + 20 > blob.size ||
    header.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error('Open a valid binary glTF 2.0 file.')
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)))
  if (
    !Array.isArray(json.nodes) ||
    json.nodes.length > 100000 ||
    [...(json.buffers ?? []), ...(json.images ?? [])].some((x) => x.uri !== undefined)
  )
    throw Error('Open a smaller GLB with embedded buffers and images.')
  if (json.accessors?.some((a: { count: number }) => a.count > 12_000_000))
    throw Error('This GLB has an oversized accessor. Use a smaller detail level.')
  const loader = new GLTFLoader()
  const asset = await loader.parseAsync(bytes, '')
  if (signal?.aborted) {
    disposeGlb(asset)
    signal.throwIfAborted()
  }
  return asset
}

export function disposeGlb(asset: GLTF) {
  const materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>(),
    textures = new Set<T.Texture>()
  asset.scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    if (o instanceof T.InstancedMesh) o.dispose()
    if (o instanceof T.SkinnedMesh) o.skeleton.dispose()
    geometries.add(o.geometry)
    for (const m of [o.material].flat()) materials.add(m)
  })
  for (const m of materials)
    for (const value of Object.values(m)) if (value instanceof T.Texture) textures.add(value)
  for (const item of [...materials, ...geometries, ...textures]) item.dispose()
  const images = new Set([...textures].map((t) => t.source.data))
  if (typeof ImageBitmap !== 'undefined')
    for (const image of images) if (image instanceof ImageBitmap) image.close()
}

function validRange(g: T.BufferGeometry, x: unknown): x is SourceRange {
  if (
    !Array.isArray(x) ||
    typeof x[0] !== 'string' ||
    x.length < 5 ||
    x.length > 6 ||
    !x[2] ||
    !x[4] ||
    !x.slice(1, 5).every((n) => Number.isInteger(n) && n >= 0)
  )
    return false
  return (
    x[1] + x[2] <= g.attributes.position.count &&
    3 * (x[3] + x[4]) <= (g.index?.count ?? g.attributes.position.count)
  )
}

export function indexAsset(asset: GLTF) {
  const model = asset.scene.userData.kinetic as Model | undefined
  if (
    model?.format !== 'kinetic-model' ||
    model.version !== 1 ||
    !Array.isArray(model.parts) ||
    model.parts.length > 12000 ||
    !Array.isArray(model.sockets) ||
    model.frame !== 'Z-up-mm/XYZ-deg' ||
    model.camera !== 'Y-up-m' ||
    typeof model.source?.id !== 'string' ||
    typeof model.source?.name !== 'string' ||
    !Number.isInteger(model.source.revision) ||
    !Number.isInteger(model.source.version) ||
    !/^sha256:[a-f0-9]{64}$/.test(model.fingerprint)
  )
    throw Error('Choose a Kinetic Studio game GLB with a supported model version.')
  if (model.timing) validateTiming(model.timing)
  capabilities(model.capabilities)
  if (model.capabilities?.required.includes('actions/1') && !model.actions?.length)
    throw Error('BINDING · Missing required action index.')
  if (model.parts.some((p) => !p)) throw Error('Missing Studio part metadata.')
  const parts = new Map(model.parts.map((part) => [part.id, part]))
  if (new Set(model.sockets.map((s) => s?.id)).size !== model.sockets.length)
    throw Error('Duplicate socket ID.')
  if (
    model.parts.some(
      (p) =>
        typeof p.id !== 'string' ||
        typeof p.name !== 'string' ||
        !validTrs(p.rest) ||
        (p.semantic?.point !== undefined && !values(p.semantic.point, 3)) ||
        (p.semantic?.jointAxis !== undefined &&
          (!values(p.semantic.jointAxis, 3) || !p.semantic.jointAxis.some(Boolean))) ||
        (p.baked && !validTrs(p.baked)) ||
        (p.parentId !== null && !parts.has(p.parentId)),
    ) ||
    model.sockets.some(
      (s) =>
        !s ||
        typeof s.id !== 'string' ||
        !parts.has(s.targetId) ||
        !values(s.position, 3) ||
        !values(s.rotation, 3) ||
        !values(s.axis, 3) ||
        !s.axis.some(Boolean),
    )
  )
    throw Error('Invalid Studio part or socket metadata. Re-export the complete model.')
  const anchors = new Map<string, T.Object3D>(),
    origins = new Map<string, T.Object3D>()
  const surfaces: Surface[] = []
  let camera: T.Camera | undefined
  asset.scene.traverse((o) => {
    const { kineticId, kineticOrigin, kineticCamera } = o.userData
    let { sourceRanges, kineticShadows } = o.userData
    if (kineticId) {
      if (!parts.has(kineticId) || anchors.has(kineticId)) throw Error('Unknown or duplicate motion frame.')
      anchors.set(kineticId, o)
    }
    if (kineticOrigin) {
      if (o.parent?.userData.kineticId !== kineticOrigin || origins.has(kineticOrigin))
        throw Error('Invalid Studio pivot frame.')
      origins.set(kineticOrigin, o)
    }
    if (kineticCamera && o instanceof T.Camera) camera = o
    if (!(o instanceof T.Mesh)) return
    // GLTFLoader can split a multi-primitive actor node into a group of
    // meshes. Each such child belongs to exactly one source occurrence.
    if (!sourceRanges && o.parent?.userData.kineticControl && o.parent.userData.sourceRanges?.length === 1) {
      const inherited = o.parent.userData.sourceRanges[0]
      const n = o.geometry.attributes.position.count
      sourceRanges = o.userData.sourceRanges = [[inherited[0], 0, n, 0, (o.geometry.index?.count ?? n) / 3]]
      kineticShadows = o.parent.userData.kineticShadows
    }
    if (o instanceof T.SkinnedMesh) o.frustumCulled = false
    if (
      !Array.isArray(sourceRanges) ||
      !sourceRanges.length ||
      !sourceRanges.every((r) => validRange(o.geometry, r) && parts.has(r[0]))
    )
      throw Error('A mesh is missing its Studio source ranges. Export the model again.')
    if (kineticShadows) [o.castShadow, o.receiveShadow] = kineticShadows
    if (o.userData.kineticInstances && (!(o instanceof T.InstancedMesh) || o.count !== sourceRanges.length))
      throw Error('Instance owner count differs from EXT_mesh_gpu_instancing. Re-export without instancing.')
    const g = o.geometry,
      count = g.attributes.position.count,
      end = (g.index?.count ?? count) / 3
    let vertex = 0,
      face = 0
    for (const [, v, n, f, t] of sourceRanges) {
      if (v !== vertex || f !== face) throw Error('Source ranges have a gap or overlap.')
      if (o.userData.kineticInstances) {
        if (n !== count || t !== end) throw Error('Incomplete instance source range.')
      } else {
        vertex += n
        face += t
      }
    }
    if (!o.userData.kineticInstances && (vertex !== count || face !== end))
      throw Error('Incomplete source ranges.')
    surfaces.push({
      mesh: o,
      geometry: o.geometry,
      ranges: sourceRanges,
      instances:
        o.userData.kineticInstances && o instanceof T.InstancedMesh
          ? (o.instanceMatrix.array.slice() as Float32Array)
          : undefined,
    })
  })
  if (parts.size !== model.parts.length || !camera)
    throw Error('The model has duplicate part IDs or no Studio camera.')
  if (anchors.size !== origins.size)
    throw Error('Missing Studio pivot frame. Use the original exported model.')
  for (const p of parts.values()) {
    let current = p
    for (let depth = 0; current.parentId; depth++) {
      if (depth >= 64) throw Error('Cyclic or excessively deep Studio hierarchy.')
      current = parts.get(current.parentId)!
    }
    if (!anchors.has(current.id)) throw Error('Missing root frame ' + current.id)
  }
  return { asset, model, parts, anchors, origins, surfaces, camera }
}
export type Rig = ReturnType<typeof indexAsset>
type Surface = { mesh: T.Mesh; geometry: T.BufferGeometry; ranges: SourceRange[]; instances?: Float32Array }

export function rotation(xyz: XYZ) {
  const [x, y, z] = xyz.map(T.MathUtils.degToRad)
  return new T.Quaternion().setFromEuler(new T.Euler(x, y, z, 'XYZ'))
}

function localMatrix(t: Trs) {
  const q = rotation(t.rotation),
    pivot = new T.Vector3(...t.pivot),
    scale = new T.Vector3(...t.scale)
  const offset = new T.Vector3(...t.position).add(pivot).sub(pivot.multiply(scale).applyQuaternion(q))
  return new T.Matrix4().compose(offset, q, scale)
}

/** Reconstruct a batched part in the current pose. The retained origin is
 * after the pivot inverse and consequently uses Studio-local coordinates. */
export function partMatrix(rig: Rig, id: string) {
  let part: Part | undefined = rig.parts.get(id)
  const m = new T.Matrix4()
  for (let i = 0; part && i <= 64; i++) {
    const origin = rig.origins.get(part.id)
    if (origin) {
      origin.updateWorldMatrix(true, false)
      return m.premultiply(origin.matrixWorld)
    }
    m.premultiply(localMatrix(part.baked ?? part.rest))
    part = part.parentId ? rig.parts.get(part.parentId) : undefined
  }
  throw Error('Cannot resolve the local frame for "' + id + '".')
}
export function socketWorld(rig: Rig, id: string) {
  const socket = rig.model.sockets.find((s) => s.id === id)
  if (!socket) throw Error('Unknown attachment "' + id + '".')
  const local = new T.Matrix4()
    .makeRotationFromQuaternion(rotation(socket.rotation))
    .setPosition(...socket.position)
  const matrix = partMatrix(rig, socket.targetId).multiply(local)
  return {
    matrix,
    position: new T.Vector3().setFromMatrixPosition(matrix),
    axis: new T.Vector3(...socket.axis).transformDirection(matrix),
  }
}

export function originalPart(rig: Rig, hit: T.Intersection) {
  if (hit.faceIndex == null) return
  const i = hit.faceIndex
  const ranges = (hit.object.userData.sourceRanges ?? []) as SourceRange[]
  const range = hit.object.userData.kineticInstances
    ? ranges[hit.instanceId ?? -1]
    : ranges.find((row) => row[3] <= i && i < row[3] + row[4])
  if (!range) return
  const part = rig.parts.get(range[0])
  if (part)
    return {
      part,
      region: range[5],
      range,
      instanceId: hit.instanceId,
      planting: hit.object.userData.planting?.[hit.instanceId ?? 0] as string | number | undefined,
    }
}

export function subtree(rig: Rig, ids: string[]) {
  const result = new Set(ids)
  const children = new Map<string, string[]>()
  for (const n of rig.parts.values())
    if (n.parentId) {
      const list = children.get(n.parentId) ?? []
      list.push(n.id)
      children.set(n.parentId, list)
    }
  for (const id of result) for (const child of children.get(id) ?? []) result.add(child)
  return result
}

/** Filter the triangle index on mixed draws without mutating geometry
 * shared by other instances. Rebase picking offsets to the filtered index. */
export function setVisible(rig: Rig, accept: (id: string) => boolean) {
  for (const { mesh, geometry: g, ranges, instances } of rig.surfaces) {
    if (instances && mesh instanceof T.InstancedMesh) {
      let n = 0
      mesh.userData.sourceRanges = ranges.filter((row, i) => {
        if (!accept(row[0])) return false
        mesh.instanceMatrix.array.set(instances.subarray(16 * i, 16 * i + 16), 16 * n++)
        return true
      })
      mesh.count = n
      mesh.visible = n > 0
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingBox = mesh.boundingSphere = null
      continue
    }
    if (mesh.geometry !== g) {
      mesh.geometry.dispose()
      mesh.geometry = g
    }
    const keep = ranges.filter((row) => accept(row[0]))
    mesh.visible = !!keep.length
    mesh.userData.sourceRanges = ranges
    if (!keep.length || keep.length === ranges.length) continue
    const copy = new T.BufferGeometry()
    for (const [name, a] of Object.entries(g.attributes)) copy.setAttribute(name, a)
    const index = new Uint32Array(3 * keep.reduce((n, r) => n + r[4], 0))
    let start = 0
    mesh.userData.sourceRanges = keep.map((row) => {
      const range: SourceRange = [...row]
      range[3] = start / 3
      for (let j = 3 * row[3], end = j + 3 * row[4]; j < end; j++)
        index[start++] = g.index ? g.index.getX(j) : j
      return range
    })
    mesh.geometry = copy.setIndex(new T.BufferAttribute(index, 1))
  }
}

export function partBounds(rig: Rig, ids?: Set<string>) {
  rig.asset.scene.updateWorldMatrix(true, true)
  const bounds = new T.Box3(),
    point = new T.Vector3()
  for (const { mesh, geometry: g, ranges } of rig.surfaces) {
    if (!mesh.visible) continue
    if (mesh instanceof T.InstancedMesh) {
      if (ids && mesh.userData.kineticInstances) {
        const m = new T.Matrix4()
        if (!g.boundingBox) g.computeBoundingBox()
        for (let i = 0; i < mesh.count; i++)
          if (ids.has(mesh.userData.sourceRanges[i][0])) {
            mesh.getMatrixAt(i, m)
            bounds.union(g.boundingBox!.clone().applyMatrix4(m.premultiply(mesh.matrixWorld)))
          }
        continue
      }
      if (!ids || ranges.some((r) => ids.has(r[0]))) {
        if (!mesh.boundingBox) mesh.computeBoundingBox()
        bounds.union(mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld))
      }
      continue
    }
    if (!(mesh instanceof T.SkinnedMesh) && !mesh.morphTargetInfluences && !ids && mesh.geometry === g) {
      if (!g.boundingBox) g.computeBoundingBox()
      bounds.union(g.boundingBox!.clone().applyMatrix4(mesh.matrixWorld))
      continue
    }
    for (const [id, first, count] of mesh.geometry === g
      ? ranges
      : (mesh.userData.sourceRanges as SourceRange[])) {
      if (ids && !ids.has(id)) continue
      for (let i = first; i < first + count; i++)
        bounds.expandByPoint(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld))
    }
  }
  return bounds
}

/** Cache the selection in draw-local coordinates when selection or filters
 * change. Updating its conservative outline then costs one box per draw,
 * even for a million-vertex subtree. Frame-to-fit still uses partBounds. */
export function trackBounds(rig: Rig, ids: Set<string>) {
  const boxes: { mesh: T.Object3D; local: T.Box3 }[] = []
  const point = new T.Vector3(),
    posed = new T.Box3()
  for (const { mesh, geometry: g } of rig.surfaces) {
    if (!mesh.visible) continue
    const local = new T.Box3()
    const ranges = mesh.userData.sourceRanges as SourceRange[]
    if (!ranges.some((row) => ids.has(row[0]))) continue
    if (mesh instanceof T.InstancedMesh) {
      if (!mesh.boundingBox) mesh.computeBoundingBox()
      boxes.push({ mesh, local: mesh.boundingBox! })
      continue
    }
    if (mesh instanceof T.SkinnedMesh) {
      // A weighted vertex lies inside the union AABB of its influencing
      // bone boxes. Refresh only those boxes that have nonzero weights.
      const bins = mesh.skeleton.bones.map(() => new T.Box3())
      const { skinIndex: index, skinWeight: weight, position } = g.attributes
      const morphs = g.morphAttributes.position ?? []
      const v = new T.Vector3(),
        low = new T.Vector3(),
        high = new T.Vector3()
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i)
        low.copy(point)
        high.copy(point)
        for (const target of morphs) {
          v.fromBufferAttribute(target, i)
          if (!g.morphTargetsRelative) v.sub(point)
          low.x += Math.min(0, v.x)
          low.y += Math.min(0, v.y)
          low.z += Math.min(0, v.z)
          high.x += Math.max(0, v.x)
          high.y += Math.max(0, v.y)
          high.z += Math.max(0, v.z)
        }
        for (let j = 0; j < 4; j++)
          if (weight.getComponent(i, j) > 0) {
            const box = bins[index.getComponent(i, j)]
            box.expandByPoint(low)
            box.expandByPoint(high)
          }
      }
      bins.forEach((box, i) => {
        if (box.isEmpty()) return
        box.applyMatrix4(mesh.skeleton.boneInverses[i].clone().multiply(mesh.bindMatrix))
        boxes.push({ mesh: mesh.skeleton.bones[i], local: box })
      })
      continue
    }
    for (const [id, first, count] of mesh.userData.sourceRanges as SourceRange[]) {
      if (!ids.has(id)) continue
      for (let i = first; i < first + count; i++)
        local.expandByPoint(point.fromBufferAttribute(g.attributes.position, i))
    }
    if (!local.isEmpty()) boxes.push({ mesh, local })
  }
  return (bounds: T.Box3) => {
    bounds.makeEmpty()
    for (const { mesh, local } of boxes) bounds.union(posed.copy(local).applyMatrix4(mesh.matrixWorld))
  }
}
