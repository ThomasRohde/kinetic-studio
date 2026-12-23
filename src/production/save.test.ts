import { expect, it, vi } from 'vitest'
import { createDocument } from '../core'
import { AssetPool } from '../assets'
import { Production } from './service'

function fixture() {
  const doc = createDocument('Crate', 'p')
  const state = { abort: new AbortController() }
  const save = vi.fn()
  const unattended = {
    get signal() {
      return state.abort.signal
    },
    started: 1,
    save,
  }
  const studio = { doc, unattended, notify() {} }
  const production = new Production(studio as never)
  const blob = new Blob(['x'])
  let hashed = (_: ArrayBuffer) => {}
  blob.arrayBuffer = () => new Promise((resolve) => (hashed = resolve))
  production.jobs.list.push({
    id: 'job',
    projectId: 'p',
    revision: doc.revision,
    format: 'glb',
    status: 'complete',
    estimate: { warnings: ['Check this'] },
    summary: { warnings: ['Check this', 'Over budget'] },
    updated: Date.now(),
    artifact: { blob, name: 'Crate.glb' },
  } as never)
  const pending = production.request({ action: 'save', jobId: 'job' }, new AbortController().signal)
  return { studio, state, unattended, save, production, pending, hash: () => hashed(new ArrayBuffer(1)) }
}

it('never moves a pending save to a later session', async () => {
  const f = fixture()
  const result = expect(f.pending).rejects.toThrow('stopped')
  f.state.abort.abort(Error('stopped'))
  f.state.abort = new AbortController()
  f.unattended.started = 2
  f.hash()
  await result
  expect(f.save).not.toHaveBeenCalled()
  f.production.dispose()
})
it('refuses a result when the project changes during hashing', async () => {
  const f = fixture()
  const result = expect(f.pending).rejects.toMatchObject({ code: 'stale' })
  f.studio.doc = { ...f.studio.doc, revision: f.studio.doc.revision + 1 }
  f.hash()
  await result
  expect(f.save).not.toHaveBeenCalled()
  f.production.dispose()
})
it('writes one file when a repeated save overlaps the first one', async () => {
  const f = fixture()
  f.save.mockResolvedValue({ name: 'Crate.glb', bytes: 1 })
  const again = () => f.production.request({ action: 'save', jobId: 'job' }, new AbortController().signal)
  const warnings = ['Check this', 'Over budget']
  const repeat = expect(again()).rejects.toMatchObject({ code: 'conflict' })
  f.hash()
  await expect(f.pending).resolves.toMatchObject({ saved: 'Crate.glb', warnings })
  await repeat
  await expect(again()).resolves.toMatchObject({ saved: 'Crate.glb', repeated: true, warnings })
  expect(f.save).toHaveBeenCalledOnce()
  f.production.dispose()
})

function live() {
  const doc = createDocument('Crate', 'p')
  const names: string[] = []
  const save = vi.fn(async ({ name, blob }: { name?: string; blob: Blob }) => {
    names.push(name ?? 'Crate')
    return { name: names.at(-1) + '.kinetic.json', bytes: blob.size }
  })
  const session = new AbortController()
  const unattended = { signal: session.signal, started: 1, save }
  const clock = { playing: true, time: 0 }
  const studio = {
    doc,
    unattended,
    notify() {},
    assets: new AssetPool(),
    simulation: {},
    view: { timeline: () => ({ ...clock }) },
  }
  const production = new Production(studio as never)
  const queue = production.jobs as unknown as { pump(): void }
  const call = (args: object, signal = new AbortController().signal) =>
    production.request({ action: 'save', ...args } as never, signal)
  return { production, clock, queue, save, session, call }
}
it('exports and saves in one call and does not repeat the work', async () => {
  const f = live()
  const args = { format: 'project', name: 'crate' }
  await expect(f.call(args)).resolves.toMatchObject({ saved: 'crate.kinetic.json', sourceRevision: 0 })
  f.clock.time = 3
  await expect(f.call(args)).resolves.toMatchObject({ saved: 'crate.kinetic.json', repeated: true })
  expect(f.production.jobs.list).toHaveLength(1)
  expect(f.save).toHaveBeenCalledOnce()
  await expect(f.call({ format: 'wav' })).rejects.toThrow(/jobId, or a format/)
  expect(f.production.jobs.list).toHaveLength(1)
  f.production.dispose()
})
it('returns the running job after the wait, and a later save collects it', async () => {
  vi.useFakeTimers()
  const f = live()
  const hold = vi.spyOn(f.queue, 'pump').mockReturnValue()
  const first = f.call({ format: 'project', name: 'crate' })
  await vi.advanceTimersByTimeAsync(26_000)
  const waiting = (await first) as { jobId: string }
  expect(waiting).toMatchObject({ saved: false, status: 'queued' })
  expect(f.save).not.toHaveBeenCalled()
  hold.mockRestore()
  f.queue.pump()
  const later = f.call({ jobId: waiting.jobId, name: 'crate' })
  await vi.advanceTimersByTimeAsync(1000)
  vi.useRealTimers()
  await expect(later).resolves.toMatchObject({ saved: 'crate.kinetic.json' })
  f.production.dispose()
})
it('stops waiting when the session ends and keeps the job', async () => {
  const f = live()
  vi.spyOn(f.queue, 'pump').mockReturnValue()
  const pending = expect(f.call({ format: 'project' })).rejects.toThrow('ended')
  f.session.abort(Error('ended'))
  await pending
  expect(f.production.jobs.list[0].status).toBe('queued')
  expect(f.save).not.toHaveBeenCalled()
  f.production.dispose()
})
