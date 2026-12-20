import { expect, test } from 'vitest'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { applyCommands, createDocument, type SceneDocument, type Command } from '../../src/core'
import { gateFixture } from '../../src/physics/gate.fixture'
import { simulate } from '../../src/physics/engine'
import { prepareSimulation } from '../../src/physics/request'
import { planSound } from '../../src/sound/events'
import { generate, mixdown, section, type AudioResult } from '../../src/sound/mix'
import { encodeWav } from '../../src/render/audio'
import type { Preset } from '../../src/sound/schema'

const soundEngine = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
const listen = process.env.KINETIC_LISTEN
async function wav(name: string, result: AudioResult) {
  if (!listen) return
  mkdirSync(listen, { recursive: true })
  writeFileSync(
    listen + '/' + name + '.wav',
    new Uint8Array(await encodeWav(result.left, result.right, result.rate).arrayBuffer()),
  )
  console.log(
    name,
    'output',
    result.peak,
    result.rms,
    'pre',
    result.inputPeak,
    'hot',
    result.over,
    'polyphony',
    result.maxVoices,
  )
}
function render(doc: SceneDocument) {
  const mix = doc.sound?.mix,
    score = planSound(doc)
  const stems = generate(score, soundEngine, mix ?? {})
  return { score, stems, pcm: mixdown(score, stems, mix) }
}
async function bake(commands: Command[]) {
  const start = applyCommands(createDocument(), commands)
  const { bake } = await simulate(prepareSimulation(start, {}))
  return applyCommands(start, [{ op: 'bake', bake }])
}
test('A · five materials on the same target, Rapier strike and camera', async () => {
  const base = await bake(gateFixture())
  const presets: Preset[] = ['brass', 'steel', 'hardwood', 'glass', 'rubber']
  const left = new Float32Array(48000 * 2 * presets.length),
    right = left.slice()
  let example: AudioResult | undefined
  const sounds = new Set<number>()
  for (const [i, preset] of presets.entries()) {
    const d = applyCommands(base, [{ op: 'sound', ids: ['stop'], patch: { preset, roll: 0, slip: 0 } }])
    expect(d.physics?.bake).toBe(base.physics?.bake)
    expect(d.nodes).toBe(base.nodes)
    const { score, pcm } = render(d)
    expect(score.hits.length).toBe(1)
    expect(score.hits[0].time).toBeCloseTo(1.9, 2)
    expect(pcm.peak).toBeGreaterThan(0.09)
    expect(pcm.peak).toBeLessThan(0.87)
    example = pcm
    sounds.add(Math.round(pcm.rms * 1e5))
    left.set(pcm.left.subarray(48000 * 1.78), i * 96000)
    right.set(pcm.right.subarray(48000 * 1.78), i * 96000)
    if (listen) console.log(preset, score.hits[0].strikes[0].hz, pcm.peak, pcm.rms)
  }
  expect(sounds.size).toBe(5)
  await wav('materials', { ...example!, left, right })
})
test('Gate mix follows actual contacts, stereo and motor acceleration', async () => {
  const doc = await bake([
    ...gateFixture(),
    { op: 'sound', ids: ['stop'], patch: { preset: 'brass', note: 'D5', decay: 1.55, roll: 0, slip: 0 } },
    { op: 'sound', ids: ['gate'], patch: { preset: 'hardwood', impact: 1, slip: 0.63 } },
    { op: 'sound', ids: ['ramp'], patch: { preset: 'steel', impact: 0.38, roll: 1, slip: 0.93 } },
    { op: 'mix', patch: { room: 0.35, gain: 0 } },
  ])
  const { score, pcm } = render(doc)
  const event = score.hits.find((h) => h.contact?.b === 'stop')
  expect(event?.strikes[0].hz).toBeCloseTo(587.33, 1)
  if (listen)
    console.log(
      'gate',
      score.hits.map((h) => [h.time, h.strikes[0].sourceId, h.strikes[0].strength]),
      score.streams.length,
    )
  expect(score.streams.length).toBeGreaterThan(0)
  expect(pcm.left).not.toEqual(pcm.right)
  const tail = section(pcm, 48000, 1.98, 0.2)
  expect(tail.rms).toBeGreaterThan(0.003)
  await wav('gate', pcm)
  const rotor = applyCommands(createDocument(), [
    { op: 'timeline', patch: { duration: 6.8 } },
    {
      op: 'create',
      node: { id: 'wheel', name: 'Rotor', geometry: { kind: 'gear', teeth: 12, module: 3, height: 6 } },
    },
    {
      op: 'motion',
      motion: {
        id: 'rise',
        targetId: 'wheel',
        kind: 'keys',
        axis: 'z',
        property: 'rotation',
        keys: [
          { time: 0, value: 0, interpolation: 'smooth' },
          { time: 6.5, value: 1760 },
        ],
      },
    },
    {
      op: 'sound',
      ids: ['wheel'],
      patch: {
        preset: 'brass',
        bindings: [
          { kind: 'motor', reference: 350 },
          { kind: 'gear', teeth: 12, gain: -3 },
          { kind: 'tick', interval: 180, gain: -8 },
        ],
      },
    },
  ])
  const run = render(rotor)
  expect(run.score.hits.filter((h) => h.kind === 'gear')).toHaveLength(58)
  expect(run.score.streams[0].points.some((p) => p.speed > 1)).toBe(true)
  await wav('motor', run.pcm)
})
