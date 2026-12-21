import * as T from 'three'
import type { Material } from '../../core'

type Mapping = NonNullable<Material['mapping']>
type Mode = Mapping['mode']
type Axis = NonNullable<Mapping['axis']>
type Pair = [number, number]

/** A chart covers a component in its own coordinate system, independent of
 * the scene transform, material or repeat count. It owns only the geometry
 * added for texturing. The immutable Sculta asset stays available for restore. */
export interface Chart {
  model: T.Group
  mode: Mode
  axis: Axis
  circumference?: number
  bytes: number
  dispose(): void
}

export interface MappingInfo {
  mode: Mode
  axis: Axis
  fallback: boolean
  size: Pair
  rotation: number
  offset: Pair
  mirror: boolean
  circumference?: number
  turns?: Pair
}

const tau = 2 * Math.PI
function resolvedMode(model: T.Group, mapping?: Mapping) {
  const requested = mapping?.mode ?? 'box'
  if (requested === 'uv' && componentMeshes(model).some((m) => !m.geometry.hasAttribute('uv'))) return 'box'
  return requested
}

export function chartKey(model: T.Group, mapping?: Mapping) {
  // A native-UV request on a solid without UVs uses the same buffers as an
  // explicit box projection. Only the units of the tile controls differ.
  const mode = resolvedMode(model, mapping)
  const axis = mode === 'box' || mode === 'uv' ? 'z' : (mapping?.axis ?? 'z')
  return (
    model.uuid +
    '/' +
    mode +
    '/' +
    axis +
    (mode === 'box' && mapping?.reliefMask ? '/atlas/' + mapping.size?.[0] : '')
  )
}

/** Texture coordinates start at the top left for glTF and the unflipped
 * image decoder. Keep the centre pinned to the component's local origin. */
export function textureTransform(chart: Pick<Chart, 'mode' | 'axis' | 'circumference'>, mapping?: Mapping) {
  const { mode, axis, circumference } = chart
  const fallback = mapping?.mode === 'uv' && mode !== 'uv'
  const size: Pair = mapping?.size ? [...mapping.size] : mapping?.mode === 'uv' ? [1, 1] : [50, 50]
  if (fallback) {
    size[0] *= 50
    size[1] *= 50
  }
  const offset: Pair = mapping?.offset ?? [0, 0]
  const rotation = mapping?.rotation ?? 0
  const angle = T.MathUtils.degToRad(rotation % 360),
    c = Math.cos(angle),
    s = Math.sin(angle)
  const [w, h] = size
  let a = c / w,
    b = -s / w,
    d = s / h,
    e = c / h
  const mirror = mapping?.mirror ?? false
  const period = mirror ? 2 : 1
  const info: MappingInfo = { mode, axis, fallback, size, offset, rotation, mirror }
  if (mode === 'box' && mapping?.reliefMask) return { matrix: new T.Matrix3(), info }
  if (circumference) {
    // Crossing the seam must change each texture coordinate by an integer,
    // even for rotated grain. Keep at least one wrap around a small shaft.
    let u = period * Math.round((a * circumference) / period),
      v = period * Math.round((d * circumference) / period)
    if (u === 0 && v === 0) {
      if (Math.abs(a) >= Math.abs(d)) u = Math.sign(a) * period
      else v = Math.sign(d) * period
    }
    a = u / circumference
    d = v / circumference
    info.circumference = circumference
    info.turns = [u, v]
  }
  const centre = mode === 'uv' ? 0.5 : 0
  // Whole-tile offsets repeat exactly. Reduce them to keep GPU precision.
  const x = 0.5 + (offset[0] % period) - centre * (a + b),
    y = 0.5 + (offset[1] % period) - centre * (d + e)
  return { matrix: new T.Matrix3().set(a, b, x, d, e, y, 0, 0, 1), info }
}

function componentMeshes(model: T.Group) {
  const meshes: T.Mesh[] = []
  model.traverse((o) => {
    if (o instanceof T.Mesh) meshes.push(o)
  })
  return meshes
}

