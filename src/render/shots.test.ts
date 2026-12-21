import { it, expect } from 'vitest'
import { PerspectiveCamera, OrthographicCamera, Vector3 } from 'three'
import { createDocument, applyCommands, evaluate, worldMatrices, type Camera } from '../core'
import { assemblyBounds, dimensions, type Bounds } from '../core/bounds'
import { planShots, captureSchema } from './shots'
import { writeLens } from './lens'
import { tools } from '../agent/tools'
import { SceneStore } from '../core'

const d = applyCommands(createDocument(), [
  { op: 'create', node: { id: 'rig', name: 'Rig', position: [30, 0, 0] } },
  { op: 'create', node: { id: 'hinge', name: 'Hinge', parentId: 'rig', rotation: [0, 0, 90] } },
  {
    op: 'create',
    node: {
      id: 'a',
      name: 'A',
      parentId: 'hinge',
      position: [7, 0, 0],
      geometry: { kind: 'box', width: 4, depth: 2, height: 2 },
    },
  },
  { op: 'create', node: { id: 'b', name: 'B', position: [34, 0, 0], sourceId: 'a' } },
  {
    op: 'create',
    node: { id: 'cover', name: 'Cover', sourceId: 'a', visible: false, position: [0, 300, 0] },
  },
  { op: 'select', ids: ['rig', 'b'] },
  {
    op: 'motion',
    motion: {
      id: 'lift',
      targetId: 'hinge',
      kind: 'keys',
      property: 'position',
      axis: 'z',
      keys: [
        { time: 0, value: 0 },
        { time: 2, value: 2 },
      ],
    },
  },
  {
    op: 'motion',
    motion: {
      id: 'pan',
      targetId: '$camera',
      kind: 'keys',
      property: 'cameraPosition',
      axis: 'x',
      keys: [
        { time: 0, value: 0 },
        { time: 2, value: 200 },
      ],
    },
  },
])
const measure = (): Bounds => ({ min: [-2, -1, -1], max: [2, 1, 1] })
const live = { aspect: 1.55, following: false, camera: { ...d.camera, position: [4, 5, 6] } as Camera }
const make = (a: object) => planShots(d, captureSchema.parse(a), live, { time: 1 }, measure)
it('keeps individual, group, selected and whole-scene world boxes separate', async () => {
  const b = assemblyBounds(d, worldMatrices(d, evaluate(d, 2)), measure)
  expect(dimensions(b.boxes.get('rig'))).toMatchObject({ center: [30, 7, 2], size: [2, 4, 2] })
  expect(dimensions(b.combined(d.selection))).toMatchObject({ min: [29, -1, -1], max: [36, 9, 3] })
  expect(b.scene.max.y).toBe(301)
  const port = tools({
    store: new SceneStore(d),
    diagnostic: () => ({
      ...measure(),
      size: [4, 2, 2],
      triangles: 12,
      vertices: 8,
      parts: 1,
      components: 1,
      volume: 16,
      watertight: true,
      nonManifoldEdges: 0,
      nonManifoldVertices: 0,
      boundaryEdges: 0,
      degenerateFaces: 0,
      warnings: [],
      elapsedMs: 1,
    }),
  })
  const inspect = port.find((t) => t.name === 'scene_inspect')!
  const world = await inspect.execute({ detail: 'world', ids: ['rig', 'b'], time: 2, limit: 1 })
  expect(world).toMatchObject({
    nodes: [{ id: 'rig', estimatedBounds: { center: [30, 7, 2] } }],
    estimatedBounds: { size: [7, 10, 4] },
    sceneBounds: { max: [36, 301, 3] },
    nextOffset: 1,
  })
  const selection = await inspect.execute({ detail: 'selection', time: 2 })
  expect(selection.estimatedBounds).toEqual(world.estimatedBounds)
  expect(JSON.stringify(port)).not.toContain('"items":[')
})
it('fits every corner in all projections and portrait lenses without mutating authored or live cameras', () => {
  for (const projection of ['perspective', 'orthographic']) {
    const sheet = make({
      views: ['front', 'rear', 'left', 'right', 'top', 'bottom', 'iso'],
      projection,
      fit: ['rig', 'b'],
      width: 187,
      height: 361,
    })
    for (const { camera, framing } of sheet.cells) {
      const cam = projection === 'perspective' ? new PerspectiveCamera() : new OrthographicCamera()
      writeLens(cam, camera, 187 / 361)
      cam.updateMatrixWorld()
      expect(framing?.max[1]).toBe(9)
      for (let i = 0; i < 8; i++) {
        const point = new Vector3(
          ...[0, 1, 2].map((j) => (i & (1 << j) ? framing!.max : framing!.min)[j]),
        ).project(cam)
        expect(Math.max(...point.toArray().map(Math.abs))).toBeLessThan(1)
      }
    }
  }
  expect(make({}).cells[0]).toMatchObject({ cameraSource: 'live', camera: live.camera })
  expect(make({ time: 1 }).cells[0]).toMatchObject({
    cameraSource: 'track',
    camera: { position: [100, -155, 110] },
  })
  expect(make({ camera: { position: [1, 2, 3], target: [0, 0, 0] } }).cells[0].cameraSource).toBe('override')
  expect(d.camera.position[0]).toBe(110)
})
it('bounds sheets and rejects conflicting or unavailable views', () => {
  for (const a of [
    { time: 1, times: [0, 1] },
    { view: 'top', camera: { fov: 35 } },
    { time: 14 },
    { fit: ['cover'] },
    { views: ['left', 'right'], width: 2000, height: 2000 },
    { times: Array(12).fill(2), views: ['left', 'right'] },
    { camera: { target: [4, 5, 6] } },
    { width: 1 },
    { columns: 3 },
  ]) {
    expect(() => make(a)).toThrow()
  }
})
