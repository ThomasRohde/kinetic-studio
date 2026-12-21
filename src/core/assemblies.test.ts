import { describe, it, expect } from 'vitest'
import {
  applyCommands as edit,
  createDocument,
  evaluate,
  parseDocument,
  resolvedMaterial,
  serializeDocument,
  SceneStore,
  type Command,
  type SceneDocument,
} from './index'
import { snapshotBytes } from './document'
import { sourceIndex, parametricVariant } from '../geometry/patches'
import { impact } from './impact'

const base = edit(createDocument(), [
  { op: 'create', node: { id: 'car', name: 'Carriage' } },
  {
    op: 'create',
    node: { id: 'hub', name: 'Bearing', parentId: 'car', position: [-6, 1, 3], pivot: [0, 1, 0] },
  },
  { op: 'material', id: 'gold', material: { color: '#ffbb44' } },
  { op: 'material', id: 'black', material: { color: '#222222' } },
  {
    op: 'create',
    node: {
      id: 'disc',
      name: 'Plate',
      geometry: { kind: 'cylinder', radius: 8, height: 2 },
      parentId: 'hub',
      materialId: 'gold',
      position: [2, 0, 1],
    },
  },
  {
    op: 'create',
    node: { id: 'washer', name: 'Spare', parentId: 'hub', sourceId: 'disc', position: [5, 0, 2] },
  },
  { op: 'motion', motion: { id: 'turn', targetId: 'hub', kind: 'spin', axis: 'z', speed: 22 } },
  {
    op: 'motion',
    motion: { id: 'driven', targetId: 'disc', kind: 'link', sourceId: 'hub', axis: 'z', ratio: -2 },
  },
  { op: 'attachment', attachment: { id: 'hole', position: [2, 0, 1], targetId: 'disc' } },
  { op: 'defineAssembly', id: 'bearing', rootId: 'hub' },
  {
    op: 'instantiate',
    id: 'spare',
    definitionId: 'bearing',
    parentId: 'car',
    position: [6, 1, 3],
    mirror: 'x',
  },
  { op: 'defineAssembly', id: 'truck', rootId: 'car' },
  { op: 'instantiate', id: 'trailer', definitionId: 'truck', position: [0, 45, 0], phase: 8 },
])
const get = (d: SceneDocument, id: string) => d.nodes.find((n) => n.id === id)!
const update: Command = { op: 'update', id: 'disc', patch: { position: [4, 0, 1] } }
describe('linked subsystems', () => {
  it('updates 432 moving wheel assemblies under 72 carriers and preserves unrelated identity on selection', () => {
    const bank: Command[] = [
      { op: 'create', node: { id: 'rail', name: 'Rail' } },
      { op: 'create', node: { id: 'wheel', name: 'Wheel', parentId: 'rail' } },
      {
        op: 'create',
        node: {
          id: 'rim',
          name: 'Rim',
          parentId: 'wheel',
          geometry: { kind: 'cylinder', radius: 8, height: 2 },
        },
      },
      { op: 'motion', motion: { kind: 'spin', id: 'turn', targetId: 'wheel', speed: 52, axis: 'z' } },
      { op: 'attachment', attachment: { id: 'pin', targetId: 'wheel', position: [8, 0, 0] } },
    ]
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4
      bank.push({
        op: 'create',
        node: {
          id: 'bolt' + i,
          name: 'Bolt',
          parentId: 'wheel',
          position: [6 * Math.cos(a), 6 * Math.sin(a), 1.5],
          ...(i
            ? { sourceId: 'bolt0' }
            : { geometry: { kind: 'cylinder' as const, radius: 0.6, height: 1 } }),
        },
      })
    }
    bank.push({ op: 'defineAssembly', id: 'drive', rootId: 'wheel' })
    for (let i = 1; i < 6; i++)
      bank.push({
        op: 'instantiate',
        id: 'w' + i,
        definitionId: 'drive',
        parentId: 'rail',
        mirror: i % 2 ? 'x' : undefined,
        position: [i * 20, 0, 0],
      })
    bank.push({ op: 'defineAssembly', id: 'carrier', rootId: 'rail' })
    for (let i = 1; i < 72; i++)
      bank.push({
        op: 'instantiate',
        id: 'r' + i,
        definitionId: 'carrier',
        phase: i,
        position: [0, i * 20, 0],
      })
    const d = edit(createDocument(), bank)
    expect(d.nodes).toHaveLength(4392)
    expect(d.motions).toHaveLength(432)
    expect(d.attachments).toHaveLength(432)
    const id = 'r71:w5:bolt7'
    const selected = edit(d, [{ op: 'select', ids: [id] }])
    expect(selected.nodes).toBe(d.nodes)
    expect(selected.motions).toBe(d.motions)
    const changed = edit(selected, [{ op: 'update', id: 'bolt7', patch: { position: [2, 5, 1.7] } }])
    expect(get(changed, id)).toMatchObject({ sourceId: 'bolt0', position: [-2, 5, 1.7] })
    expect(get(changed, 'r71:w5:bolt5')).toBe(get(d, 'r71:w5:bolt5'))
    const used = impact(changed, [{ kind: 'node', id: 'bolt7' }]).uses.filter(
      (link) => link.role === 'master member',
    )
    expect(used).toHaveLength(431)
    const reopened = parseDocument(serializeDocument(changed))
    expect(snapshotBytes(reopened)).toBe(snapshotBytes(changed))
    expect(evaluate(reopened, 5.25).transforms.get('r71:w5')).toEqual(
      evaluate(changed, 5.25).transforms.get('r71:w5'),
    )
  }, 15000)
  it('shares identical variants and rejects oversized derived source before a full expansion', () => {
    const source = 'param R = 8\nbody = cyl(R, 2)\n#' + 'x'.repeat(120000)
    const commands: Command[] = [
      { op: 'create', node: { id: 'die', name: 'Die' } },
      {
        op: 'create',
        node: { id: 'face', name: 'Face', parentId: 'die', geometry: { kind: 'source', source } },
      },
      { op: 'defineAssembly', id: 'block', rootId: 'die' },
    ]
    for (let i = 0; i < 144; i++)
      commands.push({ op: 'instantiate', definitionId: 'block', id: 'b' + i, parameters: { face: { R: 9 } } })
    const d = edit(createDocument(), commands.slice(0, 5))
    expect(get(d, 'b0:face').geometry).toBe(get(d, 'b1:face').geometry)
    expect(() => edit(d, commands.slice(5))).toThrow(/Linked parts exceed the 16 MiB/)
    expect(d.nodes).toHaveLength(6)
  })
  it('detaches the current expansion atomically and refuses stray children inside it', () => {
    const d = edit(base, [
      update,
      { op: 'instantiate', id: 'quick', definitionId: 'bearing' },
      { op: 'detachAssembly', id: 'quick' },
      { op: 'update', id: 'quick:disc', patch: { name: 'Spun out' } },
    ])
    expect(get(d, 'quick:disc')).toMatchObject({
      name: 'Spun out',
      geometry: { kind: 'cylinder' },
      position: [4, 0, 1],
    })
    expect(parseDocument(serializeDocument(d))).toEqual(d)
    expect(() =>
      edit(d, [{ op: 'create', node: { id: 'loose', name: 'Loose', parentId: 'spare:disc' } }]),
    ).toThrow(/subtree/)
    expect(impact(base, [{ kind: 'node', id: 'hub' }]).uses).toContainEqual({
      from: { kind: 'node', id: 'trailer:hub' },
      to: { kind: 'node', id: 'hub' },
      role: 'master member',
    })
  })
  it('reflects semantic points and collision centers as polar vectors and joint axes as axial vectors', () => {
    const d = edit(base, [
      {
        op: 'update',
        id: 'disc',
        patch: {
          semantic: {
            point: [1, 2, 3],
            jointAxis: [0, 0, 1],
            proxies: [{ kind: 'box', size: [1, 1, 1], position: [2, 0, 0], rotation: [30, 0, 40] }],
          },
        },
      },
    ])
    expect(get(d, 'spare:disc').semantic).toMatchObject({
      point: [-1, 2, 3],
      jointAxis: [0, 0, -1],
      proxies: [{ kind: 'box', position: [-2, 0, 0], rotation: [30, 0, -40] }],
    })
  })
  it('propagates through nested definitions and preserves identity, hand, pivots, drivers and ports', () => {
    expect(base.version).toBe(4)
    expect(get(base, 'trailer:spare:disc')).toMatchObject({
      sourceId: 'disc',
      mirror: 'x',
      position: [-2, 0, 1],
    })
    expect(get(base, 'spare').pivot).toEqual([0, 1, 0])
    expect(base.attachments?.find((a) => a.id === 'trailer:spare:hole')).toMatchObject({
      targetId: 'trailer:spare:disc',
      position: [-2, 0, 1],
    })
    const poses = evaluate(base, 3).transforms
    expect(poses.get('hub')!.rotation[2]).toBe(66)
    expect(poses.get('spare')!.rotation[2]).toBe(-66)
    expect(poses.get('spare:disc')!.rotation[2]).toBe(132)
    expect(poses.get('trailer:hub')!.rotation[2]).toBe(74)
    const changed = edit(base, [update])
    expect(get(changed, 'trailer:spare:disc').position).toEqual([-4, 0, 1])
    expect(snapshotBytes(changed)).toBe(new TextEncoder().encode(serializeDocument(changed)).length)
    expect(parseDocument(serializeDocument(changed))).toEqual(changed)
    expect(() => parseDocument({ ...base, nodes: base.nodes.filter((n) => n.id !== 'spare:disc') })).toThrow(
      /assembly/i,
    )
  })
  it('handles geometry, material, visibility and phase overrides, history and independent replacement', async () => {
    const store = new SceneStore(base)
    const local = await store.apply([
      {
        op: 'occurrence',
        id: 'spare',
        patch: {
          materials: { disc: 'black' },
          parameters: { disc: { radius: 12 } },
          phase: 10,
          visibility: { washer: false },
        },
      },
    ])
    expect(get(local, 'spare:disc').geometry).toMatchObject({ radius: 12 })
    expect(get(local, 'spare:washer')).toMatchObject({ sourceId: 'spare:disc', visible: false })
    expect(resolvedMaterial(local, get(local, 'trailer:spare:disc'))?.color).toBe('#222222')
    expect(resolvedMaterial(local, get(local, 'disc'))?.color).toBe('#ffbb44')
    expect(evaluate(local, 1).transforms.get('spare')!.rotation[2]).toBe(-32)
    await store.undo()
    expect(get(store.getSnapshot(), 'spare:disc').geometry).toBeNull()
    await store.redo()
    const changed = await store.apply([{ op: 'detachAssembly', id: 'spare' }, update])
    expect(get(changed, 'spare:disc').position).toEqual([-2, 0, 1])
    expect(changed.occurrences?.map((o) => o.id)).toEqual(['trailer'])
    const copy = edit(base, [{ op: 'detachAssembly', id: 'trailer' }])
    expect(get(copy, 'trailer:disc').geometry).toEqual(get(copy, 'disc').geometry)
    expect(get(copy, 'trailer:washer').sourceId).toBe('trailer:disc')
    const replaced = edit(base, [{ op: 'occurrence', id: 'trailer', patch: { definitionId: 'bearing' } }])
    expect(get(replaced, 'trailer:spare:disc')).toBeUndefined()
    expect(get(replaced, 'trailer:disc').sourceId).toBe('disc')
  })
  it('prevents silent destructive edits, stale overrides, cycles, reserved namespaces and dropped tracks', () => {
    expect(() => edit(base, [{ op: 'update', id: 'trailer:hub', patch: { name: 'Bad' } }])).toThrow(/linked/)
    expect(() => edit(base, [{ op: 'remove', id: 'washer' }])).toThrow(/propagate/)
    expect(() => edit(base, [{ op: 'create', node: { id: 'spare:unsafe', name: 'Bad' } }])).toThrow(/linked/)
    expect(() =>
      edit(base, [{ op: 'instantiate', id: 'nested', definitionId: 'truck', parentId: 'hub' }]),
    ).toThrow(/circular/i)
    expect(() =>
      edit(base, [{ op: 'occurrence', id: 'trailer', patch: { materials: { missing: 'black' } } }]),
    ).toThrow(/override/)
    const less = edit(base, [{ op: 'remove', id: 'washer', propagate: true }])
    expect(get(less, 'trailer:spare:washer')).toBeUndefined()
    const removed = edit(base, [{ op: 'remove', id: 'trailer' }])
    expect(removed.attachments?.length).toBe(2)
    expect(removed.motions).toHaveLength(4)
    expect(parseDocument(serializeDocument(removed))).toEqual(removed)
  })
  it('clones internal constraints and attached moving cable geometry', () => {
    const d = edit(createDocument(), [
      { op: 'create', node: { id: 'arm', name: 'Arm' } },
      { op: 'create', node: { id: 'hose', name: 'Line', parentId: 'arm' } },
      { op: 'create', node: { id: 'tip', name: 'Goal', parentId: 'arm', position: [10, 5, 0] } },
      { op: 'attachment', attachment: { id: 'port', targetId: 'tip' } },
      {
        op: 'constraint',
        constraint: {
          id: 'line',
          kind: 'cable',
          targetId: 'hose',
          from: { local: [0, 0, 0] },
          to: { attachmentId: 'port' },
          slack: 2,
          segments: 12,
        },
      },
      { op: 'defineAssembly', rootId: 'arm', id: 'arm.tool' },
      { op: 'instantiate', id: 'other', definitionId: 'arm.tool', position: [0, 20, 0], mirror: 'x' },
    ])
    expect(d.constraints?.[1]).toMatchObject({ targetId: 'other:hose', to: { attachmentId: 'other:port' } })
    expect(get(d, 'other:hose.link000').sourceId).toBe('hose.link000')
    expect(evaluate(d, 1).mechanics?.some((r) => r.status === 'error')).toBe(false)
    expect(parseDocument(serializeDocument(d))).toEqual(d)
  })
})
describe('literal source edits', () => {
  const text = '# 🛞\r\nleft = cyl(8,2)\r\nright = cyl(8,2) | move(0,0,5)'
  const d = edit(createDocument(), [
    {
      op: 'create',
      node: { id: 'axle', name: 'Axle', geometry: { kind: 'source', source: text, scene: true } },
    },
  ])
  const patch = { op: 'patchSource', id: 'axle', find: '8,2', replaceWith: '8,3' } as const
  it('bounds named patches to the exact statement, including pipe continuations', () => {
    const source = '  left = cyl(8,2); right = cyl(8,2)\r\n  | move(1,2,3) # 4,5,6\r\nbox(4,5,6)'
    const updated = edit(d, [
      { op: 'update', id: 'axle', patch: { geometry: { kind: 'source', source, scene: true } } },
    ])
    expect(sourceIndex(source).map((r) => source.slice(r.offset, r.end))).toEqual([
      'left = cyl(8,2)',
      'right = cyl(8,2)\r\n  | move(1,2,3)',
    ])
    expect(() =>
      edit(updated, [{ ...patch, definition: 'right', find: '4,5,6', offset: source.lastIndexOf('4,5,6') }]),
    ).toThrow(/outside/)
    expect(() => edit(updated, [{ ...patch, definition: 'left', find: 'move' }])).toThrow(/outside/)
    const changed = edit(updated, [{ ...patch, definition: 'right', find: '1,2,3', replaceWith: '0,2,3' }])
    expect(get(changed, 'axle').geometry).toMatchObject({ source: source.replace('1,2,3', '0,2,3') })
  })
  it('patches multiple signed constants once, in source order without touching comments or other declarations', () => {
    const source =
      ' # 🛞\r\n param radius = +.2e2 # wax\r\nparam height= -2.\r\nparam other = 2*radius\r\nbody = cyl(radius, height)'
    const shape = { kind: 'source' as const, source }
    expect(parametricVariant(shape, { height: 7, radius: 14.5 })).toMatchObject({
      source: source.replace('+.2e2', '14.5').replace('-2.', '7'),
    })
    expect(() => parametricVariant(shape, { other: 15 })).toThrow(/numeric constant/)
  })
  it('requires a unique match, or explicit in-range offset, leaving the rest byte-identical', async () => {
    const store = new SceneStore(d)
    expect(sourceIndex(text).map((row) => row.line)).toEqual([2, 3])
    await expect(store.apply([patch])).rejects.toMatchObject({ code: 'conflict' })
    await expect(
      store.apply([{ ...patch, definition: 'right', offset: text.indexOf('8,2') }]),
    ).rejects.toMatchObject({ code: 'conflict' })
    const next = await store.apply([{ ...patch, definition: 'right' }])
    expect(get(next, 'axle').geometry).toMatchObject({
      source: text.replace('right = cyl(8,2)', 'right = cyl(8,3)'),
    })
    expect(get(await store.undo(), 'axle').geometry).toMatchObject({ source: text })
    expect(get(await store.redo(), 'axle').geometry).toEqual(get(next, 'axle').geometry)
  })
})
