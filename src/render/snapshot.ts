import * as T from 'three'
import { invalid } from '../core/errors'
import type { Assembly } from './assembly'
import { textureSlots } from './surfaces/material'
import { machined } from './finish'

/** Iterate component-local meshes without touching matrixWorld on the
 * editor's objects. Sculta scenes can carry their own transforms. */
export function localMeshes(root: T.Object3D, visit: (mesh: T.Mesh, matrix: T.Matrix4) => void) {
  function walk(o: T.Object3D, parent: T.Matrix4) {
    if (!o.visible) return
    const here = new T.Matrix4()
    if (o.matrixAutoUpdate) here.compose(o.position, o.quaternion, o.scale)
    else here.copy(o.matrix)
    here.premultiply(parent)
    if (o instanceof T.InstancedMesh) {
      for (let i = 0; i < o.count; i++) {
        const local = new T.Matrix4()
        o.getMatrixAt(i, local)
        visit(o, local.premultiply(here))
      }
    } else if (o instanceof T.Mesh) visit(o, here)
    for (const child of o.children) walk(child, here)
  }
  walk(root, new T.Matrix4())
}
function imageOf(t: T.Texture) {
  if (!(t instanceof T.DataTexture)) throw Error('This texture cannot be rendered offscreen.')
  const { data, width, height } = t.image
  if (!data) throw Error('Missing capture texture data.')
  return {
    data,
    width,
    height,
    colorSpace: t.colorSpace,
    wrapS: t.wrapS,
    wrapT: t.wrapT,
    matrix: t.matrix.elements,
    alpha: Boolean(t.userData.alpha),
  }
}
function finish(m: T.Material, texture: (t: T.Texture) => number) {
  if (!(m instanceof T.MeshStandardMaterial)) throw Error('This surface cannot be rendered offscreen.')
  const properties = {
    name: m.name,
    color: m.color.toArray(),
    metalness: m.metalness,
    roughness: m.roughness,
    flatShading: m.flatShading,
    vertexColors: m.vertexColors,
    side: m.side,
    transparent: m.transparent,
    opacity: m.opacity,
    alphaTest: m.alphaTest,
    depthWrite: m.depthWrite,
    depthTest: m.depthTest,
    emissive: m.emissive.toArray(),
    emissiveIntensity: m.emissiveIntensity,
    normalScale: m.normalScale.toArray(),
    aoMapIntensity: m.aoMapIntensity,
    mapIntensity: m.userData.mapIntensity as number | undefined,
    maps: textureSlots.flatMap((slot) => (m[slot] ? [{ slot, image: texture(m[slot]) }] : [])),
  }
  return {
    ...properties,
    physical:
      m instanceof T.MeshPhysicalMaterial
        ? {
            ior: m.ior,
            transmission: m.transmission,
            clearcoat: m.clearcoat,
            clearcoatRoughness: m.clearcoatRoughness,
          }
        : undefined,
  }
}
type Attribute = { name: string; array: T.TypedArray; itemSize: number; normalized: boolean }
function geometryOf(g: T.BufferGeometry) {
  const attributes: Attribute[] = Object.entries(g.attributes).map(([name, value]) => {
    const a = value instanceof T.InterleavedBufferAttribute ? value.clone() : value
    return { name, array: a.array, itemSize: a.itemSize, normalized: a.normalized }
  })
  return { attributes, index: g.index?.array, groups: g.groups }
}
/** Measure the staged placement once. A 50,000-instance meadow still owns
 * only one set of buffers per species, plus placement attributes. Do not
 * expand its effective triangle count into the estimated file payload. */
