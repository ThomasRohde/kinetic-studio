import { invalid, SceneError } from './errors'
import { plan } from './graph'
import { MAX_NODES, type Material, type ParsedCommand, type SceneDocument, type SceneNode } from './schema'

type Named = Material & { shared: string }
type Table = Map<string, Named>
const cache = new WeakMap<SceneDocument, ReadonlyMap<string, Named>>()

/** "shared" is still the identity of a finish. In format 2, the definitions
 * live on each user. Format 3 stores one definition per name. */
export function palette(doc: SceneDocument): ReadonlyMap<string, Named> {
  const cached = cache.get(doc)
  if (cached) return cached
  const result: Table = new Map(doc.materials?.map((m) => [m.shared, m]))
  if (doc.version === 2)
    for (const { material: m } of doc.nodes) if (m?.shared) result.set(m.shared, m as Named)
  if (Object.isFrozen(doc)) cache.set(doc, result)
  return result
}

export function resolvedMaterial(doc: SceneDocument, node: SceneNode): Material | null {
  const owner = node.inheritMaterial ? plan(doc).nodes.get(node.sourceId!)! : node
  return owner.materialId ? palette(doc).get(owner.materialId)! : owner.material
}

export function resolvedNode(doc: SceneDocument, node: SceneNode) {
  const material = resolvedMaterial(doc, node)
  return material === node.material ? node : { ...node, material }
}

const identity = (m: Material) =>
  JSON.stringify(m, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )

function register(table: Table, m: Named) {
  const old = table.get(m.shared)
  if (old && old !== m && identity(old) !== identity(m))
    invalid(
      'Material “' +
        m.shared +
        '” has inconsistent finishes. Edit the shared definition with replace:true or detach these parts.',
    )
  if (!old) table.set(m.shared, m)
}

export function checkMaterials(doc: SceneDocument, imageIds: Set<string>) {
  const table: Table = new Map()
  function checkMaps(m: Material, name: string) {
    for (const id of Object.values(m.maps ?? {}))
      if (id && !imageIds.has(id))
        invalid('Missing image “' + id + '” on ' + name + '. Import its package or remove this map.')
  }
  if ((doc.materials?.length ?? 0) > MAX_NODES)
    invalid('Too many named materials. Limit definitions to ' + MAX_NODES + '.')
  for (const m of doc.materials ?? []) {
    if (table.has(m.shared)) invalid('Duplicate material “' + m.shared + '”.')
    table.set(m.shared, m)
    checkMaps(m, m.shared)
  }
  for (const n of doc.nodes) {
    if (n.mirror && !n.geometry && !n.sourceId)
      invalid('Mirror a solid or instance. Group “' + n.id + '” has no geometry.')
    if (n.inheritMaterial && (!n.sourceId || n.materialId || n.material))
      invalid('Only instances can inherit a finish. Remove other assignments on “' + n.id + '”.')
    if (n.materialId) {
      if (n.material) invalid('Use one material or materialId on “' + n.id + '”.')
      if (!table.has(n.materialId))
        invalid(
          'Material “' +
            n.materialId +
            '” is missing or still in use on “' +
            n.id +
            '”. Define it or detach its users first.',
        )
    }
    if (!n.material) continue
    checkMaps(n.material, n.name)
    if (n.material.shared) {
      if (doc.version >= 3) invalid('Use materialId and one named definition in format 3 or later.')
      register(table, n.material as Named)
    }
  }
}

export function singleAssignment(
  change: { material?: unknown; materialId?: unknown; inheritMaterial?: unknown },
  required = false,
) {
  const count = [change.material, change.materialId, change.inheritMaterial].filter(
    (x) => x !== undefined,
  ).length
  if (count > 1 || (!count && required))
    invalid('Choose exactly one of material (null for Sculta), materialId or inheritMaterial on an instance.')
}
export function localFinish(node: SceneNode, material: Material | null) {
  const next = { ...node, material }
  delete next.materialId
  delete next.inheritMaterial
  return next
}
export function localCopy(material: Material | null) {
  if (!material) return null
  const copy = { ...material }
  delete copy.shared
  return copy
}
export function createdNode(input: Extract<ParsedCommand, { op: 'create' }>['node']): SceneNode {
  singleAssignment(input)
  const n: SceneNode = { ...input, material: input.material ?? null }
  if (n.sourceId && input.material === undefined && !n.materialId) n.inheritMaterial = true
  return n
}

/** Resolves material edits against the draft, including earlier commands in
 * the same transaction. Check references against the finished graph so
 * forward references and coordinated reassign/delete remain atomic. */
export class DraftMaterials {
  private table: Table
  constructor(
    private doc: SceneDocument,
    private nodes: Map<string, SceneNode>,
  ) {
    this.table = new Map(doc.materials?.map((m) => [m.shared, m]))
  }
  private promote() {
    for (const [id, n] of this.nodes) {
      const m = n.material
      if (!m?.shared) continue
      register(this.table, m as Named)
      this.nodes.set(id, { ...n, material: null, materialId: m.shared })
    }
  }
  edit(cmd: Extract<ParsedCommand, { op: 'material' | 'removeMaterial' }>) {
    this.promote()
    if (cmd.op === 'removeMaterial') {
      if (!this.table.delete(cmd.id)) throw new SceneError('not_found', 'Unknown material “' + cmd.id + '”.')
      return
    }
    if (this.table.has(cmd.id) && !cmd.replace)
      throw new SceneError(
        'conflict',
        'Material “' + cmd.id + '” exists. Set replace:true to change every user or choose a new ID.',
      )
    this.table.set(cmd.id, { ...cmd.material, shared: cmd.id })
  }
  current(node: SceneNode) {
    const owner = node.inheritMaterial ? this.nodes.get(node.sourceId!) : node
    if (!owner) invalid('Create the source before copying its finish.')
    if (!owner.materialId) return owner.material
    const m =
      this.table.get(owner.materialId) ??
      [...this.nodes.values()].find((n) => n.material?.shared === owner.materialId)?.material
    if (!m) invalid('Define “' + owner.materialId + '” before copying or patching it.')
    return m
  }
  finalize(v3: boolean) {
    if (v3) this.promote()
    const old = this.doc.materials
    if (old?.length === this.table.size && old.every((m) => this.table.get(m.shared) === m)) return old
    return this.table.size ? [...this.table.values()] : undefined
  }
}
