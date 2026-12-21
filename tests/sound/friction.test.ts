import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { applyCommands, createDocument, parseDocument, serializeDocument, SceneStore } from '../../src/core'
import type { Binding, FrictionMaterial } from '../../src/sound/schema'
import { frictionMaterials } from '../../src/sound/schema'
import { planSound } from '../../src/sound/events'
import { generate, mixdown } from '../../src/sound/mix'
import { reviewBindings } from '../../src/sound/metering'
import { tools } from '../../src/agent/tools'

const module = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
function pull(patch: Partial<Binding> = {}, roughness = 0.56) {
  return applyCommands(createDocument(), [
    { op: 'timeline', patch: { duration: 1.75 } },
    { op: 'create', node: { id: 'shoe', name: 'Moving shoe' } },
    { op: 'create', node: { id: 'belt', name: 'Counterface' } },
    { op: 'create', node: { id: 'driver', name: 'Stroke' } },
    {
      op: 'motion',
      motion: {
        id: 'motion',
        targetId: 'driver',
        axis: 'x',
        property: 'position',
        kind: 'keys',
        keys: [
          { time: 0, value: 0 },
          { time: 0.2, value: 0 },
          { time: 0.7, value: 120 },
          { time: 1.2, value: 0 },
          { time: 1.75, value: 0 },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['shoe'],
      patch: {
        roughness,
        bindings: [
          {
            kind: 'friction',
            material: 'fabric',
            driveId: 'driver',
            axis: 'x',
            otherId: 'belt',
            reference: 240,
            ...patch,
          },
        ],
      },
    },
  ])
}
function render(material: FrictionMaterial, patch: Partial<Binding> = {}, seed = 789, roughness = 0.56) {
  const score = planSound(pull({ ...patch, material }, roughness), {}, { production: true })
  const mix = { gain: 0, room: 0, spatial: 0, seed }
  return mixdown(score, generate(score, module, mix), mix, undefined, undefined, { strict: true })
}
const peak = (pcm: Float32Array, a: number, b: number) =>
  pcm.subarray(Math.round(a * 48000), Math.round(b * 48000)).reduce((top, v) => Math.max(top, Math.abs(v)), 0)
const same = (a: Float32Array, b: Float32Array) => a.every((x, i) => x === b[i])

test('all eight opt-in contacts start and stop with the stroke, with different spectra', () => {
  const slopes = new Map<FrictionMaterial, number>()
  for (const material of frictionMaterials) {
    const audio = render(material)
    expect(audio.maxVoices).toBe(1)
    expect(audio.peak).toBeLessThan(0.86)
    expect(peak(audio.left, 0, 0.19)).toBe(0)
    expect(peak(audio.left, 0.3, 0.57)).toBeGreaterThan(0.005)
    expect(peak(audio.left, 0.8, 1.1)).toBeGreaterThan(0.005)
    expect(peak(audio.left, 1.62, 1.74)).toBeLessThan(0.000001)
    let change = 0,
      power = 0
    for (let i = 1; i < audio.left.length; i++) {
      change += (audio.left[i] - audio.left[i - 1]) ** 2
      power += audio.left[i] ** 2
    }
    slopes.set(material, change / power)
  }
  expect(slopes.get('nylon')!).toBeGreaterThan(slopes.get('fabric')! * 2)
  expect(slopes.get('slidingMetal')!).toBeGreaterThan(slopes.get('leather')! * 2)
  expect(new Set([...slopes.values()].map((s) => s.toFixed(5))).size).toBe(8)
})
test('warm state, deterministic seeds, pressure, direction and roughness affect only the intended binding', () => {
  const base = render('cable')
  expect(same(base.left, render('cable').left)).toBe(true)
  expect(same(base.left, render('cable', {}, 790).left)).toBe(false)
  expect(same(base.left, render('cable', {}, 789, 0.92).left)).toBe(false)
  expect(render('cable', { pressure: 0 }).peak).toBe(0)
  expect(render('cable', { pressure: 2 }).rms).toBeGreaterThan(base.rms)
  const up = render('cable', { direction: 'up' })
  expect(peak(up.left, 0.4, 0.6)).toBeGreaterThan(0.001)
  expect(peak(up.left, 1.05, 1.15)).toBeLessThan(0.000001)
  const down = render('cable', { direction: 'down' })
  expect(peak(down.left, 0.4, 0.6)).toBe(0)
  expect(peak(down.left, 0.77, 1.1)).toBeGreaterThan(0.001)
})
test('reads relative local speed and handles a stationary driver with a moving partner', () => {
  const doc = pull()
  const matching = applyCommands(doc, [
    { op: 'motion', motion: { ...doc.motions[0], id: 'same', targetId: 'belt' } },
  ])
  const sameScore = planSound(matching)
  expect(sameScore.streams[0].points.every((p) => p.speed === 0)).toBe(true)
  expect(mixdown(sameScore, generate(sameScore, module, {})).peak).toBe(0)
  const drivenByPartner = pull({ driveId: 'belt', otherId: 'driver' })
  const measured = planSound(drivenByPartner).streams[0].points
  expect(measured[48]).toMatchObject({ direction: -1 })
  expect(measured[48].speed).toBeCloseTo(1)
  expect(measured[96]).toMatchObject({ direction: 1 })
  expect(reviewBindings(drivenByPartner, drivenByPartner.sound!.sources[0])).toEqual([])
})
test('motion projection keeps constrained driver dependencies and avoids a 360° velocity spike', () => {
  const base = pull({ axis: 'z', property: 'rotation', reference: 30 })
  const doc = applyCommands(base, [
    { op: 'create', node: { id: 'goal', name: 'Bearing', position: [-500, 32, 0] } },
    {
      op: 'motion',
      motion: {
        id: 'follow',
        targetId: 'goal',
        kind: 'keys',
        axis: 'y',
        property: 'position',
        keys: [
          { time: 0, value: 32 },
          { time: 1.75, value: -32 },
        ],
      },
    },
    {
      op: 'constraint',
      constraint: { id: 'aim', kind: 'aim', targetId: 'driver', aimAt: { nodeId: 'goal' } },
    },
  ])
  const velocity = planSound(doc).streams[0].points.map((s) => s.speed)
  expect(Math.max(...velocity)).toBeLessThan(1)
  expect(Math.min(...velocity)).toBeGreaterThan(0.04)
})
test('persists friction in version four and rejects invalid pressure and pair references', () => {
  const doc = pull({ material: 'nylon', pressure: 1.2 })
  expect(doc.version).toBe(4)
  expect(parseDocument(JSON.parse(serializeDocument(doc))).sound).toEqual(doc.sound)
  expect(() => parseDocument({ ...doc, version: 3 })).toThrow()
  expect(() => pull({ pressure: 5 })).toThrow()
  expect(() => pull({ material: undefined })).toThrow()
  expect(() => pull({ otherId: 'driver' })).toThrow()
  expect(() => pull({ kind: 'motor' })).toThrow()
})
test('WebMCP lists contact materials and estimates both PCM depths without activating a speaker', async () => {
  const store = new SceneStore(pull({ material: 'belt' }))
  const catalog = tools({ store })
  const inspect = (args: object) => catalog.find((t) => t.name === 'sound_inspect')!.execute(args)
  expect(await inspect({ detail: 'presets' })).toMatchObject({ ok: true, frictionMaterials })
  expect(await inspect({ detail: 'workload', time: 0.25, duration: 1 })).toMatchObject({
    ok: true,
    voices: 1,
    voiceSeconds: 1.25,
    frames: 48000,
    blockers: [],
    wavBytes: { 44100: { 16: 176444, 24: 264644 }, 48000: { 16: 192044, 24: 288044 } },
  })
})