function castBudget(root: T.Object3D) {
  const budget = { nodes: 0, bones: 0, draws: 0, triangles: 0, morphs: 0, meshes: 0, surfaces: 0 }
  const buffers = new Set<ArrayBufferLike>(),
    images = new Set<T.Texture['source']>()
  const size = (attribute?: T.BufferAttribute | T.InterleavedBufferAttribute | null) => {
    if (!attribute || buffers.has(attribute.array.buffer)) return
    const a = attribute.array.buffer
    buffers.add(a)
    budget.meshes += a.byteLength
  }
  root.traverseVisible((node) => {
    if (node.userData.diagnostic) return
    budget.nodes++
    if (node instanceof T.Bone) budget.bones++
    if (!(node instanceof T.Mesh)) return
    const geo: T.BufferGeometry = node.geometry
    const count = node instanceof T.InstancedMesh ? node.count : 1
    if (!count) return
    budget.draws += Array.isArray(node.material) ? geo.groups.length : 1
    budget.triangles += (count * (geo.index?.count ?? geo.attributes.position.count)) / 3
    budget.morphs += node.morphTargetInfluences?.length ?? 0
    size(geo.index)
    Object.values(geo.attributes).forEach(size)
    for (const attributes of Object.values(geo.morphAttributes)) attributes?.forEach(size)
    if (node instanceof T.InstancedMesh) {
      size(node.instanceMatrix)
      size(node.instanceColor)
    }
    for (const mat of [node.material].flat())
      for (const tex of Object.values(mat)) {
        if (!(tex instanceof T.Texture) || images.has(tex.source)) continue
        images.add(tex.source)
        budget.surfaces += 4 * (tex.image?.width ?? 0) * (tex.image?.height ?? 0)
      }
  })
  return budget
}
export interface Snapshot {
  living?: import('../living/runtime').Source[]
  textures: ReturnType<typeof imageOf>[]
  surfaces: ReturnType<typeof finish>[]
  geometries: ReturnType<typeof geometryOf>[]
  meshes: {
    owner: string
    name?: string
    region?: string
    local: number[]
    cast: boolean
    receive: boolean
    geometry: number
    surfaces: number[]
    multiple: boolean
  }[]
  triangles: number
}
function catalog<T extends object, R>(rows: R[], record: (key: T) => R) {
  const known = new Map<T, number>()
  return (key: T) => {
    const existing = known.get(key)
    if (existing !== undefined) return existing
    const i = rows.length
    rows.push(record(key))
    known.set(key, i)
    return i
  }
}

/** Structured clone copies each immutable typed buffer once into the worker.
 * Never transfer a live mesh, sampler or renderer context. */
export function snapshot(model: Assembly, include?: ReadonlySet<string>): Snapshot {
  const result: Snapshot = { textures: [], surfaces: [], geometries: [], meshes: [], triangles: 0 }
  const buffers = new Set<ArrayBufferLike>()
  let bytes = 0
  function charge(a?: ArrayBufferView) {
    if (!a || buffers.has(a.buffer)) return
    bytes += a.buffer.byteLength
    buffers.add(a.buffer)
    if (bytes > 192 * 1024 * 1024)
      invalid('Visible mesh and image buffers exceed the 192 MiB snapshot budget. Hide some solids.')
  }
  const image = catalog(result.textures, (t: T.Texture) => {
    const row = imageOf(t)
    charge(row.data)
    return row
  })
  const material = catalog(result.surfaces, (m: T.Material) => finish(m, image))
  const geometry = catalog(result.geometries, (g: T.BufferGeometry) => {
    const row = geometryOf(g)
    charge(row.index)
    for (const attr of row.attributes) charge(attr.array)
    return row
  })
  model.root.traverseVisible((o) => {
    const owner = o.userData.kineticId
    if (include && !include.has(owner)) return
    const part = typeof owner === 'string' ? model.parts.get(owner) : undefined
    if (!part?.solid) return
    localMeshes(part.solid, (mesh, local) => {
      if (result.meshes.length >= 24000)
        invalid('Limit snapshots to 24,000 visible meshes. Hide distant parts.')
      result.triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3
      result.meshes.push({
        owner,
        name: mesh.name || undefined,
        region: typeof mesh.userData.kineticRegion === 'string' ? mesh.userData.kineticRegion : undefined,
        local: local.elements,
        cast: mesh.castShadow,
        receive: mesh.receiveShadow,
        geometry: geometry(mesh.geometry),
        surfaces: [mesh.material].flat().map(material),
        multiple: Array.isArray(mesh.material),
      })
    })
  })
  if (model.cast?.size) {
    const visible = new Set<string>()
    model.root.traverseVisible((o) => {
      if (typeof o.userData.kineticId === 'string') visible.add(o.userData.kineticId)
    })
    const needed = new Set<string>()
    for (const [id, o] of model.cast)
      if (visible.has(id) && (!include || include.has(id))) {
        needed.add(id)
        const r = o.source.recipe
        if ((r.kind === 'person' || r.kind === 'model') && r.mechanismId) needed.add(r.mechanismId)
      }
    result.living = Array.from(needed, (id) => ({
      ...model.cast.get(id)!.source,
      bounds: model.cast.get(id)!.diagnostic,
      budget: castBudget(model.cast.get(id)!.instance.root),
      hidden: !visible.has(id) || (!!include && !include.has(id)),
    }))
  }
  return result
}

