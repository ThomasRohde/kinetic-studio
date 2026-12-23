import { assignCharacter } from '../living/characters'
import { z } from 'zod'
import { SceneError, invalid, issueMessage } from './errors'
import { dependencies, plan } from './graph'
import { usesProfiles } from '../geometry/profiles'
import { editMechanics, checkMechanicalShapes, maskDisabledCables } from '../mechanics/author'
import { checkShots } from '../production/shots'
import { editAssembly, expandAssemblies, guardAssemblyEdit, instanceVisibility } from './assemblies'
import { changeVisible } from './selection'
import { reparent } from './reparent'
import {
  createdNode,
  DraftMaterials,
  localFinish,
  localCopy,
  singleAssignment,
  nodeRegions,
} from './materials'
import { assignFinish, checkExtensions, editExtension, removeReferences, resync } from './extensions'
import {
  MAX_DOCUMENT_BYTES,
  MAX_MOTIONS,
  MAX_NODES,
  commandsSchema,
  documentSchema,
  materialSchema,
  type Camera,
  type Command,
  type ParsedCommand,
  type SceneDocument,
  type SceneNode,
} from './schema'

// Keep snapshots structurally shared. Already-frozen branches came from a
// previous checked snapshot, so a small patch does not walk every large profile.
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value)
  if (!parsed.success) invalid(issueMessage(parsed.error.issues))
  return parsed.data
}

export function assertCamera(camera: Camera) {
  if (camera.position.every((x, i) => x === camera.target[i]))
    invalid('Camera position and target must differ.')
}

const sizes = new WeakMap<object, number>()
const encoder = new TextEncoder()
function bytes(value: object) {
  const cached = sizes.get(value)
  if (cached !== undefined) return cached
  const size = encoder.encode(JSON.stringify(value)).length
  if (Object.isFrozen(value)) sizes.set(value, size)
  return size
}

// Measure compact JSON exactly. Cache the whole immutable array as well
// as its items so camera drags never have to scan the entire project.
function recordsBytes(items: readonly object[]) {
  const cached = sizes.get(items)
  if (cached !== undefined) return cached
  let total = 2 + Math.max(0, items.length - 1) // brackets and commas
  for (const item of items) total += bytes(item)
  if (Object.isFrozen(items)) sizes.set(items, total)
  return total
}

export function snapshotBytes(doc: SceneDocument) {
  // Large immutable physics records are metered once, even during camera drags.
  const envelope =
    bytes({
      ...doc,
      nodes: [],
      motions: [],
      selection: [],
      physics: doc.physics ? {} : undefined,
      sound: doc.sound ? {} : undefined,
      materials: doc.materials ? [] : undefined,
      selectionSets: doc.selectionSets ? [] : undefined,
      assemblies: doc.assemblies ? [] : undefined,
      occurrences: doc.occurrences ? [] : undefined,
      constraints: doc.constraints ? [] : undefined,
      attachments: doc.attachments ? [] : undefined,
      shots: doc.shots ? [] : undefined,
      bookmarks: doc.bookmarks ? [] : undefined,
    }) -
    6 +
    (doc.physics ? bytes(doc.physics) - 2 : 0) +
    (doc.sound ? bytes(doc.sound) - 2 : 0) +
    (doc.materials ? recordsBytes(doc.materials) - 2 : 0) +
    (
      [doc.assemblies, doc.occurrences, doc.constraints, doc.attachments, doc.shots, doc.bookmarks] as const
    ).reduce((n, rows) => n + (rows ? recordsBytes(rows) - 2 : 0), 0) +
    (doc.selectionSets ? bytes(doc.selectionSets) - 2 : 0)
  return envelope + recordsBytes(doc.nodes) + recordsBytes(doc.motions) + bytes(doc.selection)
}

export function requirePortableSize(doc: SceneDocument) {
  if (snapshotBytes(doc) > MAX_DOCUMENT_BYTES) invalid('Project exceeds the 16 MiB format limit.')
  return doc
}

