import { expect, it, vi } from 'vitest'
import { createDocument } from '../core'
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
