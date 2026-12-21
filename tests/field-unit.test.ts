import { readFileSync, writeFileSync } from 'node:fs'
import { it, expect, vi } from 'vitest'
import { Mesh, Vector3 } from 'three'
import { makeAssembly } from './interchange-fixture'
import { parseDocument, serializeDocument, evaluate, worldMatrices } from '../src/core'
const d = parseDocument(
  JSON.parse(readFileSync(process.env.FIELD || 'public/examples/field-unit.kinetic', 'utf-8')),
)
it('reconstructs the portable field unit without a hidden builder', () => {
  expect(serializeDocument(parseDocument(JSON.parse(serializeDocument(d))))).toEqual(serializeDocument(d))
  expect(d.materials).toHaveLength(22)
  expect(d.materials?.filter((m) => m.procedural)).toHaveLength(12)
  expect(d.constraints?.map((c) => c.kind).sort()).toEqual([
    'aim',
    'aim',
    'cable',
    'ik2bone',
    'ik2bone',
    'ik2bone',
    'ik2bone',
  ])
  expect(d.sound?.sources).toHaveLength(10)
  const friction = new Set(
    d.sound?.sources.flatMap(
      (s) => s.bindings?.filter((b) => b.kind === 'friction').map((b) => b.material) ?? [],
    ),
  )
  expect(friction).toEqual(new Set(['belt', 'cable', 'fabric', 'nylon', 'rubber', 'slidingMetal']))
  expect(d.shots).toHaveLength(7)
  expect(d.bookmarks).toHaveLength(5)
  expect(d.selectionSets?.find((s) => s.id === 'pads')?.ids).toEqual([
    'press',
    'tool',
    'dist0',
    'dist1',
    'dist2',
  ])
  expect(d.shots?.map((s) => s.start)).toEqual([0, ...d.shots!.slice(0, -1).map((s) => s.end)])
  expect(evaluate(d, 16).camera).toEqual(evaluate(d, 0).camera)
  expect(d.nodes.find((n) => n.id === 'ear_L:earplate')?.mirror).toBe('x')
})
it('measures all three grip flats against the actual triangulated probe surfaces', async () => {
  const model = await makeAssembly(d)
  try {
    const extreme = (id: string, name: string, n: Vector3, high = false) => {
      let out = high ? -Infinity : Infinity
      model.parts.get(id)!.solid!.traverseVisible((mesh) => {
        if (!(mesh instanceof Mesh) || mesh.userData.kineticRegion !== name) return
        const pos = mesh.geometry.attributes.position
        for (let i = 0; i < pos.count; i++) {
          const v = new Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).dot(n)
          out = high ? Math.max(out, v) : Math.min(out, v)
        }
      })
      expect(Number.isFinite(out), id + ' / ' + name).toBe(true)
      return out
    }
    const rows = [7.87, 8.68, 9.95].map((time) => {
      model.pose(evaluate(d, time).transforms)
      const gaps = [0, 1, 2].map((i) => {
        const n = new Vector3(1, 0, 0).transformDirection(model.parts.get('dist' + i)!.origin.matrixWorld)
        return extreme('dist' + i, 'soft', n) - extreme('press', 'jaw', n, true)
      })
      return { time, gaps }
    })
    if (process.env.FIELD_REPORT)
      writeFileSync(process.env.FIELD_REPORT + '.contact.json', JSON.stringify(rows))
    for (const { gaps } of rows)
      for (const gap of gaps) {
        expect(gap).toBeGreaterThan(0)
        expect(gap).toBeLessThan(0.05)
      }
  } finally {
    model.dispose()
    vi.unstubAllGlobals()
  }
}, 30000)

it('keeps the heated umbilical above its minimum bend and reaches every mechanical endpoint through a full cycle', () => {
  const issues: string[] = []
  let smallest = Infinity,
    at = -1,
    shortest = Infinity,
    longest = 0,
    residual = 0
  const frames = d.timeline.fps * d.timeline.duration
  for (let f = 0; f <= frames; f++) {
    const t = f / d.timeline.fps
    const solved = evaluate(d, t)
    const hose = solved.mechanics?.find((m) => m.id === 'jumper')!
    if (hose.minBend! < smallest) {
      smallest = hose.minBend!
      at = t
    }
    shortest = Math.min(shortest, hose.length!)
    longest = Math.max(longest, hose.length!)
    for (const reading of solved.mechanics ?? []) {
      residual = Math.max(residual, reading.residual ?? 0)
      if (reading.status !== 'ok') issues.push(t + ' ' + reading.id + ' ' + reading.messages.join(', '))
    }
  }
  if (process.env.FIELD_REPORT)
    writeFileSync(
      process.env.FIELD_REPORT,
      JSON.stringify(
        {
          frames: frames + 1,
          smallest,
          at,
          shortest,
          longest,
          residual,
          issues: issues.length,
          first: issues.slice(0, 6),
        },
        null,
        2,
      ),
    )
  expect(issues.slice(0, 5)).toEqual([])
  expect(residual).toBeLessThan(1e-6)
  expect(smallest).toBeGreaterThanOrEqual(5.5)
  expect(longest - shortest).toBeGreaterThan(1)
  const first = worldMatrices(d, evaluate(d, 0))
  const last = worldMatrices(d, evaluate(d, d.timeline.duration))
  for (const [id, m] of first) {
    const end = last.get(id)!
    expect(
      Math.max(...m.elements.map((n, i) => Math.abs(end.elements[i] - n))),
      id + ' loop boundary',
    ).toBeLessThan(1e-7)
  }
})
