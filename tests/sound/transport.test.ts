import { test, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { applyCommands, createDocument, type Command, type SceneDocument } from '../../src/core'
import type { Studio } from '../../src/studio'
import { planSound } from '../../src/sound/events'
import { mixdown, generate } from '../../src/sound/mix'
import { SoundDesk, softenLoop, localTime } from '../../src/sound/desk'
import { Renderer } from '../../src/sound/client'
import { simulate } from '../../src/physics/engine'
import { prepareSimulation } from '../../src/physics/request'

const engine = new WebAssembly.Module(readFileSync('src/sound/sdt.wasm'))
function machine(...edits: Command[]) {
  return applyCommands(createDocument(), [
    { op: 'create', node: { id: 'wheel', name: 'Wheel', geometry: { kind: 'sphere', radius: 8 } } },
    { op: 'timeline', patch: { duration: 1 } },
    ...edits,
  ])
}
const pulse: Command = {
  op: 'sound',
  ids: ['wheel'],
  patch: { decay: 0.05, bindings: [{ kind: 'pulse', interval: 2 }] },
}
async function run(d: SceneDocument) {
  const { bake } = await simulate(prepareSimulation(d, {}))
  return applyCommands(d, [{ op: 'bake', bake }])
}

test.each(['x', 'y', 'z'] as const)(
  'baked %s drive has no phantom clicks or motor surge at Euler wraps',
  async (axis) => {
    const angularVelocity: [number, number, number] = [0, 0, 0]
    angularVelocity['xyz'.indexOf(axis)] = axis === 'x' ? -360 : 360
    const d = machine(
      { op: 'physics', patch: { enabled: true, hz: 240, gravity: [0, 0, 0] } },
      {
        op: 'body',
        body: {
          targetId: 'wheel',
          type: 'dynamic',
          angularVelocity,
          colliders: [{ kind: 'sphere', radius: 8 }],
        },
      },
      {
        op: 'sound',
        ids: ['wheel'],
        patch: {
          bindings: [
            { kind: 'gear', axis, teeth: 12, phase: 15 },
            { kind: 'motor', axis, reference: 360 },
          ],
        },
      },
    )
    const q = planSound(await run(d))
    expect(q.hits).toHaveLength(12)
    expect(Math.max(...q.streams[0].points.map((p) => p.speed))).toBeCloseTo(1, 2)
    q.hits.forEach((v, i) => expect(v.time).toBeCloseTo((i + 0.5) / 12, 3))
  },
)
test('keyframe extrema between samples preserve crossings without shifting the camera grid', () => {
  const d = machine(
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'move',
        targetId: 'wheel',
        axis: 'z',
        property: 'position',
        keys: [
          { time: 0, value: 0 },
          { time: 0.123, value: 10 },
          { time: 0.246, value: 0 },
        ],
      },
    },
    { op: 'sound', ids: ['wheel'], patch: { bindings: [{ kind: 'cross', phase: 9.9 }, { kind: 'turn' }] } },
  )
  const q = planSound(d)
  expect(q.hits.map((h) => h.kind)).toEqual(['cross', 'turn', 'cross'])
  expect(q.hits[0].time).toBeCloseTo(0.123 * 0.99, 7)
  expect(q.hits[1].time).toBe(0.123)
  expect(q.hits[2].time).toBeCloseTo(0.123 * 1.01, 7)
  expect(q.cameras.map((x) => x.time)).toEqual(Array.from({ length: 41 }, (_, i) => i / 40))
})
test('a recorded motor responds to speed, and idle motors leave the full voice budget free', () => {
  const d = machine(
    {
      op: 'asset',
      asset: {
        id: 'voice',
        mime: 'audio/wav',
        name: 'Voice',
        duration: 1,
        sampleRate: 48000,
        channels: 1,
        hash: '0'.repeat(64),
        size: 96044,
      },
    },
    {
      op: 'sound',
      ids: ['wheel'],
      patch: { clip: { assetId: 'voice', loop: true }, bindings: [{ kind: 'motor', reference: 360 }] },
    },
  )
  const render = (doc: SceneDocument) => {
    const q = planSound(doc)
    return mixdown(
      q,
      generate(
        q,
        engine,
        {},
        new Map([['voice', Float32Array.from({ length: 48000 }, (_, i) => 0.3 * Math.sin(i / 9))]]),
      ),
    )
  }
  expect(render(d)).toMatchObject({ peak: 0, maxVoices: 0 })
  const withSpeed = (speed: number) =>
    render(
      applyCommands(d, [
        { op: 'motion', motion: { kind: 'spin', axis: 'z', id: 'drive', targetId: 'wheel', speed } },
      ]),
    )
  expect(withSpeed(360).rms).toBeCloseTo(2 * withSpeed(90).rms, 4)
  const motors = Array.from({ length: 40 }, (_, i): Command[] => [
    { op: 'create', node: { id: 'motor' + i, name: 'Motor' } },
    { op: 'sound', ids: ['motor' + i], patch: { bindings: [{ kind: 'motor' }] } },
  ]).flat()
  const mix = render(machine(...motors, pulse))
  expect(mix.peak).toBeGreaterThan(0)
  expect(mix).toMatchObject({ maxVoices: 1, limited: 0 })
})
test('a quiet crop excludes earlier levels, loudest sources and polyphony', () => {
  const q = planSound(machine(pulse)),
    stems = generate(q, engine, {})
  const range = (start: number) =>
    mixdown(q, stems, { room: 0 }, undefined, { start, duration: 0.5, rate: 48000 })
  expect(range(0).inputPeak).toBeGreaterThan(0)
  expect(range(0.5)).toMatchObject({
    peak: 0,
    rms: 0,
    inputPeak: 0,
    over: 0,
    channels: [],
    maxVoices: 0,
    seconds: 0,
  })
})
test('a loop cut through a sustained tone softens both edges without moving the seam', () => {
  const data = new Float32Array(48000).fill(1)
  softenLoop(data, 48000, 0.2, 0.6)
  expect([9599, 9600, 9601, 10000, 28799, 28800, 28801].map((i) => data[i])).toEqual([1, 0, 0, 1, 0, 0, 1])
  expect(localTime(1, 4, 6)).toBe(4)
  expect(localTime(114.25, 4, 6)).toBeCloseTo(4.25, 6)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
function playback(doc: SceneDocument) {
  const timeline = { time: 0, playing: true, speed: 1 }
  const studio = {
    doc,
    notify() {},
    simulation: { scene: () => studio.doc },
    view: { timeline: () => timeline },
    model: { diagnostics() {} },
  }
  const desk = new SoundDesk(studio as unknown as Studio)
  const start = vi.fn()
  const context = {
    currentTime: 0,
    state: 'running',
    close: async () => {},
    createBuffer: () => ({ duration: 12, getChannelData: () => new Float32Array(48000) }),
  }
  const connect = () => ({
    source: { playbackRate: {}, context, start, stop() {} },
    gain: { gain: { cancelScheduledValues() {}, setTargetAtTime() {} } },
  })
  const call = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100))
    return {
      info: planSound(studio.doc),
      pcm: { left: new Float32Array(48000), right: new Float32Array(48000), rate: 48000 },
      ms: 100,
    }
  })
  Object.assign(desk, { enabled: true, prior: doc, context, connect, worker: { call, dispose() {} } })
  return { studio, desk, timeline, start, call, context }
}
test('editing a loop during playback clamps the live source to the new in point', () => {
  const before = applyCommands(machine(pulse), [{ op: 'timeline', patch: { duration: 12 } }])
  const { desk, studio, start, timeline, context } = playback(before)
  studio.doc = applyCommands(before, [{ op: 'timeline', patch: { loop: true, loopRange: [4, 6] } }])
  timeline.time = 1
  Object.assign(desk, { liveBuffer: { duration: 12 } })
  desk.refresh()
  expect(start).toHaveBeenCalledWith(0, 4)
  expect(desk.clock()).toBe(4)
  expect(desk.frameClock).toBeUndefined()
  expect(desk.sampleFrame()).toBe(4)
  context.currentTime = 6.125
  expect(desk.clock()).toBe(10.125)
  expect(desk.frameClock).toBe(4)
  expect(desk.sampleFrame()).toBe(10.125)
  expect(desk.frameClock).toBe(10.125)
  expect(localTime(desk.clock()!, 4, 6)).toBeCloseTo(4.125, 6)
  timeline.playing = false
  desk.transport({ playing: false })
  expect(desk.frameClock).toBeUndefined()
})
test('disabling during a rebuild cannot show the old events under the new revision', async () => {
  vi.useFakeTimers()
  const before = machine(pulse)
  const { studio, desk, call } = playback(before)
  studio.doc = applyCommands(before, [{ op: 'sound', ids: ['wheel'], patch: { mute: true } }])
  Object.assign(desk, { summary: planSound(before) })
  desk.refresh()
  desk.disable()
  expect(desk.summary).toBeUndefined()
  await vi.advanceTimersByTimeAsync(200)
  expect(call).toHaveBeenCalledWith(expect.objectContaining({ mode: 'events' }), expect.anything())
  expect(desk.summary?.hits).toEqual([])
  expect(desk.pcm).toBeUndefined()
})
test('Run holds the first attack through a slow mix and coalesces camera updates', async () => {
  const before = machine(
    { op: 'physics', patch: { enabled: true, hz: 120, gravity: [0, 0, 0] } },
    { op: 'body', body: { targetId: 'wheel', type: 'dynamic', colliders: [{ kind: 'sphere', radius: 8 }] } },
    pulse,
  )
  const { studio, desk, timeline, start, call, context } = playback(before)
  studio.doc = await run(before)
  vi.useFakeTimers()
  desk.transport({ time: 0, playing: true })
  await vi.advanceTimersByTimeAsync(80)
  for (let i = 0; i < 20; i++) {
    timeline.time = desk.clock() ?? timeline.time + 0.016
    studio.doc = { ...studio.doc, camera: { ...studio.doc.camera, position: [i, 0, 10] } }
    desk.refresh()
  }
  await vi.advanceTimersByTimeAsync(80)
  expect(start).toHaveBeenCalledWith(0, 0)
  context.currentTime = 0.18
  await vi.advanceTimersByTimeAsync(200)
  expect(call).toHaveBeenCalledTimes(2)
  expect(call).toHaveBeenLastCalledWith({ mode: 'remix', view: studio.doc.camera }, expect.anything())
  expect(start).toHaveBeenLastCalledWith(0.18, 0.18)
})
test('parallel readers share analysis and can cancel independently', async () => {
  const d = machine(pulse)
  const { desk } = playback(d)
  let peak = 0
  vi.stubGlobal(
    'Worker',
    class {
      onmessage!: (e: { data: unknown }) => void
      postMessage() {
        peak = Math.max(peak, Renderer.live)
        queueMicrotask(() => this.onmessage?.({ data: { info: planSound(d) } }))
      }
      terminate() {}
    },
  )
  const controller = new AbortController()
  const requests = Array.from({ length: 20 }, (_, i) =>
    desk.analyze(d, i ? new AbortController().signal : controller.signal),
  )
  controller.abort()
  const results = await Promise.allSettled(requests)
  expect(peak).toBe(1)
  expect(Renderer.live).toBe(0)
  expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(19)
  expect(results[0].status).toBe('rejected')
})
