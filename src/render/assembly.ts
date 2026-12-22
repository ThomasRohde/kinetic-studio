import { buildOccurrence, sourceFor, disposeOccurrence, poseCast, type Cast } from '../living/runtime'
import type { AssetPool } from '../assets/pool'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { reflectedAsset } from './mirror'
import { geometryRegions, type RegionCall } from '../geometry/regions'
import { machined } from './finish'
import { evaluate, worldMatrices } from '../core/motion'
import { interruptible } from '../core/interrupt'
import { SceneError } from '../core/errors'
import { geometryIssues } from '../geometry/protocol'
import { sceneMeshLimits } from '../geometry/limits'
import { localMeshes } from './snapshot'
import {
  resolvedNode,
  effectiveGeometry,
  isImage,
  type SceneDocument,
  type SceneNode,
  type Transform,
} from '../core'
import { geometryKey, type GeometryClient, type GeometryDiagnostics } from '../geometry'
import { SurfacePool, type SurfaceBinding, type MappingInfo, type ReadImage } from './surfaces'

// A worker snapshot stores owner IDs and *local* triangles. Placement is
// evaluated separately for every view, time sample and production frame.
function sameBinding(a: SceneNode, b: SceneNode) {
  return (
    a.id === b.id &&
    a.parentId === b.parentId &&
    a.visible === b.visible &&
    a.geometry === b.geometry &&
    a.living === b.living &&
    a.sourceId === b.sourceId &&
    a.mirror === b.mirror &&
    a.material === b.material &&
    a.materialId === b.materialId &&
    a.inheritMaterial === b.inheritMaterial &&
    a.regions === b.regions &&
    a.shading === b.shading
  )
}
function sameItems(a?: readonly unknown[], b?: readonly unknown[]) {
  return a === b || (a?.length === b?.length && !!a && !!b && a.every((v, i) => v === b[i]))
}
type Asset = { model: T.Group; diagnostics: GeometryDiagnostics }
interface Part {
  anchor: T.Group
  origin: T.Group
  asset?: Asset
  template?: T.Group
  mapping?: MappingInfo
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
export function millimetres(
  scene: T.Group,
  calls: readonly RegionCall[] = [],
  diagnostics?: GeometryDiagnostics,
) {
  const markers = new Map(calls.map((c) => [c.marker, c.id]))
  const regions: NonNullable<GeometryDiagnostics['regions']> = []
  const root = new T.Group()
  root.rotation.x = Math.PI / 2
  root.scale.setScalar(1000)
  root.add(scene)
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      const part: string = o.userData.name || o.name || 'result'
      o.userData.kineticRegion = part
      const name: string = Array.isArray(o.material) ? '' : o.material.name
      const materialId = markers.get(name)
      if (materialId) o.userData.kineticMaterialId = materialId
      regions.push({ part, ...(materialId ? { materialId } : name ? { native: name } : {}) })
      o.castShadow = o.receiveShadow = true
      for (const m of [o.material].flat()) if (m instanceof T.MeshStandardMaterial) machined(m)
    }
  })
  if (diagnostics) diagnostics.regions = regions
  return root
}

export function assignPose(anchor: T.Object3D, origin: T.Object3D, t: Transform) {
  anchor.position.fromArray(t.position).add(origin.position.fromArray(t.pivot))
  origin.position.negate()
  const x = t.rotation[0] * T.MathUtils.DEG2RAD,
    y = t.rotation[1] * T.MathUtils.DEG2RAD,
    z = t.rotation[2] * T.MathUtils.DEG2RAD
  const r = anchor.rotation
  if (x !== r.x || y !== r.y || z !== r.z || r.order !== 'XYZ') r.set(x, y, z, 'XYZ')
  anchor.scale.fromArray(t.scale)
}

function surface(part: Part, binding: SurfaceBinding | undefined) {
  const finish = binding?.finish
  const fresh = part.template !== binding?.model || Boolean(part.finish && !finish)
  if (fresh) {
    part.template = binding?.model
    part.solid?.removeFromParent()
    part.solid = binding?.model.clone()
    if (part.solid) part.origin.add(part.solid)
  }
  if (finish && (fresh || part.finish !== finish))
    part.solid?.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.material = finish
        o.castShadow =
          finish.opacity > 0.05 && (!(finish instanceof T.MeshPhysicalMaterial) || finish.transmission < 0.9)
      }
    })
  part.mapping = binding?.mapping
  part.finish = finish
}

