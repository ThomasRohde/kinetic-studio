import { invalid, SceneError } from './errors'
import { plan } from './graph'
import { geometryRegions } from '../geometry/regions'
import { GeometryFailure } from '../geometry/protocol'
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
export function regionMaterial(doc: SceneDocument, node: SceneNode, part: string, sourceId?: string) {
  const own = node.regions && Object.hasOwn(node.regions, part) ? node.regions[part] : undefined
  const owner = node.inheritMaterial ? plan(doc).nodes.get(node.sourceId!)! : node
  const inherited = owner.regions && Object.hasOwn(owner.regions, part) ? owner.regions[part] : undefined
  const id = own ?? inherited
  if (id) return palette(doc).get(id)!
  return resolvedMaterial(doc, node) ?? (sourceId ? palette(doc).get(sourceId)! : null)
}
/** Explicit instance assignments have their own surface. Inheritance
 * includes a master's named overrides, with local edits taking priority. */
export function resolvedRegions(doc: SceneDocument, node: SceneNode) {
  const owner = node.inheritMaterial ? plan(doc).nodes.get(node.sourceId!)?.regions : undefined
  if (!owner) return node.regions
  return node.regions ? { ...owner, ...node.regions } : owner
}
export function resolvedShading(doc: SceneDocument, node: SceneNode) {
  return node.shading ?? (node.sourceId ? plan(doc).nodes.get(node.sourceId)?.shading : undefined)
}
/** Include latent dependencies even when a whole-node finish masks a
 * source reference. Removing the override must restore the clean part. */
export function usedMaterials(doc: SceneDocument, node: SceneNode) {
  const ids = new Set<string>()
  const whole = resolvedMaterial(doc, node)
  if (whole?.shared) ids.add(whole.shared)
  for (const id of Object.values(resolvedRegions(doc, node) ?? {})) ids.add(id)
  const owner = node.sourceId ? plan(doc).nodes.get(node.sourceId) : node
  for (const call of geometryRegions(owner?.geometry ?? undefined)) ids.add(call.id)
  return ids
}
export function usedMaps(doc: SceneDocument, node: SceneNode) {
  const ids = new Set<string>()
  for (const key of usedMaterials(doc, node))
    for (const id of Object.values(palette(doc).get(key)?.maps ?? {})) if (id) ids.add(id)
  for (const id of Object.values(resolvedMaterial(doc, node)?.maps ?? {})) if (id) ids.add(id)
  return ids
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

export function nodeRegions(n: SceneNode) {
  try {
    return geometryRegions(n.geometry ?? undefined)
  } catch (error) {
    if (error instanceof GeometryFailure)
      throw new SceneError('geometry', error.message, { nodeId: n.id, issues: error.issues })
    throw error
  }
}
export function checkMaterials(doc: SceneDocument, imageIds: Set<string>) {
  const table: Table = new Map()
  function checkMaps(m: Material, name: string) {
    if (m.mapping?.reliefMask) {
      const { mode, rotation, mirror, size } = m.mapping
      if (
        !m.procedural ||
        (mode !== 'planar' && mode !== 'box') ||
        rotation ||
        mirror ||
        (size && size[0] !== size[1]) ||
        (mode === 'box' && m.mapping.offset?.some((v) => v !== 0))
      )
        invalid(
          'Projected weathering on “' +
            name +
            '” needs a procedural finish and square planar or box mapping without rotation or mirroring. Box charts are centred automatically.',
        )
    }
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
    if ((n.regions || n.shading) && !n.geometry && !n.sourceId)
      invalid('Choose a solid for shading and region assignments. “' + n.id + '” is a group.')
    for (const [part, id] of Object.entries(n.regions ?? {}))
      if (!table.has(id))
        invalid(
          'Material “' +
            id +
            '” is missing or still in use on ' +
            n.id +
            ' / ' +
            part +
            '. Reassign the region first.',
        )
    for (const { id, line, column, offset, end } of nodeRegions(n))
      if (!table.has(id))
        throw new SceneError(
          'invalid',
          'Material “' +
            id +
            '” is missing or still in use in “' +
            n.id +
            '” on line ' +
            line +
            '. Define it or change the mat() reference first.',
          {
            nodeId: n.id,
            materialId: id,
            line,
            offset,
            issues: [
              {
                severity: 'error',
                code: 'missing_material',
                line,
                column,
                offset,
                end,
                message: 'Unknown project material “' + id + '”.',
                repair: 'Choose an existing shared material or define it before assigning it here.',
              },
            ],
          },
        )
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
  owner(node: SceneNode) {
    return node.sourceId ? this.nodes.get(node.sourceId) : undefined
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
