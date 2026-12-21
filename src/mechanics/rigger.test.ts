import { loadSculta } from 'sculta-3d'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import {
  applyCommands,
  createDocument,
  evaluate,
  parseDocument,
  serializeDocument,
  worldMatrices,
} from '../core'
import { rigger } from '../examples/rigger'
import { compileGeometry } from '../geometry/compile'
import { geometryKey } from '../geometry/source'
import { socketMatrix } from './solve'

const fixture = () =>
  rigger().reduce((d, batch) => applyCommands(d, batch.commands), createDocument('Rigger', 'rigger'))

describe('RIGGER 07', () => {
  it('runs the whole cell after a document roundtrip and drives both grip faces in registration with the valve', () => {
    const doc = fixture()
    const saved = serializeDocument(doc)
    const copy = parseDocument(saved)
    expect(copy).toEqual(doc)
    expect(doc.assemblies?.length).toBeGreaterThanOrEqual(3)
    expect(doc.occurrences?.length).toBeGreaterThanOrEqual(18)
    expect(doc.sound?.sources.length).toBeGreaterThanOrEqual(5)
    expect(doc.shots).toHaveLength(6)
    for (const shot of doc.shots!) {
      expect(evaluate(copy, shot.start).camera).toEqual(doc.bookmarks?.find((b) => b.id === shot.id)?.camera)
    }
    expect(evaluate(copy, 14).camera).toEqual(evaluate(copy, 0).camera)
    expect(doc.selectionSets?.find((s) => s.id === 'routing')?.ids).toContain('drum')
    let residual = 0,
      contactError = 0
    const lift: number[] = [],
      crowd: number[] = [],
      angles: number[] = [],
      takeup: number[] = []
    for (let i = 0; i <= 420; i++) {
      const time = i / 30,
        frame = evaluate(copy, time)
      const readings = new Map(frame.mechanics!.map((m) => [m.id, m]))
      const invalid = frame.mechanics!.filter((m) => m.status !== 'ok')
      if (invalid.length) throw Error(time + ' s ' + JSON.stringify(invalid))
      residual = Math.max(residual, readings.get('arm')!.residual!)
      lift.push(readings.get('lift.travel')!.length!)
      crowd.push(readings.get('crowd.travel')!.length!)
      angles.push(frame.transforms.get('drum')!.rotation[1])
      takeup.push(readings.get('reeving')!.wound!)
      if (time >= 5.4 && time <= 8.6) {
        const world = worldMatrices(copy, frame)
        for (const [id, x] of [
          ['contact', -14],
          ['rightJaw:contact', 14],
        ] as const) {
          const pin = copy.attachments!.find((a) => a.id === id)!
          const point = new Vector3().setFromMatrixPosition(socketMatrix(pin, world.get(pin.targetId)!))
          const face = new Vector3(x, 0, 55).applyMatrix4(world.get('valve')!)
          contactError = Math.max(contactError, point.distanceTo(face))
        }
      }
    }
    const range = (a: number[]) => [Math.min(...a), Math.max(...a)]
    if (process.env.KINETIC_LIFT_REPORT)
      console.log(
        JSON.stringify({
          bytes: saved.length,
          nodes: doc.nodes.length,
          constraints: doc.constraints?.length,
          attachments: doc.attachments?.length,
          occurrences: doc.occurrences?.length,
          residual,
          contactError,
          lift: range(lift),
          crowd: range(crowd),
          angles: range(angles),
          takeup: range(takeup),
        }),
      )
    expect(residual).toBeLessThan(1e-8)
    expect(contactError).toBeLessThan(1e-8)
    expect(Math.max(...angles) - Math.min(...angles)).toBeCloseTo((50 * 180) / (Math.PI * 7.5), 7)
    expect(Math.max(...takeup) - Math.min(...takeup)).toBeCloseTo(50, 8)
    for (const t of [14, 7.372, 5.6, 1.3, 0, 8.666, 3.54]) expect(evaluate(copy, t)).toEqual(evaluate(doc, t))
  })
  it('compiles every unique solid and generated link under strict Sculta topology checks', async () => {
    const d = fixture()
    const engine = await loadSculta()
    const unique = new Map<string, number>(),
      errors: string[] = []
    const nodes = new Map(d.nodes.map((n) => [n.id, n]))
    let triangles = 0,
      solids = 0
    for (const n of d.nodes) {
      const shape = n.sourceId ? nodes.get(n.sourceId)?.geometry : n.geometry
      if (!shape) continue
      const key = geometryKey(shape)
      if (!unique.has(key)) {
        try {
          const { diagnostics } = compileGeometry(engine, shape)
          if (diagnostics.warnings.length) errors.push(n.id + ': ' + diagnostics.warnings.join('; '))
          unique.set(key, diagnostics.triangles)
        } catch (e) {
          errors.push(n.id + ': ' + e)
          unique.set(key, 0)
        }
      }
      solids++
      triangles += unique.get(key)!
    }
    if (process.env.KINETIC_LIFT_REPORT) console.log({ unique: unique.size, solids, triangles, errors })
    expect(errors).toEqual([])
    expect(solids).toBeGreaterThan(300)
  }, 30000)
})
