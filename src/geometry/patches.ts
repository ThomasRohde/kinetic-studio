import { invalid, SceneError } from '../core/errors'
import type { AssemblyCommand, SceneNode } from '../core/schema'
import { geometrySchema, type Geometry } from './schema'
import { scalarLiteral, SourceMap } from './policy'

export function sourceIndex(source: string) {
  const starts: {
    name: string
    line: number
    offset: number
    end: number
    parameter: boolean
    value?: number
  }[] = []
  // Follow the same statement boundaries as the compiler. In particular,
  // trailing emissions and adjacent statements cannot fall inside a name.
  for (const { code, offset, line, end } of new SourceMap(source).statements) {
    const match = code.match(/^(?:(param|profile)[\t ]+)?([A-Za-z_]\w*)[\t ]*=(?!=)/)
    if (match) {
      const scalar = source.slice(offset + match[0].length, end).trim()
      starts.push({
        name: match[2],
        line,
        offset,
        end,
        parameter: match[1] === 'param',
        ...(match[1] === 'param' &&
        !code.includes('\n') &&
        scalarLiteral.test(scalar) &&
        Number.isFinite(+scalar)
          ? { value: +scalar }
          : {}),
      })
    }
  }
  return starts
}

function range(index: ReturnType<typeof sourceIndex>, definition: string) {
  const found = index.filter((d) => d.name === definition)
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
    ? range(sourceIndex(source), c.definition)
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
  const index = sourceIndex(geometry.source)
  const changes = Object.entries(parameters).map(([key, value]) => {
    const row = range(index, key)
    if (!row.parameter || row.value === undefined)
      invalid('Declare a numeric constant with param ' + key + ' = 12 before overriding it.')
    const literal = geometry.source.slice(row.offset, row.end).split('=').at(-1)!.trim()
    return { start: row.end - literal.length, end: row.end, value }
  })
  let source = '',
    offset = 0
  for (const change of changes.sort((a, b) => a.start - b.start)) {
    source += geometry.source.slice(offset, change.start) + String(change.value)
    offset = change.end
  }
  source += geometry.source.slice(offset)
  return geometrySchema.parse({ ...geometry, source })
}
