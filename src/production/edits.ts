import {
  MAX_COMMANDS,
  MAX_DOCUMENT_BYTES,
  MAX_NODES,
  type SceneDocument,
  type Material,
} from '../core/schema'
import { snapshotBytes } from '../core/document'
import { effectiveGeometry } from '../core/graph'
import { palette, resolvedMaterial, usedMaterials } from '../core/materials'
import { EDIT_DEADLINE } from '../core/store'
import { estimateGeometry } from '../geometry/estimate'
import { geometryLimits, sceneMeshLimits } from '../geometry/limits'
import { geometryKey } from '../geometry/source'
import { geometryIssues, type GeometryDiagnostics, type GeometryIssue } from '../geometry/protocol'
import type { Geometry } from '../geometry/schema'
import { generatedChannels, usesAtlas } from '../finishes/types'
import type { Workload } from './jobs'

export function solidWork(input: Geometry, deadlineMs = 20_000) {
  const stat = estimateGeometry(input)
  const blockers = stat.issues.filter((i) => i.severity === 'error').map((i) => i.message)
  if (stat.confidence === 'known' && stat.triangles! > geometryLimits.triangles)
    blockers.push('Reduce segments or pattern count below the triangle limit.')
  const warnings = stat.issues.filter((i) => i.severity === 'warning').map((i) => i.message)
  if (stat.confidence === 'unknown')
    warnings.push('Topology depends on the kernel. Run geometry_eval without estimate.')
  return {
    ...stat,
    feasible: !blockers.length,
    limits: { ...geometryLimits, deadlineMs },
    blockers,
    warnings,
    issues: stat.issues.slice(0, 12),
    issueCount: stat.issues.length,
    meshBytesBasis: 'Unshared vertices with position, normal and index. Excludes kernel and textures.',
  }
}

type Current = (id: string) => GeometryDiagnostics | null | undefined
const sizeOf = new WeakMap<Geometry, string>()
function keyOf(g: Geometry) {
  const key = sizeOf.get(g)
  if (key) return key
  const next = geometryKey(g)
  if (Object.isFrozen(g)) sizeOf.set(g, next)
  return next
}

/** Work on the validated candidate only. Count instances once for compile work,
 * once per draw for triangles. Never invoke Sculta or the texture generator. */
