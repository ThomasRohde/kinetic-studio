import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, type Command, type SceneDocument } from '../../src/core'
import { describeHit, reviewCharacter, character } from '../../src/sound/check'
import { contact, contactLead, type Contact } from '../../src/sound/contact'
import { cueSheet } from '../../src/sound/cues'
import { planSound } from '../../src/sound/events'
import { generate, mixdown, perspective, type Stem } from '../../src/sound/mix'
import { contactKinds, spaces, type Mix } from '../../src/sound/schema'
import { spaceStage } from '../../src/sound/space'
import { placeTracks, type Recordings } from '../../src/sound/tracks'

const R = 48000
const module = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
const base: Contact = {
  kind: 'ratchet',
  hz: 1500,
  level: 0.5,
  hard: 0.95,
  bright: 0.75,
  rough: 0.3,
  ring: 0.012,
  tension: 0.5,
  body: 77,
  tooth: 0,
  seed: 1,
}
const take = (patch: Partial<Contact> = {}) => {
  const voice = contact({ ...base, ...patch })
  const data = new Float32Array(voice.length)
  voice.read(data)
  return data
}
const wheel = (sound: object, mix: Mix = {}, duration = 4): SceneDocument =>
  applyCommands(createDocument(), [
    { op: 'timeline', patch: { duration } },
    {
      op: 'create',
      node: { id: 'wheel', name: 'Wheel', geometry: { kind: 'cylinder', radius: 20, height: 4 } },
    },
    { op: 'motion', motion: { id: 'turn', targetId: 'wheel', kind: 'spin', speed: 90 } },
    { op: 'sound', ids: ['wheel'], patch: sound },
    { op: 'mix', patch: mix },
  ] as Command[])
const ratchet = (extra: object = {}) => ({
  preset: 'steel',
  bindings: [{ kind: 'tick', interval: 36, voice: 'ratchet', ...extra }],
})
const mixOf = (doc: SceneDocument, stem?: Stem, bank?: Recordings) => {
  const score = planSound(doc)
  const stems = generate(score, module, doc.sound?.mix ?? {})
  if (bank) stems.tracks = placeTracks(doc.sound?.tracks, bank)
  return mixdown(score, stems, doc.sound?.mix, undefined, undefined, { stem })
}
const rms = (x: Float32Array, from = 0, to = x.length) =>
  Math.sqrt(x.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from))

describe('contact voices', () => {
  it('sound like metal parts, not like tuned bars or copies', () => {
    for (const kind of contactKinds) {
      const c = character(
        Array.from({ length: 9 }, (_, i) => take({ kind, tooth: i, seed: i * 97 })),
        R,
      )!
      expect(reviewCharacter('part', c), kind).toEqual([])
      expect(c.pitched, kind).toBeLessThan(0.4)
    }
  })
  it('repeat exactly for the same hit, and stay finite at the limits', () => {
    expect(take()).toEqual(take())
    for (const kind of contactKinds)
      for (const extreme of [0, 1]) {
        const x = take({
          kind,
          hard: extreme,
          bright: extreme,
          rough: extreme,
          tension: extreme,
          ring: extreme ? 0.4 : 0,
          hz: extreme ? 9500 : 24,
        })
        expect(x.every(Number.isFinite), kind).toBe(true)
        expect(Math.max(...x.map(Math.abs)), kind).toBeLessThan(1.2)
      }
  })
  it('land harder and brighter on a tight spring', () => {
    const slack = describeHit(take({ tension: 0 }), R)!,
      tight = describeHit(take({ tension: 1 }), R)!
    expect(tight.brightness).toBeGreaterThan(slack.brightness * 1.1)
    expect(Math.max(...take({ tension: 1 }))).toBeGreaterThan(Math.max(...take({ tension: 0 })))
  })
  it('meet the tooth on time, after a short slide', () => {
    const doc = wheel(ratchet())
    const { parts } = generate(planSound(doc), module, {})
    // 36 degrees at 90 degrees per second.
    expect(parts[0].offset / R).toBeCloseTo(0.4 - contactLead('ratchet'), 4)
    const x = parts[0].data
    const top = Math.max(...x.map(Math.abs))
    const attack = x.findIndex((v) => Math.abs(v) > top * 0.3)
    expect(parts[0].offset / R + attack / R).toBeCloseTo(0.4, 2)
  })
  it('number the teeth of one turn and follow the winding of the spring', () => {
    const doc = wheel(ratchet({ tension: [0, 360] }), {}, 8)
    const rows = planSound(doc).hits.map((h) => h.strikes[0])
    expect(rows.map((v) => v.tooth).slice(0, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2])
    expect(rows[4].tension).toBeCloseTo(0.5, 5)
    expect(rows[14].tension).toBe(1)
  })
  it('need a trigger, and tension needs a voice', () => {
    expect(() => wheel({ bindings: [{ kind: 'motor', voice: 'gear' }] })).toThrow('contact voice')
    expect(() => wheel({ bindings: [{ kind: 'tick', tension: 1 }] })).toThrow('tension')
    expect(() => wheel(ratchet({ tension: [5, 5] }))).toThrow('two different')
  })
  it('promote only the projects that use them', () => {
    expect(wheel({ bindings: [{ kind: 'tick' }] }, { room: 0.3 }).version).toBe(2)
    expect(wheel(ratchet()).version).toBe(4)
    expect(wheel({ preset: 'brass' }, { space: 'hall' }).version).toBe(4)
  })
})

