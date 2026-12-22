import { invalid, SceneError } from './errors'
import { instanceMotion, reflect, solidMirror } from './handedness'
import { localFinish } from './materials'
import { parametricVariant, patchSource } from '../geometry/patches'
import { remapAttachment, remapConstraint } from '../mechanics/author'
import type { Semantic } from '../interchange/schema'
import {
  createNodeSchema,
  idSchema,
  MAX_DOCUMENT_BYTES,
  MAX_MOTIONS,
  MAX_NODES,
  occurrenceSchema,
  type AssemblyCommand,
  type Occurrence,
  type ParsedCommand,
  type SceneDocument,
  type SceneNode,
} from './schema'

type Nodes = Map<string, SceneNode>
type Project = Pick<SceneDocument, 'assemblies' | 'occurrences'>
const conflict = (message: string): never => {
  throw new SceneError('conflict', message)
}
const member = (prefixes: Set<string>, id: string) => {
  for (let i = id.indexOf(':'); i >= 0; i = id.indexOf(':', i + 1))
    if (prefixes.has(id.slice(0, i))) return true
  return false
}
export function assemblyOwner(doc: Project, id: string) {
  return doc.occurrences?.find((o) => id === o.id || id.startsWith(o.id + ':'))
}
export function masterOf(doc: Project, id: string) {
  return doc.assemblies?.find((a) => a.rootId === id)
}

function reflectMetadata(meta: Semantic | undefined, mirror: Occurrence['mirror']) {
  if (!meta || !mirror) return meta
  const result = { ...meta }
  if (meta.point) result.point = reflect(meta.point, mirror)
  if (meta.jointAxis) result.jointAxis = reflect(meta.jointAxis, mirror, true)
  if (meta.proxies)
    result.proxies = meta.proxies.map((p) => ({
      ...p,
      ...(p.position && { position: reflect(p.position, mirror) }),
      ...(p.rotation && { rotation: reflect(p.rotation, mirror, true) }),
    }))
  return result
}

export function guardAssemblyEdit(d: SceneDocument, cmd: ParsedCommand, nodes: Nodes) {
  if (!d.occurrences?.length) return
  const protect = (id: string, root = false) => {
    const part = assemblyOwner(d, id)
    if (part && (root || part.id !== id))
      conflict(
        '“' +
          id +
          '” is linked to ' +
          part.definitionId +
          '. Edit the master, override the occurrence or make “' +
          part.id +
          '” independent.',
      )
  }
  switch (cmd.op) {
    case 'create':
      protect(cmd.node.id)
      break
    case 'patchSource':
    case 'region':
    case 'reparent':
    case 'update':
    case 'remove':
    case 'removeAttachment':
    case 'removeConstraint':
    case 'removeMotion':
      protect(cmd.id)
      break
    case 'finish':
    case 'sound':
      for (const id of cmd.ids) protect(id)
      break
    case 'motion':
      protect(cmd.motion.id)
      protect(cmd.motion.targetId)
      break
    case 'attachment':
      protect(cmd.attachment.id)
      protect(cmd.attachment.targetId)
      break
    case 'constraint':
      protect(cmd.constraint.id)
      protect(cmd.constraint.targetId)
      break
    case 'instantiate':
      protect(cmd.id, true)
      break
    case 'defineAssembly':
      protect(cmd.rootId, true)
      break
  }
  if (cmd.op === 'remove' && !cmd.propagate) {
    const chain = new Set<string>()
    let id: string | null = cmd.id
    while (id && !chain.has(id)) {
      chain.add(id)
      const master = masterOf(d, id)
      if (master && d.occurrences.some((o) => o.definitionId === master.id))
        conflict(
          'Removing this master part also changes linked occurrences of “' +
            master.id +
            '”. Review dependencies and use propagate:true, or detach first.',
        )
      id = nodes.get(id)?.parentId ?? null
    }
  }
}

/** Detach the expanded tree in place, keeping all IDs, tracks, rig and
 * external references. Internal owners absorb their shared geometry. */
