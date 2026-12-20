import { loadSculta } from 'sculta-3d'
import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import {
  applyCommands,
  createDocument,
  effectiveGeometry,
  evaluate,
  parseDocument,
  serializeDocument,
  worldMatrices,
} from '../core'
import { compileGeometry } from '../geometry/compile'
import { geometryKey } from '../geometry/source'
import { orrery } from './orrery'

const doc = orrery().reduce((state, batch) => applyCommands(state, batch.commands), createDocument())

it('reconstructs every Meridian recipe through public batches and strict Sculta WASM', async () => {
  const engine = await loadSculta()
  const recipes = new Set<string>()
  let triangles = 0
  for (const node of doc.nodes) {
    const geometry = effectiveGeometry(doc, node)
    if (!geometry) continue
    const key = geometryKey(geometry)
    if (recipes.has(key)) continue
    recipes.add(key)
    try {
      const { diagnostics: d } = compileGeometry(engine, geometry)
      expect(d.watertight).toBe(true)
      triangles += d.triangles
      expect(d.warnings).toEqual([])
    } catch (error) {
      throw Error('Failed to model ' + node.id + ': ' + String(error))
    }
  }
  expect(recipes.size).toBeGreaterThan(35)
  expect(triangles).toBeLessThan(150000)
  expect(parseDocument(serializeDocument(doc))).toEqual(doc)
}, 20000)

it('keeps the moon with Earth, closes the drive loop, and separates the celestial frame', () => {
  const matrices = (time: number, explode?: number) => worldMatrices(doc, evaluate(doc, time, explode))
  const first = matrices(0),
    last = matrices(doc.timeline.duration)
  for (const [id, matrix] of first) {
    matrix.elements.forEach((v, i) => expect(last.get(id)!.elements[i]).toBeCloseTo(v, 7))
  }
  const point = (id: string, map: ReturnType<typeof matrices>) =>
    new Vector3().setFromMatrixPosition(map.get(id)!)
  for (let i = 0; i < 96; i++) {
    const m = matrices(i / 4)
    const earth = point('earth-globe', m),
      moon = point('moon', m)
    expect(Math.hypot(earth.x, earth.y)).toBeCloseTo(60)
    expect(Math.hypot(earth.x - moon.x, earth.y - moon.y)).toBeCloseTo(14.06)
    const saturn = point('saturn-globe', m)
    expect(Math.hypot(saturn.x, saturn.y)).toBeCloseTo(115)
  }
  const exploded = matrices(0, 1)
  expect(point('meridian', exploded).z - point('meridian', first).z).toBeCloseTo(20)
  expect(point('moon', exploded).z - point('moon', first).z).toBeCloseTo(23)
})
