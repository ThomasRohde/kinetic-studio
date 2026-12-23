import { expect, it, vi } from 'vitest'
import { createDocument } from '../core'
import { Production } from './service'

it('never moves a pending save to a later session', async () => {
  const doc = createDocument('Crate', 'p')
  let abort = new AbortController()
  const save = vi.fn()
  const unattended = {
    get signal() {
      return abort.signal
    },
    started: 1,
    save,
  }
  const production = new Production({ doc, unattended, notify() {} } as never)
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
  const result = expect(pending).rejects.toThrow('stopped')
  abort.abort(Error('stopped'))
  abort = new AbortController()
  unattended.started = 2
  hashed(new ArrayBuffer(1))
  await result
  expect(save).not.toHaveBeenCalled()
  production.dispose()
})
