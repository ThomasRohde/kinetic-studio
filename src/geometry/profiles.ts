import { SourceMap } from './policy'
import { ProfileShapes } from './profileShapes'
import { profileLimits } from './limits'
import { GeometryFailure, type SourceInspection } from './protocol'
import { inspectProgram } from './sourcePlan'
import type { Geometry } from './schema'

const directive = /(?:^|\n)[ \t]*(?:param|profile)[ \t]+[A-Za-z_]/
const header = /^(param|profile)[ \t]+([A-Za-z_]\w*)[ \t]*=(?!=)/
const literal = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

export function usesProfiles(text: string) {
  if (!directive.test(text)) return false
  return new SourceMap(text).statements.some(({ code }) => /^(?:param|profile)[ \t]+[A-Za-z_]/.test(code))
}

function declarations(map: SourceMap, inspection: SourceInspection, calculator: ProfileShapes) {
  const { raw } = map
  if (!directive.test(raw)) return raw
  const outlines = new Set<string>(),
    ordinary = new Set<string>()
  for (const match of map.active.matchAll(
    /\b(?:extrude2d|sweep)\s*\(\s*(?:outer\s*=\s*)?([A-Za-z_]\w*)\s*(?=[,)])/g,
  ))
    outlines.add(match[1])
  for (const s of map.statements) {
    const native = /^([A-Za-z_]\w*)\s*=/.exec(s.code)
    if (native) ordinary.add(native[1])
  }
  let cursor = 0,
    expanded = '',
    count = 0
  for (const s of map.statements) {
    if (!/^(?:param|profile)[ \t]+[A-Za-z_]/.test(s.code)) continue
    inspection.extended = true
    const match = header.exec(s.code)
    if (!match || raw.slice(map.lines[s.line - 1], s.offset).trim())
      calculator.fail(
        s.offset,
        'profile-declaration',
        'Expected a declaration on its own line.',
        'Write param width = 64 or profile outline = ellipse(24,16).',
      )
    const [, kind, name] = match
    if (++count > profileLimits.declarations)
      calculator.fail(
        s.offset,
        'profile-budget',
        'A component can declare at most 512 parameters and profiles.',
        'Split the component into smaller scripts.',
      )
    if (name === 'pi' || calculator.shapes.has(name) || calculator.numbers.has(name) || ordinary.has(name))
      calculator.fail(
        s.offset,
        'profile-name',
        'The name “' + name + '” is already defined.',
        'Use a distinct parameter or profile name. The constant pi is reserved.',
      )
    const offset = s.offset + match[0].length
    const expr = calculator.parse(offset, s.end)
    const row = { name, line: s.line, offset: s.offset }
    let code: string
    if (kind === 'param') {
      const value = calculator.scalar(expr)
      const editable = literal.test(raw.slice(offset, s.end).trim()) && !s.code.includes('\n')
      inspection.parameters.push({ ...row, value, editable })
      calculator.numbers.set(name, value)
      code = String(value)
    } else {
      const { text, ...profile } = calculator.bind(name, expr, outlines.has(name))
      inspection.profiles.push({ ...row, ...profile })
      code = text
    }
    // Preserve native error line numbers for all statements after the binding.
    expanded +=
      raw.slice(cursor, s.offset) + name + ' = ' + code + '\n'.repeat(map.location(s.end).line - s.line)
    cursor = s.end
    if (expanded.length > profileLimits.expandedBytes)
      calculator.fail(
        s.offset,
        'profile-budget',
        'Expanded program exceeds 768 KiB.',
        'Reduce profile resolution or share an earlier profile.',
      )
  }
  if (!count) return raw
  expanded += raw.slice(cursor)
  if (new TextEncoder().encode(expanded).byteLength > profileLimits.expandedBytes)
    calculator.fail(
      cursor,
      'profile-budget',
      'Expanded program exceeds 768 KiB.',
      'Reduce profile resolution or share an earlier profile.',
    )
  return expanded
}

/** Parse once per job. Invalid declarations still return usable positions to
 * inspectors. Call map.assertValid() before handing any output to Sculta. */
export function analyzeSource(text: string, scene = false) {
  const map = new SourceMap(text)
  const info: SourceInspection = {
    extended: false,
    parameters: [],
    profiles: [],
    parts: [],
    issues: map.issues,
  }
  const calculator = new ProfileShapes(map)
  let expanded = text
  if (!map.issues.length) {
    try {
      expanded = declarations(map, info, calculator)
    } catch (error) {
      if (!(error instanceof GeometryFailure)) throw error
    }
  }
  const plan = inspectProgram(map, calculator, info, scene)
  return { map, info, expanded, plan }
}

export function inspectSource(text: string, scene = false): SourceInspection {
  return analyzeSource(text, scene).info
}

export function expandSource(text: string): string {
  const { map, expanded } = analyzeSource(text)
  map.assertValid()
  return expanded
}

const plate: Extract<Geometry, { kind: 'source' }> = {
  kind: 'source',
  scene: true,
  source: [
    'units("mm")',
    'param width = 64',
    'param thickness = 6',
    'param pitch = clamp(width * 0.23, 12, 16)',
    'profile edge = roundrect(width, 42, 7, 6)',
    'profile bolts = bolt_circle(6, pitch, 2.2, 16, 30)',
    'plate = extrude2d(edge, z0=0, z1=thickness, holes=bolts)',
    '  | mat("slate", color=(0.12,0.24,0.32), metallic=0.6, roughness=0.32)',
    'profile hub = ngon(6, 8, 30)',
    'profile bore = ellipse(4, 4, 24)',
    'collar = extrude2d(hub, z0=thickness, z1=thickness+3, holes=[bore])',
    '  | mat("gold", color=(0.94,0.56,0.14), metallic=0.8, roughness=0.23)',
  ].join('\n'),
}

export function profilesGuide() {
  return {
    syntax:
      'Write one param or profile declaration per line. Reference earlier declarations by name. Profiles are native XY lists in mm. Reuse in extrude2d, loft, sweep, or revolve as (radius, z).',
    expressions:
      '+ - * / // % pi sqrt abs pow sin cos tan asin acos atan atan2 rad deg floor ceil round min max clamp(x,lo,hi) lerp(a,b,t). Trig uses radians. Angle and phase arguments below use degrees.',
    helpers: [
      'ellipse(rx,ry,n=32) · ngon(sides,radius,phase=0) · roundrect(width,height,radius,stepsPerCorner=6) · slot(length,width,stepsPerEnd=12)',
      'arc(radius,start,end,steps) includes both ends. join(path,...) joins paths. symmetric(half,x|y) appends a reversed reflection across the chosen axis. close(path) repeats the first point for a hollow revolve.',
      'channel(width,height,thickness) · ibeam(width,height,web,flange) · [(x,y),...]',
      'shift(path,x,y) · rotate(path,degrees) · scale(path,x,y)',
      'sample(n,start,end,xExpr,yExpr) evaluates local t at n positions including both endpoints. periodic(n,start,end,xExpr,yExpr) omits the endpoint. Example periodic(40,0,2*pi,12*cos(t),8*sin(t))',
      'holes= uses a set of loops. Declare loops(path,...), bolt_circle(count,pitchRadius,holeRadius,segments=16,phase=0), or radial(path,count,pitchRadius,phase=0) which rotates a translated path at each station.',
    ],
    limits: { ...profileLimits },
    edit: 'Only literal param numbers accept assembly overrides. Patch the original source by name or exact UTF-16 offset. Use geometry_eval to check dimensions and issues before applying.',
    geometry: { ...plate },
  }
}
