import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { GameActions } from './actions'
import { encodedCost } from './cost'
import type { Part, MotionFile } from './format'
import {
  readGlb,
  disposeGlb,
  indexAsset,
  originalPart,
  partMatrix,
  socketWorld,
  partBounds,
  setVisible,
  subtree,
  type Rig,
} from './kinetic'
import { readMotion } from './motion'
import { unpackGame, type Level } from './package'
import { proxyWorld, shapes, verifyBasis } from './spatial'

export { GameActions } from './actions'
export { pairActor } from './actorPose'
export { setVisible } from './kinetic'
export {
  originalPart,
  partMatrix,
  socketWorld,
  partBounds,
  subtree,
  indexAsset,
  readGlb,
  disposeGlb,
  trackBounds,
} from './kinetic'
export { studioPoint, studioSize, proxyWorld, verifyBasis } from './spatial'
export { attachLivingWind } from './livingWind'
export { readMotion, bindMotion, Player, followCamera } from './motion'
export { unpackGame, levels } from './package'
export { encodedCost } from './cost'
export type * from './format'
export type { Level } from './package'
export type { Rig } from './kinetic'
export type { Collider } from './spatial'
export type { Playback } from './actions'
export const version = '2.5.0'
type Input = Blob | ArrayBuffer | Uint8Array
type Cost = Awaited<ReturnType<typeof encodedCost>>
type RecordLevel = { rig: Rig; cost: Cost; bytes: number; errorMm: number }
function bytes(input: Input) {
  return input instanceof Blob
    ? input
    : new Blob([input instanceof Uint8Array ? Uint8Array.from(input) : input])
}
function requireValue<T>(value: T | undefined, id: string): T {
  if (value === undefined) throw Object.assign(Error('Missing ' + id), { code: 'MISSING' })
  return value
}
function unique<T>(values: T[], id: string) {
  if (values.length > 1)
    throw Object.assign(Error('Ambiguous ' + id + '. Choose an occurrence ID.'), { code: 'AMBIGUOUS' })
  return requireValue(values[0], id)
}
export async function loadGameClip(input: Input, { signal }: { signal?: AbortSignal } = {}) {
  signal?.throwIfAborted()
  const file = await readMotion(bytes(input))
  signal?.throwIfAborted()
  return file
}

export async function readRig(blob: Blob, signal?: AbortSignal) {
  const asset = await readGlb(blob, signal)
  try {
    const rig = indexAsset(asset)
    verifyBasis(rig)
    shapes(rig)
    return rig
  } catch (e) {
    disposeGlb(asset)
    throw e
  }
}

