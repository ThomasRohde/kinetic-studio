import { it, expect, vi } from 'vitest'
import * as T from 'three'
import { createDocument, applyCommands, SceneStore } from '../../core'
import { tools } from '../../agent/tools'
import { sectionEdges } from './draw'
import { inspected, swatch } from './group'
import { captureSchema, planShots } from '../shots'
import { foundry } from '../../examples/foundry'
import type { GeometryDiagnostics } from '../../geometry/protocol'

const g = { kind: 'box' as const, width: 2, height: 2, depth: 2 }
const doc = applyCommands(createDocument(), [
  { op: 'create', node: { id: 'rig', name: 'Rig' } },
  { op: 'create', node: { id: 'p', name: 'Plate', geometry: g, parentId: 'rig' } },
  { op: 'create', node: { id: 'c', name: 'Pin', geometry: g, parentId: 'p', position: [2, 0, 0] } },
  { op: 'create', node: { id: 'q', name: 'Copy', sourceId: 'p', position: [-10, 0, 0] } },
  { op: 'create', node: { id: 'hidden', name: 'Hidden rail', sourceId: 'p', visible: false } },
  { op: 'create', node: { id: 'attached', name: 'Hidden cargo', geometry: g, parentId: 'hidden' } },
  {
    op: 'motion',
    motion: {
      id: 'drive',
      kind: 'keys',
      targetId: 'rig',
      axis: 'x',
      property: 'position',
      keys: [
        { time: 0, value: 0 },
        { time: 4, value: 12 },
      ],
    },
  },
  { op: 'defineAssembly', id: 'platform', rootId: 'rig' },
  {
    op: 'instantiate',
    id: 'slave',
    definitionId: 'platform',
    position: [23, 0, 0],
    parameters: { p: { height: 4 } },
  },
])
const info = (): GeometryDiagnostics => ({
  min: [-1, -1, -1],
  max: [1, 1, 1],
  size: [2, 2, 2],
  parts: 1,
  components: 1,
  vertices: 8,
  triangles: 12,
  volume: 8,
  watertight: true,
  nonManifoldEdges: 0,
  nonManifoldVertices: 0,
  boundaryEdges: 0,
  degenerateFaces: 0,
  warnings: [],
  elapsedMs: 1,
})
it('keeps literal, child, linked and parameter-variant expansion separate, including hidden parents', () => {
  const take = (id: string, scope: 'nodes' | 'subtrees' | 'linked') =>
    inspected(doc, { ids: [id], scope }, info)
  expect([...take('p', 'nodes').lit]).toEqual(['p'])
  expect([...take('p', 'subtrees').lit]).toEqual(['p', 'c'])
  expect(take('slave', 'linked').lit).toEqual(new Set(['p', 'c', 'q', 'slave:p', 'slave:c']))
  expect(take('slave', 'linked').summary.hidden).toBe(2)
  expect(() => take('hidden', 'linked').lit).not.toThrow()
  expect(() => take('attached', 'nodes')).toThrow('visible')
  expect(() => take('rig', 'nodes')).toThrow('subtrees')
  expect(() => inspected(doc, { ids: ['c'], peers: ['rig'] })).toThrow('overlap')
  expect(() => inspected(doc, { section: { normal: [0, 0, 0], offsetMm: 0 } })).toThrow('nonzero')
  expect(() => inspected(doc, { mode: 'clearance', ids: ['q'] })).toThrow('datum')
})
it('tracks enabled driven blades and resolves the reverse path only for a mechanism', () => {
  const d = foundry().reduce((d, b) => applyCommands(d, b.commands), createDocument())
  expect(inspected(d, { ids: ['focus'], scope: 'driven' }).lit.has('blade7')).toBe(true)
  expect(inspected(d, { ids: ['blade3'], scope: 'driven' }).lit.has('barrel')).toBe(false)
  expect(inspected(d, { ids: ['blade3'], scope: 'mechanism' }).lit.has('barrel')).toBe(true)
  const finishes = inspected(d, { ids: ['barrel'], mode: 'materials' }, () => ({
    ...info(),
    regions: [{ part: 'grooves', materialId: 'brass' }],
  })).summary
  expect(finishes.materials[0]).toMatchObject({ name: 'brass', color: swatch('brass') })
})
it('frames the union across a grid, replays a fixed gate and preserves single-frame auto-fit', () => {
  const make = (request: unknown) =>
    planShots(doc, captureSchema.parse(request), undefined, { time: 0 }, info)
  const opts = { views: ['iso', 'right'], times: [0, 4], inspection: { ids: ['p'] }, width: 380, height: 300 }
  const a = make(opts)
  expect(a.cells[0].targetBounds?.center[0]).toBe(1)
  expect(a.cells[2].targetBounds?.center[0]).toBe(13)
  expect(a.cells[2].framing?.center[0]).toBe(7)
  expect(a.cells[0].camera).toEqual(a.cells[2].camera)
  expect(a.cells[1].camera).toEqual(a.cells[3].camera)
  expect(a.workload).toMatchObject({ triangleSamples: 96, pixels: 456000, unknown: 0 })
  const follow = make({ ...opts, fixedFrame: false })
  expect(follow.cells[0].camera).not.toEqual(follow.cells[2].camera)
  const cameras = a.cells.slice(0, 2).map((c) => c.camera)
  const b = make({ ...opts, views: undefined, cameras })
  expect(b.cells.map((c) => c.camera)).toEqual([...cameras, ...cameras])
  expect(() => make({ ...opts, cameras })).toThrow('exact')
})
it('rejects impermissible workloads and explains estimates before acquiring a rendering context', async () => {
  const capture = vi.fn()
  const tool = tools({
    store: new SceneStore(doc),
    diagnostic: () => ({ ...info(), triangles: 400000 }),
    capture,
  }).find((t) => t.name === 'scene_capture')!
  const result = await tool.execute({
    estimate: true,
    inline: true,
    width: 182,
    views: ['front', 'iso'],
    times: [0, 1, 2, 3, 4, 5],
    inspection: { mode: 'shadedWire' },
  })
  expect(result).toMatchObject({
    preview: false,
    workload: { feasible: false, triangleSamples: 24000000, rasterTriangles: 48000000 },
  })
  expect(capture).not.toHaveBeenCalled()
})
it('cuts posed triangles with a signed world plane and produces a closed square of the correct length', () => {
  const mesh = new T.Mesh(new T.BoxGeometry(2, 2, 2))
  mesh.position.set(13, 0, 2)
  mesh.scale.set(2, 3, 4)
  mesh.updateMatrixWorld()
  const edges = sectionEdges([mesh], new T.Plane(new T.Vector3(1, 0, 0), -13))
  let perimeter = 0
  for (let i = 0; i < edges.length; i += 6) {
    expect(edges[i]).toBe(13)
    expect(edges[i + 3]).toBe(13)
    perimeter += Math.hypot(edges[i + 1] - edges[i + 4], edges[i + 2] - edges[i + 5])
  }
  expect(perimeter).toBeCloseTo(28, 5)
  expect(sectionEdges([mesh], new T.Plane(new T.Vector3(1, 0, 0), -16))).toEqual([])
  mesh.geometry.dispose()
  for (const m of [mesh.material].flat()) m.dispose()
})
