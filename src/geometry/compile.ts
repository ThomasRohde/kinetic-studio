import type { ScultaEngine, ScultaInvariants } from 'sculta-3d/edge'
import { analyzeSource, expandSource } from './profiles'
import { kernelFailure, measurePrecision } from './diagnostics'
import { prepareRegions } from './regions'
import { geometryLimits } from './limits'
import type { GeometryDiagnostics, GeometryResult } from './protocol'
import { geometrySchema, type Geometry } from './schema'
import { geometrySource, geometryStages } from './source'

const { triangles: maxTriangles, parts: maxParts, glbBytes: maxBytes } = geometryLimits

function diagnosticsFor(parts: ScultaInvariants[], warnings: string[]): GeometryDiagnostics {
  if (!parts.length)
    throw Error('Sculta produced no visible solids. Assign a part without an underscore prefix.')
  const d: GeometryDiagnostics = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
    size: [0, 0, 0],
    triangles: 0,
    vertices: 0,
    parts: parts.length,
    components: 0,
    volume: 0,
    watertight: true,
    nonManifoldEdges: 0,
    nonManifoldVertices: 0,
    boundaryEdges: 0,
    degenerateFaces: 0,
    warnings: warnings.slice(0, 20).map((w) => w.slice(0, 500)),
    elapsedMs: 0,
  }
  for (const p of parts) {
    for (const i of [0, 1, 2] as const) {
      d.min[i] = Math.min(d.min[i], p.bbox_min[i])
      d.max[i] = Math.max(d.max[i], p.bbox_max[i])
      d.size[i] = d.max[i] - d.min[i]
    }
    d.triangles += p.tris
    d.vertices += p.verts
    d.volume += p.volume
    d.components += p.components
    d.watertight &&= p.watertight
    d.nonManifoldEdges += p.non_manifold_edges
    // Upstream's .d.ts currently omits this field from the actual response.
    if ('non_manifold_verts' in p && typeof p.non_manifold_verts === 'number')
      d.nonManifoldVertices += p.non_manifold_verts
    d.boundaryEdges += p.boundary_edges
    d.degenerateFaces += p.degenerate_faces
    if (!p.consistent_winding || p.nan_verts || p.volume <= 0 || p.tris === 0) {
      throw Error('Sculta produced an empty or invalid solid. Check dimensions and Boolean overlap.')
    }
  }
  if (!d.watertight || d.boundaryEdges || d.nonManifoldEdges || d.nonManifoldVertices || d.degenerateFaces) {
    throw Error(
      `Invalid mesh. ${d.nonManifoldEdges} non-manifold edges, ${d.nonManifoldVertices} non-manifold vertices, ${d.boundaryEdges} open edges and ${d.degenerateFaces} degenerate faces.`,
    )
  }
  if (d.triangles > maxTriangles || d.parts > maxParts) {
    throw Error('Component exceeds 400,000 triangles or 1,024 parts. Lower segs or split the component.')
  }
  if ([...d.min, ...d.max].some((n) => !Number.isFinite(n) || Math.abs(n) > 10_000_000)) {
    throw Error('Keep geometry coordinates within ±10,000,000 mm.')
  }
  return d
}

/** Synchronous by design. Only invoke inside a Worker, or from Node tests. */
export function compileGeometry(
  engine: ScultaEngine,
  input: Geometry,
  serializing?: () => void,
): GeometryResult {
  const started = performance.now()
  const geometry = geometrySchema.parse(input)
  const source = geometrySource(geometry)
  const scene = geometry.kind === 'source' && geometry.scene
  const raw = geometry.kind === 'source' ? geometry.source : source
  const analysis = analyzeSource(raw, scene)
  const { map } = analysis
  map.assertValid()
  // Select palette markers from the same raw text as geometryRegions().
  // Profile expansion can remove comments and move subsequent offsets.
  // Only projects combining both directives need a second expansion.
  const regions = geometry.kind === 'source' ? prepareRegions(raw) : raw
  const native =
    regions === raw ? analysis.expanded : analysis.info.extended ? expandSource(regions) : regions
  const instances = scene && /\b(?:inst|instance)\s*\(/i.test(map.active)
  const session = engine.createSession()
  let lineOffset = 0
  try {
    const [first, ...patterns] = geometryStages(geometry)
    const warnings: string[] = []
    const run = (text: string) => {
      const obs = session.eval(text, { strict: true, unit: 'mm' })
      if (!obs.ok || obs.boolean_approximate !== false)
        throw Error(obs.text || 'Sculta rejected this operation.')
      warnings.push(...obs.warnings.slice(0, 20))
      return obs
    }
    let obs = run(geometry.kind === 'source' ? native : first.source)
    let generatedLines = first.source.split('\n').length
    for (const pattern of patterns) {
      if (obs.parts.part.tris * pattern.copies > maxTriangles) {
        throw Error(
          'Pattern would exceed 400,000 triangles. Lower the segment count or use linked instances.',
        )
      }
      lineOffset = generatedLines - 1
      obs = run(pattern.source)
      generatedLines += pattern.source.split('\n').length - 1
    }
    const parts = Object.values(obs.parts)
    if (parts.length > maxParts)
      throw Error('Too many named parts. Split this component into smaller scripts.')
    let diagnostics = instances
      ? undefined
      : diagnosticsFor(scene || parts.length <= 1 ? parts : [session.invariants()], warnings)
    serializing?.()
    const bytes = scene ? session.exportSceneBytes('glb') : session.exportBytes('glb')
    if (bytes.byteLength > maxBytes)
      throw Error('Component exceeds 32 MiB. Lower segs or split the component.')
    if (!diagnostics) {
      // Sculta's explicit inst() nodes do not appear in obs.parts. Inspect
      // the generated scene through a private, in-memory-only session.
      const inspector = engine.createSession()
      try {
        inspector.insertAsset('scene.glb', bytes)
        const observed = inspector.eval('load_scene("scene.glb")', { strict: true, unit: 'mm' })
        diagnostics = diagnosticsFor(Object.values(observed.parts), warnings)
      } finally {
        inspector.free()
      }
    }
    // Converting a parameterized part to its exact source reuses the same
    // cached mesh. Keep its bindings available for assembly source export.
    diagnostics.sourceNames = Object.keys(obs.parts)
    diagnostics.lastPart = geometry.kind === 'source' ? session.syncStatus().last_part : 'part'
    measurePrecision(diagnostics, analysis)
    diagnostics.elapsedMs = Math.round((performance.now() - started) * 100) / 100
    // The edge loader copies its output out of the growable WASM heap. Hand
    // its owned storage directly to postMessage without a second copy.
    const glb =
      bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength
        ? bytes.buffer
        : bytes.slice().buffer
    return { source, glb, diagnostics }
  } catch (error) {
    kernelFailure(analysis, error, lineOffset)
  } finally {
    session.free()
  }
}
