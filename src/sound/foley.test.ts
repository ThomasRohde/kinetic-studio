import { retargetSchema } from '../living/people/schema'
import { stereo, generate, mixdown } from './mix'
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

test('small contacts recede in wides and keep alignment in a cropped moving-camera mix', () => {
  const doc = parseDocument(readFileSync('public/examples/herd.kinetic.json', 'utf8'))
  const score = planSound(doc, {}, { production: true })
  const voices = {
    ...score,
    streams: [],
    hits: score.hits.filter((h) => h.kind === 'hoof' || h.kind === 'grassStep'),
  }
  expect(voices.hits.length).toBeGreaterThan(200)
  // These voices are procedural and never invoke the mechanical strike module.
  const stems = generate(voices, {} as WebAssembly.Module, {})
  expect(stems.parts.every((p) => p.closeRange === 14000)).toBe(true)
  const point = voices.hits[0].point
  const near = {
    ...doc.camera,
    position: [point[0], point[1] - 3500, point[2]] as [number, number, number],
    target: point,
  }
  const far = {
    ...doc.camera,
    position: [point[0], point[1] - 70000, point[2]] as [number, number, number],
    target: point,
  }
  expect(stereo(near, point, 1, 14000)).toEqual(stereo(near, point, 1))
  expect(stereo(far, point, 1, 14000)[0]).toBeLessThan(stereo(far, point, 1)[0] * 0.1)
  expect(stereo(far, point, 0, 14000)).toEqual(stereo(far, point, 0))
  const ref = mixdown(voices, stems, { spatial: 1, room: 0.17 })
  const cropped = mixdown(
    voices,
    stems,
    { spatial: 1, room: 0.17 },
    undefined,
    { start: 16, duration: 1, rate: 48000 },
    { blockSize: 4703 },
  )
  for (const ch of ['left', 'right'] as const) {
    expect(
      Buffer.from(cropped[ch].buffer).equals(Buffer.from(ref[ch].slice(16 * 48000, 17 * 48000).buffer)),
    ).toBe(true)
  }
})

test('calibrated model footsteps use the motion heading and a zero blend silences them', () => {
  const doc = structuredClone(parseDocument(readFileSync('public/examples/operator.kinetic.json', 'utf8')))
  // Only the action clock is read by the mixer. This synthetic score does not
  // open a model, allocate any bones or inspect vertex data.
  const node = doc.nodes.find((n) => n.id === 'lin')!
  const plan = (heading: number, weight = 1) => {
    node.living = {
      kind: 'model',
      mechanismId: 'wheel',
      options: {
        assetId: 'test',
        retarget: retargetSchema.parse({ action: 'operator', sockets: {}, heading, weight }),
      },
    }
    return planSound(doc, {}, { production: true }).hits.filter((h) => h.strikes[0].sourceId === 'lin')
  }
  const a = plan(0),
    b = plan(90)
  expect(a.length).toBeGreaterThan(10)
  expect(b.map((h) => h.time)).toEqual(a.map((h) => h.time))
  const foot = a.findIndex((h) => h.kind === 'steelStep')
  expect(foot).toBeGreaterThan(0)
  expect(b[foot].point[0]).toBeCloseTo(-a[foot].point[1], 5)
  expect(b[foot].point[1]).toBeCloseTo(a[foot].point[0], 5)
  const grip = a.findIndex((h) => h.kind === 'grasp')
  expect(grip).toBeGreaterThan(0)
  // The target stays on the equipment even when the actor turns.
  for (let i = 0; i < 3; i++) expect(b[grip].point[i]).toBeCloseTo(a[grip].point[i], 5)
  expect(plan(0, 0)).toEqual([])
})
