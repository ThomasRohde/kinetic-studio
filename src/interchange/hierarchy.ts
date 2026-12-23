import * as T from 'three'
import { plan } from '../core/graph'
import { localMatrix, type Frame } from '../core/motion'
import type { SceneDocument } from '../core/schema'
import type { MotionScope } from '../render/glbSampling'
import type { Model } from '../../runtime/format'
import { bindTake, makeCamera, type Take } from './animation'
import type { Settings } from './plan'

export function expanded(doc: SceneDocument, ids?: string[]) {
  const members = new Set(ids)
  if (members.size)
    for (const n of plan(doc).parentsFirst) if (n.parentId && members.has(n.parentId)) members.add(n.id)
  return members
}

/** A retained frame cannot lose its ancestors. Otherwise assigning its
 * local clip would depend on post-multiplication by an implicit transform,
 * which is especially unsafe under nonuniform parent scales. */
function retained(doc: SceneDocument, scope: MotionScope, model: Model, options: Settings, all: boolean) {
  if (all) return scope.visible
  const keep = new Set(options.profile === 'static' ? [] : scope.targets)
  const { nodes } = plan(doc)
  for (const n of doc.nodes) {
    const s = n.semantic
    if (
      n.living ||
      !n.parentId ||
      s?.independent ||
      s?.interactionId ||
      s?.point ||
      s?.jointAxis ||
      s?.role ||
      (options.optimization && s?.collision && s.collision !== 'none')
    )
      keep.add(n.id)
  }
  for (const s of model.sockets) keep.add(s.targetId)
  for (const id of options.separateIds ?? []) keep.add(id)
  for (const action of model.actions ?? []) for (const { partId } of action.bindings) keep.add(partId)
  for (const id of model.audioAnchors ?? []) keep.add(id)
  for (const a of model.assemblies ?? []) keep.add(a.rootId)
  for (const o of model.occurrences ?? []) keep.add(o.id)
  for (const m of model.explodes ?? []) keep.add(m.targetId)
  for (const id of keep) {
    const parent = nodes.get(id)?.parentId
    if (parent) keep.add(parent)
  }
  return keep
}

export type Destination = { frame: T.Group; matrix: T.Matrix4; separate?: boolean }
export function hierarchy(
  doc: SceneDocument,
  scope: MotionScope,
  model: Model,
  options: Settings,
  frame: Frame,
  take: Take | undefined,
  all = false,
) {
  const scene = new T.Scene()
  scene.name = doc.name
  scene.userData.kinetic = model
  const basis = new T.Group()
  basis.name = 'Z up · mm'
  basis.rotation.x = -Math.PI / 2
  basis.scale.setScalar(0.001)
  const camera = makeCamera(frame.camera, options.aspect, take)
  scene.add(basis, camera)
  const keep = retained(doc, scope, model, options, all)
  const separate = new Set(options.separateIds)
  const anchors = new Map<string, T.Object3D>()
  const dest = new Map<string, Destination>()
  for (const n of plan(doc).parentsFirst) {
    const id = n.id
    if (!scope.visible.has(id)) continue
    const pose = frame.transforms.get(id)!
    const parent = n.parentId ? dest.get(n.parentId)! : { frame: basis, matrix: new T.Matrix4() }
    if (!keep.has(id)) {
      dest.set(id, { frame: parent.frame, matrix: localMatrix(pose).premultiply(parent.matrix) })
      continue
    }
    const anchor = new T.Group(),
      origin = new T.Group()
    anchor.name = n.name
    anchor.userData.kineticId = id
    origin.userData.kineticOrigin = id
    anchor.position.fromArray(pose.position).add(origin.position.fromArray(pose.pivot))
    origin.position.negate()
    anchor.rotation.set(...(pose.rotation.map(T.MathUtils.degToRad) as [number, number, number]), 'XYZ')
    anchor.scale.fromArray(pose.scale)
    anchor.add(origin)
    parent.frame.add(anchor)
    anchors.set(id, anchor)
    dest.set(id, {
      frame: origin,
      matrix: new T.Matrix4(),
      separate: separate.has(id) || n.semantic?.independent,
    })
  }
  const animations = take?.channels.length ? [bindTake(take, anchors, camera)] : []
  return { scene, anchors, animations, dest }
}
export type Hierarchy = ReturnType<typeof hierarchy>

/** Names in a Three.js track are PropertyBinding paths after glTF reload.
 * Keep display names in the metadata and disambiguate these paths once. */
export function uniqueNames(scene: T.Scene) {
  const used = new Set<string>()
  const suffix = new Map<string, number>()
  const name = (o: T.Object3D) => {
    if (!o.name) return
    const base = T.PropertyBinding.sanitizeNodeName(o.name) || 'Object'
    let next = base,
      n = suffix.get(base) ?? 2
    while (used.has(next)) next = base + '_' + n++
    suffix.set(base, n)
    used.add(next)
    o.name = next
  }
  // Give transforms priority over repeated source mesh and scene labels.
  scene.traverse((o) => {
    if (o instanceof T.Camera) name(o)
  })
  scene.traverse((o) => {
    if (o.userData.kineticId) name(o)
  })
  scene.traverse((o) => {
    if (!o.userData.kineticId && !(o instanceof T.Camera)) name(o)
  })
}
