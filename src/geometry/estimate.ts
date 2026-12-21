import type { Geometry } from './schema'
import type { GeometryIssue } from './protocol'
import { geometrySource } from './source'
import { analyzeSource } from './profiles'
export { geometryLimits } from './limits'

export interface GeometryEstimate {
  sourceBytes: number
  expandedSourceBytes: number
  estimatedMeshBytes: number | null
  parts: number
  profilePoints: number
  copies: number
  booleans: number
  triangles: number | null
  confidence: 'known' | 'estimate' | 'unknown'
  issues: GeometryIssue[]
}

/** Pure preflight, safe on the authoring thread. Never loads the kernel.
 * Unknown topology has no invented triangle count. */
export function estimateGeometry(g: Geometry): GeometryEstimate {
  const text = g.kind === 'source' ? g.source : geometrySource(g)
  const { plan, info, expanded } = analyzeSource(text, g.kind === 'source' && g.scene)
  const { parts, profilePoints, copies, booleans, triangles, known } = plan
  const sourceBytes = new TextEncoder().encode(text).byteLength
  return {
    sourceBytes,
    expandedSourceBytes: expanded === text ? sourceBytes : new TextEncoder().encode(expanded).byteLength,
    // Three unshared float32 position/normal pairs and three uint32
    // indices per face. Excludes PBR, tangents, UVs and kernel memory.
    estimatedMeshBytes: triangles === null ? null : triangles * 84,
    parts,
    profilePoints,
    copies,
    booleans,
    triangles,
    confidence: triangles === null ? 'unknown' : known ? 'known' : 'estimate',
    issues: info.issues,
  }
}
