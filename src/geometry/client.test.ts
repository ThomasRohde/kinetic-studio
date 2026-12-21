import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeometryClient } from './client'
import type { GeometryRequest } from './protocol'
import { defaultGeometry } from './schema'

// Exercise races deterministically. Real WASM runs in compile.test and
// browser integration tests exercise the worker under the deployed base URL.
const workers: ControlledWorker[] = []
class ControlledWorker {
  messages: GeometryRequest[] = []
  terminate = vi.fn()
  onmessage?: (event: unknown) => void
  onerror?: () => void
  constructor() {
    workers.push(this)
  }
  postMessage(request: GeometryRequest) {
    this.messages.push(request)
  }
  reply(id: number, data: object) {
    this.onmessage?.({ data: { id, ...data } })
  }
}
const shape = defaultGeometry('box')
const pass = { ok: true, result: { glb: new ArrayBuffer(16) } }

describe('geometry worker lifecycle', () => {
  let client: GeometryClient
  beforeEach(() => {
    vi.stubGlobal('Worker', ControlledWorker)
    vi.useFakeTimers()
    client = new GeometryClient()
  })
  afterEach(() => {
    client.dispose()
    workers.length = 0
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('cancels waiting jobs in place and terminates an active job without losing its successors', async () => {
    const active = new AbortController(),
      waiting = new AbortController()
    const first = client.compile(shape, active.signal)
    const second = client.compile(shape, waiting.signal)
    const third = client.compile(shape)
    expect(client.stats()).toMatchObject({ workersStarted: 1, active: 1, queued: 2 })
    waiting.abort()
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers[0].terminate).not.toHaveBeenCalled()
    active.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers[0].terminate).toHaveBeenCalledTimes(1)
    expect(workers[1].messages.map((m) => m.id)).toEqual([3])
    workers[0].onerror?.()
    workers[0].reply(3, { ok: false, error: 'late' })
    workers[1].reply(1, { ok: false, error: 'wrong id' })
    workers[1].reply(3, pass)
    await expect(third).resolves.toEqual(pass.result)
    expect(client.stats()).toMatchObject({ workersStarted: 2, completed: 1, queued: 0, active: 0 })
  })
  it('recovers from a stalled kernel, reuses it on a model error and replaces it on a trap', async () => {
    const slow = expect(client.compile(shape)).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(20_000)
    await slow
    expect(workers[0].terminate).toHaveBeenCalledTimes(1)
    const bad = client.compile(shape)
    workers[1].reply(2, { ok: false, error: 'invalid model', fatal: false })
    await expect(bad).rejects.toThrow('invalid model')
    expect(workers[1].terminate).not.toHaveBeenCalled()
    const fatal = client.compile(shape)
    workers[1].reply(3, { ok: false, error: 'out of memory', fatal: true })
    await expect(fatal).rejects.toThrow('out of memory')
    expect(workers[1].terminate).toHaveBeenCalledTimes(1)
    const recovered = client.compile(shape)
    workers[2].reply(4, pass)
    await recovered
    expect(client.stats()).toMatchObject({ workersStarted: 3, completed: 1, failed: 3 })
    expect(vi.getTimerCount()).toBe(0)
  })
  it('charges queue time, distinguishes kernel phases and ignores late replies after recycling', async () => {
    const active = expect(client.compile(shape, undefined, 800)).rejects.toMatchObject({
      code: 'worker_timeout',
      details: { phase: 'serializing', recycled: true, deadlineMs: 800 },
    })
    const waiting = expect(client.compile(shape, undefined, 100)).rejects.toMatchObject({
      code: 'timeout',
      details: { phase: 'queued', recycled: false, deadlineMs: 100 },
    })
    workers[0].reply(1, { phase: 'serializing' })
    await vi.advanceTimersByTimeAsync(100)
    await waiting
    expect(workers[0].terminate).not.toHaveBeenCalled()
    const third = client.compile(shape)
    await vi.advanceTimersByTimeAsync(700)
    await active
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    workers[0].reply(3, { ok: false, error: 'stale' })
    workers[1].reply(3, pass)
    await expect(third).resolves.toEqual(pass.result)
    expect(client.stats()).toMatchObject({ active: 0, queued: 0, completed: 1, failed: 2, workersStarted: 2 })
    expect(vi.getTimerCount()).toBe(0)
  })
  it('bounds the queue and releases every pending promise on disposal', async () => {
    const done = Promise.allSettled(Array.from({ length: 1025 }, () => client.compile(shape)))
    await expect(client.compile(shape)).rejects.toThrow(/queue full/)
    client.dispose()
    expect((await done).every((r) => r.status === 'rejected' && r.reason.name === 'AbortError')).toBe(true)
    await expect(client.compile(shape)).rejects.toMatchObject({ name: 'AbortError' })
    expect(client.stats()).toMatchObject({ queued: 0, active: 0, workers: 0, workersStarted: 1 })
    expect(workers[0].terminate).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
