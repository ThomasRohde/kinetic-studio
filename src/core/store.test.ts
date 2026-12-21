import { describe, expect, it, vi } from 'vitest'
import {
  applyCommands,
  createDocument,
  MAX_DOCUMENT_BYTES,
  MAX_HISTORY,
  MAX_HISTORY_BYTES,
  SceneStore,
  type Command,
  type PreparedEdit,
} from './index'
import { snapshotBytes } from './document'

const box: Command = {
  op: 'create',
  node: { id: 'a', name: 'Part A', geometry: { kind: 'box', width: 10, depth: 3, height: 5 } },
}
const edit: Command = { op: 'update', id: 'a', patch: { name: 'Revised' } }
const base = applyCommands(createDocument(), [box, { op: 'create', node: { id: 'b', name: 'Part B' } }])
const expected = { expectedProjectId: base.id, expectedRevision: base.revision }
const agent = { ...expected, actor: 'agent' as const, label: 'Rename a part' }
function stagedEdit(cameraGesture?: () => boolean) {
  const stage = { commit: vi.fn(), cleanup: vi.fn() }
  let release!: () => void
  const pending = new Promise<PreparedEdit>((resolve) => {
    release = () => resolve(stage)
  })
  const store = new SceneStore(
    base,
    (candidate) => (candidate.nodes[0].name === 'Revised' ? pending : undefined),
    cameraGesture,
  )
  return { store, stage, release }
}

