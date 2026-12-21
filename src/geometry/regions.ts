import type { Material } from '../core/schema'
import type { Geometry } from './schema'
import { SourceMap } from './policy'

export type RegionCall = {
  id: string
  marker: string
  offset: number
  end: number
  line: number
  column: number
}
const byDefinition = new WeakMap<Geometry, readonly RegionCall[]>()

/** Sculta keeps the label of a material through copies and transforms.
 * Translate just the one Studio keyword at the kernel boundary. Internal
 * labels are disjoint from all strings in this program. No renaming parts,
 * editing quoted text or guessing a binding from a display color. */
export function readRegions(text: string): RegionCall[] {
  if (!text.includes('materialId')) return []
  const map = new SourceMap(text)
  const occupied = new Set(text.match(/ksRegion\d+/g))
  const result: RegionCall[] = []
  let index = 0
  for (const match of map.active.matchAll(/\bmat\s*\(\s*materialId\s*=/g)) {
    const start = match.index,
      value = start + match[0].length
    const literal = /\s*(["'])([A-Za-z0-9][A-Za-z0-9._:-]{0,95})\1\s*\)/y
    literal.lastIndex = value
    const hit = literal.exec(text)
    if (!hit) {
      map.report(
        value,
        'material-binding',
        'Expected one quoted project material ID.',
        'Use mat(materialId="smoked_glass"). Set the PBR properties in the project palette.',
      )
      map.assertValid()
      continue
    }
    if (index >= 4096 || result.length >= 1024) {
      map.report(
        start,
        'material-budget',
        'Too many project material regions.',
        'Split the component into separate nodes.',
      )
      map.assertValid()
    }
    while (occupied.has('ksRegion' + index)) index++
    result.push({ ...map.location(start), end: literal.lastIndex, id: hit[2], marker: 'ksRegion' + index++ })
  }
  return result
}
export function geometryRegions(geometry?: Geometry) {
  if (geometry?.kind !== 'source' || !geometry.source.includes('materialId')) return []
  const old = byDefinition.get(geometry)
  if (old) return old
  const calls = readRegions(geometry.source)
  if (Object.isFrozen(geometry)) byDefinition.set(geometry, calls)
  return calls
}
export function nativeMaterial(name: string, m: Material) {
  const rgb = [1, 3, 5].map((i) => parseInt(m.color.slice(i, i + 2), 16) / 255)
  return (
    'mat("' +
    name +
    '", color=(' +
    rgb.join(', ') +
    '), metallic=' +
    m.metalness +
    ', roughness=' +
    m.roughness +
    ')'
  )
}
export function prepareRegions(text: string, table?: ReadonlyMap<string, Material>) {
  const calls = readRegions(text)
  if (!calls.length) return text
  let cursor = 0,
    out = ''
  for (const { offset, end, marker, id } of calls) {
    const m = table?.get(id)
    if (table && !m)
      throw Error('Missing project material “' + id + '”. Define it or change the mat() reference.')
    const replacement = m ? nativeMaterial(id, m) : 'mat("' + marker + '")'
    // Preserve the line count for errors reported by the native kernel.
    out +=
      text.slice(cursor, offset) +
      replacement.slice(0, -1) +
      '\n'.repeat(text.slice(offset, end).split('\n').length - 1) +
      ')'
    cursor = end
  }
  return out + text.slice(cursor)
}
