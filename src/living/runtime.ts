import * as T from 'three'
import { livingContact } from '../render/lighting/receiver'
import type { SceneDocument, ModelAsset, Vec3 } from '../core/schema'
import type { GeometryDiagnostics } from '../geometry/protocol'
import type { AssetPool } from '../assets/pool'
import { windAt, type Living, type Climate } from './schema'
import type { Mechanism } from './people/schema'

type Link = { mechanism: Mechanism; matrix: T.Matrix4 }
export interface Source {
  id: string
  recipe: Living
  asset?: ModelAsset
  blob?: Blob
  hidden?: boolean
  budget?: {
    nodes: number
    bones: number
    draws: number
    triangles: number
    morphs: number
    meshes: number
    surfaces: number
  }
  bounds?: { min: Vec3; max: Vec3 }
}
interface Instance {
  knots?: (end: number, start?: number) => { times: number[]; steps: number[] }
  root: T.Group
  seek: (
    t: number,
    wind: number,
    eye?: Vec3,
    direction?: number,
    link?: Link,
    weather?: { direction: number; key: string; sample: (s: number) => number },
  ) => void
  inspect: (t: number, link?: Link) => unknown
  dispose?: () => void
}
export interface Occurrence {
  source: Source
  frame: T.Group
  instance: Instance
  diagnostic: GeometryDiagnostics
}
export type Cast = Map<string, Occurrence>

export function sourceFor(
  doc: SceneDocument,
  id: string,
  recipe: Living,
  pool?: Pick<AssetPool, 'blob'>,
): Source {
  if (recipe.kind !== 'model') return { id, recipe }
  const asset = doc.assets?.find((a): a is ModelAsset => 'model' in a && a.id === recipe.options.assetId)
  if (!asset || !pool) throw Error('Missing local model for ' + id + '. Reopen the portable project.')
  return { id, recipe, asset, blob: pool.blob(asset) }
}
async function construct({ recipe: r, asset, blob }: Source, signal?: AbortSignal): Promise<Instance> {
  switch (r.kind) {
    case 'person': {
      const p = (await import('./people')).makePerson(r.options)
      return {
        ...p,
        root: p.root,
        seek: (t, w, _eye, _dir, link, weather) => p.seek(t, w, link, weather),
        inspect: (t, link) => p.inspect(t, link),
      }
    }
    case 'mechanism':
      return (await import('./people')).makeMechanism(r.options)
    case 'animal':
      return (await import('./nature')).makeAnimal(r.options)
    case 'herd':
      return (await import('./nature')).makeHerd(r.options)
    case 'tree':
      return (await import('./nature')).makeTree(r.options)
    case 'terrain':
      return (await import('./nature')).makeTerrainAsync(r.options, signal)
    case 'model':
      return (await import('./assets')).makeModel(r.options, { blob: () => blob! }, asset!, signal)
  }
}
export function disposeOccurrence(o: Occurrence) {
  o.frame.removeFromParent()
  if (o.instance.dispose) return o.instance.dispose()
  const owned = new Set<{ dispose: () => void }>()
  o.frame.traverse((m) => {
    if (m instanceof T.Mesh || m instanceof T.Line || m instanceof T.Points) {
      owned.add(m.geometry)
      if (m instanceof T.SkinnedMesh) owned.add(m.skeleton)
      if (m instanceof T.InstancedMesh) owned.add(m)
      for (const mat of [m.material].flat()) {
        owned.add(mat)
        for (const v of Object.values(mat)) if (v instanceof T.Texture) owned.add(v)
      }
    }
  })
  for (const v of owned) v.dispose()
}
export async function buildOccurrence(source: Source, signal?: AbortSignal): Promise<Occurrence> {
  signal?.throwIfAborted()
  const started = performance.now()
  const instance = await construct(source, signal)
  const frame = new T.Group()
  frame.name = source.id
  frame.visible = !source.hidden
  frame.add(instance.root)
  const o = { source, instance, frame, diagnostic: {} as GeometryDiagnostics }
  try {
    signal?.throwIfAborted()
    instance.seek(0, 0)
    frame.updateMatrixWorld(true)
    const box = new T.Box3().setFromObject(frame)
    if (box.isEmpty() || ![...box.min.toArray(), ...box.max.toArray()].every(Number.isFinite))
      throw Error(source.id + ': no finite model bounds')
    let vertices = 0,
      triangles = 0,
      parts = 0
    instance.root.traverseVisible((m) => {
      if (!(m instanceof T.Mesh)) return
      for (const material of [m.material].flat()) livingContact(material)
      const n = m instanceof T.InstancedMesh ? m.count : 1
      vertices += n * m.geometry.attributes.position.count
      triangles += (n * (m.geometry.index?.count ?? m.geometry.attributes.position.count)) / 3
      parts++
    })
    o.diagnostic = {
      elapsedMs: performance.now() - started,
      min: box.min.toArray(),
      max: box.max.toArray(),
      size: box.getSize(new T.Vector3()).toArray(),
      vertices,
      triangles,
      parts,
      components: 0,
      volume: 0,
      watertight: false,
      boundaryEdges: 0,
      degenerateFaces: 0,
      nonManifoldEdges: 0,
      nonManifoldVertices: 0,
      warnings: ['Living surface • initial pose bounds only. Solid topology and volume are not evaluated.'],
    }
    return o
  } catch (e) {
    disposeOccurrence(o)
    throw e
  }
}
export function linkFor(o: Occurrence, cast: Cast) {
  const r = o.source.recipe
  if ((r.kind !== 'person' && r.kind !== 'model') || !r.mechanismId) return
  const target = cast.get(r.mechanismId)
  if (target?.source.recipe.kind !== 'mechanism') return
  return {
    mechanism: target.source.recipe.options,
    matrix: o.frame.matrixWorld.clone().invert().multiply(target.frame.matrixWorld),
  }
}
type Matrices = Map<string, number[]> | Map<string, T.Matrix4>
export function poseCast(cast: Cast, t: number, climate: Climate, eye?: Vec3, matrices?: Matrices) {
  const wind = windAt(climate, t),
    weather = {
      direction: climate.direction,
      key: JSON.stringify(climate),
      sample: (s: number) => windAt(climate, s),
    }
  if (matrices)
    for (const { frame, source } of cast.values()) {
      const m = matrices.get(source.id)
      if (!m) throw Error('Missing living pose for ' + source.id)
      frame.matrixAutoUpdate = false
      if (Array.isArray(m)) frame.matrix.fromArray(m)
      else frame.matrix.copy(m)
      frame.matrixWorld.copy(frame.matrix)
      frame.matrixWorldNeedsUpdate = true
    }
  for (const o of cast.values()) {
    const localEye = eye
      ? new T.Vector3(...eye).applyMatrix4(o.frame.matrixWorld.clone().invert()).toArray()
      : undefined
    o.instance.seek(t, wind, localEye, climate.direction, linkFor(o, cast), weather)
    o.frame.updateMatrixWorld(true)
  }
}
export function atmosphere(scene: T.Scene, climate: Climate | undefined, color: string) {
  scene.fog = climate?.mist ? new T.FogExp2(color, climate.mist / 100000) : null
}
export async function restoreCast(sources: Source[] | undefined, root: T.Group, signal?: AbortSignal) {
  const cast: Cast = new Map()
  try {
    for (const s of sources ?? []) {
      const o = await buildOccurrence(s, signal)
      cast.set(s.id, o)
      root.add(o.frame)
    }
    return cast
  } catch (e) {
    cast.forEach(disposeOccurrence)
    throw e
  }
}
