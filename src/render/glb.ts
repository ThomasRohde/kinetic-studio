import * as T from 'three'
import type { SceneDocument } from '../core/schema'
import type { Assembly } from './assembly'
import { exportGame, type ExportContext } from '../interchange'
import { textureSlots } from './surfaces/material'
import { textureView } from './surfaces/images'

export interface GlbOptions extends ExportContext {
  animated: boolean
  aspect?: number
  fps?: number
}

const MAX_GEOMETRY_BYTES = 160 * 1024 * 1024

/** Snapshot the visual model synchronously. An edit during sampling cannot
 * alter export materials or node transforms. The immutable attribute buffers
 * are shared, but any transient exporter index/normal changes are private. */
export function cloneAssembly(model: Assembly) {
  const root = model.root.clone()
  // Box3.setFromObject includes invisible meshes. Remove hidden subtrees
  // from the export copy so that they cannot displace the video shadow floor.
  function prune(parent: T.Object3D) {
    for (const child of [...parent.children]) {
      if (child.visible) prune(child)
      else parent.remove(child)
    }
  }
  prune(root)
  // GLTFLoader enables vertex colors whenever COLOR_0 exists, even when
  // the source mesh's current studio material has vertexColors disabled.
  const native = new Map<T.BufferGeometry, T.BufferGeometry>()
  const uniform = new Map<T.BufferGeometry, T.BufferGeometry>()
  const materials = new Map<T.Material, T.Material>()
  const textures = new Map<T.Texture, T.Texture>()
  const anchors = new Map<string, T.Object3D>()
  let bytes = 0,
    visibleMeshes = 0
  function material(source: T.Material) {
    let m = materials.get(source)
    if (!m) {
      m = source.clone()
      if (m instanceof T.MeshStandardMaterial) {
        m.wireframe = false
        // Keep UV transforms and WebGL ownership local to the export. A
        // cloned view shares only the underlying immutable pixel payload.
        for (const slot of textureSlots) {
          const texture = m[slot]
          if (!texture) continue
          let view = textures.get(texture)
          if (!view) {
            view = textureView(texture)
            textures.set(texture, view)
          }
          m[slot] = view
        }
      }
      materials.set(source, m)
    }
    return m
  }
  root.traverseVisible((o) => {
    if (typeof o.userData.kineticId === 'string') anchors.set(o.userData.kineticId, o)
    if (!(o instanceof T.Mesh)) return
    visibleMeshes++
    const source: T.BufferGeometry = o.geometry
    const omitColors = source.hasAttribute('color') && ![o.material].flat().some((m) => m.vertexColors)
    const geometry = omitColors ? uniform : native
    let copy = geometry.get(source)
    if (!copy) {
      copy = new T.BufferGeometry()
      copy.name = source.name
      copy.setIndex(source.index)
      bytes += source.index?.array.byteLength ?? 0
      for (const [name, attribute] of Object.entries(source.attributes)) {
        if (name === 'color' && omitColors) continue
        copy.setAttribute(name, attribute)
        bytes += attribute.array.byteLength
      }
      if (bytes > MAX_GEOMETRY_BYTES)
        throw Error('GLB exceeds 160 MiB of geometry. Hide some solids or reduce their detail.')
      for (const group of source.groups) copy.addGroup(group.start, group.count, group.materialIndex)
      geometry.set(source, copy)
    }
    o.geometry = copy
    o.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material)
  })
  if (!visibleMeshes) throw Error('Add or reveal a solid before exporting a GLB.')
  const basis = new T.Group()
  basis.name = 'Z up · mm'
  basis.rotation.x = -Math.PI / 2
  basis.scale.setScalar(0.001)
  basis.add(root)
  const dispose = () => {
    for (const allocation of [native, uniform, materials, textures]) {
      for (const item of allocation.values()) item.dispose()
      allocation.clear()
    }
  }
  return { basis, anchors, dispose, bytes }
}

/** The traditional Studio GLB controls preserve the complete hierarchy in
 * either mode. A requested animation must contain at least one channel. */
export async function exportGlb(doc: SceneDocument, model: Assembly, options: GlbOptions): Promise<Blob> {
  const { animated, aspect, fps } = options
  return (
    await exportGame(doc, model, { profile: animated ? 'articulated' : 'static', aspect, fps }, options, true)
  ).blob
}
