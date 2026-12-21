import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  applyCommands,
  createDocument,
  parseDocument,
  type Command,
  type SceneDocument,
} from '../../src/core'
import { audioPlan } from '../../src/sound/workload'
import { planSound } from '../../src/sound/events'
import { controls } from '../../src/sound/curves'
import { generate, mixBlocks, mixdown, section } from '../../src/sound/mix'
import { energy, energyMeter } from '../../src/sound/metering'
import { encodeWav, waveBlocks } from '../../src/render/audio'
import { movieClock, moviePlan } from '../../src/cinema/workload'
import { captureFilm } from '../../src/cinema/frames'
import { requestFor } from '../../src/sound/client'
import type { Viewport } from '../../src/render/viewport'
import type { Studio } from '../../src/studio'

const module = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
const create = (id: string): Command => ({ op: 'create', node: { id, name: id } })
const machine = (seconds: number, ...commands: Command[]) =>
  applyCommands(createDocument(), [{ op: 'timeline', patch: { duration: seconds } }, ...commands])
const same = (a: Float32Array, b: Float32Array) => a.length === b.length && a.every((v, i) => v === b[i])

function fixture() {
  return machine(
    0.921413,
    create('shaft'),
    create('frame'),
    create('slider'),
    create('shoe'),
    create('cam'),
    { op: 'motion', motion: { id: 'spin', targetId: 'shaft', kind: 'spin', speed: 431 } },
    {
      op: 'motion',
      motion: {
        id: 'push',
        targetId: 'slider',
        kind: 'keys',
        property: 'position',
        axis: 'x',
        keys: [
          { time: 0, value: -72 },
          { time: 0.2713, value: 63, interpolation: 'smooth' },
          { time: 0.679, value: -24 },
          { time: 0.857, value: 1 },
        ],
      },
    },
    {
      op: 'motion',
      motion: {
        id: 'carry',
        targetId: 'shoe',
        kind: 'oscillate',
        axis: 'y',
        property: 'position',
        frequency: 2,
        amplitude: 23,
      },
    },
    {
      op: 'asset',
      asset: {
        id: 'recording',
        mime: 'audio/wav',
        name: 'Test',
        duration: 1,
        sampleRate: 48000,
        channels: 1,
        hash: '0'.repeat(64),
        size: 96044,
      },
    },
    {
      op: 'sound',
      ids: ['shaft'],
      patch: { roughness: 0.43, bindings: [{ kind: 'motor', reference: 301 }] },
    },
    {
      op: 'sound',
      ids: ['frame'],
      patch: {
        preset: 'steel',
        decay: 0.64,
        gain: -8,
        bindings: [{ kind: 'pulse', interval: 0.427, phase: 0.023 }],
      },
    },
    { op: 'sound', ids: ['slider'], patch: { roughness: 0.71, bindings: [{ kind: 'travel', axis: 'x' }] } },
    {
      op: 'sound',
      ids: ['shoe'],
      patch: {
        roughness: 0.23,
        bindings: [{ kind: 'friction', material: 'cable', driveId: 'slider', axis: 'x' }],
      },
    },
    {
      op: 'sound',
      ids: ['cam'],
      patch: {
        clip: { assetId: 'recording', start: 0.053, end: 0.159, loop: true, rate: 0.61, layer: true },
        bindings: [{ kind: 'motor', driveId: 'shaft', reference: 527 }],
      },
    },
    {
      op: 'shot',
      shot: {
        id: 'across',
        name: 'Across',
        start: 0.011,
        end: 0.784,
        transition: 'smooth',
        from: { projection: 'perspective', position: [-100, -175, 65], target: [0, 0, 0], fov: 36 },
        to: { projection: 'perspective', position: [185, 66, 33], target: [0, 0, 0], fov: 36 },
      },
    },
  )
}
const bank = new Map([['recording', Float32Array.from({ length: 48000 }, (_, i) => 0.1 * Math.sin(i / 8))]])
const mix = { spatial: 0.82, room: 0.74, gain: 2.5, seed: 813 }

