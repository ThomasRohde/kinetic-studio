import { describe, expect, it, vi } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import {
  applyCommands,
  createDocument,
  evaluate,
  MAX_PINS,
  MAX_SELECTION_SETS,
  parseDocument,
  SceneStore,
  serializeDocument,
  worldMatrices,
  type Command,
  type Pin,
  type SceneDocument,
} from './index'
import { descendants, GroupTransform, roots, similar, spatialPin, surfacePatch } from './selection'

const gear = { kind: 'gear', teeth: 24, module: 1.75, height: 6, bore: 4 } as const
const warm = { color: '#c67744', roughness: 0.27, metalness: 0.97, clearcoat: 0.1 }
const cool = { color: '#8899a6', roughness: 0.47, metalness: 0.72, clearcoat: 0.5 }
const demo = applyCommands(createDocument('Jig', 'jig'), [
  { op: 'create', node: { id: 'g', name: 'Group', position: [10, 5, 0], rotation: [0, 0, 90] } },
  {
    op: 'create',
    node: { id: 'a', name: 'Master', geometry: gear, parentId: 'g', material: warm, position: [0, 10, 0] },
  },
  { op: 'create', node: { id: 'b', name: 'Linked', sourceId: 'a', material: cool, position: [40, 5, 0] } },
  { op: 'create', node: { id: 'c', name: 'Spare', geometry: gear, material: warm, position: [80, 0, 0] } },
  { op: 'select', ids: ['a', 'b'] },
])
const pin: Pin = {
  id: 'pin',
  name: 'Bore',
  targetId: 'a',
  point: [2, 0, 3],
  normal: [1, 0, 0],
  camera: demo.camera,
}
const origin = (doc: SceneDocument, id: string) =>
  new Vector3()
    .setFromMatrixPosition(worldMatrices(doc).get(id)!)
    .toArray()
    .map((x) => +x.toFixed(7))
const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2)
const unit = new Vector3(1, 1, 1)

