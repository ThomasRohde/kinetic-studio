import { describe, it, expect } from 'vitest'
import { applyCommands as edit, createDocument, type SceneDocument, type Command, type Vec3 } from './index'
import { evaluate, worldMatrices } from './motion'
import { parseDocument, serializeDocument } from './document'

const base = edit(createDocument(), [
  {
    op: 'create',
    node: { id: 'rig', name: 'Rig', position: [130, 52, 2], rotation: [-55, 2, 12], scale: [2, 0.75, 0.4] },
  },
  {
    op: 'create',
    node: {
      id: 'arm',
      name: 'Arm',
      parentId: 'rig',
      position: [0, -10, 11],
      pivot: [8, 9, 10],
      rotation: [12, 43, 32],
      scale: [2, 2, 2],
    },
  },
  {
    op: 'create',
    node: {
      id: 'mast',
      name: 'Mast',
      parentId: 'rig',
      position: [-6, 32, 1],
      pivot: [8, 2, -1],
      rotation: [-54, 17, 28],
      scale: [3, 3, 3],
    },
  },
  {
    op: 'create',
    node: {
      id: 'pivot',
      name: 'Carrier',
      parentId: 'arm',
      position: [11, 0, 9],
      rotation: [721, -54, -512],
      pivot: [1, 6, 9],
      scale: [1, 0.2, 0.4],
    },
  },
  {
    op: 'create',
    node: {
      id: 'post',
      name: 'Witness',
      parentId: 'pivot',
      position: [4, 0, 0],
      geometry: { kind: 'box', width: 1, depth: 4, height: 3 },
      mirror: 'y',
    },
  },
  { op: 'attachment', attachment: { id: 'socket', targetId: 'post', position: [1, 2, -3] } },
])
const change: Command = { op: 'reparent', id: 'pivot', parentId: 'mast' }
const moved = (d: SceneDocument) => d.nodes.find((n) => n.id === 'pivot')!
function same(a: SceneDocument, b: SceneDocument) {
  const x = worldMatrices(a),
    y = worldMatrices(b)
  for (const id of ['pivot', 'post']) {
    for (const [i, n] of x.get(id)!.elements.entries()) expect(y.get(id)!.elements[i]).toBeCloseTo(n, 8)
  }
  expect(b.attachments).toEqual(a.attachments)
}
describe('reparent in the rest frame', () => {
  it('cancels a shared nonuniform ancestor, keeps pivots, pins, winding and the whole mirrored subtree', () => {
    const result = edit(base, [change])
    expect(moved(result)).toMatchObject({ parentId: 'mast', pivot: [1, 6, 9] })
    expect(moved(result).rotation[0]).toBeGreaterThan(540)
    same(base, result)
    same(base, parseDocument(serializeDocument(result)))
    same(base, edit(result, [{ op: 'reparent', id: 'pivot', parentId: 'arm' }]))
  })
  it('uses the entire transaction so far, preserving orientation near both XYZ poles and on crossing them', () => {
    for (const angle of [90, -90, 89.999999, -89.999999, 90.0000001, -90.0000001, 116, -150, 210]) {
      const stage: Command[] = [
        { op: 'update', id: 'rig', patch: { rotation: [0, 0, 0], scale: [1, 1, 1] } },
        { op: 'update', id: 'arm', patch: { rotation: [4, 0, 0] } },
        { op: 'update', id: 'pivot', patch: { rotation: [22, angle, -57] } },
      ]
      const result = edit(base, [...stage, { op: 'reparent', id: 'pivot', parentId: null }])
      same(edit(base, stage), result)
    }
  })
  it('preserves arbitrary noncommuting rigid parent orientations and pivot offsets', () => {
    const angles = (i: number): Vec3 => [((i * 79) % 365) - 147, ((i * 193) % 496) - 100, (i * 129) % 502]
    for (let i = 1; i <= 128; i++) {
      const d = edit(base, [
        { op: 'update', id: 'arm', patch: { rotation: angles(i) } },
        { op: 'update', id: 'mast', patch: { rotation: angles(3 * i) } },
        { op: 'update', id: 'pivot', patch: { rotation: angles(4 * i) } },
      ])
      same(d, edit(d, [change]))
    }
  })
  it('keeps keyed channels and motion local to their new parent', () => {
    const d = edit(base, [
      { op: 'motion', motion: { id: 'raise', targetId: 'mast', kind: 'spin', axis: 'x', speed: 52 } },
      {
        op: 'motion',
        motion: {
          id: 'travel',
          targetId: 'pivot',
          kind: 'keys',
          property: 'position',
          axis: 'x',
          keys: [
            { time: 0, value: 11 },
            { time: 1, value: 31 },
          ],
        },
      },
    ])
    const next = edit(d, [change])
    expect(next.motions).toBe(d.motions)
    expect(evaluate(next, 0.5).transforms.get('pivot')!.position[0]).toBeCloseTo(21, 8)
    expect(evaluate(next, 1).transforms.get('mast')!.rotation[0]).toBe(-2)
    same(
      base,
      edit(next, [
        { op: 'removeMotion', id: 'raise' },
        { op: 'removeMotion', id: 'travel' },
      ]),
    )
  })
  it('rejects shear, missing parents, cycles, out-of-range scales and linked-child changes atomically', () => {
    const raw = serializeDocument(base)
    expect(() => edit(base, [{ op: 'reparent', id: 'pivot', parentId: null }])).toThrow(/shear/)
    expect(() => edit(base, [{ op: 'reparent', id: 'pivot', parentId: 'post' }])).toThrow(/cycle/)
    expect(() => edit(base, [{ op: 'reparent', id: 'pivot', parentId: 'lost' }])).toThrow(/lost/)
    expect(() =>
      edit(base, [{ op: 'update', id: 'mast', patch: { scale: [1e-5, 1e-5, 1e-5] } }, change]),
    ).toThrow(/scale/)
    expect(serializeDocument(base)).toBe(raw)
    const linked = edit(base, [
      { op: 'defineAssembly', id: 'port', rootId: 'pivot' },
      { op: 'instantiate', id: 'copy', definitionId: 'port' },
    ])
    expect(() => edit(linked, [{ op: 'reparent', id: 'copy:post', parentId: null }])).toThrow(/linked/)
  })
})
