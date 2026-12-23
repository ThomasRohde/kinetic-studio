import { checkCharacter, type Character } from '../living/characters'
import { assertAssetBudget } from '../assets/limits'
import { validatePhysics, physicsChanged } from '../physics/authority'
import { physicsSchema } from '../physics/schema'
import type { Material, ParsedCommand, SceneDocument, SceneNode } from './schema'
import { isImage, MAX_FITS, MAX_PINS, MAX_SELECTION_SETS } from './schema'
import { invalid } from './errors'
import { checkMaterials, localFinish } from './materials'
import { editSound, checkSound, removeSounds } from '../sound/author'

export function checkExtensions(doc: SceneDocument, nodes: Map<string, SceneNode>) {
  const { loopRange, duration } = doc.timeline
  const actionIds = new Set<string>(),
    names = new Set<string>()
  let channels = 0
  for (const a of doc.timeline.actions ?? []) {
    const [start, end] = a.rangeSeconds
    const key = a.name.toLowerCase()
    if (actionIds.has(a.id) || names.has(key)) invalid('Action ' + a.id + ' requires a unique ID and name.')
    names.add(key)
    actionIds.add(a.id)
    if (end - start < 0.001 || end > duration)
      invalid('Set action ' + a.id + ' to a positive range within the timeline.')
    const seen = new Set<string>()
    for (const { partId, property } of a.bindings) {
      if (++channels > 36003) invalid('Choose at most 36,003 action bindings in total.')
      if (!nodes.has(partId) && partId !== '$camera')
        invalid('Action ' + a.id + ' needs missing part ' + partId + '. Remove or rebind the action first.')
      if (property === 'deformation' && !nodes.get(partId)?.living)
        invalid('Action ' + a.id + ' requires a living actor for ' + partId + '.')
      const field = partId + '/' + property
      if (seen.has(field)) invalid('Duplicate action binding ' + a.id + ' · ' + field + '.')
      seen.add(field)
    }
  }
  if (loopRange && (loopRange[1] - loopRange[0] < 0.02 || loopRange[1] > duration))
    invalid('Choose a loop of at least 20 ms within the timeline.')
  let prior = -1
  for (const key of doc.climate?.keys ?? []) {
    if (key.time <= prior) invalid('Wind keys must have strictly increasing times.')
    prior = key.time
  }
  const characters = new Map<string, Character>()
  let actors = 0,
    plants = 0,
    people = 0,
    triangles = 0,
    animals = 0
  for (const n of nodes.values()) {
    const l = n.living
    if (!l) continue
    if (n.geometry || n.sourceId || n.mirror || n.material || n.materialId)
      invalid(n.id + ' has both a living recipe and a solid binding. Put the solid on a separate node.')
    actors++
    if (l.kind === 'person') {
      people++
      checkCharacter(characters, l)
    }
    if (l.kind === 'person' || l.kind === 'model') {
      if (l.mechanismId) {
        if (l.kind === 'model' && !l.options.retarget?.sockets)
          invalid(n.id + ' needs calibrated retarget sockets before linking equipment.')
        const action = l.kind === 'person' ? l.options.action : l.options.retarget!.action
        const m = nodes.get(l.mechanismId)?.living
        if (m?.kind !== 'mechanism')
          invalid(n.id + ' → ' + l.mechanismId + ': missing mechanism. Relink or release the contact.')
        if (action === 'operator' && m.options.kind !== 'valve') invalid(n.id + ' needs a valve mechanism.')
        if (['carry', 'receive', 'hoist'].includes(action) && m.options.kind !== 'hoist')
          invalid(n.id + ' needs a hoist mechanism.')
      }
    }
    if (l.kind === 'herd') animals += l.options.count
    if (l.kind === 'animal') animals++
    if (l.kind === 'terrain') {
      // Count all possible sites before invoking a generator or uploading a
      // batch. A pin can outlive a count reduction. Reserve its slot once.
      const o = l.options
      const industrial = o.preset === 'industrial' && o.width > 52000 && o.depth > 48000
      const saplings = industrial && o.trees > 0 ? 8 : 0
      const tufts = industrial ? Math.min(128, Math.floor(o.groundCover / 300)) : 0
      const stone = (o.obstacle?.[2] ?? 0) > 0 ? 1 : 0
      plants += o.trees + o.groundCover + o.rocks + saplings + tufts * 4 + stone
      for (const pin of o.overrides) {
        if (!pin.locked || pin.removed) continue
        const [type, str] = pin.id.split('-'),
          index = Number(str)
        if (index < (type === 'tree' ? o.trees : type === 'rock' ? o.rocks : o.groundCover)) continue
        if (type === 'rock' && stone && index === 200000) continue
        if (
          type === 'cover' &&
          ((index >= 200000 && index < 200000 + saplings) ||
            (index >= 201000 && index < 201512 && (index - 201000) % 128 < tufts))
        )
          continue
        plants++
      }
    }
    if (l.kind === 'model') {
      const a = doc.assets?.find((a) => a.id === l.options.assetId)
      if (!a || !('model' in a))
        invalid(n.id + ' → ' + l.options.assetId + ': missing model. Relink before removing it.')
      if ((l.options.clip ?? -1) >= a.model.clips.length || (l.options.scene ?? 0) >= a.model.scenes.length)
        invalid(n.id + ': unavailable scene or clip. Select another before replacing.')
      triangles += a.model.triangles
    }
  }
  if (actors > 256 || people > 24 || animals > 256 || plants > 200000 || triangles > 6000000)
    invalid(
      'Living scene exceeds the interactive budget (256 occurrences, 24 people, 256 animals, 200k plants, 6M imported triangles). Split into shots.',
    )
  checkSound(doc, nodes)
  if ((doc.pins?.length ?? 0) > MAX_PINS) invalid('Keep at most ' + MAX_PINS + ' pins in a project.')
  if ((doc.selectionSets?.length ?? 0) > MAX_SELECTION_SETS)
    invalid('Keep at most ' + MAX_SELECTION_SETS + ' named selections in a project.')
  assertAssetBudget(doc.assets)
  const ids = new Set(doc.assets?.filter(isImage).map((a) => a.id))
  checkMaterials(doc, ids)
  for (const rows of [doc.pins, doc.selectionSets, doc.fits])
    if (rows && new Set(rows.map((r) => r.id)).size !== rows.length)
      invalid('Duplicate pin, selection set or fit ID.')
  for (const set of doc.selectionSets ?? []) {
    if (new Set(set.ids).size !== set.ids.length || set.ids.some((id) => !nodes.has(id)))
      invalid('Set “' + set.name + '” needs unique, existing parts.')
  }
  if ((doc.fits?.length ?? 0) > MAX_FITS) invalid('Keep at most ' + MAX_FITS + ' fits in a project.')
  for (const fit of doc.fits ?? []) {
    for (const id of [fit.a, fit.b])
      if (!nodes.has(id)) invalid('Fit “' + fit.id + '” names a missing part “' + id + '”.')
    if (fit.a === fit.b) invalid('Fit “' + fit.id + '” needs two different parts.')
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
    case 'climate':
      doc.climate = cmd.climate
      break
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
    case 'soundtrack':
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
    case 'fit':
      doc.fits = upsert(doc.fits, cmd.fit)
      break
    case 'removeFit':
      doc.fits = without(doc.fits, cmd.id)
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
  if (doc.shots?.some((s) => s.follow?.ids.some((id) => removed.has(id))))
    doc.shots = doc.shots.map((s) => {
      if (!s.follow) return s
      const ids = s.follow.ids.filter((id) => !removed.has(id))
      return { ...s, follow: ids.length ? { ...s.follow, ids } : undefined }
    })
  if (doc.pins) doc.pins = doc.pins.filter((p) => !removed.has(p.targetId))
  if (doc.fits) doc.fits = doc.fits.filter((f) => !removed.has(f.a) && !removed.has(f.b))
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
