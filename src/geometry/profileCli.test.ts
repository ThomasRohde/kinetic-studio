import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { loadSculta, type ScultaObservation } from 'sculta-3d'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, parseDocument, serializeDocument } from '../core'
import { compileGeometry } from './compile'
import { exportSculta } from './export'
import { geometryRegions } from './regions'
import { parametricVariant } from './patches'
import { geometryIssues } from './protocol'
import { expandSource, profilesGuide } from './profiles'

const engine = await loadSculta()
const recipes = [
  ...readFileSync('docs/profiles.md', 'utf8')
    .replace(/\r\n/g, '\n')
    .matchAll(/```sculta\n([\s\S]*?)\n```/g),
].map((m) => m[1])

function native(source: string) {
  const report = execFileSync(
    process.execPath,
    ['node_modules/sculta-3d/bin/sculta.mjs', 'eval', '--strict', '--scene', '--json', '-'],
    { input: source, encoding: 'utf8', timeout: 15_000 },
  )
  return JSON.parse(report) as ScultaObservation
}
function materials(bytes: ArrayBuffer): {
  name: string
  pbrMetallicRoughness: { metallicFactor: number; roughnessFactor: number; baseColorFactor: number[] }
}[] {
  const length = new DataView(bytes).getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length))).materials
}

const linked = profilesGuide().geometry
linked.source = linked.source
  .replace('roundrect(width, 42, 7, 6)', 'roundrect(width, # ksRegion0\n42,7,6)')
  .replace(/mat\("slate".+\)/, 'mat(materialId="slate")')

describe('portable profile programs', () => {
  it('roundtrips profile variants, linked copies and palette-backed regions through a native assembly', () => {
    const wider = parametricVariant(linked, { width: 74 })
    const results = [compileGeometry(engine, linked), compileGeometry(engine, wider)]
    const [region] = geometryRegions(linked)
    expect(region.id).toBe('slate')
    expect(region.marker).not.toBe('ksRegion0')
    expect(materials(results[0].glb).map((m) => m.name)).toContain(region.marker)
    const doc = applyCommands(createDocument('Plates', 'plates'), [
      { op: 'material', id: 'slate', material: { color: '#005599', roughness: 0.33, metalness: 0.7 } },
      { op: 'create', node: { id: 'plate_a', name: 'Plate A', geometry: linked, material: null } },
      { op: 'create', node: { id: 'plate_b', name: 'Plate B', sourceId: 'plate_a', position: [80, 0, 0] } },
      {
        op: 'create',
        node: { id: 'plate_c', name: 'Plate C', geometry: wider, position: [160, 0, 0], material: null },
      },
    ])
    const restored = parseDocument(serializeDocument(doc))
    expect(restored.nodes[0].geometry).toEqual(linked)
    const output = exportSculta(restored, {
      diagnostics: (id) => results[id === 'plate_c' ? 1 : 0].diagnostics,
    })
    expect(output).not.toMatch(/^\s*(param|profile)\s+|materialId\s*=/m)
    expect(output).toContain('mat("slate", color=(0, 0.3333333333333333, 0.6), metallic=0.7, roughness=0.33)')
    const nativeParts = Object.values(native(output).parts)
    expect(nativeParts).toHaveLength(6)
    const rebuilt = compileGeometry(engine, { kind: 'source', source: output, scene: true })
    const count = 2 * results[0].diagnostics.triangles + results[1].diagnostics.triangles
    expect(rebuilt.diagnostics).toMatchObject({
      parts: 6,
      triangles: count,
      watertight: true,
      min: [-32, -21, 0],
      max: [197, 21, 9],
    })
    expect(nativeParts.reduce((sum, p) => sum + p.tris, 0)).toBe(count)
    const slate = materials(rebuilt.glb).find((m) => m.name === 'slate')
    expect(slate?.pbrMetallicRoughness.metallicFactor).toBeCloseTo(0.7, 5)
    expect(slate?.pbrMetallicRoughness.roughnessFactor).toBeCloseTo(0.33, 5)
    expect(materials(rebuilt.glb).map((m) => m.name)).toContain('gold')
  }, 20_000)
  it('points malformed material IDs at the editable text following generated profiles', () => {
    const source = linked.source.replace('"slate"', 'unquoted')
    try {
      compileGeometry(engine, { ...linked, source })
      throw Error('Missing issue')
    } catch (error) {
      expect(geometryIssues(error)?.[0]).toMatchObject({
        code: 'material-binding',
        offset: source.indexOf('unquoted'),
      })
    }
  })
  it('keeps the WebMCP and manual examples identical', () => {
    expect(recipes).toHaveLength(3)
    expect(recipes[0]).toBe(profilesGuide().geometry.source)
  })
  it.each(recipes.map((source, index) => [index + 1, source] as const))(
    'checks documented recipe %i against strict standalone Sculta',
    (index, source) => {
      const { diagnostics: d } = compileGeometry(engine, { kind: 'source', source, scene: true })
      const expanded = expandSource(source)
      expect(expanded).not.toMatch(/^\s*(param|profile)\s+/m)
      const result = native(expanded)
      expect(result.ok).toBe(true)
      const parts = Object.values(result.parts)
      expect(parts).toHaveLength(d.parts)
      expect(parts.reduce((sum, p) => sum + p.tris, 0)).toBe(d.triangles)
      expect(parts.reduce((sum, p) => sum + p.volume, 0)).toBeCloseTo(d.volume, 4)
      expect(parts.every((p) => p.watertight && p.consistent_winding && p.boundary_edges === 0)).toBe(true)
      for (const axis of [0, 1, 2] as const) {
        expect(Math.min(...parts.map((p) => p.bbox_min[axis]))).toBeCloseTo(d.min[axis], 5)
        expect(Math.max(...parts.map((p) => p.bbox_max[axis]))).toBeCloseTo(d.max[axis], 5)
      }
      expect(d.warnings, 'Example ' + index).toEqual([])
    },
    20_000,
  )
})
