import { invalid, SceneError } from '../core/errors'
import type { AssemblyCommand, SceneNode } from '../core/schema'
import { geometrySchema, type Geometry } from './schema'

export function sourceIndex(source: string) {
  const starts: {
    name: string
    line: number
    offset: number
    end: number
    parameter: boolean
    value?: number
  }[] = []
  let offset = 0,
    line = 0,
    depth = 0
  for (const raw of source.split('\n')) {
    line++
    const code = raw.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*/g, (m) => ' '.repeat(m.length))
    const match = !depth && code.match(/^[\t ]*(?:(param|profile)[\t ]+)?([A-Za-z_]\w*)[\t ]*=(?!=)/)
    if (match) {
      const last = starts.at(-1)
      if (last) last.end = offset
      const scalar = code.slice(match[0].length).trim()
      starts.push({
        name: match[2],
        line,
        offset,
        end: source.length,
        parameter: match[1] === 'param',
        ...(match[1] === 'param' && scalar !== '' && Number.isFinite(+scalar) ? { value: +scalar } : {}),
      })
    }
    for (const c of code) {
      if (c === '(' || c === '[' || c === '{') depth++
      if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1)
    }
    offset += raw.length + 1
  }
  return starts
}

function range(source: string, definition: string) {
  const found = sourceIndex(source).filter((d) => d.name === definition)
  if (found.length !== 1)
    throw new SceneError(
      'conflict',
      'Expected exactly one definition of “' + definition + '”. Inspect the source and use an exact offset.',
    )
  return found[0]
}

/** Offsets address the raw editable UTF-16 string. No regex, whitespace
 * normalization, fuzzy matches or implicit change of solid owner. */
export function patchSource(
  node: SceneNode | undefined,
  c: Extract<AssemblyCommand, { op: 'patchSource' }>,
): SceneNode {
  const g = node?.geometry
  if (!node || g?.kind !== 'source')
    invalid('Patch a Sculta source owner. Inspect linked solids to find the original definition.')
  const source = g.source
  const { offset: start, end } = c.definition
    ? range(source, c.definition)
    : { offset: 0, end: source.length }
  const index = c.offset ?? source.indexOf(c.find, start)
  if (index < start || index + c.find.length > end || !source.startsWith(c.find, index))
    throw new SceneError(
      'conflict',
      'Expected source text changed or is outside the chosen definition. Re-read geometry_inspect before patching.',
    )
  const second = source.indexOf(c.find, index + 1)
  if (c.offset === undefined && second !== -1 && second + c.find.length <= end)
    throw new SceneError(
      'conflict',
      'Ambiguous source patch. Include more context or an exact offset from the editable source.',
    )
  const text = source.slice(0, index) + c.replaceWith + source.slice(index + c.find.length)
  return { ...node, geometry: geometrySchema.parse({ ...g, source: text }) }
}

export function parametricVariant(geometry: Geometry, parameters: Record<string, number>): Geometry {
  if (geometry.kind !== 'source') {
    for (const key of Object.keys(parameters)) {
      if (!Object.hasOwn(geometry, key) || typeof geometry[key as keyof Geometry] !== 'number')
        invalid('Override an existing numeric primitive dimension. Unknown parameter “' + key + '”.')
    }
    return geometrySchema.parse({ ...geometry, ...parameters })
  }
  let source = geometry.source
  for (const [key, value] of Object.entries(parameters)) {
    const row = range(source, key)
    if (!row.parameter || row.value === undefined)
      invalid('Declare a numeric constant with param ' + key + ' = 12 before overriding it.')
    const line = source.slice(row.offset, row.end)
    const changed = line.replace(/^([ \t]*param[ \t]+\w+[ \t]*=[ \t]*)[-+.\deE]+/, '$1' + String(value))
    source = source.slice(0, row.offset) + changed + source.slice(row.end)
  }
  return geometrySchema.parse({ ...geometry, source })
}