function detach(d: SceneDocument, o: Occurrence, nodes: Nodes) {
  const prefix = o.id + ':'
  const owned = new Map<string, string>()
  for (const n of nodes.values()) {
    if (!n.id.startsWith(prefix) || !n.sourceId) continue
    if (!owned.has(n.sourceId) || n.id === prefix + n.sourceId) owned.set(n.sourceId, n.id)
  }
  for (const n of nodes.values()) {
    if (!n.id.startsWith(prefix) || !n.sourceId) continue
    const base = nodes.get(n.sourceId)
    if (!base?.geometry) invalid('Detach before deleting the original solid.')
    const owner = owned.get(n.sourceId)!
    const next = { ...n }
    if (n.inheritMaterial) {
      delete next.inheritMaterial
      if (base.materialId) next.materialId = base.materialId
      else next.material = base.material
      if (base.regions) next.regions = { ...base.regions, ...next.regions }
    }
    if (!next.shading && base.shading) next.shading = base.shading
    if (n.id === owner) {
      next.geometry = base.geometry
      delete next.sourceId
    } else next.sourceId = owner
    nodes.set(n.id, next)
  }
  d.occurrences = d.occurrences!.filter((x) => x.id !== o.id)
}

export function editAssembly(d: SceneDocument, c: AssemblyCommand, nodes: Nodes) {
  switch (c.op) {
    case 'patchSource':
      nodes.set(c.id, patchSource(nodes.get(c.id), c))
      return
    case 'defineAssembly':
      if (d.assemblies?.some((a) => a.id === c.id || a.rootId === c.rootId))
        conflict('This definition or root is already registered.')
      d.assemblies = [...(d.assemblies ?? []), { id: c.id, rootId: c.rootId }]
      return
    case 'undefineAssembly':
      if (!d.assemblies?.some((a) => a.id === c.id)) invalid('Unknown assembly definition.')
      if (d.occurrences?.some((o) => o.definitionId === c.id)) conflict('Replace or detach all uses first.')
      d.assemblies = d.assemblies.filter((a) => a.id !== c.id)
      return
    case 'instantiate': {
      const { op, name, parentId, position, rotation, pivot, scale, visible, ...o } = c
      const master = d.assemblies?.find((a) => a.id === o.definitionId)
      const root = master && nodes.get(master.rootId)
      if (!root) invalid('Define an existing master group before instantiating “' + o.definitionId + '”.')
      if (
        nodes.has(o.id) ||
        [
          ...nodes.keys(),
          ...d.motions.map((m) => m.id),
          ...(d.constraints ?? []).map((r) => r.id),
          ...(d.attachments ?? []).map((r) => r.id),
        ].some((id) => id.startsWith(o.id + ':'))
      )
        conflict('Choose an unused occurrence name and ID prefix. “' + o.id + '” is already in use.')
      const created = createNodeSchema.parse({
        id: o.id,
        name: name ?? (root.name + ' · ' + o.id).slice(0, 128),
        parentId: parentId ?? null,
        position,
        rotation: rotation ?? reflect(root.rotation, o.mirror, true),
        pivot: pivot ?? reflect(root.pivot, o.mirror),
        scale: scale ?? root.scale,
        visible,
        semantic: reflectMetadata(root.semantic, o.mirror),
      })
      nodes.set(o.id, { ...created, material: null })
      d.occurrences = [...(d.occurrences ?? []), o]
      return
    }
    default: {
      const o = d.occurrences?.find((o) => o.id === c.id)
      if (!o) invalid('Unknown assembly occurrence “' + c.id + '”.')
      if (c.op === 'detachAssembly') {
        detach(d, o, nodes)
        return
      }
      const updated = { ...o, ...c.patch }
      if (updated.mirror === null) delete updated.mirror
      d.occurrences = d.occurrences!.map((x) => (x.id === o.id ? occurrenceSchema.parse(updated) : x))
    }
  }
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const keys = (x: object) => Object.keys(x).filter((k) => Reflect.get(x, k) !== undefined)
  return keys(a).length === keys(b).length && keys(a).every((k) => same(Reflect.get(a, k), Reflect.get(b, k)))
}

function reuse<T>(previous: T[] | undefined, items: T[]) {
  if (!previous && !items.length) return
  if (previous?.length === items.length && items.every((item, i) => same(item, previous[i]))) return previous
  return items
}