export class Assembly {
  cast: Cast = new Map()
  readonly root = new T.Group()
  readonly parts = new Map<string, Part>()
  private readonly visible: T.Mesh[] = []
  private readonly order: T.Object3D[] = []
  get visibleMeshes(): readonly T.Mesh[] {
    return this.visible
  }
  private assets = new Map<string, Asset>()
  private surfaces = new SurfacePool()
  private loader = new GLTFLoader()
  builds = 0
  generation = 0
  private installed?: Pick<SceneDocument, 'nodes' | 'materials' | 'assets'>
  private home?: {
    nodes: SceneDocument['nodes']
    motions: SceneDocument['motions']
    constraints: SceneDocument['constraints']
    attachments: SceneDocument['attachments']
    bake: unknown
    explode?: number
    box: T.Box3
  }
  // A fixed stage established at t=0 prevents a moving part from taking
  // its floor with it. Shared by live, contact sheets and movie frames.
  stage(d: SceneDocument, explode?: number) {
    const old = this.home
    const bake = d.physics?.enabled && d.physics.bake
    if (
      old &&
      old.nodes === d.nodes &&
      old.motions === d.motions &&
      old.constraints === d.constraints &&
      old.attachments === d.attachments &&
      old.bake === bake &&
      old.explode === explode
    )
      return old.box
    const box = new T.Box3()
    const matrices = worldMatrices(d, evaluate(d, 0, explode))
    this.root.traverseVisible((o) => {
      const id = o.userData.kineticId
      const part = typeof id === 'string' ? this.parts.get(id) : undefined
      const actor = this.cast.get(id)
      if (actor)
        box.union(
          new T.Box3(
            new T.Vector3(...actor.diagnostic.min),
            new T.Vector3(...actor.diagnostic.max),
          ).applyMatrix4(matrices.get(id)!),
        )
      if (!part?.solid) return
      localMeshes(part.solid, (mesh, local) => {
        const g = mesh.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        box.union(g.boundingBox!.clone().applyMatrix4(local.premultiply(matrices.get(id)!)))
      })
    })
    this.home = {
      nodes: d.nodes,
      motions: d.motions,
      constraints: d.constraints,
      attachments: d.attachments,
      bake,
      explode,
      box,
    }
    return box
  }
  constructor(
    readonly client: GeometryClient,
    private readImage?: ReadImage,
    private pool?: AssetPool,
  ) {
    this.root.name = 'Kinetic Studio'
  }
  diagnostics = (id: string) => this.parts.get(id)?.asset?.diagnostics ?? this.cast.get(id)?.diagnostic
  mapping = (id: string) => this.parts.get(id)?.mapping
  surfaceStats = () => this.surfaces.stats()
  get assetCount() {
    return this.assets.size
  }
  get triangles() {
    let count = 0
    for (const o of this.visible)
      count +=
        ((o instanceof T.InstancedMesh ? o.count : 1) *
          (o.geometry.index?.count ?? o.geometry.attributes.position.count)) /
        3
    return count
  }

