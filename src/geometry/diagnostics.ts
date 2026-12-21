import type { analyzeSource } from './profiles'
import { GeometryFailure, type GeometryDiagnostics } from './protocol'

type Analysis = ReturnType<typeof analyzeSource>

function category(message: string) {
  if (/empty (?:result|or invalid)|no geometry is left/i.test(message))
    return ['empty-boolean', 'Check cutter size and overlap. Intersections need shared volume.']
  if (/bevel.*(?:clamp|large|fit|width)/i.test(message))
    return ['bevel-limit', 'Reduce the bevel to less than half the shortest affected edge.']
  if (/profile|2d polygon|self.intersect|hole loop|loft|revolve/i.test(message))
    return [
      'invalid-profile',
      'Check point order, crossing edges and hole spacing. Repeat the first point only for a hollow revolve.',
    ]
  if (/degenerate|manifold|invariant|watertight/i.test(message))
    return ['mesh-health', 'Increase narrow clearances and avoid coincident cutters or zero-length edges.']
  if (/no visible solids|standalone mesh/i.test(message))
    return ['missing-output', 'Assign the output to a name without an underscore prefix.']
  if (/limit|exceed|too many|budget/i.test(message))
    return ['geometry-budget', 'Use fewer segments, split complex components or use linked instances.']
  if (/unit|coordinates/i.test(message))
    return ['units', 'Use millimetres and keep coordinates close to the local origin.']
  return ['sculta', 'Check the highlighted operation and its arguments in the Sculta guide.']
}

function kernelIssue(analysis: Analysis, text: string, severity: 'error' | 'warning', lineOffset = 0) {
  const { map } = analysis
  const match = /\bline\s+(\d+)/i.exec(text)
  const line = match ? lineOffset + Number(match[1]) : undefined
  const fallback = analysis.info.parts.at(-1)?.offset ?? map.statements.at(-1)?.offset ?? 0
  let offset = line ? (map.lines[line - 1] ?? fallback) : fallback
  const active = map.active.slice(
    offset,
    map.active.indexOf('\n', offset) === -1 ? undefined : map.active.indexOf('\n', offset),
  )
  const op = /\b([A-Za-z_]\w{0,127})\(\):/.exec(text)?.[1]
  const summary = text.split('; accepted:', 1)[0]
  const [code, repair] = category(summary)
  const find =
    op ?? (code === 'empty-boolean' ? 'cut|intersect|sub|diff' : code === 'bevel-limit' ? 'bevel' : null)
  const pos = find ? active.search(new RegExp('\\b(?:' + find + ')\\s*\\(')) : -1
  offset += pos >= 0 ? pos : Math.max(0, active.search(/\w/))
  return map.report(offset, code, summary, repair, severity)
}

export function kernelFailure(analysis: Analysis, error: unknown, lineOffset: number): never {
  if (error instanceof GeometryFailure || error instanceof WebAssembly.RuntimeError) throw error
  const message = error instanceof Error ? error.message : String(error)
  const issue = kernelIssue(analysis, message, 'error', lineOffset)
  throw new GeometryFailure(message + ' ' + issue.repair, analysis.map.issues)
}

/** A conservative scale guide for exporting float32 positions. This never
 * changes dimensions, welds vertices, or alters the Boolean tolerance. */
export function measurePrecision(d: GeometryDiagnostics, analysis: Analysis) {
  const { map, info, plan } = analysis
  const magnitude = Math.max(...d.max.map(Math.abs), ...d.min.map(Math.abs))
  const span = Math.max(...d.size)
  const tolerance = Math.max(1e-6, 4 * magnitude * Math.pow(2, -23))
  const feature = plan.feature === null ? null : Math.min(plan.feature, ...d.size)
  const offset = info.parts.at(-1)?.offset ?? map.statements.at(-1)?.offset ?? 0
  const readable = (v: number) => Number(v.toPrecision(4))
  d.precision = {
    unit: 'mm',
    toleranceMm: readable(tolerance),
    smallestFeatureMm: feature === null ? null : readable(feature),
    recommendedBevelMm: feature !== null && feature > 5 * tolerance ? readable(feature * 0.2) : null,
  }
  for (const w of d.warnings) kernelIssue(analysis, w, 'warning')
  if (span > 100_000 || span < 0.01)
    map.report(
      offset,
      'unusual-scale',
      'The largest dimension is ' + readable(span) + ' mm.',
      'Confirm that the input dimensions are in millimetres.',
      'info',
    )
  if (Math.min(...d.size, feature ?? Infinity) < tolerance * 4)
    map.report(
      offset,
      'near-degenerate',
      'A feature approaches the precision of exported coordinates.',
      'Work nearer the local origin or enlarge the smallest feature.',
      'warning',
    )
  // Separate glyphs and repeated features can occur inside an operand,
  // beyond the top-level count. Keep component counts in the result.
  const grouped = /\b(?:text3d|text|pattern_radial|pattern_linear|radial|array)\s*\(/.test(map.active)
  if (!grouped && d.components > d.parts && d.components > plan.copies)
    map.report(
      offset,
      'disconnected',
      'The result contains ' + d.components + ' disconnected components across ' + d.parts + ' parts.',
      'Keep separate pieces if intended. Otherwise check overlap and union the components.',
      'info',
    )
  if (info.parameters.length) d.parameters = info.parameters
  if (info.profiles.length) d.profiles = info.profiles
  if (info.parts.length) d.namedParts = info.parts
  if (map.issues.length) d.issues = map.issues
}