function instancePart(
  n: SceneNode,
  o: Occurrence,
  nodes: Nodes,
  resolve: (id: string) => string,
  variant: typeof parametricVariant,
): SceneNode {
  const owner = n.sourceId ? nodes.get(n.sourceId) : n
  const next: SceneNode = {
    ...n,
    id: resolve(n.id),
    parentId: resolve(n.parentId!),
    position: reflect(n.position, o.mirror),
    pivot: reflect(n.pivot, o.mirror),
    rotation: reflect(n.rotation, o.mirror, true),
    visible: Object.hasOwn(o.visibility ?? {}, n.id) ? o.visibility![n.id] : n.visible,
  }
  if (n.living && o.mirror)
    invalid(
      'Mirrored assemblies require solid parts. Use the character mirror control or a separate placement.',
    )
  if ((n.living?.kind === 'person' || n.living?.kind === 'model') && n.living.mechanismId)
    next.living = { ...n.living, mechanismId: resolve(n.living.mechanismId) }
  if (n.semantic) next.semantic = reflectMetadata(n.semantic, o.mirror)
  if (!owner?.geometry) return next
  const mirror = solidMirror(n.mirror, o.mirror)
  if (mirror) next.mirror = mirror
  else delete next.mirror
  const params = Object.hasOwn(o.parameters ?? {}, n.id) ? o.parameters![n.id] : undefined
  if (params) {
    next.geometry = variant(owner.geometry, params)
    delete next.sourceId
    if (n.inheritMaterial) {
      delete next.inheritMaterial
      next.material = owner.material
      if (owner.materialId) next.materialId = owner.materialId
      if (owner.regions) next.regions = { ...owner.regions, ...next.regions }
    }
    if (!next.shading && owner.shading) next.shading = owner.shading
  } else {
    next.geometry = null
    next.sourceId = Object.hasOwn(o.parameters ?? {}, owner.id) ? resolve(owner.id) : owner.id
    if (n.geometry) {
      next.material = null
      delete next.materialId
      next.inheritMaterial = true
    }
  }
  const all = Object.hasOwn(o.materials ?? {}, n.id)
  const result = all ? { ...localFinish(next, null), materialId: o.materials![n.id] } : next
  if (all) delete result.regions
  if (Object.hasOwn(o.regions ?? {}, n.id)) result.regions = { ...result.regions, ...o.regions![n.id] }
  return result
}

/** Expand from author-owned data each time. This also verifies imported
 * expansions. A saved stale or edited derived node cannot become a master. */
