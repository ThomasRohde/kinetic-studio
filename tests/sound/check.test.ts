import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, type Command } from '../../src/core'
import { checkMix, character, describeHit, reviewCharacter } from '../../src/sound/check'
import { planSound } from '../../src/sound/events'
import { foleyHit } from '../../src/sound/foley'
import { loudness } from '../../src/sound/loudness'
import { generate } from '../../src/sound/mix'
import { spectrogram } from '../../src/sound/picture'
import { reviewSources } from '../../src/sound/review'
import { jitter } from '../../src/sound/sdt'

const R = 48000
const tau = 2 * Math.PI
const fill = (seconds: number, f: (t: number, i: number) => number) =>
  Float32Array.from({ length: Math.round(seconds * R) }, (_, i) => f(i / R, i))
const stereo = (left: Float32Array, right = left) => ({ left, right, rate: R })
const kinds = (pcm: ReturnType<typeof stereo>) => checkMix(pcm).faults.map((f) => f.kind)
const noise = (seed = 1) => {
  const next = jitter(seed)
  let low = 0
  return () => (low += 0.1 * (next() - low))
}
const fade = (t: number, end: number) => Math.min(1, t * 20, (end - t) * 5)

describe('programme levels', () => {
  it('meets the EBU R128 calibration tone at two sample rates', () => {
    for (const rate of [44100, 48000]) {
      const x = Float32Array.from(
        { length: rate * 5 },
        (_, i) => 10 ** (-23 / 20) * Math.sin((tau * 1000 * i) / rate),
      )
      expect(loudness({ left: x, right: x, rate }).integrated).toBeCloseTo(-23, 1)
    }
  })
  it('finds a peak between samples', () => {
    const x = fill(1, (t, i) => fade(t, 1) * 0.9 * Math.sin((Math.PI * i) / 2 + Math.PI / 4))
    expect(Math.max(...x)).toBeCloseTo(0.9 * Math.SQRT1_2, 3)
    expect(loudness(stereo(x)).peak).toBeCloseTo(20 * Math.log10(0.9), 1)
  })
})

describe('faults in a finished take', () => {
  it('passes a soft chord with room tone', () => {
    const n = noise()
    const x = fill(
      6,
      (t) => fade(t, 6) * (0.08 * n() + 0.06 * (Math.sin(tau * 220 * t) + Math.sin(tau * 330 * t))),
    )
    expect(kinds(stereo(x))).toEqual([])
  })
  it('measures how much of a take is bass, body, presence and air', () => {
    const { tone } = checkMix(
      stereo(fill(2, (t) => fade(t, 2) * 0.1 * (Math.sin(tau * 100 * t) + Math.sin(tau * 3000 * t)))),
    )
    expect(tone.bass).toBeCloseTo(-3, 0)
    expect(tone.presence).toBeCloseTo(-3, 0)
    expect(tone.body).toBeLessThan(-30)
    expect(tone.air).toBeLessThan(-30)
  })
  it('names the time of a piercing tone, and not of the same tone when it is quiet', () => {
    const take = (level: number) => {
      const n = noise()
      return stereo(
        fill(8, (t) => {
          const tone = t > 3 && t < 4.5 ? level * Math.sin(tau * 3100 * t) : 0
          return fade(t, 8) * (0.1 * n() + 0.08 * Math.sin(tau * 220 * t) + tone)
        }),
      )
    }
    const [fault, ...rest] = checkMix(take(0.2)).faults
    expect(rest).toEqual([])
    expect(fault).toMatchObject({ kind: 'piercing' })
    expect(fault.from).toBeCloseTo(3, 0)
    expect(fault.to).toBeCloseTo(4.5, 0)
    expect(kinds(take(0.01))).toEqual([])
  })
  it('separates headroom, clipping, a cut tail, a hole and channel faults', () => {
    const tone = (level: number) => (t: number) => fade(t, 3) * level * Math.sin(tau * 300 * t)
    expect(kinds(stereo(fill(3, tone(0.95))))).toEqual(['headroom'])
    expect(kinds(stereo(fill(3, (t) => Math.max(-1, Math.min(1, tone(1.4)(t))))))).toEqual([
      'clipping',
      'headroom',
    ])
    expect(kinds(stereo(fill(3, (t) => 0.2 * Math.sin(tau * 300 * t))))).toEqual(['cutoff'])
    const hole = checkMix(stereo(fill(3, (t) => (t > 1 && t < 2 ? 0 : tone(0.2)(t))))).faults
    expect(hole).toMatchObject([{ kind: 'gap', from: 1, to: 2 }])
    const x = fill(3, tone(0.2))
    expect(
      kinds(
        stereo(
          x,
          x.map((v) => v * 0.4),
        ),
      ),
    ).toEqual(['onesided'])
    expect(
      kinds(
        stereo(
          x,
          x.map((v) => -v),
        ),
      ),
    ).toEqual(['phase'])
  })
  it('reports silence without inventing faults', () => {
    const report = checkMix(stereo(new Float32Array(R)))
    expect(report).toMatchObject({ loudness: null, truePeak: null, faults: [] })
    expect(() => checkMix(stereo(new Float32Array()))).toThrow('samples')
  })
})

