import { test, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { aria, barId, marbleId, pins, pitches } from '../../src/examples/aria'
import { applyCommands, createDocument, type SceneDocument } from '../../src/core'
import { prepareSimulation } from '../../src/physics/request'
import { simulate } from '../../src/physics/engine'
import { planSound } from '../../src/sound/events'
import { generate, mixdown } from '../../src/sound/mix'
import { encodeWav } from '../../src/render/audio'
import { acousticFrameCount } from '../../src/physics/acoustic'

const listen = process.env.KINETIC_LISTEN
const engine = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
async function take(doc: SceneDocument) {
  const { bake, warnings } = await simulate(prepareSimulation(doc, {}))
  const scene = applyCommands(doc, [{ op: 'bake', bake }])
  if (listen)
    console.log('bake', warnings, bake.tracks.length, acousticFrameCount(bake), JSON.stringify(scene).length)
  return scene
}
test('Aria · gravity releases one marble onto each intended tongue', async () => {
  const source = aria().reduce((d, b) => applyCommands(d, b.commands), createDocument())
  const scene = await take(source)
  const score = planSound(scene)
  const actual = score.hits.filter((h) => h.kind === 'impact' && h.contact?.b.startsWith('bar-'))
  const music = pins.filter(
    (p) =>
      !actual.some(
        (h) =>
          h.contact?.a === marbleId(p.pitch) &&
          h.contact?.b === barId(p.pitch) &&
          Math.abs(h.time - p.time) < 0.02,
      ),
  )
  if (listen) {
    console.log(
      'actual',
      actual.length,
      actual
        .slice(0, 20)
        .map((h) =>
          [
            h.time.toFixed(5),
            h.contact!.a,
            Math.round(h.contact!.approach),
            h.strikes[0].strength.toFixed(3),
          ].join(' '),
        )
        .join('\n'),
      'missing',
      music.slice(0, 18),
    )
    const mix = scene.sound!.mix!
    const out = mixdown(score, generate(score, engine, mix), mix)
    console.log('peak', out.peak, 'in', out.inputPeak, 'rms', out.rms, 'voices', out.maxVoices)
    writeFileSync(
      listen + '/aria.wav',
      new Uint8Array(await encodeWav(out.left, out.right, out.rate).arrayBuffer()),
    )
  }
  expect(music).toHaveLength(0)
  expect(actual).toHaveLength(pins.length)
  expect(score.warnings).toEqual([])
  expect(scene.physics?.bake?.acoustic?.overflow).toBe(0)
  // Removing a bar and taking its lifter out of service are different
  // mechanical edits. Neither may leave a scheduled note behind.
  const id = barId('D5'),
    before = actual.filter((h) => h.contact?.b === id)
  expect(before.length).toBeGreaterThan(5)
  const retuned = applyCommands(scene, [{ op: 'sound', ids: [id], patch: { note: 'C5' } }])
  expect(retuned.physics?.bake).toBe(scene.physics?.bake)
  const shifted = planSound(retuned)
  const revoiced = shifted.hits.filter((h) => h.contact?.b === id)
  expect(revoiced.map((h) => h.time)).toEqual(before.map((h) => h.time))
  expect(revoiced.every((h) => Math.abs(h.strikes[0].hz - 523.251) < 0.01)).toBe(true)
  const isolate = (doc: SceneDocument) => {
    const solo = planSound(applyCommands(doc, [{ op: 'sound', ids: [id], patch: { solo: true } }]))
    const mix = doc.sound!.mix!
    return mixdown(solo, generate(solo, engine, mix), mix)
  }
  const original = isolate(scene),
    changed = isolate(retuned)
  expect(original.peak).toBeGreaterThan(0.1)
  expect(changed.peak).toBeGreaterThan(0.1)
  expect(Buffer.from(original.left.buffer).equals(Buffer.from(changed.left.buffer))).toBe(false)
  const edits = [
    applyCommands(scene, [{ op: 'remove', id }]),
    applyCommands(scene, [{ op: 'removeMotion', id: 'lift-12' }]),
  ]
  for (const [i, d] of edits.entries()) {
    expect(d.physics?.bake).toBeUndefined()
    const next = await take(d)
    const surviving = planSound(next).hits.filter((h) => h.contact?.b.startsWith('bar-'))
    expect(surviving.filter((h) => h.contact?.b === id)).toHaveLength(0)
    expect(surviving).toHaveLength(actual.length - before.length)
    if (i === 1) {
      expect(pitches[11]).toBe('D5')
      expect(next.nodes.some((n) => n.id === id)).toBe(true)
      expect(isolate(next).peak).toBe(0)
    }
  }
}, 30000)
