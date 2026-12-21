import { loadSculta } from 'sculta-3d'
import { Vector3 } from 'three'
import { describe, it, expect } from 'vitest'
import {
  applyCommands,
  createDocument,
  parseDocument,
  serializeDocument,
  evaluate,
  worldMatrices,
  palette,
  effectiveGeometry,
  type SceneDocument,
} from '../core'
import { regionMaterial, resolvedShading, usedMaterials } from '../core/materials'
import { compileGeometry } from '../geometry/compile'
import { exportSculta } from '../geometry/export'
import type { GeometryDiagnostics } from '../geometry/protocol'
import { geometryRegions } from '../geometry/regions'
import { shotAt } from '../production/shots'
import { planSound } from '../sound/events'
import { foundry } from './foundry'
import { example } from './index'

const doc = example('foundry')
const byId = (id: string, d: SceneDocument = doc) => d.nodes.find((n) => n.id === id)!
const read = (id: string, part: string, source: string, d: SceneDocument = doc) =>
  regionMaterial(d, byId(id, d), part, source)

describe('FOUNDRY · PX-8', () => {
  it('uses the seven public batches, preserves shared finishes and needs no external images', () => {
    const built = foundry().reduce((d, b) => applyCommands(d, b.commands), createDocument('PX-8', doc.id))
    expect(built).toEqual(doc)
    expect(parseDocument(serializeDocument(doc))).toEqual(doc)
    expect(doc.revision).toBe(7)
    expect(doc.nodes.filter((n) => n.parentId === 'px8').map((n) => n.id)).toEqual([
      'front',
      'edge',
      'optics',
      'meter',
      'deck',
      'sling',
    ])
    expect(doc.assets ?? []).toHaveLength(0)
    const materials = palette(doc)
    expect(new Set(doc.nodes.flatMap((n) => [...usedMaterials(doc, n)]))).toEqual(new Set(materials.keys()))
    expect(materials.size).toBe(24)
    expect([...materials.values()].filter((m) => m.procedural)).toHaveLength(13)
    expect(materials.get('heat')).toMatchObject({
      mapping: { mode: 'planar', reliefMask: true },
      procedural: { kind: 'brushedSteel', weather: { oxidation: 0.61 } },
    })
    expect(materials.get('kiln')).toMatchObject({ mapping: { mode: 'box' }, clearcoat: 0.44 })
    expect(materials.get('smoke')!.transmission).toBeGreaterThan(0.8)
    expect(materials.get('cyan')!.emissiveIntensity).toBeGreaterThan(1)
    expect(resolvedShading(doc, byId('barrel'))).toEqual({ mode: 'smooth', crease: 23 })
    expect(resolvedShading(doc, byId('scale'))).toEqual({ mode: 'flat' })
  })

  it('can change just the emitter inside a linked pilot lamp', () => {
    expect(read('signal', 'led', 'cyan')?.shared).toBe('cyan')
    expect(read('warning', 'led', 'cyan')?.shared).toBe('amber')
    expect(read('blade1', 'steel', 'satin')?.shared).toBe('blued')
    expect(read('blade2', 'steel', 'satin')?.shared).toBe('satin')
    const changed = applyCommands(doc, [{ op: 'region', id: 'warning', part: 'led', materialId: 'cyan' }])
    expect(read('warning', 'led', 'cyan', changed)).toEqual(read('signal', 'led', 'cyan'))
    expect(read('warning', 'window', 'quartz', changed)).toEqual(read('signal', 'window', 'quartz'))
    expect(effectiveGeometry(changed, byId('warning', changed))).toBe(
      effectiveGeometry(changed, byId('signal', changed)),
    )
    expect(read('warning', 'led', 'cyan')?.shared).toBe('amber')
  })

  it('compiles every region, roundtrips the complete native snapshot and machines a new collar', async () => {
    const engine = await loadSculta()
    const reports = new Map<string, GeometryDiagnostics>()
    let bytes = 0
    for (const n of doc.nodes) {
      if (!n.geometry) continue
      const { diagnostics: r, glb } = compileGeometry(engine, n.geometry)
      const regions = geometryRegions(n.geometry)
      expect(r.watertight, n.id).toBe(true)
      expect(r.issues ?? [], n.id).toEqual([])
      expect(r.warnings, n.id).toEqual([])
      expect(r.parts, n.id).toBe(regions.length)
      expect(
        r.namedParts?.every((part) => part.material),
        n.id,
      ).toBe(true)
      expect(new Set(r.namedParts!.map((p) => p.name))).toEqual(new Set(r.sourceNames))
      const length = new DataView(glb).getUint32(12, true)
      const metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, length)))
      const labels = new Set(metadata.materials.map((m: { name: string }) => m.name))
      expect(
        regions.every(({ marker }) => labels.has(marker)),
        n.id,
      ).toBe(true)
      bytes += glb.byteLength
      reports.set(n.id, r)
    }
    const diag = (id: string) => reports.get(byId(id).sourceId ?? id)
    const solids = doc.nodes.filter((n) => diag(n.id))
    const triangles = solids.reduce((total, n) => total + diag(n.id)!.triangles, 0)
    const parts = solids.reduce((total, n) => total + diag(n.id)!.parts, 0)
    expect(reports.size).toBe(30)
    expect(solids.length).toBe(58)
    expect(parts).toBe(281)
    expect(bytes).toBeLessThan(3 * 1024 * 1024)
    expect(triangles).toBeLessThan(120000)

    const snapshot = exportSculta(doc, { time: 5.35, diagnostics: diag })
    expect(snapshot).not.toMatch(/^\s*(param|profile)\s+|materialId\s*=/m)
    const session = engine.createSession()
    try {
      const result = session.eval(snapshot, { strict: true, unit: 'mm' })
      expect(result.ok, result.text).toBe(true)
      expect(result.warnings).toEqual([])
      const shapes = Object.values(result.parts)
      expect(shapes).toHaveLength(parts)
      expect(shapes.reduce((total, p) => total + p.tris, 0)).toEqual(triangles)
    } finally {
      session.free()
    }

    const changed = applyCommands(doc, [
      { op: 'patchSource', id: 'barrel', definition: 'ridges', find: '56', replaceWith: '44' },
    ])
    const alternate = compileGeometry(engine, byId('barrel', changed).geometry!)
    expect(alternate.diagnostics.triangles).toBeLessThan(diag('barrel')!.triangles)
    expect(alternate.diagnostics.parts).toBe(diag('barrel')!.parts)
  }, 20000)

  it('keeps eight driven leaves overlapping outside the aperture through the complete loop', () => {
    const owner = byId('blade0').geometry
    if (owner?.kind !== 'source') throw Error('Missing steel blank')
    const edge = owner.source.match(/steel = extrude2d\(\[(.+)\],z0=/)![1]
    const profile = [...edge.matchAll(/\(([-\d.]+),([-\d.]+)\)/g)].map(([, x, y]) => new Vector3(+x, +y, 0))
    let error = 0,
      gap = Infinity,
      min = Infinity,
      max = 0,
      overlap = Infinity
    for (let i = 0; i <= 600; i++) {
      const frame = evaluate(doc, i / 30)
      const world = worldMatrices(doc, frame)
      const optics = world.get('optics')!.clone().invert()
      const pose = (id: string) => frame.transforms.get(id)!
      const focus = pose('focus').rotation[2]
      const blade = (n: number) => optics.clone().multiply(world.get('blade' + n)!)
      const first = blade(0)
      for (let j = 0; j < 8; j++) {
        const origin = new Vector3().setFromMatrixPosition(blade(j))
        const v = pose('hinge' + j)
        error = Math.max(
          error,
          Math.abs(3 * pose('blade' + j).rotation[2] - focus),
          Math.abs(v.rotation[2] - j * 45),
          Math.abs(Math.hypot(origin.x, origin.y) - 24),
          Math.abs(origin.z - 31 - j * 0.2),
        )
      }
      const points = profile.map((p) => p.clone().applyMatrix4(first))
      const freeRadius = Math.min(
        ...points.map(({ x, y }, idx) => {
          const next = points[(idx + 1) % points.length]
          const u = next.x - x,
            v = next.y - y
          const t = Math.max(0, Math.min(1, -(u * x + v * y) / (u * u + v * v)))
          gap = Math.min(gap, 31 - Math.hypot(x, y))
          return Math.hypot(x + u * t, y + v * t)
        }),
      )
      min = Math.min(min, freeRadius)
      max = Math.max(max, freeRadius)
      // Radial slices across the closed annulus, including the visible outer
      // edge of the glass. Adjacent stations are 45° apart.
      for (let r = 14.5; r <= 24.3; r += 0.2) overlap = Math.min(overlap, span(points, r) - 45)
    }
    expect(error).toBeLessThan(0.00001)
    expect(gap).toBeGreaterThan(2.5)
    expect(min).toBeCloseTo(7.13, 2)
    expect(max).toBeCloseTo(12.44, 2)
    expect(overlap).toBeGreaterThan(3.5)
  })

  it('returns to its portrait, preserves the sight axis, and times the two switches and collar by motion', () => {
    const world = worldMatrices(doc)
    for (const k of [12, 14])
      expect(world.get('eyecup')!.elements[k]).toBeCloseTo(world.get('optics')!.elements[k], 8)
    for (const id of ['shoe', 'shoeRight']) expect(world.get(id)!.elements[14]).toBeCloseTo(0, 8)
    expect(doc.timeline).toMatchObject({ duration: 20, fps: 30, loop: true })
    expect(doc.shots).toHaveLength(6)
    expect(doc.bookmarks).toHaveLength(7)
    expect(doc.selectionSets).toHaveLength(5)
    expect(doc.shots!.map((s) => s.start)).toEqual([0, ...doc.shots!.slice(0, -1).map((s) => s.end)])
    for (const s of doc.shots!) {
      expect(shotAt(doc, s.start)?.id).toBe(s.id)
      expect(evaluate(doc, s.start).camera).toEqual(doc.bookmarks!.find((b) => b.id === s.id)!.camera)
    }
    expect(evaluate(doc, 20)).toEqual(evaluate(doc, 0))
    const score = planSound(doc)
    expect(score.warnings).toEqual([])
    expect(score.dropped).toBe(0)
    expect(score.streams).toContainEqual(expect.objectContaining({ kind: 'friction', sourceId: 'barrel' }))
    expect(score.streams).toContainEqual(expect.objectContaining({ kind: 'friction', sourceId: 'needle' }))
    const hits = (id: string) => score.hits.filter((h) => h.strikes.some((s) => s.sourceId === id))
    expect(hits('barrel').length).toBeGreaterThan(20)
    expect(hits('selector').length).toBeGreaterThanOrEqual(5)
    expect(hits('trigger')).toHaveLength(2)
    expect(hits('trigger')[0].time).toBeCloseTo(1.11, 1)
  })
})

// Intersect the actual cutting outline with a measurement circle in the
// objective's XY plane. The first blade never crosses the atan2 branch cut.
function span(points: Vector3[], radius: number) {
  const angles: number[] = []
  for (let i = 0; i < points.length; i++) {
    const { x, y } = points[i],
      next = points[(i + 1) % points.length]
    const dx = next.x - x,
      dy = next.y - y
    const a = dx * dx + dy * dy,
      b = dx * x + dy * y,
      c = x * x + y * y - radius * radius
    const d = b * b - a * c
    if (d < 0) continue
    for (const t of [(-b - Math.sqrt(d)) / a, (-b + Math.sqrt(d)) / a])
      if (t >= 0 && t < 1) angles.push(Math.atan2(y + t * dy, x + t * dx))
  }
  return angles.length === 2 ? ((Math.max(...angles) - Math.min(...angles)) * 180) / Math.PI : 0
}