export function editWork(before: SceneDocument, doc: SceneDocument, commands: number, current?: Current) {
  const catalog = palette(doc)
  const exact = new Map<string, number>(),
    previous = new Set<string>()
  for (const n of before.nodes) {
    const g = effectiveGeometry(before, n)
    if (!g) continue
    const key = keyOf(g)
    previous.add(key)
    const info = current?.(n.id)
    if (info) exact.set(key, info.triangles)
  }
  const changes = new Map<string, { id: string; geometry: Geometry; count: number }>()
  let solids = 0,
    measuredTriangles = 0,
    knownTriangles = 0,
    approximateTriangles = 0,
    unknownSolids = 0
  let newMeshBytes = 0,
    newDefinitions = 0,
    newSourceBytes = 0,
    potentialMapPixels = 0
  const blockers: string[] = [],
    warnings: string[] = [],
    findings: { id: string; issue: GeometryIssue }[] = []
  const textures = new Set<string>(),
    images = new Map(doc.assets?.filter((a) => 'width' in a).map((a) => [a.id, a]))
  function surface(m: Material | null | undefined, key: string) {
    if (!m) return
    const wrap = m.mapping?.mirror ? 'mirror' : 'repeat'
    for (const [channel, id] of Object.entries(m.maps ?? {})) {
      const a = id && images.get(id)
      if (!a || !('width' in a)) continue
      const tag =
        a.hash + '/' + wrap + '/' + (channel === 'baseColor' || channel === 'emissive' ? 'color' : 'data')
      if (textures.has(tag)) continue
      textures.add(tag)
      potentialMapPixels += a.width * a.height
    }
    const p = m.procedural
    if (!p) return
    const tag = JSON.stringify([
      p,
      m.color,
      m.roughness,
      m.metalness,
      m.maps,
      wrap,
      m.mapping?.reliefMask ? [key, m.mapping] : null,
    ])
    if (textures.has(tag)) return
    textures.add(tag)
    potentialMapPixels += generatedChannels(m).length * (p.resolution ?? 256) ** 2 * (usesAtlas(m) ? 6 : 1)
  }
  for (const n of doc.nodes) {
    const geometry = effectiveGeometry(doc, n)
    if (!geometry) continue
    solids++
    const key = keyOf(geometry)
    let group = changes.get(key)
    if (!group) {
      group = { id: n.id, geometry, count: 0 }
      changes.set(key, group)
    }
    group.count++
    if (n.mirror || n.material?.mapping?.reliefMask || doc.materials || n.material) {
      const signature = group.id + '/' + (n.mirror ?? '')
      surface(resolvedMaterial(doc, n), signature)
      for (const id of usedMaterials(doc, n)) surface(catalog.get(id), signature)
    }
  }
  for (const [key, { geometry, id, count }] of changes) {
    const measured = exact.get(key)
    if (measured !== undefined) {
      measuredTriangles += count * measured
      continue
    }
    const fresh = !previous.has(key)
    if (fresh) newDefinitions++
    try {
      const row = solidWork(geometry)
      for (const issue of row.issues) if (findings.length < 16) findings.push({ id, issue })
      if (!row.feasible && blockers.length < 8) blockers.push(id + ' · ' + row.blockers[0])
      if (fresh) {
        newSourceBytes += row.expandedSourceBytes
        newMeshBytes += row.estimatedMeshBytes ?? 0
      }
      if (row.triangles === null) unknownSolids += count
      else if (row.confidence === 'known') knownTriangles += count * row.triangles
      else approximateTriangles += count * row.triangles
    } catch (error) {
      if (blockers.length < 8)
        blockers.push(
          id + ' · ' + (error instanceof Error ? error.message.slice(0, 260) : 'Invalid geometry.'),
        )
      for (const issue of geometryIssues(error) ?? []) if (findings.length < 16) findings.push({ id, issue })
      unknownSolids += count
    }
  }
  if (measuredTriangles + knownTriangles > sceneMeshLimits.triangles)
    blockers.push('Scene triangle limit exceeded. Reduce segments, pattern count or instance count.')
  else if (measuredTriangles + knownTriangles + approximateTriangles > sceneMeshLimits.triangles)
    warnings.push('Predicted triangle count exceeds the limit. Test smaller patterns in geometry_eval.')
  if (newMeshBytes > sceneMeshLimits.newGlbBytes)
    warnings.push(
      'Mesh estimate exceeds the transaction budget. Reduce detail or split independent parts into separate edits.',
    )
  if (potentialMapPixels > sceneMeshLimits.texturePixels)
    warnings.push('Texture use may exceed the budget. Reuse shared maps and lower tile resolution.')
  if (unknownSolids)
    warnings.push('Some topology is unknown. Use dryRun to stage the exact geometry and maps.')
  const estimatedBytes = snapshotBytes(doc)
  return {
    feasible: !blockers.length,
    blockers,
    warnings,
    commands,
    nodes: doc.nodes.length,
    solids,
    uniqueDefinitions: changes.size,
    newDefinitions,
    reusedDefinitions: changes.size - newDefinitions,
    newSourceBytes,
    measuredTriangles,
    knownTriangles,
    approximateTriangles,
    unknownSolids,
    findings,
    estimatedBytes,
    newMeshBytes,
    potentialMapPixels,
    workingBytes: estimatedBytes + newMeshBytes + potentialMapPixels * 4,
    basis:
      'Counts and serialized project bytes are exact. Mesh and RGBA bytes are estimates excluding unknown topology, kernel scratch, GPU copies and charts. Map estimate includes masked finishes. Feasible means no known blockers. Only dryRun stages worker results.',
    limits: {
      ...sceneMeshLimits,
      nodes: MAX_NODES,
      commands: MAX_COMMANDS,
      documentBytes: MAX_DOCUMENT_BYTES,
      deadlineMs: EDIT_DEADLINE,
      perSolid: geometryLimits,
    },
  } satisfies Workload
}