describe('shared history and transaction boundary', () => {
  it('rejects a stalled transaction and cleans a late response without blocking retries', async () => {
    vi.useFakeTimers()
    try {
      const { store, stage, release } = stagedEdit()
      const op = expect(store.apply([edit], { ...agent, timeoutMs: 100 })).rejects.toMatchObject({
        code: 'timeout',
        details: { phase: 'transaction' },
      })
      await vi.advanceTimersByTimeAsync(100)
      await op
      expect(store.busy).toBe(false)
      expect(store.getSnapshot()).toEqual(base)
      expect(store.history).toHaveLength(0)
      const changed = await store.apply([{ op: 'rename', name: 'New project name' }], agent)
      release()
      await Promise.resolve()
      expect(stage.cleanup).toHaveBeenCalledOnce()
      expect(stage.commit).not.toHaveBeenCalled()
      expect(store.getSnapshot()).toBe(changed)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('checks and disposes dry runs while preserving selections and history', async () => {
    const { store, stage, release } = stagedEdit()
    const original = store.getSnapshot()
    const op = store.preview([edit, { op: 'select', ids: ['b'] }], agent)
    release()
    expect((await op).nodes[0].name).toBe('Revised')
    expect(stage.cleanup).toHaveBeenCalledOnce()
    expect(stage.commit).not.toHaveBeenCalled()
    expect(store.getSnapshot()).toBe(original)
    expect(store.canUndo).toBe(false)
    await expect(store.preview([edit], { ...agent, expectedRevision: 9 })).rejects.toMatchObject({
      code: 'stale',
    })
  })
  it('protects the manual view against a camera lane change during or just after orbit', async () => {
    let active = true
    const { store, stage, release } = stagedEdit(() => active)
    const shot: Command = {
      op: 'motion',
      motion: {
        id: 'framing',
        kind: 'keys',
        targetId: '$camera',
        property: 'cameraPosition',
        keys: [{ time: 0, value: [30, -30, 12] }],
      },
    }
    await expect(store.apply([shot], agent)).rejects.toMatchObject({ code: 'conflict' })
    active = false
    const pending = store.apply([edit, shot], agent)
    // The operator completed a drag during geometry preparation.
    store.setCamera({ ...base.camera, fov: 52 })
    release()
    await expect(pending).rejects.toMatchObject({ code: 'stale' })
    expect(stage.cleanup).toHaveBeenCalledOnce()
    expect(store.getSnapshot().camera.fov).toBe(52)
    await store.apply([shot], agent)
    active = true
    await expect(store.undo({ actor: 'agent' })).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      store.apply([{ op: 'removeMotion', id: 'framing' }], { actor: 'agent' }),
    ).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      store.apply([{ op: 'motion', motion: { id: 'other', targetId: 'a', kind: 'spin', speed: 14 } }], {
        actor: 'agent',
      }),
    ).resolves.toBeDefined()
  })
  it('lets a human gesture win even if it starts while an agent camera edit is being prepared', async () => {
    let active = false
    const { store, stage, release } = stagedEdit(() => active)
    const patch: Command = { op: 'camera', patch: { target: [0, 0, 14] } }
    const pending = store.apply([edit, patch], agent)
    active = true
    release()
    await expect(pending).rejects.toMatchObject({ code: 'conflict' })
    expect(stage.commit).not.toHaveBeenCalled()
    expect(stage.cleanup).toHaveBeenCalledOnce()
    await expect(store.apply([patch], agent)).rejects.toMatchObject({ code: 'conflict' })
    expect(store.getSnapshot()).toEqual(base)
    expect(store.history).toHaveLength(0)
    await expect(store.apply([edit], agent)).resolves.toMatchObject({ revision: base.revision + 1 })
    active = false
    await expect(store.apply([patch], { actor: 'agent' })).resolves.toMatchObject({
      camera: { target: [0, 0, 14] },
    })
    active = true
    await expect(store.undo({ actor: 'agent' })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('publishes the whole batch after preparation, preserving selection and orbit while pending', async () => {
    const { store, stage, release } = stagedEdit()
    const notify = vi.fn()
    const unsubscribe = store.subscribe(notify)
    const operation = store.apply(
      [
        edit,
        { op: 'select', ids: ['a'] },
        { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'a', speed: 22 } },
      ],
      agent,
    )
    expect(store.busy).toBe(true)
    expect(store.getSnapshot()).toEqual(base)
    expect(store.canUndo).toBe(false)
    expect(stage.commit).not.toHaveBeenCalled()
    store.select(['b', 'b'])
    store.setCamera({ ...base.camera, fov: 40 })
    release()
    const doc = await operation
    expect(doc.nodes[0].name).toBe('Revised')
    expect(doc.motions).toHaveLength(1)
    expect(doc.selection).toEqual(['b'])
    expect(doc.camera.fov).toBe(40)
    expect(doc.revision).toBe(base.revision + 1)
    expect(stage.commit).toHaveBeenCalledTimes(1)
    expect(stage.cleanup).not.toHaveBeenCalled()
    expect(store.history).toMatchObject([{ actor: 'agent', label: agent.label, revision: doc.revision }])
    expect(store.busy).toBe(false)
    expect(notify).toHaveBeenCalled()
    unsubscribe()
    notify.mockClear()
    store.select([])
    expect(notify).not.toHaveBeenCalled()
  })

  it('prevents a pending agent edit from replacing a newly committed human change', async () => {
    const { store, stage, release } = stagedEdit()
    const op = store.apply([edit], agent)
    const human = await store.apply([{ op: 'update', id: 'a', patch: { name: 'Mine' } }], expected)
    release()
    await expect(op).rejects.toMatchObject({ code: 'stale' })
    expect(stage.cleanup).toHaveBeenCalledTimes(1)
    expect(stage.commit).not.toHaveBeenCalled()
    expect(store.getSnapshot()).toBe(human)
    expect(store.history).toMatchObject([{ actor: 'human' }])
    await expect(store.apply([edit], agent)).rejects.toMatchObject({ code: 'stale' })
    await expect(store.undo({ expectedProjectId: 'other' })).rejects.toMatchObject({ code: 'stale' })
    await expect(store.apply([edit], { expectedProjectId: 'other' })).rejects.toMatchObject({ code: 'stale' })
  })

  it('protects the camera when two camera edits overlap', async () => {
    const { store, stage, release } = stagedEdit()
    const op = store.apply([edit, { op: 'camera', patch: { fov: 67 } }], agent)
    store.setCamera({ ...base.camera, fov: 54 })
    release()
    await expect(op).rejects.toMatchObject({ code: 'stale' })
    expect(stage.cleanup).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().camera.fov).toBe(54)
    expect(store.getSnapshot().revision).toBe(base.revision)
  })

  it('does not prepare a malformed batch or publish rejected resources', async () => {
    const prepare = vi.fn(async () => {
      throw new Error('Bad Sculta operation')
    })
    const store = new SceneStore(base, prepare)
    const original = store.getSnapshot()
    await expect(store.apply([edit, { op: 'remove', id: 'missing' }])).rejects.toMatchObject({
      code: 'not_found',
    })
    expect(prepare).not.toHaveBeenCalled()
    await expect(store.apply([edit])).rejects.toThrow('Bad Sculta operation')
    expect(store.getSnapshot()).toBe(original)
    expect(store.canUndo).toBe(false)
    expect(store.busy).toBe(false)
  })

  it('disposes late results after cancellation, including external abort signals', async () => {
    for (const external of [false, true]) {
      const { store, stage, release } = stagedEdit()
      const controller = new AbortController()
      const op = store.apply([edit], { ...agent, signal: controller.signal })
      if (external) controller.abort()
      else store.cancel()
      release()
      await expect(op).rejects.toMatchObject({ code: 'cancelled' })
      expect(stage.cleanup).toHaveBeenCalledTimes(1)
      expect(stage.commit).not.toHaveBeenCalled()
      expect(store.getSnapshot()).toEqual(base)
      expect(store.busy).toBe(false)
    }
    const controller = new AbortController()
    controller.abort()
    await expect(new SceneStore(base).apply([edit], { signal: controller.signal })).rejects.toMatchObject({
      code: 'cancelled',
    })
  })

  it('keeps selection independent of revision history, advances revisions on undo/redo and truncates redo', async () => {
    const store = new SceneStore(base)
    const previous = store.getSnapshot()
    await store.apply([{ op: 'select', ids: ['b'] }])
    expect(store.getSnapshot().revision).toBe(previous.revision)
    expect(store.history).toHaveLength(0)
    const changed = await store.apply([edit], agent)
    expect(changed.nodes[1]).toBe(previous.nodes[1])
    store.select(['a'])
    store.setCamera({ ...base.camera, fov: 60 })
    const undone = await store.undo()
    expect(undone.revision).toBe(changed.revision + 1)
    expect(undone.selection).toEqual(['a'])
    expect(undone.camera.fov).toBe(60)
    expect(undone.nodes).toBe(previous.nodes)
    expect(store.future[0].actor).toBe('agent')
    expect(store.canUndo).toBe(false)
    const redo = await store.redo()
    expect(redo.revision).toBe(undone.revision + 1)
    expect(redo.nodes).toBe(changed.nodes)
    await store.undo()
    await store.apply([{ op: 'rename', name: 'New branch' }])
    expect(store.canRedo).toBe(false)
    await expect(store.redo()).rejects.toMatchObject({ code: 'history' })
  })

  it('does not drop the history entry if reconstructing prior geometry fails', async () => {
    const store = new SceneStore(base, (draft) => {
      if (draft.nodes[0].name === 'Part A') throw Error('Geometry unavailable')
    })
    const changed = await store.apply([edit], agent)
    await expect(store.undo()).rejects.toThrow('Geometry unavailable')
    expect(store.getSnapshot()).toBe(changed)
    expect(store.history).toHaveLength(1)
    expect(store.canRedo).toBe(false)
  })

  it('bounds history and isolates project replacements', async () => {
    const store = new SceneStore(base)
    for (let i = 0; i < MAX_HISTORY + 6; i++) await store.apply([{ op: 'rename', name: 'Project ' + i }])
    expect(store.history).toHaveLength(MAX_HISTORY)
    const current = store.getSnapshot()
    await expect(store.replace({ version: 99 })).rejects.toMatchObject({ code: 'invalid' })
    expect(store.getSnapshot()).toBe(current)
    const restored = await store.replace(base)
    expect(restored.revision).toBe(current.revision + 1)
    expect(store.canUndo).toBe(false)
    expect(store.canRedo).toBe(false)
    const opened = await store.replace(createDocument('Other'))
    expect(opened.id).not.toBe(base.id)
    expect(opened.revision).toBe(0)
    const again = await store.replace(base)
    expect(again.revision).toBe(restored.revision + 1)
    await expect(store.apply([edit], agent)).rejects.toMatchObject({ code: 'stale' })
  })

  it('caps the combined undo and redo budget even when undoing a large insertion', async () => {
    const store = new SceneStore(base)
    const source = '#' + 'x'.repeat(120000) + '\nbox(4,4,4)'
    const batch = (prefix: string): Command[] =>
      Array.from({ length: 10 }, (_, i) => ({
        op: 'create',
        node: { id: prefix + i, name: 'Prototype', geometry: { kind: 'source', source } },
      }))
    await store.apply(batch('a'))
    for (let i = 0; i < MAX_HISTORY; i++) await store.apply([{ op: 'rename', name: 'v' + i }])
    expect(store.history.length).toBeGreaterThan(20)
    expect(store.history.length).toBeLessThan(MAX_HISTORY)
    await store.apply(batch('b'))
    await store.undo()
    expect(store.canRedo).toBe(true)
    expect(store.historyBytes).toBeLessThanOrEqual(MAX_HISTORY_BYTES)
    await store.redo()
    expect(store.historyBytes).toBeLessThanOrEqual(MAX_HISTORY_BYTES)
  })

  it('records explicit camera edits and protects manual orbit on undo of unrelated edits', async () => {
    const store = new SceneStore(base)
    const motion = await store.apply([{ op: 'camera', patch: { position: [25, 100, 60] } }])
    expect(motion.camera.position).toEqual([25, 100, 60])
    expect((await store.undo()).camera).toEqual(base.camera)
    expect((await store.redo()).camera).toEqual(motion.camera)
    await store.apply([edit])
    store.setCamera({ ...motion.camera, position: [10, 8, 2] })
    expect((await store.undo()).camera.position).toEqual([10, 8, 2])
    expect((await store.redo()).camera.position).toEqual([10, 8, 2])
  })

  it('keeps a near-limit project reopenable across camera, selection and pending merges', async () => {
    const full = 'cyl(2, 2)'.padEnd(131072)
    const nodes = Array.from({ length: 128 }, (_, i) => ({
      ...base.nodes[0],
      id: 'test' + i,
      name: 'Piñón',
      geometry: { kind: 'source' as const, source: i === 127 ? '' : full },
    }))
    const project = { ...base, nodes: [...base.nodes, ...nodes] }
    const room = MAX_DOCUMENT_BYTES - 6 - Buffer.byteLength(JSON.stringify(project))
    nodes[127].geometry.source = full.slice(0, room)
    const stage = { commit: vi.fn(), cleanup: vi.fn() }
    const store = new SceneStore(project, async () => stage)
    expect(snapshotBytes(store.getSnapshot())).toBe(MAX_DOCUMENT_BYTES - 6)
    expect(() => store.setCamera({ ...base.camera, position: [110.123456789, -155, 110] })).toThrow('16 MiB')
    const edit = store.apply([{ op: 'rename', name: base.name + '....' }])
    store.select(['a'])
    await expect(edit).rejects.toThrow('16 MiB')
    expect(stage.commit).not.toHaveBeenCalled()
    expect(stage.cleanup).toHaveBeenCalledOnce()
    expect(store.getSnapshot().selection).toEqual(['a'])
    const exact = await store.apply([{ op: 'rename', name: base.name + '...' }])
    expect(snapshotBytes(exact)).toBe(MAX_DOCUMENT_BYTES)
    expect(() => store.select(['a', 'b'])).toThrow('16 MiB')
    expect(store.getSnapshot()).toBe(exact)
  })
})