export async function loadGameAsset(
  input: Input,
  { signal, clips = [] }: { signal?: AbortSignal; clips?: Input[] } = {},
) {
  signal?.throwIfAborted()
  const data = bytes(input)
  const magic = new Uint8Array(await data.slice(0, 2).arrayBuffer())
  const pack = magic[0] === 80 && magic[1] === 75 ? await unpackGame(data, signal) : undefined
  const records = new Map<Level, RecordLevel>()
  try {
    let primary: Rig | undefined
    for (const [expected, blob] of pack?.variants ?? new Map([[undefined, data]])) {
      const rig = await readRig(blob, signal)
      try {
        const level = rig.model.level ?? 'full'
        if (
          !['full', 'medium', 'distant', 'collision'].includes(level) ||
          (expected && expected !== level) ||
          (pack && pack.fingerprint !== rig.model.fingerprint)
        )
          throw Error('BINDING · Wrong level or model fingerprint.')
        if (
          pack &&
          level !== 'collision' &&
          JSON.stringify(pack.record.actions) !== JSON.stringify(rig.model.actions)
        )
          throw Error('BINDING · Bundle action index does not match the model.')
        if (primary) {
          if (
            primary.parts.size !== rig.parts.size ||
            [...primary.parts].some(([id, p]) => {
              const other = rig.parts.get(id)
              return (
                !other ||
                other.parentId !== p.parentId ||
                JSON.stringify(other.rest) !== JSON.stringify(p.rest)
              )
            })
          )
            throw Error('BINDING · Level hierarchy or rest pose mismatch.')
          if (
            level !== 'collision' &&
            JSON.stringify(primary.model.actions) !== JSON.stringify(rig.model.actions)
          )
            throw Error('BINDING · A detail level is missing action targets.')
        }
        primary ??= rig
        const cost = await encodedCost(blob)
        records.set(level, { rig, cost, bytes: blob.size, errorMm: pack?.errors.get(level) ?? 0 })
      } catch (e) {
        disposeGlb(rig.asset)
        throw e
      }
    }
    const extra: MotionFile[] = []
    if (clips.length > 12) throw Error('Choose at most 12 companion clips.')
    for (const input of clips) extra.push(await loadGameClip(input, { signal }))
    signal?.throwIfAborted()
    return new GameSource(records, extra, pack?.verified ?? false)
  } catch (e) {
    for (const r of records.values()) disposeGlb(r.rig.asset)
    throw e
  }
}
export class GameSource {
  private released = false
  private live = 0
  readonly report
  constructor(
    private records: Map<Level, RecordLevel>,
    private extra: MotionFile[],
    verified: boolean,
  ) {
    const rigs = [...records.values()].map((r) => r.rig)
    const check = new GameActions(rigs)
    for (const clip of extra) check.add(clip)
    this.report = {
      version,
      verified,
      source: rigs[0].model.source,
      fingerprint: rigs[0].model.fingerprint,
      levels: [...records].map(([level, { cost, bytes, errorMm }]) => ({ level, bytes, errorMm, ...cost })),
      actions: check.list,
    }
    check.dispose()
  }
  instantiate() {
    if (this.released) throw Error('DISPOSED · This source is released.')
    const instance = new GameInstance(this.records, this.extra, () => {
      this.live--
      this.cleanup()
    })
    this.live++
    return instance
  }
  get resources() {
    return { instances: this.live, levels: this.records.size, released: this.released }
  }
  private cleanup() {
    if (!this.released || this.live) return
    for (const r of this.records.values()) disposeGlb(r.rig.asset)
    this.records.clear()
    this.extra = []
  }
  dispose() {
    this.released = true
    this.cleanup()
  }
}

export type DetailInput = {
  distanceM: number
  viewportHeight: number
  fovDeg: number
  pixelError?: number
  hysteresis?: number
}
export function selectDetail(current: Level, errors: ReadonlyMap<Level, number>, view: DetailInput): Level {
  const { distanceM, viewportHeight, fovDeg, pixelError = 1, hysteresis = 0.15 } = view
  if (
    ![distanceM, viewportHeight, fovDeg, pixelError, hysteresis].every(Number.isFinite) ||
    distanceM < 0 ||
    viewportHeight <= 0 ||
    fovDeg <= 0 ||
    fovDeg >= 180 ||
    pixelError <= 0 ||
    hysteresis < 0 ||
    hysteresis >= 1
  )
    throw Error('Invalid projected error inputs.')
  const projection =
    viewportHeight / (2 * Math.tan((fovDeg * Math.PI) / 360) * Math.max(1e-6, distanceM) * 1000)
  const order: Level[] = ['distant', 'medium', 'full']
  for (const level of order) {
    const error = errors.get(level)
    if (error === undefined) continue
    const entering = order.indexOf(level) < order.indexOf(current)
    if (
      level === 'full' ||
      (distanceM > 0 && error * projection <= pixelError * (entering ? 1 - hysteresis : 1 + hysteresis))
    )
      return level
  }
  return current
}

