import { palette, resolvedNode, resolvedRegions } from '../core/materials'
import { expandSource } from './profiles'
import { nativeMaterial, prepareRegions } from './regions'
import { evaluate, type SceneDocument, type SceneNode, type Transform, type Vec3 } from '../core'
import { plan } from '../core/graph'
import { checkSource } from './policy'
import type { GeometryDiagnostics } from './protocol'
import type { Geometry } from './schema'
import { geometryKey, geometrySource, rotationSteps } from './source'

export interface ScultaExportOptions {
  /** Limit to the selected nodes and descendants. Empty or omitted exports all visible solids. */
  ids?: readonly string[]
  time?: number
  explode?: number
  /** Required when combining arbitrary raw scripts into an assembly. */
  diagnostics?: (id: string) => GeometryDiagnostics | undefined
}

function vector(values: Vec3) {
  return '(' + values.join(', ') + ')'
}

function transforms(t: Transform) {
  const ops: string[] = []
  const p = t.pivot
  if (p.some(Boolean)) ops.push('move' + vector([-p[0], -p[1], -p[2]]))
  if (t.scale.some((s) => s !== 1)) ops.push('scale' + vector(t.scale))
  ops.push(...rotationSteps(t.rotation))
  const [a, b, c] = t.position
  const move: Vec3 = [a + p[0], b + p[1], c + p[2]]
  if (move.some(Boolean)) ops.push('move' + vector(move))
  return ops
}

function comment(text: string) {
  return text.replace(/[\r\n\u2028\u2029]/g, ' ')
}

// Sculta allows one anonymous mesh, recorded in WASM as "result". It may
// precede other assignments or scene defaults. Once an assembly has named
// parts, the same expression requires an explicit binding.
function bindResult(source: string) {
  const statements: { start: number; head: string; assigned: boolean }[] = []
  const directives = new Set([
    'def',
    'units',
    'smooth',
    'flat',
    'pivot',
    'clearance',
    'section',
    'del',
    'group_origin',
  ])
  let depth = 0,
    boundary = true
  const tokens = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#[^\n]*|[A-Za-z_][A-Za-z_0-9]*|\S|\n/g
  for (const { 0: token, index } of source.matchAll(tokens)) {
    if (token.startsWith('#')) continue
    if (!depth && (token === '\n' || token === ';')) {
      boundary = true
      continue
    }
    if (!depth && boundary) {
      if (token !== '|') statements.push({ start: index, head: token, assigned: false })
      boundary = false
    }
    if (!depth && token === '=') statements[statements.length - 1].assigned = true
    if (token === '(' || token === '[') depth++
    if (token === ')' || token === ']') depth--
  }
  if (statements.some((s) => s.head === 'result' && s.assigned)) return source
  const candidates = statements.filter((s) => !s.assigned && !directives.has(s.head))
  if (candidates.length !== 1)
    throw Error(
      'Assign an explicit Sculta-Pipe part name to the anonymous mesh before exporting this assembly.',
    )
  const { start } = candidates[0]
  return source.slice(0, start) + 'result = ' + source.slice(start)
}

interface Recipe {
  geo: Geometry
  source: string
  outputs: { node: SceneNode; ops: string[] }[]
}

/**
 * Emit one editable, strict-mode Sculta-Pipe snapshot. Recipes shared by
 * instances run once; their named results are copied before temporary names
 * are cleared. Do not regex-rename user variables, keywords, strings or macros.
 */
export function exportSculta(doc: SceneDocument, options: ScultaExportOptions = {}): string {
  const graph = plan(doc)
  const frame = evaluate(doc, options.time ?? 0, options.explode)
  const selected = new Set(options.ids)
  const recipes = new Map<string, Recipe>()
  for (const entry of doc.nodes) {
    const node = resolvedNode(doc, entry)
    const geo = node.sourceId ? graph.nodes.get(node.sourceId)?.geometry : node.geometry
    if (!geo) continue
    const chain: SceneNode[] = []
    let parent: SceneNode | undefined = node
    while (parent) {
      chain.push(parent)
      parent = parent.parentId ? graph.nodes.get(parent.parentId) : undefined
    }
    if (chain.some((n) => !n.visible) || (selected.size && !chain.some((n) => selected.has(n.id)))) continue
    const ops = chain.flatMap((n) => transforms(frame.transforms.get(n.id)!))
    if (node.mirror) ops.unshift('mirror(' + node.mirror + ', false)')
    const key = geometryKey(geo)
    const recipe = recipes.get(key) ?? {
      geo,
      source:
        geo.kind === 'source'
          ? prepareRegions(expandSource(geometrySource(geo)), palette(doc))
          : geometrySource(geo),
      outputs: [],
    }
    recipe.outputs.push({ node, ops })
    recipes.set(key, recipe)
  }
  if (!recipes.size) throw Error('No visible solids to export. Show a part or select a visible assembly.')
  const names = new Set<string>()
  for (const { source } of recipes.values()) {
    for (const match of source.matchAll(/\bks\d+_/g)) names.add(match[0])
  }
  let ordinal = 0
  while (names.has(`ks${ordinal}_`)) ordinal++
  const prefix = `ks${ordinal}_`
  const lines = [
    '# Kinetic Studio · ' + comment(doc.name),
    `# Snapshot at ${options.time ?? 0} s. Evaluate with --scene to include every solid.`,
    'units("mm")',
  ]
  let count = 0
  for (const { geo, source, outputs } of recipes.values()) {
    const raw = geo.kind === 'source'
    const active = raw ? checkSource(source) : ''
    const diag = raw ? options.diagnostics?.(outputs[0].node.id) : undefined
    const bindings = raw ? diag?.sourceNames : ['part']
    const parts = raw && geo.scene ? bindings : [raw ? diag?.lastPart : 'part']
    if (raw && (!bindings || /\b(?:inst|undo|rollback|checkpoint|reset)\s*\(/i.test(active))) {
      if (recipes.size === 1 && outputs.length === 1 && !outputs[0].ops.length && !outputs[0].node.material)
        return source
      throw Error(
        `“${outputs[0].node.name}” needs standalone export. Copy its local Sculta source or replace inst() and transaction calls with named solids.`,
      )
    }
    if (
      !parts?.length ||
      !bindings?.length ||
      [...parts, ...bindings].some((p) => !p || !/^[A-Za-z_][A-Za-z_0-9]*$/.test(p))
    ) {
      throw Error('Assign explicit Sculta-Pipe part names before exporting this assembly.')
    }
    lines.push(
      '',
      '# ' + comment(outputs[0].node.name),
      raw && bindings.includes('result') ? bindResult(source) : source,
    )
    for (const { node, ops } of outputs) {
      lines.push('# ' + comment(node.name) + ' [' + node.id + ']')
      for (const part of parts) {
        const name = prefix + ++count + '_' + node.id.replace(/[^\w]/g, '_').slice(0, 40)
        lines.push(name + ' = ' + part, ...ops.map((op) => '  | ' + op))
        const overrides = resolvedRegions(doc, node)
        const m =
          overrides && Object.hasOwn(overrides, part!) ? palette(doc).get(overrides[part!]) : node.material
        if (m) {
          // Source vertex colors would otherwise multiply the override.
          if (/\bvcolor\s*\(/i.test(active)) lines.push('  | vcolor((1,1,1))')
          lines.push('  | ' + nativeMaterial(name, m))
        }
      }
    }
    for (const name of bindings) lines.push(`del("${name}")`)
  }
  return lines.join('\n') + '\n'
}
