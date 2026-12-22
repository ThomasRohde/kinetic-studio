import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { parseDocument } from '../core/document'
import { foleyHit, type Cue } from './foley'
import { planSound } from './events'
import { baseRate } from './schema'

function voice(kind: Cue, seed: number, block: number) {
  const cue = foleyHit(kind, 106, 0.65, seed)
  const data = new Float32Array(cue.length)
  for (let i = 0; i < data.length; i += block) cue.read(data.subarray(i, i + block))
  return data
}

test('heel, sole, grit, hooves and latch ring identically across arbitrary voice boundaries', () => {
  for (const kind of [
    'steelStep',
    'gravelStep',
    'scuff',
    'hoof',
    'latch',
    'call',
    'groan',
    'wing',
  ] as const) {
    const continuous = voice(kind, 503, baseRate)
    const sliced = voice(kind, 503, 379)
    expect(Buffer.from(sliced.buffer).equals(Buffer.from(continuous.buffer))).toBe(true)
    expect(sliced.every(Number.isFinite)).toBe(true)
    expect(sliced.some((v) => Math.abs(v) > 0.02)).toBe(true)
    expect(Math.abs(sliced[sliced.length - 1])).toBeLessThan(0.001)
  }
  const first = voice('steelStep', 3, 512)
  const next = voice('steelStep', 7, 512)
  expect(first[0]).toBe(0)
  expect(first.slice(0, 100).some((x) => Math.abs(x) > 0.01)).toBe(true)
  expect(first.subarray(2000, 5200).some((x) => Math.abs(x) > 0.05)).toBe(true)
  expect(Math.abs(first[70] - next[70])).toBeGreaterThan(0.001)
})

test('the field crew keep their distinct rolls, landings and tool strokes on the action clock', () => {
  const doc = parseDocument(readFileSync('public/examples/field.kinetic.json', 'utf8'))
  const plan = () => planSound(doc, {}, { production: true })
  const score = plan()
  expect(score.dropped).toBe(0)
  expect(score.hits).toEqual(plan().hits)
  const feet = score.hits.filter((h) => h.kind === 'steelStep')
  expect(feet.length).toBeGreaterThan(8)
  for (const hit of feet) {
    expect(hit.marker).toMatch(/Foot · steel/)
    expect(hit.point.every(Number.isFinite)).toBe(true)
    if (hit.time > 0.12)
      expect(
        score.hits.some(
          (h) =>
            h.kind === 'scuff' &&
            h.strikes[0].sourceId === hit.strikes[0].sourceId &&
            h.marker?.split(' ')[0] === hit.marker?.split(' ')[0] &&
            hit.time - h.time >= 0.054 &&
            hit.time - h.time <= 0.112,
        ),
      ).toBe(true)
  }
  expect(new Set(feet.map((h) => h.strikes[0].strength)).size).toBe(feet.length)
  expect(score.hits.filter((h) => h.kind === 'hook').map((h) => h.time)).toEqual([13, 31])
  expect(score.hits.filter((h) => h.kind === 'latch').map((h) => h.time)).toEqual([34, 36.3])
  expect(score.hits.filter((h) => h.marker?.startsWith('Return stroke')).length).toBe(14)
})
