import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, parseDocument, serializeDocument, snapshotBytes } from './document'
import { palette, resolvedMaterial } from './materials'
import { surfacePatch, similar } from './selection'
import { SceneStore } from './store'
import type { Command, SceneDocument } from './schema'

const base = createDocument('Left and right', 'pair')
const paint = { color: '#ffee00', roughness: 0.21, metalness: 0.33, clearcoat: 0.8 }
const geometry = { kind: 'box', width: 4, height: 3, depth: 2 } as const
const kit: Command[] = [
  { op: 'create', node: { id: 'b', name: 'Follower', sourceId: 'a', mirror: 'x' } },
  { op: 'create', node: { id: 'a', name: 'Source', geometry, materialId: 'paint' } },
  { op: 'create', node: { id: 'c', name: 'Sculta', sourceId: 'a', material: null } },
  { op: 'create', node: { id: 'd', name: 'Another', sourceId: 'a', materialId: 'paint' } },
  { op: 'material', id: 'paint', material: paint },
]
const assembly = applyCommands(base, kit)
const read = (d: SceneDocument) => d.nodes.map((n) => resolvedMaterial(d, n))
describe('Library, follower and native finish', () => {
  it('serializes one table and resolves a forward-referenced source without touching its siblings', () => {
    const text = serializeDocument(assembly)
    expect(text.match(/#ffee00/g)).toHaveLength(1)
    expect(snapshotBytes(assembly)).toBe(new TextEncoder().encode(text).length)
    const d = parseDocument(text)
    expect(d.version).toBe(3)
    expect(read(d)).toEqual([d.materials![0], d.materials![0], null, d.materials![0]])
    expect(similar(d, 'material', d.nodes[0])).toEqual(['a', 'd', 'b'])
    expect(() => parseDocument({ ...d, version: 2 })).toThrow(/version 3/)
    expect(() => parseDocument({ ...d, materials: [...d.materials!, ...d.materials!] })).toThrow(
      /Duplicate material/,
    )
    expect(() => parseDocument({ ...d, nodes: d.nodes.map((n) => ({ ...n, material: paint })) })).toThrow(
      /inherit|materialId/,
    )
  })
  it('promotes libraries that outgrow the 2.2 limit even when there are no parts', () => {
    const materials = Array.from({ length: 4000 }, (_, i) => ({ ...paint, shared: 'finish-' + i }))
    const legacy = parseDocument({ ...base, version: 3, materials })
    expect(legacy.version).toBe(3)
    const next = applyCommands(legacy, [{ op: 'material', id: 'extra', material: paint }])
    expect(next.version).toBe(4)
    expect(next.materials).toHaveLength(4001)
    expect(parseDocument(serializeDocument(next)).materials).toEqual(next.materials)
    expect(() => parseDocument({ ...next, version: 3 })).toThrow(/version 4/)
  })
  it('keeps 2.1 inline groups and explicit null exactly through save, promotion and undo', async () => {
    const legacy = applyCommands(base, [
      { op: 'create', node: { id: 'a', name: 'A', geometry, material: { ...paint, shared: 'enamel' } } },
      { op: 'create', node: { id: 'b', name: 'B', sourceId: 'a', material: null } },
    ])
    const copy = parseDocument(serializeDocument(legacy))
    expect(copy.version).toBe(2)
    expect(read(copy)[1]).toBeNull()
    expect(palette(copy).get('enamel')).toEqual({ ...paint, shared: 'enamel' })
    const store = new SceneStore(copy)
    await store.apply([{ op: 'finish', ids: ['b'], materialId: 'enamel' }])
    const now = store.getSnapshot()
    expect(now.materials).toEqual([{ ...paint, shared: 'enamel' }])
    expect(now.nodes.every((n) => n.materialId === 'enamel' && !n.material)).toBe(true)
    await store.undo()
    expect(store.getSnapshot().version).toBe(2)
    expect(read(store.getSnapshot())[1]).toBeNull()
    await store.redo()
    expect(read(store.getSnapshot())[1]).toEqual(now.materials![0])
  })
  it('edits named finishes through an inherited selection and snapshots detaches at the right moment', () => {
    const edited = applyCommands(assembly, surfacePatch(assembly, ['b'], { metalness: 0.7 }, true))
    expect(read(edited).map((m) => m?.metalness)).toEqual([0.7, 0.7, undefined, 0.7])
    expect(edited.nodes[0].inheritMaterial).toBe(true)
    const detached = applyCommands(edited, [
      { op: 'update', id: 'b', patch: { material: { roughness: 0.3 } } },
      { op: 'update', id: 'd', patch: { materialId: null } },
      { op: 'material', id: 'paint', material: { color: '#005511' }, replace: true },
    ])
    expect(read(detached)[0]).toEqual({ ...paint, metalness: 0.7, roughness: 0.3 })
    expect(read(detached)[1]?.color).toBe('#005511')
    expect(read(detached)[3]).toEqual({ ...paint, metalness: 0.7 })
    const back = applyCommands(detached, [
      { op: 'update', id: 'b', patch: { inheritMaterial: true } },
      { op: 'update', id: 'a', patch: { material: null } },
      { op: 'removeMaterial', id: 'paint' },
    ])
    expect(read(back).slice(0, 3)).toEqual([null, null, null])
    expect(back.materials).toBeUndefined()
  })
  it('keeps the finish when separating geometry, invalidates a mirrored pin and rejects partial changes', async () => {
    const p = applyCommands(assembly, [
      {
        op: 'pin',
        pin: {
          id: 'mark',
          name: 'Pin',
          targetId: 'b',
          point: [2, 0, 0],
          normal: [1, 0, 0],
          camera: assembly.camera,
        },
      },
    ])
    const d = applyCommands(p, [{ op: 'update', id: 'b', patch: { geometry, sourceId: null, mirror: null } }])
    expect(d.nodes[0].material).toEqual(paint)
    expect(d.nodes[0].mirror).toBeUndefined()
    expect(d.pins![0].invalidated).toBe(true)
    const store = new SceneStore(assembly)
    const original = store.getSnapshot()
    for (const cmd of [
      { op: 'removeMaterial', id: 'paint' },
      { op: 'material', id: 'paint', material: {} },
      { op: 'material', id: 'spare', material: { maps: { normal: 'missing' } } },
      { op: 'update', id: 'a', patch: { inheritMaterial: true } },
      { op: 'update', id: 'c', patch: { materialId: 'paint', material: null } },
      { op: 'create', node: { id: 'empty', name: 'Group', mirror: 'z' } },
      { op: 'finish', ids: ['a'] },
    ] satisfies Command[]) {
      await expect(store.apply([{ op: 'rename', name: 'nope' }, cmd])).rejects.toThrow()
      expect(store.getSnapshot()).toBe(original)
      expect(store.canUndo).toBe(false)
    }
  })
})