// A 2.1 reader must reject new semantics instead of stripping a field and
// playing the wrong motion. Unedited 1.x/2.x files still serialize as v2.
function requiresV3(d: SceneDocument) {
  return (
    !!d.materials ||
    d.lighting.environment !== undefined ||
    d.lighting.envIntensity !== undefined ||
    d.lighting.elevation !== undefined ||
    d.lighting.exposure !== undefined ||
    d.lighting.bloom !== undefined ||
    d.nodes.some((n) => n.materialId || n.inheritMaterial || n.mirror) ||
    d.motions.some(
      (m) =>
        m.kind === 'keys' &&
        (!m.axis ||
          m.pingPong ||
          m.keys.some((k) => !['linear', 'step', 'smooth'].includes(k.interpolation))),
    )
  )
}

function requiresV4(d: SceneDocument) {
  const productionMaterial = (m: SceneNode['material']) =>
    m && (m.clearcoatRoughness !== undefined || m.procedural || m.mapping?.reliefMask !== undefined)
  return !!(
    d.lighting.rendering ||
    d.timeline.actions ||
    d.constraints ||
    d.attachments ||
    d.shots ||
    d.bookmarks ||
    d.fits ||
    d.assemblies ||
    d.occurrences ||
    d.nodes.length > 4000 ||
    (d.materials?.length ?? 0) > 4000 ||
    d.motions.some((m) => m.kind === 'crank' && m.reverse !== undefined) ||
    d.materials?.some(productionMaterial) ||
    d.nodes.some(
      (n) =>
        n.semantic ||
        n.regions ||
        n.shading ||
        productionMaterial(n.material) ||
        (n.geometry?.kind === 'source' && (usesProfiles(n.geometry.source) || nodeRegions(n).length)),
    ) ||
    d.sound?.sources.some((s) => s.bindings?.some((b) => String(b.kind) === 'friction' || b.voice)) ||
    d.sound?.sources.some((s) => s.send !== undefined) ||
    d.sound?.tracks?.length ||
    d.sound?.mix?.space ||
    d.sound?.mix?.perspective !== undefined ||
    d.sound?.mix?.reference !== undefined
  )
}

function livingProject(doc: SceneDocument) {
  return !!(
    doc.climate ||
    doc.shots?.some((s) => s.follow) ||
    doc.nodes.some((n) => n.living) ||
    doc.assets?.some((a) => 'model' in a || a.sources?.length)
  )
}
function checked(doc: SceneDocument): SceneDocument {
  if (doc.version === 5 && !doc.climate) invalid('Format version 5 requires a climate record.')
  if (doc.version < 5 && livingProject(doc)) invalid('Living Worlds requires format version 5.')
  if (doc.version < 4 && requiresV4(doc))
    invalid('Production fields require format version 4. Open this file in Kinetic Studio 2.3 or later.')
  if (doc.version === 2 && requiresV3(doc)) invalid('These project fields require format version 3.')
  if (doc.nodes.length > MAX_NODES || doc.motions.length > MAX_MOTIONS)
    invalid(`Limit projects to ${MAX_NODES} nodes and ${MAX_MOTIONS} motions.`)
  if (!Number.isSafeInteger(doc.revision)) invalid('Invalid document revision.')
  assertCamera(doc.camera)
  freeze(doc)
  const { nodes } = plan(doc)
  checkMechanicalShapes(doc, nodes)
  checkShots(doc)
  if (new Set(doc.selection).size !== doc.selection.length) invalid('Selection contains duplicate IDs.')
  for (const id of doc.selection) if (!nodes.has(id)) invalid(`Cannot select missing node "${id}".`)
  checkExtensions(doc, nodes)
  return requirePortableSize(doc)
}

