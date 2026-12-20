import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { loadSculta } from 'sculta-3d'
import { Studio } from './studio'
import { tools } from './agent/tools'
import { applyCommands, createDocument, type Command } from './core'
import { compileGeometry } from './geometry/compile'

// Replace the WebGL canvas only. Store, tool dispatch, staging, WASM and
// autosave timers are exercised together, with deterministic I/O barriers.
vi.mock('./render/viewport', () => ({
  Viewport: class {
    invalidate() {}
    control() {}
    timeline() {
      return { playing: false, time: 0, speed: 1 }
    }
    reset() {}
    dispose() {}
  },
}))
const engine = await loadSculta()
let studio: Studio
beforeEach(async () => {
  vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} })
  vi.useFakeTimers()
  studio = new Studio(null as never)
  await studio.open(createDocument('Old', 'old'))
  await studio.store.apply([
    { op: 'create', node: { id: 'g', name: 'Group' } },
    { op: 'select', ids: ['g'] },
  ])
})
afterEach(() => {
  studio.dispose()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const agent = (commands: Command[]) =>
  tools({ store: studio.store })
    .find((t) => t.name === 'scene_apply')!
    .execute({ projectId: studio.doc.id, revision: studio.doc.revision, commands })
function delayIO() {
  let release!: () => void
  const pending = new Promise<void>((r) => {
    release = r
  })
  return { release, pending }
}
function stagedMesh() {
  const gate = delayIO()
  vi.spyOn(studio.client, 'compile').mockImplementation(async (def) => {
    await gate.pending
    return compileGeometry(engine, def)
  })
  return gate
}
const next = applyCommands(createDocument('New', 'new'), [
  { op: 'create', node: { id: 'b', name: 'Box', geometry: { kind: 'box', width: 1, height: 1, depth: 1 } } },
])
it('retains a concurrent edit accepted during the outgoing save', async () => {
  const gate = delayIO()
  const saves = vi.spyOn(studio.library, 'save').mockReturnValue(gate.pending)
  const opening = studio.open(next)
  expect(saves.mock.calls[0][0].revision).toBe(1)
  expect((await agent([{ op: 'rename', name: 'Accepted' }])).ok).toBe(true)
  gate.release()
  await expect(opening).rejects.toThrow(/changed while saving/)
  await vi.advanceTimersByTimeAsync(500)
  expect(studio.doc.name).toBe('Accepted')
  expect(studio.store.canUndo).toBe(true)
  expect(saves.mock.calls.at(-1)![0]).toBe(studio.doc)
  expect(studio.storage).toBe('saved')
})
it('schedules a winning edit even when the incoming mesh is still building', async () => {
  const saves = vi.spyOn(studio.library, 'save').mockResolvedValue()
  await studio.save(false)
  const gate = stagedMesh()
  const opening = studio.open(next)
  expect(studio.loading).toBe(true)
  expect((await agent([{ op: 'rename', name: 'Accepted' }])).ok).toBe(true)
  gate.release()
  await expect(opening).rejects.toMatchObject({ code: 'stale' })
  await vi.advanceTimersByTimeAsync(500)
  expect(saves.mock.calls.map(([d]) => [d.id, d.revision])).toEqual([
    ['old', 1],
    ['old', 2],
  ])
  expect(studio.storage).toBe('saved')
})
it('keeps new selection and does not open the wrong source editor after compiling', async () => {
  const gate = stagedMesh()
  const adding = studio.create('source')
  expect(studio.store.busy).toBe(true)
  expect((await agent([{ op: 'select', ids: [] }])).ok).toBe(true)
  gate.release()
  await adding
  expect(studio.doc.nodes).toHaveLength(2)
  expect(studio.doc.selection).toEqual([])
  expect(studio.sheet).toBeUndefined()
})
it('requires a current discard decision when storage is unavailable', async () => {
  vi.spyOn(studio.library, 'save').mockRejectedValue(Error('No storage'))
  const target = createDocument('New', 'new')
  await studio.open(target)
  expect(studio.doc.id).toBe('old')
  expect(studio.sheet).toBe('leaveUnsaved')
  await agent([{ op: 'rename', name: 'Last change' }])
  await expect(studio.leaveUnsaved()).rejects.toThrow(/changed/)
  expect(studio.doc.name).toBe('Last change')
  studio.show()
  await studio.open(target)
  await studio.leaveUnsaved()
  expect(studio.doc.id).toBe('new')
  expect(studio.sheet).toBeUndefined()
})
