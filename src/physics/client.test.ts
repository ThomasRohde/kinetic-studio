import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyCommands, createDocument } from '../core'
import { PhysicsClient, runSimulation } from './client'
import type { SimulationReply, SimulationRequest } from './protocol'
import { MAX_RUN_MS } from './schema'

const doc = applyCommands(createDocument(), [
  { op: 'create', node: { id: 'b', name: 'Ball' } },
  { op: 'body', body: { type: 'dynamic', targetId: 'b', colliders: [{ kind: 'sphere', radius: 8 }] } },
])
class WorkerStub {
  static instances: WorkerStub[] = []
  readonly terminate = vi.fn()
  readonly postMessage = vi.fn<(request: SimulationRequest, transfer: Transferable[]) => void>()
  onmessage?: (e: { data: SimulationReply }) => void
  constructor() {
    WorkerStub.instances.push(this)
  }
  emit(data: SimulationReply) {
    this.onmessage?.({ data })
  }
}

describe('physics worker ownership', () => {
  beforeEach(() => {
    WorkerStub.instances = []
    vi.useFakeTimers()
    vi.stubGlobal('Worker', WorkerStub)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('initializes on demand, reuses only the idle worker, and terminates after idle', async () => {
    const c = new PhysicsClient()
    expect(WorkerStub.instances).toHaveLength(0)
    await expect(c.run(doc, { steps: 0 })).rejects.toThrow('fixed steps')
    expect(WorkerStub.instances).toHaveLength(0)
    const onProgress = vi.fn()
    const pending = c.run(doc, { steps: 1, onProgress })
    const worker = WorkerStub.instances[0]
    expect(c.busy).toBe(true)
    expect(worker.postMessage.mock.calls[0][0].steps).toBe(1)
    await expect(c.run(doc)).rejects.toThrow('already running')
    worker.emit({ kind: 'progress', fraction: 0.25 })
    expect(onProgress).toHaveBeenCalledWith(0.25)
    const result = await runSimulation(doc, { steps: 1 })
    worker.emit({ kind: 'result', result })
    expect(await pending).toBe(result)
    const again = c.run(doc, { steps: 1 })
    worker.emit({ kind: 'result', result })
    expect(await again).toBe(result)
    expect(c.stats()).toEqual({ workers: 1, workersStarted: 1, busy: false })
    await vi.advanceTimersByTimeAsync(30_001)
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(c.stats().workers).toBe(0)
    c.dispose()
  })
  it('cancels the current worker, ignores late replies, and starts clean after reset', async () => {
    const c = new PhysicsClient()
    const controller = new AbortController()
    const pending = c.run(doc, { signal: controller.signal })
    const original = WorkerStub.instances[0]
    const late = original.onmessage!
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(original.terminate).toHaveBeenCalledOnce()
    await expect(c.run(doc, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    const next = c.run(doc)
    late({ data: { kind: 'error', message: 'old worker' } })
    expect(c.busy).toBe(true)
    c.cancel()
    await expect(next).rejects.toMatchObject({ name: 'AbortError' })
    const final = c.run(doc)
    c.dispose()
    await expect(final).rejects.toMatchObject({ name: 'AbortError' })
    await expect(c.run(doc)).rejects.toThrow('closed')
    expect(c.stats()).toEqual({ workers: 0, workersStarted: 3, busy: false })
  })
  it('surfaces a worker error and bounds a stuck WASM call', async () => {
    const c = new PhysicsClient()
    const pending = c.run(doc)
    WorkerStub.instances[0].emit({ kind: 'error', message: 'invalid collider' })
    await expect(pending).rejects.toThrow('invalid collider')
    const stuck = expect(c.run(doc)).rejects.toThrow('30 seconds')
    await vi.advanceTimersByTimeAsync(MAX_RUN_MS)
    await stuck
    expect(WorkerStub.instances.every((w) => w.terminate.mock.calls.length === 1)).toBe(true)
    expect(c.busy).toBe(false)
    c.dispose()
  })
})

it('aborts an in-process run and reconstructs initial conditions without reusing the failed world', async () => {
  const controller = new AbortController()
  const opts = {
    steps: 120,
    signal: controller.signal,
    onProgress: (f: number) => {
      if (f > 0) controller.abort()
    },
  }
  await expect(runSimulation(doc, opts)).rejects.toMatchObject({ name: 'AbortError' })
  await expect(runSimulation(doc, opts)).rejects.toMatchObject({ name: 'AbortError' })
  const fresh = await runSimulation(doc, { steps: 1 })
  expect(fresh.bake.tracks[0].values[2]).toBe(0)
  expect(fresh.states[0].position[2]).toBeGreaterThan(-1)
})