describe('selection as collaborative context', () => {
  it('guards a staged edit even after the user restored the same ordered set', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => {
      release = r
    })
    const cleanup = vi.fn(),
      commit = vi.fn()
    const store = new SceneStore(demo, async () => {
      await gate
      return { commit, cleanup }
    })
    const write = store.apply(surfacePatch(demo, demo.selection, { roughness: 0.19 }), {
      expectedSelectionRevision: store.selectionRevision,
    })
    store.select(['b', 'a'])
    store.select(['a', 'b'])
    store.select(['a', 'b'])
    expect(store.selectionRevision).toBe(2)
    release()
    await expect(write).rejects.toMatchObject({ code: 'selection_changed' })
    expect(store.getSnapshot()).toEqual(demo)
    expect(store.canUndo).toBe(false)
    expect(cleanup).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
  })
  it('patches just one mixed field and undoes both materials without stealing a later selection', async () => {
    const store = new SceneStore(demo)
    const update = store.apply(surfacePatch(demo, demo.selection, { roughness: 0.17 }))
    const changed = await update
    expect(changed.nodes.map((n) => n.material)).toEqual([
      null,
      { ...warm, roughness: 0.17 },
      { ...cool, roughness: 0.17 },
      warm,
    ])
    expect(changed.nodes[2].sourceId).toBe('a')
    expect(store.history).toHaveLength(1)
    store.select(['c'])
    const prior = await store.undo()
    expect(prior.nodes).toEqual(demo.nodes)
    expect(prior.selection).toEqual(['c'])
    expect((await store.redo()).nodes).toEqual(changed.nodes)
  })
  it('distinguishes identical recipes, source identity and material', () => {
    const a = demo.nodes[1]
    expect(similar(demo, 'source', a)).toEqual(['b', 'a'])
    expect(similar(demo, 'geometry', a)).toEqual(['b', 'c', 'a'])
    expect(similar(demo, 'material', a)).toEqual(['c', 'a'])
    expect(descendants(demo, ['g'])).toEqual(['g', 'a'])
    expect(roots(demo, ['a', 'g', 'c']).map((n) => n.id)).toEqual(['g', 'c'])
    const solo = applyCommands(demo, [{ op: 'visibility', mode: 'isolate', ids: ['a'] }])
    expect(solo.nodes.filter((n) => n.visible).map((n) => n.id)).toEqual(['g', 'a'])
    expect(applyCommands(solo, [{ op: 'visibility', mode: 'all', ids: [] }]).nodes).toEqual(demo.nodes)
  })
  it('treats a shared finish explicitly and detaches only the requested instance', () => {
    const linked = applyCommands(demo, [
      { op: 'finish', ids: ['a', 'b'], material: { ...warm, shared: 'copper' } },
    ])
    const all = applyCommands(linked, surfacePatch(linked, ['b'], { metalness: 0.55 }, true))
    expect(all.nodes[1].material).toEqual({ ...warm, metalness: 0.55, shared: 'copper' })
    expect(all.nodes[2].material).toEqual(all.nodes[1].material)
    const detached = applyCommands(all, surfacePatch(all, ['a'], { metalness: 0.22 }))
    expect(detached.nodes[1].material).toEqual({ ...warm, metalness: 0.22 })
    expect(detached.nodes[2].material).toEqual(all.nodes[1].material)
  })
  it('applies each pivot policy in world space without moving a selected child twice', () => {
    const rotate = (pivot: 'center' | 'active' | 'individual') =>
      applyCommands(demo, new GroupTransform(demo, 0, undefined, pivot).commands(new Vector3(), spin, unit))
    expect(origin(rotate('center'), 'a')).toEqual([20, -15, 0])
    expect(origin(rotate('center'), 'b')).toEqual([20, 25, 0])
    expect(origin(rotate('active'), 'a')).toEqual([40, -35, 0])
    expect(origin(rotate('active'), 'b')).toEqual([40, 5, 0])
    expect(origin(rotate('individual'), 'a')).toEqual([0, 5, 0])
    const together = applyCommands(demo, [{ op: 'select', ids: ['g', 'a', 'b'] }])
    const move = new GroupTransform(together, 0, undefined).commands(
      new Vector3(6, 7, 8),
      new Quaternion(),
      unit,
    )
    expect(move).toHaveLength(2)
    const shifted = applyCommands(together, move)
    expect(origin(shifted, 'a')).toEqual([6, 12, 8])
    expect(origin(shifted, 'b')).toEqual([46, 12, 8])
  })
  it('keeps pins in local space, invalidates regenerated sources and prunes deleted references', () => {
    const pinned = applyCommands(demo, [
      { op: 'pin', pin },
      { op: 'pin', pin: { ...pin, id: 'linked', targetId: 'b' } },
      { op: 'selectionSet', set: { id: 'pair', name: 'Pair', ids: ['b', 'c'] } },
    ])
    const moved = applyCommands(pinned, [{ op: 'update', id: 'g', patch: { position: [9, 11, 8] } }])
    const hit = spatialPin(moved.pins![0], worldMatrices(moved, evaluate(moved, 0)).get('a')!)
    expect(hit).toMatchObject({ worldPoint: [-1, 13, 11], worldNormal: [0, 1, 0] })
    expect(hit.camera).toEqual(demo.camera)
    const remade = applyCommands(moved, [
      { op: 'update', id: 'a', patch: { geometry: { ...gear, bore: 6 } } },
    ])
    expect(remade.pins?.every((p) => p.invalidated)).toBe(true)
    const warning = spatialPin(remade.pins![1], worldMatrices(remade).get('b')!)
    expect(warning).not.toHaveProperty('worldPoint')
    expect(warning).toHaveProperty('reason')
    const smaller = applyCommands(remade, [{ op: 'remove', id: 'b' }])
    expect(smaller.selectionSets![0].ids).toEqual(['c'])
    expect(smaller.pins).toHaveLength(1)
  })
  it('enforces portable pin and named set caps on the final candidate', () => {
    const addPin = (i: number): Command => ({ op: 'pin', pin: { ...pin, id: 'p' + i } })
    const addSet = (i: number): Command => ({
      op: 'selectionSet',
      set: { id: 's' + i, name: 'Group', ids: ['b'] },
    })
    const full = applyCommands(demo, [
      ...Array.from({ length: MAX_PINS }, (_, i) => addPin(i)),
      ...Array.from({ length: MAX_SELECTION_SETS }, (_, i) => addSet(i)),
    ])
    expect(parseDocument(serializeDocument(full))).toEqual(full)
    expect(() => applyCommands(full, [addPin(MAX_PINS)])).toThrow(/pins/)
    expect(() => applyCommands(full, [addSet(MAX_SELECTION_SETS)])).toThrow(/named selections/)
    expect(
      applyCommands(full, [addSet(MAX_SELECTION_SETS), { op: 'removeSet', id: 's0' }]).selectionSets,
    ).toHaveLength(MAX_SELECTION_SETS)
  })
})