export function expandAssemblies(doc: SceneDocument, original: SceneDocument, verify = false) {
  if (!doc.assemblies && !doc.occurrences) return
  if (
    !verify &&
    Object.isFrozen(original) &&
    doc.nodes === original.nodes &&
    doc.motions === original.motions &&
    doc.assemblies === original.assemblies &&
    doc.occurrences === original.occurrences &&
    doc.attachments === original.attachments &&
    doc.constraints === original.constraints &&
    doc.sound?.sources === original.sound?.sources
  )
    return
  // Meter expansions while building them. A small input can otherwise
  // multiply a long recipe or thousands of keys before the final size check.
  // UTF-16 length is a lower bound. checked() meters the full UTF-8 snapshot.
  let generated = 0
  function entry<T extends { id: string }>(rows: Map<string, T>, item: T) {
    if (rows.has(item.id))
      conflict('Derived ID “' + item.id + '” collides with an existing ID. Change the occurrence prefix.')
    generated += JSON.stringify(item).length
    if (generated > MAX_DOCUMENT_BYTES)
      invalid(
        'Linked parts exceed the 16 MiB format limit. Share dimensions on the master, shorten tracks or use fewer copies.',
      )
    rows.set(item.id, item)
  }
  // Keep the variant cache transaction-local. Two copies of the same
  // master and overrides share one immutable recipe after the commit.
  type Shape = NonNullable<SceneNode['geometry']>
  const variants = new Map<Shape, Map<string, Shape>>()
  const variant: typeof parametricVariant = (shape, params) => {
    const recipes = variants.get(shape) ?? new Map<string, Shape>()
    const key = JSON.stringify(params)
    const previous = recipes.get(key)
    if (previous) return previous
    const recipe = parametricVariant(shape, params)
    recipes.set(key, recipe)
    variants.set(shape, recipes)
    return recipe
  }
  const defs = doc.assemblies ?? []
  const all = doc.occurrences ?? []
  const definitions = new Map(defs.map((a) => [a.id, a.rootId]))
  const prefix = new Set(all.map((o) => o.id))
  if (
    definitions.size !== defs.length ||
    new Set(definitions.values()).size !== defs.length ||
    prefix.size !== all.length
  )
    invalid('Use one definition per master, with unique definition and occurrence IDs.')
  if (defs.length > 512 || all.length > 2048) invalid('Use up to 512 masters and 2,048 occurrences.')
  const base = (id: string) => !member(prefix, id)
  const nodes = new Map(doc.nodes.filter((n) => base(n.id)).map((n) => [n.id, n]))
  const motions = new Map(doc.motions.filter((m) => base(m.id)).map((m) => [m.id, m]))
  const attachments = new Map((doc.attachments ?? []).filter((a) => base(a.id)).map((a) => [a.id, a]))
  const constraints = new Map((doc.constraints ?? []).filter((c) => base(c.id)).map((c) => [c.id, c]))
  const sources = (doc.sound?.sources ?? []).filter((s) => base(s.targetId))
  const children = new Map<string, SceneNode[]>()
  function index(n: SceneNode) {
    if (!n.parentId) return
    const list = children.get(n.parentId) ?? []
    list.push(n)
    children.set(n.parentId, list)
  }
  for (const n of nodes.values()) {
    if (n.parentId && !base(n.parentId))
      invalid(
        'An occurrence owns its subtree. Place new children under the master or make it independent first.',
      )
    index(n)
  }
  function group(id: string) {
    const n = nodes.get(id)
    if (!n || n.geometry || n.sourceId || n.living)
      invalid('A master or occurrence needs its own group. Missing group “' + id + '”.')
    return n
  }
  for (const root of definitions.values()) {
    group(root)
    if (prefix.has(root)) invalid('An occurrence cannot be a master. Add a parent group or detach it first.')
  }
  const occurrences = new Map(all.map((o) => [o.id, o]))
  for (const o of all) {
    group(o.id)
    if (!base(o.id) || children.has(o.id))
      invalid(
        'An occurrence owns its subtree. Place new children under the master or make it independent first.',
      )
    if (!definitions.has(o.definitionId)) invalid('Missing assembly definition “' + o.definitionId + '”.')
  }
  const complete = new Set<string>(),
    active = new Set<string>()
  const expand = (o: Occurrence) => {
    if (complete.has(o.id)) return
    if (active.has(o.id)) invalid('Circular assembly dependency through “' + o.id + '”.')
    if (active.size >= 24) invalid('Use at most 24 levels of nested occurrences.')
    active.add(o.id)
    const root = definitions.get(o.definitionId)!
    const members = new Map<string, SceneNode>([[root, nodes.get(root)!]])
    for (const n of members.values()) {
      const childOccurrence = occurrences.get(n.id)
      if (childOccurrence) expand(childOccurrence)
      for (const row of children.get(n.id) ?? []) {
        if (members.has(row.id)) invalid('Circular hierarchy in assembly “' + o.definitionId + '”.')
        members.set(row.id, row)
      }
    }
    if (nodes.size + members.size - 1 > MAX_NODES)
      invalid('Expansion exceeds ' + MAX_NODES + ' objects. Use fewer occurrences or simplify the master.')
    const derived = (id: string) => {
      const key = o.id + ':' + id
      if (!idSchema.safeParse(key).success)
        invalid('Shorten “' + key.slice(0, 100) + '”. Derived IDs allow up to 96 characters.')
      return key
    }
    const resolve = (id: string) => (id === root ? o.id : members.has(id) ? derived(id) : id)
    for (const field of ['materials', 'regions', 'parameters', 'visibility'] as const) {
      for (const id of Object.keys(o[field] ?? {})) {
        const n = members.get(id)
        if (id === root || !n || (field !== 'visibility' && !n.geometry && !n.sourceId))
          invalid(
            'Unknown ' +
              field +
              ' override “' +
              id +
              '” in ' +
              o.id +
              '. Clear obsolete overrides when changing the definition.',
          )
      }
    }
    for (const id of Object.keys(o.drivers ?? {})) {
      const track = motions.get(id)
      if (!track || !members.has(track.targetId) || !('sourceId' in track))
        invalid('Choose a driven motion from this master for “' + id + '”.')
    }
    for (const n of members.values())
      if (n.id !== root) {
        const clone = instancePart(n, o, nodes, resolve, variant)
        entry(nodes, clone)
        index(clone)
      }
    for (const m of motions.values()) {
      if (!members.has(m.targetId)) continue
      if (motions.size >= MAX_MOTIONS) invalid('Expansion exceeds the motion track limit.')
      entry(motions, instanceMotion(m, o, derived(m.id), resolve))
    }
    const ports = new Set<string>()
    for (const a of attachments.values())
      if (members.has(a.targetId)) {
        ports.add(a.id)
        entry(attachments, remapAttachment(a, resolve, derived, o.mirror))
      }
    for (const c of constraints.values())
      if (members.has(c.targetId)) {
        entry(
          constraints,
          remapConstraint(c, resolve, (id) => (ports.has(id) ? derived(id) : id), derived, o.mirror),
        )
      }
    if (attachments.size > 4096 || constraints.size > 1024)
      invalid('Assembly expansion exceeds 4,096 attachments or 1,024 constraints.')
    for (const s of sources)
      if (s.targetId !== root && members.has(s.targetId)) {
        if (sources.length >= 256)
          invalid('This occurrence would exceed 256 sound sources. Place shared audio on the master root.')
        sources.push({
          ...s,
          targetId: resolve(s.targetId),
          bindings: s.bindings?.map((b) => ({
            ...b,
            ...(b.driveId ? { driveId: resolve(b.driveId) } : {}),
            ...(b.otherId ? { otherId: resolve(b.otherId) } : {}),
          })),
        })
      }
    active.delete(o.id)
    complete.add(o.id)
  }
  for (const o of all) expand(o)
  const next = {
    nodes: [...nodes.values()],
    motions: [...motions.values()],
    attachments: [...attachments.values()],
    constraints: [...constraints.values()],
  }
  if (verify) {
    for (const key of ['nodes', 'motions', 'attachments', 'constraints'] as const) {
      const rows = new Map((doc[key] ?? []).map((r) => [r.id, r] as const))
      const expected = next[key]
      if (
        rows.size !== (doc[key]?.length ?? 0) ||
        rows.size !== expected.length ||
        expected.some((r) => !same(r, rows.get(r.id)))
      )
        invalid(
          'Saved assembly ' + key + ' do not match the master definitions. Re-export a consistent project.',
        )
    }
    if (!same(sources, doc.sound?.sources ?? []))
      invalid('Saved assembly sound bindings do not match their masters.')
    return
  }
  // Keep unchanged occurrences referentially stable after a small master edit.
  const existing = new Map(original.nodes.map((n) => [n.id, n]))
  doc.nodes = reuse(
    original.nodes,
    next.nodes.map((n) => {
      const old = existing.get(n.id)
      return old && same(n, old) ? old : n
    }),
  )!
  doc.motions = reuse(original.motions, next.motions)!
  doc.attachments = reuse(original.attachments, next.attachments)
  doc.constraints = reuse(original.constraints, next.constraints)
  if (doc.sound && !same(doc.sound.sources, sources)) doc.sound = { ...doc.sound, sources }
  const removed = new Set(
    original.nodes.filter((n) => member(prefix, n.id) && !nodes.has(n.id)).map((n) => n.id),
  )
  if (removed.size) {
    doc.selection = doc.selection.filter((id) => !removed.has(id))
    return removed
  }
}

/** Visibility edits can include isolate/all and must keep their local effect
 * even if the operation also changed visibility on master children. */
export function instanceVisibility(d: SceneDocument, nodes: Nodes, ids: string[], mode: string) {
  if (!d.occurrences?.length) return
  const wanted = new Set(ids)
  d.occurrences = d.occurrences.map((o) => {
    if (mode === 'all') return { ...o, visibility: {} }
    const visibility = { ...o.visibility }
    for (const n of nodes.values()) {
      if (!n.id.startsWith(o.id + ':') || (mode !== 'isolate' && !wanted.has(n.id))) continue
      visibility[n.id.slice(o.id.length + 1)] = n.visible
    }
    return Object.keys(visibility).length ? { ...o, visibility } : o
  })
}