export function parseDocument(input: unknown): SceneDocument {
  if (typeof input === 'string') {
    if (encoder.encode(input).length > MAX_DOCUMENT_BYTES) invalid('Project file exceeds 16 MiB.')
    try {
      input = JSON.parse(input)
    } catch {
      invalid('This is not a JSON project. Open a Kinetic Studio project file.')
    }
  }
  if (input && typeof input === 'object' && 'version' in input) {
    const version = input.version
    if (typeof version !== 'number' || !Number.isInteger(version))
      invalid('The Kinetic project format version must be an integer.')
    if (version < 1 || version > 5)
      invalid(
        'Unsupported Kinetic project version ' +
          version +
          '. This editor reads versions 1 through 5. Open the original in a compatible editor.',
      )
  }
  if (input && typeof input === 'object' && 'version' in input && input.version === 1) {
    if (
      'assets' in input ||
      'physics' in input ||
      'pins' in input ||
      'selectionSets' in input ||
      'sound' in input ||
      (input as SceneDocument).timeline?.loopRange
    )
      invalid('New project fields require format version 2.')
    input = { ...input, version: 2 }
  }
  const parsed = parse(documentSchema, input)
  expandAssemblies(parsed, parsed, true)
  return checked(parsed)
}

// A patch can append fields in a different order than the schema reader.
// Order object keys before saving so that reopening an unchanged scene
// produces identical bytes, including nested user-keyed records. Preserve
// every array order. Keep numeric arrays shared (large physics recordings)
// and reuse frozen branches across successive edits and their undo history.
const ordered = new WeakMap<object, object>()
function portableOrder(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  const cached = ordered.get(value)
  if (cached) return cached
  let output: object
  if (Array.isArray(value)) {
    let rows = value
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      if (item === null || typeof item !== 'object') continue
      const sorted = portableOrder(item)
      if (sorted !== item) {
        if (rows === value) rows = value.slice()
        rows[i] = sorted
      }
    }
    output = rows
  } else {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = Object.create(null)
    for (const key of Object.keys(record).sort()) sorted[key] = portableOrder(record[key])
    output = sorted
  }
  if (Object.isFrozen(value)) ordered.set(value, output)
  return output
}

export function serializeDocument(doc: SceneDocument): string {
  return JSON.stringify(portableOrder(doc))
}

export function createDocument(name = 'Untitled', id: string = crypto.randomUUID()): SceneDocument {
  return parseDocument({
    format: 'kinetic',
    version: 2,
    units: 'mm',
    name,
    id,
    revision: 0,
    nodes: [],
    motions: [],
    selection: [],
    camera: { position: [110, -155, 110], target: [0, 0, 0], fov: 36, projection: 'perspective' },
    lighting: { intensity: 1, azimuth: 35, background: '#1b2029', shadows: true },
    timeline: { duration: 12, fps: 30, loop: true },
  })
}

function updated(
  node: SceneNode,
  patch: Extract<ParsedCommand, { op: 'update' }>['patch'],
  library: DraftMaterials,
): SceneNode {
  const { material, materialId, inheritMaterial, mirror, semantic, regions, shading, ...changes } =
    defined(patch)
  singleAssignment(patch)
  let next = { ...node, ...changes }
  if (changes.sourceId === null && node.sourceId) {
    const owner = library.owner(node)
    if (!node.shading && owner?.shading) next.shading = owner.shading
    if (node.inheritMaterial && owner?.regions) next.regions = { ...owner.regions, ...node.regions }
  }
  if (regions === null) delete next.regions
  else if (regions) next.regions = regions
  if (shading === null) delete next.shading
  else if (shading) next.shading = shading
  if (semantic === null) delete next.semantic
  else if (semantic) next.semantic = semantic
  if (mirror === null) delete next.mirror
  else if (mirror) next.mirror = mirror
  if (inheritMaterial) return { ...localFinish(next, null), inheritMaterial }
  if (materialId) return { ...localFinish(next, null), materialId }
  if (material === null) return localFinish(next, null)
  // Sparse edits and explicit detaches copy the effective value at this
  // point in the transaction. Unlinking geometry keeps its appearance too.
  if (material !== undefined || materialId === null || (changes.sourceId === null && node.inheritMaterial)) {
    const copy = localCopy(library.current(node))
    next = localFinish(
      next,
      material === undefined
        ? copy
        : parse(materialSchema, {
            color: '#b5bdcc',
            metalness: 0.55,
            roughness: 0.32,
            ...copy,
            ...defined(material),
          }),
    )
  }
  return next
}

