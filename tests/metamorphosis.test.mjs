import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import {
  applyCommands,
  createDocument,
  parseDocument,
  evaluate,
  serializeDocument,
  worldMatrices,
} from '../src/core'
import { wheel } from '../src/examples/wheel'
import { planSound } from '../src/sound/events'
import { kestrel } from '../scripts/metamorphosis/assembly.mjs'
import { camera } from '../scripts/metamorphosis/camera.mjs'
import { score } from '../scripts/metamorphosis/score.mjs'

const file = readFileSync(new URL('../public/examples/metamorphosis.kinetic', import.meta.url), 'utf8')
const doc = parseDocument(file)
const wire = (data) => JSON.parse(JSON.stringify(data))

test('The portable Metamorphosis example matches the public recipe and round-trips with no external assets', () => {
  const rig = kestrel(wheel)
  const batches = [...rig.map((batch) => batch.commands), score(), camera()]
  const scene = batches.reduce((d, commands) => applyCommands(d, wire(commands)), createDocument())
  expect(doc.version).toBe(3)
  expect(doc.revision).toBe(batches.length)
  expect(doc.assets ?? []).toEqual([])
  expect(doc.nodes.filter((n) => n.geometry)).toHaveLength(187)
  expect(doc.nodes.some((n) => n.mirror)).toBe(true)
  expect(doc.nodes.filter((n) => n.geometry || n.sourceId)).toHaveLength(352)
  for (const key of ['nodes', 'motions', 'timeline', 'camera', 'lighting', 'materials', 'sound']) {
    expect(wire(scene[key])).toEqual(wire(doc[key]))
  }
  expect(parseDocument(serializeDocument(doc))).toEqual(doc)
})
test('Every joint and actuator retraces its path, both camera edits loop, and the motor curves survive the cut', () => {
  const film = applyCommands(doc, camera(true))
  for (const t of [0, 0.517, 1.71, 2.1, 3.98, 5.47, 6.11, 6.7, 7.56, 8.48, 9.86, 10.717]) {
    const a = worldMatrices(doc, evaluate(doc, t)),
      b = worldMatrices(doc, evaluate(doc, 22 - t))
    let error = 0
    for (const [id, matrix] of a) {
      const other = b.get(id).elements
      for (const [i, x] of matrix.elements.entries()) error = Math.max(error, Math.abs(x - other[i]))
    }
    expect(error).toBeLessThan(1e-8)
  }
  for (const d of [doc, film]) expect(evaluate(d, 22).camera).toEqual(evaluate(d, 0).camera)
  const motors = (d) => {
    Object.freeze(d.nodes)
    Object.freeze(d.motions)
    const s = planSound(d)
    expect(s.dropped).toBe(0)
    expect(s.hits).toHaveLength(0)
    expect(s.streams).toHaveLength(20)
    for (const stream of s.streams) {
      expect(stream.kind).toBe('motor')
      expect(stream.points.some((p) => p.speed > 0.05)).toBe(true)
      expect(stream.points.every((p) => (p.time > 0.6 && p.time < 21.4) || !p.speed)).toBe(true)
    }
    return s.streams.map(({ sourceId, points }) => [sourceId, points.map(({ time, speed }) => [time, speed])])
  }
  expect(motors(film)).toEqual(motors(doc))
}, 30000)