/** Rebuild the same private surfaces for photography and interchange.
 * The typed arrays stay immutable, even on the workerless path. */
export function restoreSnapshot(model: Snapshot) {
  const textures = model.textures.map((t) => {
    const view = new T.DataTexture(t.data, t.width, t.height)
    view.colorSpace = t.colorSpace
    view.wrapS = t.wrapS
    view.wrapT = t.wrapT
    view.magFilter = T.LinearFilter
    view.minFilter = T.LinearMipmapLinearFilter
    view.generateMipmaps = true
    view.anisotropy = 4
    view.matrixAutoUpdate = false
    view.matrix.fromArray(t.matrix)
    view.userData.alpha = t.alpha
    view.needsUpdate = true
    return view
  })
  // Reuse pixel sources across UV views, as in the live sampler pool.
  const source = new Map<ArrayBufferView, T.DataTexture['source']>()
  model.textures.forEach((v, i) => {
    const prior = source.get(v.data)
    if (prior) textures[i].source = prior
    else source.set(v.data, textures[i].source)
  })
  const materials = model.surfaces.map(
    ({ maps, color, normalScale, emissive, physical, mapIntensity, ...fields }) => {
      const m = physical ? new T.MeshPhysicalMaterial(physical) : new T.MeshStandardMaterial()
      Object.assign(m, fields)
      m.color.fromArray(color)
      m.emissive.fromArray(emissive)
      m.normalScale.fromArray(normalScale)
      m.userData.mapIntensity = mapIntensity
      for (const { slot, image } of maps) m[slot] = textures[image]
      return machined(m)
    },
  )
  const geometry = model.geometries.map((row) => {
    const g = new T.BufferGeometry()
    for (const a of row.attributes)
      g.setAttribute(a.name, new T.BufferAttribute(a.array, a.itemSize, a.normalized))
    if (row.index) g.setIndex(new T.BufferAttribute(row.index, 1))
    for (const group of row.groups) g.addGroup(group.start, group.count, group.materialIndex)
    return g
  })
  const root = new T.Group()
  const meshes = model.meshes.map((row) => {
    const surface = row.surfaces.map((i) => materials[i])
    const mesh = new T.Mesh(geometry[row.geometry], row.multiple ? surface : surface[0])
    mesh.name = row.name ?? ''
    if (row.region) mesh.userData.kineticRegion = row.region
    mesh.castShadow = row.cast
    mesh.receiveShadow = row.receive
    mesh.matrixAutoUpdate = false
    root.add(mesh)
    return { owner: row.owner, local: new T.Matrix4().fromArray(row.local), mesh }
  })
  return {
    root,
    meshes,
    pose(matrices: Map<string, number[]>) {
      for (const { owner, local, mesh } of meshes) {
        const world = matrices.get(owner)
        if (!world) throw Error('Missing capture pose. Inspect again.')
        mesh.matrix.fromArray(world).multiply(local)
        mesh.matrixWorldNeedsUpdate = true
      }
      root.updateMatrixWorld(true)
    },
    dispose() {
      root.removeFromParent()
      for (const item of [...textures, ...materials, ...geometry]) item.dispose()
    },
  }
}