describe('character of a source', () => {
  const module = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
  const wheel = (patch: object) => {
    const commands: Command[] = [
      { op: 'timeline', patch: { duration: 3 } },
      { op: 'create', node: { id: 'wheel', name: 'Wheel' } },
      { op: 'motion', motion: { id: 'spin', targetId: 'wheel', kind: 'spin', speed: 180 } },
      { op: 'sound', ids: ['wheel'], patch: { preset: 'steel', ...patch } },
    ]
    const score = planSound(applyCommands(createDocument(), commands))
    return reviewSources(score, generate(score, module, {}), { start: 0, duration: 3 })
  }
  const bindings = [{ kind: 'tick' as const, interval: 36 }]
  it('hears the present untuned tick as hollow and repeated, but accepts a tuned bar', () => {
    const { sources, faults } = wheel({ bindings })
    expect(sources).toHaveLength(1)
    expect(sources[0].pitched).toBeGreaterThan(0.5)
    expect(faults.map((f) => f.kind)).toContain('hollow')
    expect(faults.map((f) => f.kind)).toContain('repeated')
    expect(wheel({ bindings, note: 'C5' }).faults).toEqual([])
  })
  it('accepts a noisy metal click that changes', () => {
    const hits = Array.from({ length: 8 }, (_, i) => {
      const voice = foleyHit('ratchet', 398, 0.4, 7919 * i + 3),
        data = new Float32Array(voice.length)
      voice.read(data)
      return data
    })
    const c = character(hits, R)!
    expect(c.pitched).toBeLessThan(0.3)
    expect(c.variation).toBeGreaterThan(1)
    expect(reviewCharacter('pawl', c)).toEqual([])
    expect(character([new Float32Array(100)], R)).toBeUndefined()
  })
  it('measures ring time and pitch', () => {
    const bell = describeHit(
      fill(1, (t) => Math.sin(tau * 1000 * t) * Math.exp(-t / 0.1)),
      R,
    )!
    expect(bell.brightness).toBeCloseTo(1000, -2)
    expect(bell.pitched).toBeGreaterThan(0.9)
    // 20 dB is 2.3 time constants.
    expect(bell.ring).toBeGreaterThan(215)
    expect(bell.ring).toBeLessThan(245)
  })
})

it('places a tone on the matching row of the sound picture', () => {
  const grid = spectrogram(stereo(fill(1, (t) => 0.3 * Math.sin(tau * 1000 * t))), 10, 100)
  const column = Array.from({ length: 100 }, (_, r) => grid[r * 10 + 5])
  const row = column.indexOf(Math.max(...column))
  expect(60 * (16000 / 60) ** ((99.5 - row) / 100)).toBeCloseTo(1000, -2)
})
