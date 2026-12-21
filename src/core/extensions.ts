import { assertAssetBudget } from '../assets/limits'
import { validatePhysics, physicsChanged } from '../physics/authority'
import { physicsSchema } from '../physics/schema'
import type { Material, ParsedCommand, SceneDocument, SceneNode } from './schema'
import { isImage, MAX_PINS, MAX_SELECTION_SETS } from './schema'
import { invalid } from './errors'
import { checkMaterials, localFinish } from './materials'
import { editSound, checkSound, removeSounds } from '../sound/author'

export function checkExtensions(doc: SceneDocument, nodes: Map<string, SceneNode>) {
  const { loopRange, duration } = doc.timeline
  if (loopRange && (loopRange[1] - loopRange[0] < 0.02 || loopRange[1] > duration))
    invalid('Choose a loop of at least 20 ms within the timeline.')
  checkSound(doc, nodes)
  if ((doc.pins?.length ?? 0) > MAX_PINS) invalid('Keep at most ' + MAX_PINS + ' pins in a project.')
  if ((doc.selectionSets?.length ?? 0) > MAX_SELECTION_SETS)
    invalid('Keep at most ' + MAX_SELECTION_SETS + ' named selections in a project.')
  assertAssetBudget(doc.assets)
  const ids = new Set(doc.assets?.filter(isImage).map((a) => a.id))
  checkMaterials(doc, ids)
  for (const rows of [doc.pins, doc.selectionSets])
    if (rows && new Set(rows.map((r) => r.id)).size !== rows.length)
      invalid('Duplicate pin or selection set ID.')
  for (const set of doc.selectionSets ?? []) {
    if (new Set(set.ids).size !== set.ids.length || set.ids.some((id) => !nodes.has(id)))
      invalid('Set “' + set.name + '” needs unique, existing parts.')
  }
  for (const pin of doc.pins ?? []) {
    if (!nodes.has(pin.targetId)) invalid('Pin target “' + pin.targetId + '” is missing.')
    if (Math.abs(Math.hypot(...pin.normal) - 1) > 0.001) invalid('Use a normalized local surface normal.')
    if (pin.camera.position.every((x, i) => x === pin.camera.target[i])) invalid('Pin camera is degenerate.')
  }
  if (doc.physics) validatePhysics(doc)
}

export function assignFinish(
  nodes: Map<string, SceneNode>,
  ids: string[],
  material: Material | null,
  materialId?: string,
) {
  for (const id of ids) {
    const n = nodes.get(id)
    if (!n || (!n.geometry && !n.sourceId))
      invalid('Choose solids for the finish. Expand assembly “' + id + '” into individual parts first.')
    const next = localFinish(n, material)
    if (materialId) next.materialId = materialId
    nodes.set(id, next)
  }
}
function upsert<T extends { id: string }>(rows: T[] | undefined, row: T): T[] {
  return rows?.some((e) => e.id === row.id)
    ? rows.map((e) => (e.id === row.id ? row : e))
    : [...(rows ?? []), row]
}
function without<T extends { id: string }>(rows: T[] | undefined, id: string): T[] {
  if (!rows?.some((e) => e.id === id))
    invalid('No such entry “' + id + '”. Refresh the project before retrying.')
  return rows.filter((e) => e.id !== id)
}
function world(doc: SceneDocument) {
  return doc.physics ?? physicsSchema.parse({})
}
export function editExtension(doc: SceneDocument, cmd: ParsedCommand) {
  switch (cmd.op) {
    case 'shot':
      doc.shots = upsert(doc.shots, cmd.shot).sort((a, b) => a.start - b.start)
      break
    case 'removeShot':
      doc.shots = without(doc.shots, cmd.id)
      break
    case 'bookmark':
      doc.bookmarks = upsert(doc.bookmarks, cmd.bookmark)
      break
    case 'removeBookmark':
      doc.bookmarks = without(doc.bookmarks, cmd.id)
      break
    case 'acousticProfile':
    case 'sound':
    case 'mix':
      editSound(doc, cmd)
      break
    case 'asset':
      doc.assets = upsert(doc.assets, cmd.asset)
      break
    case 'removeAsset':
      doc.assets = without(doc.assets, cmd.id)
      break
    case 'selectionSet':
      doc.selectionSets = upsert(doc.selectionSets, cmd.set)
      break
    case 'removeSet':
      doc.selectionSets = without(doc.selectionSets, cmd.id)
      break
    case 'pin':
      doc.pins = upsert(doc.pins, cmd.pin)
      break
    case 'removePin':
      doc.pins = without(doc.pins, cmd.id)
      break
    case 'physics':
      doc.physics = { ...world(doc), ...cmd.patch }
      break
    case 'body': {
      const p = world(doc),
        target = cmd.body.targetId
      doc.physics = {
        ...p,
        bodies: p.bodies.some((b) => b.targetId === target)
          ? p.bodies.map((b) => (b.targetId === target ? cmd.body : b))
          : [...p.bodies, cmd.body],
      }
      break
    }
    case 'removeBody': {
      if (!doc.physics?.bodies.some((b) => b.targetId === cmd.targetId))
        invalid('No body on “' + cmd.targetId + '”.')
      removeBodies(doc, new Set([cmd.targetId]))
      break
    }
    case 'joint': {
      const p = world(doc)
      doc.physics = { ...p, joints: upsert(p.joints, cmd.joint) }
      break
    }
    case 'removeJoint': {
      const p = world(doc)
      doc.physics = { ...p, joints: without(p.joints, cmd.id) }
      break
    }
    case 'bake': {
      if (!doc.physics) invalid('Create a simulation first.')
      doc.physics = { ...doc.physics, bake: cmd.bake ?? undefined }
      break
    }
  }
}
function removeBodies(doc: SceneDocument, removed: Set<string>) {
  const p = doc.physics
  if (p)
    doc.physics = {
      ...p,
      bodies: p.bodies.filter((b) => !removed.has(b.targetId)),
      joints: p.joints.filter((j) => !removed.has(j.a) && !removed.has(j.b)),
    }
}
export function removeReferences(doc: SceneDocument, removed: Set<string>) {
  removeSounds(doc, removed)
  removeBodies(doc, removed)
  if (doc.pins) doc.pins = doc.pins.filter((p) => !removed.has(p.targetId))
  if (doc.selectionSets)
    doc.selectionSets = doc.selectionSets
      .map((s) => ({ ...s, ids: s.ids.filter((id) => !removed.has(id)) }))
      .filter((s) => s.ids.length)
}

export function resync(doc: SceneDocument, next: SceneDocument) {
  if (next.physics?.bake && doc.physics?.bake === next.physics.bake && physicsChanged(doc, next))
    next.physics = { ...next.physics, bake: undefined }
  if (!next.pins?.length || doc.nodes === next.nodes) return
  const oldNodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const newNodes = new Map(next.nodes.map((n) => [n.id, n]))
  function recipe(rows: Map<string, SceneNode>, id: string) {
    const node = rows.get(id)
    return node?.sourceId ? rows.get(node.sourceId)?.geometry : node?.geometry
  }
  next.pins = next.pins.map((p) => {
    if (p.invalidated || !doc.pins?.includes(p)) return p
    if (oldNodes.get(p.targetId)?.mirror !== newNodes.get(p.targetId)?.mirror)
      return { ...p, invalidated: true }
    const a = recipe(oldNodes, p.targetId),
      b = recipe(newNodes, p.targetId)
    return a === b || JSON.stringify(a) === JSON.stringify(b) ? p : { ...p, invalidated: true }
  })
}