describe('pull production', () => {
  test('matches a complete block through motor, SDT, strike, friction, clip, room and pan boundaries', () => {
    const doc = fixture()
    const direct = planSound(doc)
    const packed = planSound(doc, {}, { production: true })
    expect(packed.cameras[16].view.position).not.toEqual(doc.camera.position)
    expect(controls(packed.streams[0]).length).toBe(direct.streams[0].points.length)
    const long = mixdown(direct, generate(direct, module, mix, bank), mix, undefined, undefined, {
      blockSize: 48000,
    })
    const parts = generate(packed, module, mix, bank)
    for (const blockSize of [127, 4093, 12000]) {
      const audio = mixdown(packed, parts, mix, undefined, undefined, { blockSize, strict: true })
      expect(same(audio.left, long.left)).toBe(true)
      expect(same(audio.right, long.right)).toBe(true)
      expect(audio.channels).toEqual(long.channels)
      expect(audio.compressedFrames).toBe(long.compressedFrames)
      expect(audio.limited).toBe(0)
    }
    const cache = generate(packed, module, mix, bank, true)
    const a = mixdown(packed, cache, mix),
      b = mixdown(packed, cache, mix)
    expect(same(a.left, long.left) && same(b.right, long.right)).toBe(true)
  })
  test('preserves tails, interpolation taps and section meters when cropping 44.1 kHz PCM', () => {
    const score = planSound(fixture(), {}, { production: true })
    const parts = generate(score, module, mix, bank)
    const all = mixdown(score, parts, mix)
    const start = 0.210179,
      duration = 0.68721,
      rate = 44100
    const expected = section(all, rate, start, duration)
    const result = mixdown(score, parts, mix, undefined, { start, duration, rate }, { blockSize: 113 })
    expect(same(result.left, expected.left) && same(result.right, expected.right)).toBe(true)
    const stats = energyMeter(rate, result.left.length)
    for (let i = 0; i < result.left.length; i += 263)
      stats.add({ left: result.left.subarray(i, i + 263), right: result.right.subarray(i, i + 263) })
    expect(stats.finish()).toEqual(energy(result))
  })
  test('keeps quiet active sources beyond the old 480 voice-second limit', () => {
    const ids = Array.from({ length: 11 }, (_, i) => 'drive' + i)
    const doc = machine(
      78,
      ...ids.map(create),
      {
        op: 'motion',
        motion: {
          id: 'turn',
          targetId: 'drive0',
          kind: 'keys',
          property: 'rotation',
          axis: 'z',
          keys: [
            { time: 0, value: 0 },
            { time: 1, value: 90 },
            { time: 77, value: 90 },
            { time: 78, value: 180 },
          ],
        },
      },
      { op: 'sound', ids, patch: { gain: -71, bindings: [{ kind: 'motor', driveId: 'drive0' }] } },
    )
    expect(audioPlan(doc)).toMatchObject({
      sources: 11,
      voices: 11,
      voiceSeconds: 858,
      frames: 3744000,
      estimatedBytes: 14976044,
      blockers: [],
    })
    const score = planSound(doc, {}, { production: true })
    const blocks = mixBlocks(score, generate(score, module, {}), {}, undefined, undefined, { strict: true })
    let count = 0
    while (true) {
      const current = blocks.next()
      if (current.done) {
        expect(current.value).toMatchObject({ limited: 0, maxVoices: 11, seconds: 858 })
        expect(current.value.channels.filter((v) => v.peak > 0)).toHaveLength(11)
        break
      }
      expect(current.value.offset).toBe(count)
      count += current.value.left.length
    }
    expect(count).toBe(3744000)
  }, 30000)

  test('fails a strict render rather than omitting a voice when 41 really overlap', () => {
    const ids = Array.from({ length: 41 }, (_, i) => 'fan' + i)
    const doc = machine(0.125, ...ids.map(create), {
      op: 'sound',
      ids,
      patch: { bindings: [{ kind: 'bed' }] },
    })
    const score = planSound(doc)
    expect(audioPlan(doc).warnings.join()).toContain('40')
    expect(() =>
      mixBlocks(score, generate(score, module, {}), {}, undefined, undefined, { strict: true }).next(),
    ).toThrow(/40 simultaneous voices/)
  })
  test('permits a long production and bounds the prefix even for short crops', () => {
    const doc = machine(601, create('frame'), {
      op: 'sound',
      ids: ['frame'],
      patch: { bindings: [{ kind: 'bed' }] },
    })
    expect(audioPlan(doc, { start: 154, duration: 1, rate: 44100, bits: 24 })).toMatchObject({
      sources: 1,
      voiceSeconds: 155,
      frames: 44100,
      estimatedBytes: 264644,
      blockers: [],
    })
    expect(audioPlan(doc, { start: 600, duration: 0.5 }).blockers[0]).toMatch(/600/)
    const score = planSound(doc, {}, { production: true, until: 155 })
    expect(score.duration).toBe(155)
    expect(score.streams[0].motion?.length).toBe(18601)
    expect(() => planSound(doc, {}, { production: true })).toThrow(/600/)
  })
  test('writes identical 24-bit WAV chunks and closes the producer on cancellation', async () => {
    const pcm = {
      left: new Float32Array([0, 0.98, -0.8, 0.4]),
      right: new Float32Array([0.6, 0.7, 0.5, -0.4]),
      rate: 44100,
    }
    let releases = 0
    async function* slices() {
      try {
        for (let i = 0; i < 4; i++)
          yield { rate: 44100, left: pcm.left.slice(i, i + 1), right: pcm.right.slice(i, i + 1) }
      } finally {
        releases++
      }
    }
    const controller = new AbortController()
    const result = await waveBlocks(slices(), 44100, 24, controller.signal)
    const reference = encodeWav(pcm.left, pcm.right, pcm.rate, 24)
    expect(await result.arrayBuffer()).toEqual(await reference.arrayBuffer())
    async function* stopped() {
      for await (const part of slices()) {
        yield part
        controller.abort()
      }
    }
    await expect(waveBlocks(stopped(), 44100, 24, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(releases).toBe(2)
  })
})

describe('film gate and presentation clock', () => {
  const scene: SceneDocument = machine(160)
  test('a queued explosion override pins both picture and sound, including an explicit reset', async () => {
    const view = {
      timeline: () => ({ explode: 0.73 }),
      model: { stage: () => undefined, root: { traverseVisible() {} } },
      renderer: { toneMapping: 1 },
    } as unknown as Viewport
    const studio = { view } as unknown as Studio
    const signal = new AbortController().signal
    for (const [explode, expected] of [
      [undefined, 0.73],
      [null, undefined],
      [0, 0],
      [0.2, 0.2],
    ] as const) {
      const film = captureFilm(view, scene, 1920, 1080, { explode })
      const request = await requestFor(
        studio,
        scene,
        { signal, rate: 48000, explode },
        false,
        false,
        undefined,
        'stream',
      )()
      expect(film.explode).toBe(expected)
      expect(request.explode).toBe(expected)
    }
  })
  test('counts all 1872 frames and decouples the crop from the scene origin', () => {
    const plan = moviePlan(scene, 1920, { duration: 78, fps: 24, includeSound: true })
    expect(plan).toMatchObject({ frames: 1872, width: 1920, height: 1080, blockers: [] })
    for (let i = 0; i < plan.frames; i++) {
      const frame = movieClock(plan, i)
      expect(frame.pts).toBe(i / 24)
      expect(frame.end).toBe((i + 1) / 24)
    }
    const crop = moviePlan(scene, 1080, { height: 1920, start: 122.525, fps: 17, duration: 2.037 })
    expect(crop).toMatchObject({ frames: 35, width: 1080, height: 1920, blockers: [] })
    expect(movieClock(crop, 0)).toEqual({ time: 122.525, pts: 0, end: 1 / 17 })
    expect(movieClock(crop, 34)).toEqual({ time: 122.525 + 34 / 17, pts: 34 / 17, end: 2.037 })
    expect(() => movieClock(crop, 35)).toThrow()
    expect(moviePlan(scene, 600, { height: 600, duration: 1.1, fps: 100 }).frames).toBe(110)
  })
  test('reports invalid gates, out points and expensive outputs before opening a renderer', () => {
    expect(moviePlan(scene, 521).blockers[0]).toMatch(/even/)
    expect(moviePlan(scene, 4096, { height: 4096 }).blockers[0]).toMatch(/pixels/)
    expect(moviePlan(scene, 1024, { start: 159, duration: 2 }).blockers[0]).toMatch(/timeline/)
    const day = parseDocument({ ...scene, timeline: { ...scene.timeline, duration: 86400 } })
    expect(moviePlan(day, 3840, { fps: 120 }).blockers.join()).toMatch(/4 GiB/)
    const custom = moviePlan(scene, 1024, { fps: 23.976, height: 1024, duration: 4 })
    expect(custom).toMatchObject({ frames: 96, width: 1024, height: 1024, blockers: [] })
  })
})