export class GameInstance {
  readonly root = new T.Group()
  readonly actions: GameActions
  private rigs = new Map<Level, Rig>()
  private errors = new Map<Level, number>()
  private hidden = new Set<string>()
  private custom = new Map<T.Mesh, { base: T.Material | T.Material[]; local: T.Material[] }>()
  private attachments = new Map<T.Object3D, string>()
  private forced = false
  private gone = false
  private level: Level
  private collisionRig: Rig
  private proxies: ReturnType<typeof shapes>
  constructor(
    records: Map<Level, RecordLevel>,
    extra: MotionFile[],
    private release: () => void,
  ) {
    this.level = records.keys().next().value!
    for (const [level, { rig, errorMm }] of records) {
      const scene = clone(rig.asset.scene) as T.Group
      const copy = indexAsset({ ...rig.asset, scene, scenes: [scene] })
      this.rigs.set(level, copy)
      if (level !== 'collision') this.errors.set(level, errorMm)
      this.root.add(scene)
      scene.visible = level === this.level
    }
    this.collisionRig = this.rigs.get('collision') ?? this.rig
    this.proxies = shapes(this.collisionRig)
    this.actions = new GameActions([...this.rigs.values()])
    for (const clip of extra) this.actions.add(clip)
  }
  get rig() {
    return requireValue(this.rigs.get(this.level), 'level ' + this.level)
  }
  get detail() {
    return this.level
  }
  get levels() {
    return [...this.rigs.keys()]
  }
  /** Advanced renderer integration. Shared base geometry and materials are read-only. */
  at(level: Level) {
    return requireValue(this.rigs.get(level), 'level ' + level)
  }
  get parts() {
    return this.rig.parts as ReadonlyMap<string, Part>
  }
  part(id: string) {
    return requireValue(this.parts.get(id), 'part ' + id)
  }
  frame(id: string) {
    return requireValue(this.rig.anchors.get(id), 'independent frame ' + id + '. Export with separateIds')
  }
  findRole(role: string) {
    return [...this.parts.values()].filter((p) => p.semantic?.role === role)
  }
  occurrence(sourceId: string, root?: string) {
    const candidates = root ? subtree(this.rig, [root]) : undefined
    return unique(
      [...this.parts.values()].filter(
        (p) => (p.id === sourceId || p.sourceId === sourceId) && (!candidates || candidates.has(p.id)),
      ),
      sourceId,
    )
  }
  matrix(id: string, space: 'world' | 'local' = 'world') {
    const part = this.part(id),
      world = partMatrix(this.rig, id)
    if (space === 'world') return world
    const parent = part.parentId
      ? partMatrix(this.rig, part.parentId)
      : this.root.matrixWorld
          .clone()
          .multiply(new T.Matrix4().makeRotationX(-Math.PI / 2).scale(new T.Vector3(0.001, 0.001, 0.001)))
    return parent.invert().multiply(world)
  }
  point(id: string) {
    const part = this.part(id)
    return new T.Vector3(...(part.semantic?.point ?? [0, 0, 0])).applyMatrix4(this.matrix(id))
  }
  direction(id: string) {
    const axis = requireValue(this.part(id).semantic?.jointAxis, 'joint axis ' + id)
    return new T.Vector3(...axis).transformDirection(this.matrix(id))
  }
  readonly interactions = {
    find: (key: string) => [...this.parts.values()].filter((p) => p.semantic?.interactionId === key),
    require: (key: string) => {
      const p = unique(this.interactions.find(key), 'interaction ' + key)
      return {
        id: p.id,
        part: p,
        worldPosition: () => this.point(p.id),
        worldMatrix: () => this.matrix(p.id),
      }
    },
  }
  socket(id: string) {
    unique(
      this.rig.model.sockets.filter((s) => s.id === id),
      'socket ' + id,
    )
    return socketWorld(this.rig, id)
  }
  attach(id: string, obj: T.Object3D) {
    for (const r of this.rigs.values()) requireValue(r.origins.get(id), 'retained owner ' + id)
    this.rig.origins.get(id)!.add(obj)
    this.attachments.set(obj, id)
    return () => {
      this.attachments.delete(obj)
      obj.removeFromParent()
    }
  }
  bounds(id?: string) {
    return partBounds(this.rig, id ? subtree(this.rig, [this.part(id).id]) : undefined)
  }
  colliders(id?: string) {
    if (id) this.part(id)
    return this.proxies.filter((p) => !id || p.id === id).map((p) => proxyWorld(this.collisionRig, p))
  }
  resolveHit(hit: T.Intersection) {
    if (!this.rig.surfaces.some((s) => s.mesh === hit.object)) return
    for (let o: T.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) return
    return originalPart(this.rig, hit)
  }
  setVisible(id: string, visible: boolean) {
    this.part(id)
    if (visible) this.hidden.delete(id)
    else this.hidden.add(id)
    for (const r of this.rigs.values()) {
      const skip = subtree(r, [...this.hidden])
      setVisible(r, (key) => !skip.has(key))
    }
  }
  overrideMaterial(id: string, edit?: (m: T.Material) => void) {
    this.part(id)
    const surfaces = [...this.rigs.values()]
      .filter((r) => r.model.level !== 'collision')
      .flatMap((r) => r.surfaces)
      .filter((s) => s.ranges.some((row) => row[0] === id))
    if (!surfaces.length || surfaces.some((s) => s.ranges.some((row) => row[0] !== id)))
      throw Error('MATERIAL · Export ' + id + ' with separateIds for independent material changes.')
    const prepared = new Map<T.Mesh, T.Material[]>()
    try {
      if (edit)
        for (const { mesh } of surfaces) {
          const base = this.custom.get(mesh)?.base ?? mesh.material
          const local = [base].flat().map((m) => m.clone())
          prepared.set(mesh, local)
          for (const m of local) edit(m)
        }
    } catch (e) {
      for (const local of prepared.values()) for (const m of local) m.dispose()
      throw e
    }
    for (const { mesh } of surfaces) {
      const prior = this.custom.get(mesh),
        base = prior?.base ?? mesh.material
      for (const m of prior?.local ?? []) m.dispose()
      const local = prepared.get(mesh)
      if (local) {
        this.custom.set(mesh, { base, local })
        mesh.material = Array.isArray(base) ? local : local[0]
      } else {
        this.custom.delete(mesh)
        mesh.material = base
      }
    }
  }
  private switchTo(level: Level) {
    const next = this.at(level)
    this.rig.asset.scene.visible = false
    next.asset.scene.visible = true
    this.level = level
    for (const [obj, id] of this.attachments) next.origins.get(id)!.add(obj)
  }
  setDetail(level: Level | 'auto') {
    if (level !== 'auto') this.switchTo(level)
    this.forced = level !== 'auto'
  }
  update(dt: number, view?: DetailInput) {
    if (this.gone) throw Error('DISPOSED · This instance is released.')
    this.actions.update(dt)
    if (view && !this.forced) {
      const target = selectDetail(this.level, this.errors, view)
      if (target !== this.level) this.switchTo(target)
    }
    this.root.updateWorldMatrix(true, true)
  }
  dispose() {
    if (this.gone) return
    this.gone = true
    this.actions.dispose()
    this.root.removeFromParent()
    for (const obj of this.attachments.keys()) obj.removeFromParent()
    this.attachments.clear()
    for (const { local } of this.custom.values()) for (const m of local) m.dispose()
    this.custom.clear()
    for (const rig of this.rigs.values())
      for (const { mesh, geometry } of rig.surfaces) {
        if (mesh.geometry !== geometry) mesh.geometry.dispose()
        if (mesh instanceof T.SkinnedMesh) mesh.skeleton.dispose()
        if (mesh instanceof T.InstancedMesh) mesh.dispose()
      }
    this.rigs.clear()
    this.root.clear()
    this.release()
  }
}
