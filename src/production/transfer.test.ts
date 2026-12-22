import { it, expect } from 'vitest'
import type { SceneDocument } from '../core/schema'
import type { Job } from './jobs'
import { identity, Transfer, type Scope } from './transfer'

function sample() {
  const doc = { id: 'one', revision: 4 } as SceneDocument
  const t = new Transfer(() => doc)
  const scope: Scope = {
    recipient: 'host',
    key: crypto.randomUUID(),
    format: 'game',
    maxBytes: 7,
    expires: Date.now() + 60000,
    allowPinned: false,
  }
  const job = {
    id: 'job',
    projectId: doc.id,
    revision: 4,
    format: 'game',
    estimate: { feasible: true },
    status: 'complete',
    artifact: { blob: new Blob(['example']), name: 'file.glb' },
  } as Job
  const args = {
    action: 'read' as const,
    recipient: 'host',
    grantKey: scope.key,
    byteOffset: 0,
    byteLength: 4,
  }
  const signal = new AbortController().signal
  return { doc, t, scope, job, args, signal }
}
it('pins the exact bytes with bounded, retryable, sequential reads', async () => {
  const { job, args, signal, t, scope, doc } = sample()
  const request = { ...args, resultId: (await identity(job))!.resultId }
  const read = () => t.read(job, request, signal)
  await expect(read()).rejects.toThrow('denied')
  t.authorize(scope, job)
  for (const [field, value] of Object.entries({
    byteOffset: 1,
    byteLength: 49153,
    recipient: 'visitor',
    grantKey: '',
    resultId: 'old',
  }))
    await expect(t.read(job, { ...request, [field]: value }, signal)).rejects.toThrow('Delivery')
  await expect(t.read({ ...job, id: 'other' }, request, signal)).rejects.toThrow('scope')
  const first = await read()
  expect(await read()).toEqual(first)
  expect(atob(first.data)).toBe('exam')
  const next = await t.read(job, { ...request, byteOffset: 4 }, signal)
  expect(next.complete).toBe(true)
  expect(atob(next.data)).toBe('ple')
  doc.revision++
  await expect(read()).rejects.toThrow('stale')
  t.authorize({ ...scope, allowPinned: true }, job)
  await expect(read()).rejects.toThrow('stale')
  expect(await t.read(job, { ...request, pinned: true }, signal)).toEqual(first)
  doc.id = 'two'
  t.invalidate()
  doc.id = 'one'
  await expect(read()).rejects.toThrow('denied')
})
it('refuses excessive, blocked, expired, revoked, incomplete, cancelled and substituted results', async () => {
  const { t, job, scope, args, signal } = sample()
  for (const changes of [{ maxBytes: 6 }, { format: 'wav' as const }, { expires: 1 }])
    expect(() => t.authorize({ ...scope, ...changes }, job)).toThrow()
  for (const status of ['failed', 'queued', 'cancelled', 'partial'] as const)
    expect(() => t.authorize(scope, { ...job, status })).toThrow('unavailable')
  expect(() =>
    t.authorize(scope, { ...job, rights: { issues: [{ severity: 'block' }] } as Job['rights'] }),
  ).toThrow('rights')
  t.authorize(scope, job)
  const r = { ...args, resultId: (await identity(job))!.resultId }
  await expect(t.read(job, r, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  const pending = t.read(job, r, signal)
  t.revoke()
  await expect(pending).rejects.toThrow('denied')
  t.authorize(scope, job)
  job.artifact!.blob = new Blob(['changed'])
  await expect(t.read(job, r, signal)).rejects.toThrow('changed')
})
