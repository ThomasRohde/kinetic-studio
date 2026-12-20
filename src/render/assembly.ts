import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { machined } from './finish'
import { effectiveGeometry, type Material, type SceneDocument, type Transform, type Vec3 } from '../core'
import { geometryKey, type GeometryClient, type GeometryDiagnostics } from '../geometry'

type Asset = { model: T.Group; diagnostics: GeometryDiagnostics }
interface Part {
  anchor: T.Group
  origin: T.Group
  asset?: Asset
  solid?: T.Group
  finish?: T.MeshStandardMaterial
}

function disposeAsset({ model }: Asset) {
  const materials = new Set<T.Material>()
  const geometries = new Set<T.BufferGeometry>()
  model.traverse((o) => {
    if (o instanceof T.Mesh) {
      geometries.add(o.geometry)
      for (const mat of [o.material].flat()) materials.add(mat)
    }
  })
  for (const item of [...materials, ...geometries]) item.dispose()
}

/** Convert the entire Sculta scene once. A GLB may contain instanced primitives
 * with their own nontrivial TRS, so never rebase the individual meshes. */
export function millimetres(scene: T.Group) {
  const root = new T.Group()
  root.rotation.x = Math.PI / 2
  root.scale.setScalar(1000)
  root.add(scene)
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.castShadow = o.receiveShadow = true
      for (const m of [o.material].flat()) if (m instanceof T.MeshStandardMaterial) machined(m)
    }
  })
  return root
}

export function assignPose(anchor: T.Object3D, origin: T.Object3D, t: Transform) {
  anchor.position.fromArray(t.position).add(origin.position.fromArray(t.pivot))
  origin.position.negate()
  anchor.rotation.set(...(t.rotation.map(T.MathUtils.degToRad) as Vec3), 'XYZ')
  anchor.scale.fromArray(t.scale)
}

function surface(part: Part, material: Material | null) {
  if (!part.solid) return
  if (material) {
    if (!part.finish) {
      part.finish = machined(new T.MeshStandardMaterial())
      part.solid.traverse((o) => {
        if (o instanceof T.Mesh) o.material = part.finish
      })
    }
    part.finish.color.set(material.color)
    part.finish.metalness = material.metalness
    part.finish.roughness = material.roughness
    part.finish.name = material.color
  } else if (part.finish && part.asset) {
    part.finish.dispose()
    part.finish = undefined
    part.solid.removeFromParent()
    part.solid = part.asset.model.clone()
    part.origin.add(part.solid)
  }
}

export class Assembly {
  readonly root = new T.Group()
  readonly parts = new Map<string, Part>()
  private assets = new Map<string, Asset>()
  private loader = new GLTFLoader()
  builds = 0
  constructor(readonly client: GeometryClient) {
    this.root.name = 'Kinetic Studio'
  }
  diagnostics = (id: string) => this.parts.get(id)?.asset?.diagnostics
  get assetCount() {
    return this.assets.size
  }
  get triangles() {
    let count = 0
    this.root.traverseVisible((o) => {
      if (o instanceof T.Mesh) count += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3
    })
    return count
  }

  /** Compiling is speculative. No changes to the attached scene until every part
   * has evaluated and the document store confirms that the revision still matches. */
  prepare = async (doc: SceneDocument, signal: AbortSignal) => {
    const staged = new Map<string, Asset>()
    const byId = new Map<string, Asset>()
    const cleanup = () => {
      for (const asset of staged.values()) disposeAsset(asset)
      staged.clear()
    }
    try {
      let geometryBytes = 0,
        triangles = 0
      for (const node of doc.nodes) {
        const definition = effectiveGeometry(doc, node)
        if (!definition) continue
        const key = geometryKey(definition)
        let asset = this.assets.get(key) ?? staged.get(key)
        if (!asset) {
          signal.throwIfAborted()
          const { glb, diagnostics } = await this.client.compile(definition, signal)
          signal.throwIfAborted()
          geometryBytes += glb.byteLength
          if (geometryBytes > 160 * 1024 * 1024)
            throw Error('This change exceeds 160 MB of new meshes. Reduce segment or pattern counts.')
          const { scene } = await this.loader.parseAsync(glb, '')
          asset = { model: millimetres(scene), diagnostics }
          this.builds++
          staged.set(key, asset)
          signal.throwIfAborted()
        }
        triangles += asset.diagnostics.triangles
        if (triangles > 6_000_000)
          throw Error('This edit exceeds six million triangles. Use fewer segments or instances.')
        byId.set(node.id, asset)
      }
    } catch (error) {
      cleanup()
      throw error
    }
    return {
      cleanup,
      commit: () => {
        for (const [key, asset] of staged) this.assets.set(key, asset)
        staged.clear()
        this.reconcile(doc, byId)
        const used = new Set(byId.values())
        for (const [key, asset] of this.assets)
          if (!used.has(asset)) {
            disposeAsset(asset)
            this.assets.delete(key)
          }
      },
    }
  }

  private reconcile(doc: SceneDocument, assets: Map<string, Asset>) {
    const ids = new Set(doc.nodes.map((n) => n.id))
    for (const [id, p] of this.parts)
      if (!ids.has(id)) {
        p.anchor.removeFromParent()
        p.finish?.dispose()
        this.parts.delete(id)
      }
    // Detach changed parents before reattaching so a parent/child swap is safe.
    for (const node of doc.nodes) {
      let p = this.parts.get(node.id)
      if (!p) {
        p = { anchor: new T.Group(), origin: new T.Group() }
        p.anchor.userData.kineticId = node.id
        p.anchor.add(p.origin)
        this.parts.set(node.id, p)
      }
      if (p.anchor.parent !== (node.parentId ? this.parts.get(node.parentId)?.origin : this.root))
        p.anchor.removeFromParent()
      p.anchor.visible = node.visible
      p.anchor.name = node.name
      const asset = assets.get(node.id)
      if (p.asset !== asset) {
        p.solid?.removeFromParent()
        p.finish?.dispose()
        p.finish = undefined
        p.asset = asset
        p.solid = asset?.model.clone()
        if (p.solid) p.origin.add(p.solid)
      }
      surface(p, node.material)
    }
    for (const n of doc.nodes) {
      const p = this.parts.get(n.id)!
      if (!p.anchor.parent) (n.parentId ? this.parts.get(n.parentId)!.origin : this.root).add(p.anchor)
    }
  }

  pose(transforms: Map<string, Transform>, skip?: string) {
    for (const [id, t] of transforms) {
      const p = this.parts.get(id)
      if (p && id !== skip) assignPose(p.anchor, p.origin, t)
    }
    this.root.updateMatrixWorld(true)
  }
  objects(ids: string[]) {
    return ids.flatMap((id) => this.parts.get(id)?.anchor ?? [])
  }
  bounds(ids: string[] = []) {
    const bounds = new T.Box3()
    for (const group of ids.length ? this.objects(ids) : [this.root])
      group.traverseVisible((o) => {
        if (!(o instanceof T.Mesh)) return
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
        bounds.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld))
      })
    return bounds
  }
  dispose() {
    for (const p of this.parts.values()) p.finish?.dispose()
    for (const asset of this.assets.values()) disposeAsset(asset)
    this.assets.clear()
    this.root.clear()
    this.parts.clear()
  }
}