describe('spaces', () => {
  it('decay in order of size, without a build-up', () => {
    const tails = spaces.map((kind) => {
      const n = R * 4
      const l = new Float32Array(n),
        r = new Float32Array(n),
        dry = new Float32Array(n)
      dry[0] = 1
      spaceStage(kind, 0.5)(l, r, dry, dry)
      expect(rms(l, n - R / 2)).toBeLessThan(rms(l, 0, R / 2) * 0.05)
      let left = l.reduce((s, v) => s + v * v, 0)
      const quiet = left * 1e-3
      return l.findIndex((v) => (left -= v * v) < quiet) / R
    })
    expect(tails).toEqual([...tails].sort((a, b) => a - b))
    expect(tails[0]).toBeLessThan(0.15)
    expect(tails[3]).toBeGreaterThan(0.7)
  })
  it('gives the same answer in blocks of any size', () => {
    const doc = wheel(ratchet(), { space: 'workshop', perspective: 0.6 })
    const score = planSound(doc),
      mix = doc.sound!.mix!
    const run = (blockSize: number) =>
      mixdown(score, generate(score, module, mix), mix, undefined, undefined, { blockSize }).left
    expect(run(12000)).toEqual(run(1777))
  })
  it('sends one source to the room without a change in its direct sound', () => {
    const dry = mixOf(wheel({ ...ratchet(), send: -80 }, { space: 'hall', room: 0.5 }))
    const wet = mixOf(wheel({ ...ratchet(), send: 6 }, { space: 'hall', room: 0.5 }))
    const gap = [Math.round(0.6 * R), Math.round(0.75 * R)]
    expect(rms(wet.left, gap[0], gap[1])).toBeGreaterThan(20 * rms(dry.left, gap[0], gap[1]))
  })
  it('hears a long lens as a close microphone', () => {
    const mic = { amount: 1, reference: 600 }
    const view = (distance: number, fov: number) => ({
      position: [0, -distance, 0] as [number, number, number],
      target: [0, 0, 0] as [number, number, number],
      fov,
      projection: 'perspective' as const,
    })
    const near = perspective(view(600, 36), [0, 0, 0], 1, mic)
    const far = perspective(view(2400, 36), [0, 0, 0], 1, mic)
    const lens = perspective(view(2400, 9.29), [0, 0, 0], 1, mic)
    expect(near.level).toBeCloseTo(1, 5)
    expect(far.level).toBeCloseTo(0.25, 5)
    expect(far.treble).toBeLessThan(0.5)
    expect(lens.level).toBeCloseTo(1, 1)
  })
})

describe('soundtrack and layers', () => {
  const asset = { id: 'music', name: 'Music', mime: 'audio/wav', hash: 'a'.repeat(64), size: 100 }
  const tone = (hz: number) =>
    Float32Array.from({ length: R * 2 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * hz * i) / R))
  const bank: Recordings = new Map([['music', { left: tone(220), right: tone(330) }]])
  const withMusic = (track: object, mix: Mix = {}) => {
    const doc = wheel(ratchet(), mix)
    return { ...doc, sound: { ...doc.sound!, tracks: [{ id: 'm', assetId: 'music', ...track }] } }
  }
  it('keeps both channels, the time and the trim of a recording', () => {
    const doc = withMusic({ at: 1, start: 0.5, end: 1.5, gain: -6 }, { gain: 0 })
    const pcm = mixOf(doc, 'soundtrack', bank)
    expect(rms(pcm.left, 0, R)).toBe(0)
    expect(rms(pcm.left, 2 * R + 10)).toBe(0)
    const at = R + 9000
    const gain = 10 ** (-6 / 20)
    expect(pcm.left[at]).toBeCloseTo(bank.get('music')!.left[24000 + 9000] * gain, 5)
    expect(pcm.right[at]).toBeCloseTo(bank.get('music')!.right[24000 + 9000] * gain, 5)
  })
  it('makes way for a loud machine', () => {
    const level = (duck: number) => {
      const { left } = mixOf(withMusic({ duck }, { gain: 0 }), 'soundtrack', bank)
      return rms(left, Math.round(0.41 * R), Math.round(0.46 * R))
    }
    expect(level(12)).toBeLessThan(level(0) * 0.6)
  })
  it('adds up from its layers', () => {
    const doc = withMusic({ gain: -10 }, { gain: -14, space: 'room' })
    const whole = mixOf(doc, undefined, bank)
    expect(whole.compressedFrames).toBe(0)
    const layers = (['direct', 'room', 'soundtrack'] as const).map((stem) => mixOf(doc, stem, bank))
    const machine = mixOf(doc, 'machine', bank)
    for (let i = 0; i < whole.left.length; i += 97) {
      expect(layers[0].left[i] + layers[1].left[i] + layers[2].left[i]).toBeCloseTo(whole.left[i], 5)
      expect(layers[0].right[i] + layers[1].right[i]).toBeCloseTo(machine.right[i], 5)
    }
  })
  it('names a missing recording and an empty track', () => {
    const doc = wheel(ratchet())
    const edit = (patch: object) => applyCommands(doc, [{ op: 'soundtrack', id: 'm', patch } as Command])
    expect(() => edit({})).toThrow('assetId')
    expect(() => edit({ assetId: asset.id })).toThrow('Missing recording')
  })
  it('lists each hit with its time, side and tooth', () => {
    const doc = wheel(ratchet({ tension: [0, 360] }))
    const sheet = cueSheet(doc, planSound(doc), { start: 1, duration: 2 })
    expect(sheet.hits).toHaveLength(1)
    const [row] = sheet.hits
    expect(row).toMatchObject({ id: 'wheel', kind: 'tick', voice: 'ratchet' })
    expect(row.time).toEqual([1.2, 1.6, 2, 2.4, 2.8])
    expect(row.tooth).toEqual([3, 4, 5, 6, 7])
    expect(row.level).toHaveLength(5)
    expect(row.pan.every((p) => Math.abs(p) <= 1)).toBe(true)
  })
})