const indexOfAxis = { x: 0, y: 1, z: 2 }
function axial(p: T.Vector3, axis: Axis) {
  if (axis === 'x') return p.set(p.y, p.z, p.x)
  if (axis === 'y') return p.set(-p.x, p.z, p.y)
  return p
}

function perimeter(meshes: T.Mesh[], axis: Axis) {
  let r2 = 0
  const p = new T.Vector3()
  for (const mesh of meshes) {
    const positions = mesh.geometry.getAttribute('position')
    for (let i = 0; i < positions.count; i++) {
      axial(p.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld), axis)
      r2 = Math.max(r2, p.x * p.x + p.y * p.y)
    }
  }
  return Math.sqrt(r2) * tau
}

function dominant(n: T.Vector3) {
  const x = Math.abs(n.x),
    y = Math.abs(n.y),
    z = Math.abs(n.z)
  if (z >= x && z >= y) return n.z >= 0 ? 0 : 1
  if (x >= y) return n.x >= 0 ? 2 : 3
  return n.y >= 0 ? 4 : 5
}

function planar(uv: T.Vector2, p: T.Vector3, side: number) {
  switch (side) {
    case 0:
      return uv.set(p.x, -p.y)
    case 1:
      return uv.set(-p.x, -p.y)
    case 2:
      return uv.set(p.y, -p.z)
    case 3:
      return uv.set(-p.y, -p.z)
    case 4:
      return uv.set(-p.x, -p.z)
    default:
      return uv.set(p.x, -p.z)
  }
}

function geometryBytes(g: T.BufferGeometry) {
  return Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, g.index?.array.byteLength ?? 0)
}

/** Re-index only where a face changes projection or crosses the cylinder
 * seam. Copy the original shading normals, never recompute them at a seam.
 * Derivative tangent frames then follow the live UV transform. */
async function projectMesh(
  mesh: T.Mesh,
  mode: Mode,
  axis: Axis,
  circumference: number | undefined,
  signal: AbortSignal,
  atlas?: { center: T.Vector3; span: number },
) {
  const g = mesh.geometry as T.BufferGeometry
  const position = g.getAttribute('position'),
    normal = g.getAttribute('normal'),
    uv = g.getAttribute('uv')
  const count = g.index?.count ?? position.count
  const positions = new Float32Array(count * 3),
    normals = new Float32Array(count * 3),
    uvs = new Float32Array(count * 2)
  const index = new Uint32Array(count)
  const first = new Int32Array(position.count),
    charts = new Uint8Array(count)
  const seams = new Map<number, number>()
  const points = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  const ids = [0, 0, 0],
    angles = [0, 0, 0]
  const n = new T.Vector3(),
    edge = new T.Vector3(),
    tex = new T.Vector2()
  const plane = { z: 0, x: 2, y: 5 }[axis]
  let vertices = 0
  let lastYield = performance.now()
  for (let i = 0; i < count; i += 3) {
    if (i % 24576 === 0 && performance.now() - lastYield > 10) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      lastYield = performance.now()
    }
    for (let j = 0; j < 3; j++) {
      ids[j] = g.index?.getX(i + j) ?? i + j
      points[j].fromBufferAttribute(position, ids[j]).applyMatrix4(mesh.matrixWorld)
    }
    let side = plane
    let wrap = false
    if (mode === 'box' || mode === 'cylindrical') {
      n.subVectors(points[1], points[0]).cross(edge.subVectors(points[2], points[0]))
      side = dominant(n)
      if (mode === 'cylindrical' && Math.abs(n.getComponent(indexOfAxis[axis])) < 0.9 * n.length()) {
        side = 6
        for (let j = 0; j < 3; j++) {
          const p = axial(points[j], axis)
          angles[j] = Math.atan2(p.x, -p.y) / tau
        }
        wrap = Math.max(...angles) - Math.min(...angles) > 0.5
      }
    }
    for (let j = 0; j < 3; j++) {
      const id = ids[j],
        p = points[j]
      const zone = side === 6 && wrap && angles[j] < 0 ? 7 : side
      const primary = first[id] - 1
      const key = id * 8 + zone
      let out = primary < 0 || charts[primary] === zone ? primary : (seams.get(key) ?? -1)
      if (out < 0) {
        out = vertices++
        if (primary < 0) first[id] = out + 1
        else seams.set(key, out)
        charts[out] = zone
        if (mode === 'uv') tex.set(uv.getX(id), uv.getY(id))
        else if (side === 6) tex.set((angles[j] + (zone === 7 ? 1 : 0)) * circumference!, -p.z)
        else if (atlas) {
          planar(tex, p.sub(atlas.center), side)
          tex.set(
            (tex.x / atlas.span + 0.5 + (side % 3)) / 3,
            (tex.y / atlas.span + 0.5 + Math.floor(side / 3)) / 2,
          )
        } else planar(tex, p, side)
        tex.toArray(uvs, out * 2)
        positions[out * 3] = position.getX(id)
        positions[out * 3 + 1] = position.getY(id)
        positions[out * 3 + 2] = position.getZ(id)
        if (normal) {
          normals[out * 3] = normal.getX(id)
          normals[out * 3 + 1] = normal.getY(id)
          normals[out * 3 + 2] = normal.getZ(id)
        }
      }
      index[i + j] = out
    }
  }
  const out = new T.BufferGeometry()
  out.name = g.name
  out.setAttribute('position', new T.BufferAttribute(positions.slice(0, vertices * 3), 3))
  out.setAttribute('uv', new T.BufferAttribute(uvs.slice(0, vertices * 2), 2))
  out.setIndex(new T.BufferAttribute(vertices <= 65535 ? new Uint16Array(index) : index, 1))
  if (normal) out.setAttribute('normal', new T.BufferAttribute(normals.slice(0, vertices * 3), 3))
  else out.computeVertexNormals()
  return out
}