// Optional TypeScript input fields may be explicitly undefined in the UI.
// Match JSON's omission semantics instead of overwriting a required field.
function defined<T extends object>(patch: T): T {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as T
}

function share<T>(previous: T[], next: Map<string, T>) {
  const items = Array.from(next.values())
  return previous.length === items.length && items.every((value, i) => value === previous[i])
    ? previous
    : items
}

export function reduceCommands(doc: SceneDocument, commands: readonly ParsedCommand[]): SceneDocument {
  const candidate = { ...doc }
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const library = new DraftMaterials(doc, nodes)
  const motions = new Map(doc.motions.map((m) => [m.id, m]))
  let { name, selection, camera, lighting, timeline } = doc
  for (const cmd of commands) {
    guardAssemblyEdit(candidate, cmd, nodes)
    switch (cmd.op) {
      case 'defineAssembly':
      case 'undefineAssembly':
      case 'instantiate':
      case 'occurrence':
      case 'detachAssembly':
      case 'patchSource':
        if (cmd.op === 'instantiate') candidate.motions = [...motions.values()]
        if (cmd.op === 'detachAssembly') {
          // A definition or override may have changed earlier in this batch.
          // Detach the current expansion, not a stale or empty snapshot.
          candidate.nodes = [...nodes.values()]
          candidate.motions = [...motions.values()]
          candidate.selection = selection
          const vanished = expandAssemblies(candidate, doc)
          if (vanished) removeReferences(candidate, vanished)
          selection = candidate.selection
          nodes.clear()
          motions.clear()
          for (const node of candidate.nodes) nodes.set(node.id, node)
          for (const motion of candidate.motions) motions.set(motion.id, motion)
        }
        editAssembly(candidate, cmd, nodes)
        break
      case 'attachment':
      case 'removeAttachment':
      case 'constraint':
      case 'removeConstraint': {
        const removed = editMechanics(candidate, cmd, nodes)
        if (removed.size) {
          selection = selection.filter((id) => !removed.has(id))
          removeReferences(candidate, removed)
        }
        break
      }
      case 'create':
        if (nodes.has(cmd.node.id))
          throw new SceneError(
            'conflict',
            `Node "${cmd.node.id}" already exists. Use update or choose a new ID.`,
          )
        assignCharacter(nodes, createdNode(cmd.node))
        break
      case 'update': {
        const node = nodes.get(cmd.id)
        if (!node) throw new SceneError('not_found', `Cannot update unknown node "${cmd.id}".`)
        assignCharacter(nodes, updated(node, cmd.patch, library), node)
        break
      }
      case 'reparent':
        reparent(nodes, cmd.id, cmd.parentId)
        break
      case 'visibility':
        changeVisible(nodes, cmd.ids, cmd.mode)
        instanceVisibility(candidate, nodes, cmd.ids, cmd.mode)
        break
      case 'material':
      case 'removeMaterial':
        library.edit(cmd)
        break
      case 'region': {
        const n = nodes.get(cmd.id)
        if (!n) throw new SceneError('not_found', 'Unknown region owner “' + cmd.id + '”.')
        const next = { ...n, regions: { ...n.regions } }
        if (cmd.materialId) next.regions[cmd.part] = cmd.materialId
        else delete next.regions[cmd.part]
        nodes.set(n.id, Object.keys(next.regions).length ? next : updated(n, { regions: null }, library))
        break
      }
      case 'finish':
        singleAssignment(cmd, true)
        assignFinish(nodes, cmd.ids, cmd.material ?? null, cmd.materialId)
        break
      case 'remove': {
        if (!nodes.has(cmd.id)) throw new SceneError('not_found', `Cannot remove unknown node "${cmd.id}".`)
        const children = new Map<string, string[]>()
        for (const n of nodes.values())
          if (n.parentId) {
            const ids = children.get(n.parentId) ?? []
            ids.push(n.id)
            children.set(n.parentId, ids)
          }
        const removed = new Set([cmd.id])
        for (const id of removed) {
          nodes.delete(id)
          for (const child of children.get(id) ?? []) removed.add(child)
        }
        for (const [id, motion] of motions) {
          if (removed.has(motion.targetId) || dependencies(motion).some((source) => removed.has(source)))
            motions.delete(id)
        }
        const deleted = candidate.occurrences?.filter((o) => removed.has(o.id))
        if (deleted?.length) {
          const keep = (r: { id: string }) => !deleted.some((o) => r.id.startsWith(o.id + ':'))
          candidate.occurrences = candidate.occurrences!.filter((o) => !removed.has(o.id))
          candidate.attachments = candidate.attachments?.filter(keep)
          candidate.constraints = candidate.constraints?.filter(keep)
        }
        selection = selection.filter((id) => !removed.has(id))
        removeReferences(candidate, removed)
        break
      }
      case 'motion':
        motions.set(cmd.motion.id, cmd.motion)
        break
      case 'removeMotion':
        if (!motions.delete(cmd.id)) throw new SceneError('not_found', `Unknown motion "${cmd.id}".`)
        break
      case 'camera':
        camera = { ...camera, ...defined(cmd.patch) }
        break
      case 'lighting': {
        const { rendering, ...rest } = defined(cmd.patch)
        lighting = { ...lighting, ...rest }
        if (rendering === null) delete lighting.rendering
        else if (rendering) lighting.rendering = rendering
        break
      }
      case 'timeline':
        timeline = { ...timeline, ...defined(cmd.patch) }
        if (
          cmd.patch.loopRange === undefined &&
          timeline.loopRange &&
          timeline.loopRange[1] > timeline.duration
        )
          timeline.loopRange = null
        break
      case 'select':
        selection = cmd.ids
        break
      case 'rename':
        name = cmd.name
        break
      default:
        editExtension(candidate, cmd)
    }
  }
  maskDisabledCables(candidate, nodes)
  const next = {
    ...candidate,
    name,
    revision: doc.revision + (commands.some((c) => c.op !== 'select') ? 1 : 0),
    nodes: share(doc.nodes, nodes),
    motions: share(doc.motions, motions),
    selection,
    camera,
    lighting,
    timeline,
  }
  if (next.version === 2 && (requiresV3(next) || commands.some((c) => c.op === 'material'))) next.version = 3
  if (next.version < 4 && requiresV4(next)) next.version = 4
  // A format 2 project can jump directly to 5 when adding a living
  // occurrence or a rights declaration. Promote legacy shared finishes too.
  const materials = library.finalize(next.version >= 3 || livingProject(next))
  if (materials) next.materials = materials
  else delete next.materials
  if (next.version < 4 && materials && requiresV4(next)) next.version = 4
  next.nodes = share(doc.nodes, nodes)
  const vanished = expandAssemblies(next, doc)
  if (vanished) removeReferences(next, vanished)
  if (livingProject(next)) {
    next.version = 5
    next.climate ??= { speed: 2.4, direction: 225, gust: 0.28, mist: 0, keys: [] }
  }
  resync(doc, next)
  return checked(next)
}

/** Pure batch reducer for examples and tests. SceneStore also gates geometry commits. */
export function applyCommands(doc: SceneDocument, commands: readonly Command[]): SceneDocument {
  return reduceCommands(doc, parse(commandsSchema, commands))
}