  /** Compiling is speculative. No changes to the attached scene until every part
   * has evaluated and the document store confirms that the revision still matches. */
  prepare = async (doc: SceneDocument, signal: AbortSignal) => {
    signal.throwIfAborted()
    // Immutable inputs retain identity across motion, camera, lighting and
    // audio edits. Keep the mounted geometry and the worker snapshot hot.
    const last = this.installed
    if (last && last.nodes === doc.nodes && last.materials === doc.materials && last.assets === doc.assets)
      return { commit() {}, cleanup() {} }
    if (
      last &&
      last.nodes.length === doc.nodes.length &&
      sameItems(last.materials, doc.materials) &&
      sameItems(last.assets, doc.assets)
    ) {
      const renamed: SceneNode[] = []
      let moved = false
      if (
        doc.nodes.every((node, i) => {
          const old = last.nodes[i]
          if (old === node) return true
          if (!sameBinding(node, old)) return false
          if (old.name !== node.name) renamed.push(node)
          if (
            old.position !== node.position ||
            old.pivot !== node.pivot ||
            old.rotation !== node.rotation ||
            old.scale !== node.scale
          )
            moved = true
          return true
        })
      )
        return {
          cleanup() {},
          commit: () => {
            for (const node of renamed) this.parts.get(node.id)!.anchor.name = node.name
            if (!moved && this.home?.nodes === last.nodes) this.home.nodes = doc.nodes
            this.installed = { nodes: doc.nodes, materials: doc.materials, assets: doc.assets }
          },
        }
    }
    const staged = new Map<string, Asset>()
    const surfaces = new SurfacePool(doc.assets?.filter(isImage), this.readImage)
    const bindings = new Map<string, SurfaceBinding>()
    const byId = new Map<string, Asset>()
    const cast: Cast = new Map(),
      fresh: Cast = new Map()
    const cleanup = () => {
      fresh.forEach(disposeOccurrence)
      fresh.clear()
      if (surfaces !== this.surfaces) surfaces.dispose(this.surfaces)
      for (const asset of staged.values()) disposeAsset(asset)
      staged.clear()
    }
    let subject: string | undefined
    try {
      let geometryBytes = 0,
        triangles = 0
      const nodes = doc.nodes.map((n) => resolvedNode(doc, n))
      surfaces.preflight(nodes)
      let when = performance.now()
      for (const node of nodes) {
        subject = node.id
        if (performance.now() - when > 14) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
          signal.throwIfAborted()
          when = performance.now()
        }
        if (node.living) {
          const src = sourceFor(doc, node.id, node.living, this.pool)
          const old = this.cast.get(node.id)
          if (old && old.source.recipe === node.living && old.source.asset === src.asset)
            cast.set(node.id, old)
          else {
            const built = await buildOccurrence(src, signal)
            fresh.set(node.id, built)
            cast.set(node.id, built)
          }
          continue
        }
        const definition = effectiveGeometry(doc, node)
        if (!definition) continue
        const key = geometryKey(definition)
        const variant = node.mirror ? node.mirror + ':' + key : key
        const base = this.assets.get(key) ?? staged.get(key)
        let asset = this.assets.get(variant) ?? staged.get(variant) ?? base
        if (!asset) {
          signal.throwIfAborted()
          const { glb, diagnostics } = await this.client.compile(definition, signal)
          signal.throwIfAborted()
          geometryBytes += glb.byteLength
          if (geometryBytes > sceneMeshLimits.newGlbBytes)
            throw new SceneError(
              'resource_limit',
              'This change exceeds 160 MB of new meshes. Reduce segment or pattern counts.',
            )
          const { scene } = await interruptible(
            signal,
            () => this.loader.parseAsync(glb, ''),
            (late) => disposeAsset({ model: late.scene, diagnostics }),
          )
          asset = { model: millimetres(scene, geometryRegions(definition), diagnostics), diagnostics }
          this.builds++
          staged.set(key, asset)
          signal.throwIfAborted()
        }
        if (node.mirror && !this.assets.has(variant) && !staged.has(variant)) {
          asset = reflectedAsset(asset, node.mirror)
          staged.set(variant, asset)
        }
        triangles += asset.diagnostics.triangles
        if (triangles > sceneMeshLimits.triangles)
          throw new SceneError(
            'resource_limit',
            'This edit exceeds six million triangles. Use fewer segments or instances.',
          )
        byId.set(node.id, asset)
        bindings.set(node.id, await surfaces.bindNode(doc, node, asset.model, signal, this.surfaces))
        signal.throwIfAborted()
      }
    } catch (error) {
      cleanup()
      if (subject && !signal.aborted) {
        if (error instanceof SceneError)
          throw new SceneError(error.code, error.message, { nodeId: subject, ...error.details })
        if (error instanceof Error && error.name !== 'AbortError') {
          const issues = geometryIssues(error)
          throw new SceneError(
            /memory|exceeds|too many|limit/i.test(error.message) ? 'resource_limit' : 'geometry',
            error.message,
            { nodeId: subject, ...(issues ? { issues } : {}) },
          )
        }
      }
      throw error
    }
    return {
      cleanup,
      commit: () => {
        for (const [key, asset] of staged) this.assets.set(key, asset)
        staged.clear()
        fresh.clear()
        for (const [id, o] of this.cast) if (cast.get(id) !== o) disposeOccurrence(o)
        this.cast = cast
        this.reconcile(doc, byId, bindings)
        this.installed = { nodes: doc.nodes, materials: doc.materials, assets: doc.assets }
        this.generation++
        this.home = undefined
        surfaces.adoptSamplers(this.surfaces)
        this.surfaces.dispose(surfaces)
        this.surfaces = surfaces
        const used = new Set(byId.values())
        for (const [key, asset] of this.assets)
          if (!used.has(asset)) {
            disposeAsset(asset)
            this.assets.delete(key)
          }
      },
    }
  }

  private reconcile(doc: SceneDocument, assets: Map<string, Asset>, bindings: Map<string, SurfaceBinding>) {
    const ids = new Set(doc.nodes.map((n) => n.id))
    for (const [id, p] of this.parts)
      if (!ids.has(id)) {
        p.anchor.removeFromParent()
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
      p.asset = assets.get(node.id)
      surface(p, bindings.get(node.id))
      const actor = this.cast.get(node.id)
      if (actor && actor.frame.parent !== p.origin) p.origin.add(actor.frame)
    }
    for (const n of doc.nodes) {
      const p = this.parts.get(n.id)!
      if (!p.anchor.parent) (n.parentId ? this.parts.get(n.parentId)!.origin : this.root).add(p.anchor)
    }
    this.visible.length = this.order.length = 0
    this.root.traverseVisible((o) => {
      if (o instanceof T.Mesh) this.visible.push(o)
    })
    if (!this.cast.size && doc.nodes.length >= 256) {
      // Imported mesh-local transforms are fixed for the lifetime of a
      // binding. Keep a parent-first sequence including hidden branches.
      this.root.traverse((o) => {
        if (o.matrixAutoUpdate) o.updateMatrix()
        if (o !== this.root) this.order.push(o)
      })
    }
  }

  pose(transforms: Map<string, Transform>, skip?: string) {
    for (const [id, t] of transforms) {
      const p = this.parts.get(id)
      if (p && id !== skip) assignPose(p.anchor, p.origin, t)
      if (p && this.order.length) {
        p.anchor.updateMatrix()
        p.origin.updateMatrix()
      }
    }
    if (!this.order.length) return this.root.updateMatrixWorld(true)
    this.root.updateWorldMatrix(false, false)
    for (const o of this.order) {
      if (o.matrixWorldAutoUpdate) o.matrixWorld.multiplyMatrices(o.parent!.matrixWorld, o.matrix)
      o.matrixWorldNeedsUpdate = false
    }
  }
  seekLiving(doc: SceneDocument, t: number, eye?: SceneDocument['camera']['position']) {
    if (this.cast.size && doc.climate) poseCast(this.cast, t, doc.climate, eye)
  }
  objects(ids: string[]) {
    return ids.flatMap((id) => this.parts.get(id)?.anchor ?? [])
  }
  bounds(ids: string[] = []) {
    const bounds = new T.Box3()
    for (const group of ids.length ? this.objects(ids) : [this.root])
      group.traverseVisible((o) => {
        if (!(o instanceof T.Mesh)) return
        if (o instanceof T.InstancedMesh || o instanceof T.SkinnedMesh) {
          if (!o.boundingBox || o instanceof T.SkinnedMesh) o.computeBoundingBox()
          if (o.boundingBox) bounds.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld))
          return
        }
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
        bounds.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld))
      })
    return bounds
  }
  dispose() {
    this.cast.forEach(disposeOccurrence)
    this.cast.clear()
    this.installed = undefined
    this.visible.length = this.order.length = 0
    this.surfaces.dispose()
    for (const asset of this.assets.values()) disposeAsset(asset)
    this.assets.clear()
    this.root.clear()
    this.parts.clear()
  }
}