export async function project(
  source: T.Group,
  mapping: Mapping | undefined,
  signal: AbortSignal,
  available: number,
): Promise<Chart> {
  signal.throwIfAborted()
  const model = source.clone()
  model.updateMatrixWorld(true)
  const meshes = componentMeshes(model)
  const mode = resolvedMode(model, mapping)
  const axis = mode === 'box' || mode === 'uv' ? 'z' : (mapping?.axis ?? 'z')
  const circumference = mode === 'cylindrical' ? perimeter(meshes, axis) : undefined
  const atlas =
    mode === 'box' && mapping?.reliefMask ? atlasBounds(model, mapping.size?.[0] ?? 50) : undefined
  const owned = new Map<string, T.BufferGeometry>()
  const dispose = () => {
    for (const g of owned.values()) g.dispose()
    owned.clear()
  }
  let bytes = 0
  try {
    for (const mesh of meshes) {
      // Reuse a native chart directly unless its authored tangents would
      // override our UV-derived frame or its normals still need computing.
      if (mode === 'uv' && mesh.geometry.hasAttribute('normal') && !mesh.geometry.hasAttribute('tangent'))
        continue
      const key = mesh.geometry.uuid + (mode === 'uv' ? '' : mesh.matrixWorld.elements.join(','))
      let geometry = owned.get(key)
      if (!geometry) {
        geometry = await projectMesh(mesh, mode, axis, circumference, signal, atlas)
        owned.set(key, geometry)
        bytes += geometryBytes(geometry)
        if (bytes > available)
          throw Error('Projected surfaces exceed 160 MiB. Share a projection or reduce mesh detail.')
        signal.throwIfAborted()
      }
      mesh.geometry = geometry
    }
    return { model, mode, axis, circumference, bytes, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
/** Six signed projections occupy a 3 × 2 atlas. A minimum border keeps
 * finite footprints inside their own face when mipmaps are generated. */
export function atlasBounds(model: T.Group, span: number) {
  if (model.parent) model = model.clone()
  model.updateMatrixWorld(true)
  const bounds = new T.Box3().setFromObject(model, true)
  const center = bounds.getCenter(new T.Vector3())
  const extent = Math.max(...bounds.getSize(new T.Vector3()).toArray()) * 1.08
  if (extent > span + 1e-8)
    throw Error(
      'Increase box wear tile size to at least ' +
        Number((Math.ceil(extent * 1000) / 1000).toPrecision(8)) +
        ' mm to include all six faces.',
    )
  return { center, span }
}
