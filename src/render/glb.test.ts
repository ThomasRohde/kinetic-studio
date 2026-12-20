import { loadSculta } from 'sculta-3d'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { applyCommands, createDocument, evaluate, worldMatrices, type SceneDocument } from '../core'
import { GeometryClient, type Geometry } from '../geometry'
import { compileGeometry } from '../geometry/compile'
import { Assembly } from './assembly'
import { cloneAssembly, exportGlb } from './glb'
import { exportSculta } from '../geometry/export'

// Node lacks FileReader. Use the same binary Blob path as the browser exporter.
class BlobReader {
  result?: ArrayBuffer
  onloadend?: () => void
  async readAsArrayBuffer(blob: Blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend?.()
  }
}
beforeAll(() => vi.stubGlobal('FileReader', BlobReader))
afterAll(() => vi.unstubAllGlobals())

const engine = await loadSculta()
class InProcessGeometry extends GeometryClient {
  override async compile(def: Geometry) {
    return compileGeometry(engine, def)
  }
}
const doc = applyCommands(createDocument('Rig', 'rig'), [
  { op: 'create', node: { id: 'shaft', name: 'Shaft', position: [10, 4, 0], pivot: [1, 2, 3] } },
  {
    op: 'create',
    node: {
      id: 'a',
      name: 'Pin [1].left',
      parentId: 'shaft',
      rotation: [2, 3, 7],
      scale: [2, 1, 1],
      pivot: [2, 0, 1],
      geometry: { kind: 'source', scene: true, source: '_p=box(1,2,3)\ninst(_p,at=[(1,2,3),(4,5,6)])' },
      material: { color: '#af7329', roughness: 0.23, metalness: 0.77 },
    },
  },
  { op: 'create', node: { id: 'b', name: 'Pin [1].left', sourceId: 'a', position: [-10, 0, 1] } },
  { op: 'create', node: { id: 'hidden', name: 'Hidden', visible: false } },
  { op: 'create', node: { id: 'child', name: 'Hidden child', sourceId: 'a', parentId: 'hidden' } },
  { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: 'shaft', speed: 260 } },
  { op: 'motion', motion: { kind: 'spin', id: 'spin-a', targetId: 'a', speed: -72 } },
  { op: 'motion', motion: { kind: 'spin', id: 'spin-b', targetId: 'b', speed: 15 } },
  { op: 'motion', motion: { kind: 'spin', id: 'spin-c', targetId: 'child', speed: 60 } },
  {
    op: 'motion',
    motion: { kind: 'explode', id: 'lift', targetId: 'a', offset: [0, 0, 10], start: 0, end: 1 },
  },
  {
    op: 'motion',
    motion: {
      kind: 'keys',
      id: 'camera',
      targetId: '$camera',
      property: 'cameraPosition',
      axis: 'x',
      keys: [
        { time: 0, value: 50 },
        { time: 1, value: 140 },
      ],
    },
  },
  {
    op: 'motion',
    motion: {
      kind: 'keys',
      id: 'size',
      targetId: 'b',
      property: 'scale',
      axis: 'z',
      keys: [
        { time: 0, value: 1 },
        { time: 1, value: 2 },
      ],
    },
  },
  { op: 'timeline', patch: { fps: 20, duration: 1.125 } },
])
const signal = new AbortController().signal

async function build(document: SceneDocument = doc) {
  const model = new Assembly(new InProcessGeometry())
  const staged = await model.prepare(document, signal)
  staged.commit()
  model.pose(evaluate(document, 0.125).transforms)
  return model
}

function assertPose(root: T.Object3D, time: number, explode?: number) {
  root.updateMatrixWorld(true)
  const expected = evaluate(doc, time, explode)
  const world = worldMatrices(doc, expected)
  const ids = new Map<string, T.Object3D>()
  root.traverse((o) => {
    if (o.userData.kineticId) ids.set(o.userData.kineticId, o)
  })
  expect([...ids.keys()].sort()).toEqual(['a', 'b', 'shaft'])
  expect(ids.get('a')!.name).not.toEqual(ids.get('b')!.name)
  for (const id of ['a', 'b']) {
    const meshes: T.Mesh[] = []
    ids.get(id)!.traverse((o) => {
      if (o instanceof T.Mesh) meshes.push(o)
    })
    expect(meshes.length).toBe(2)
    if (id === 'a') {
      const m = meshes[0].material as T.MeshStandardMaterial
      expect(m.roughness).toBeCloseTo(0.23)
      expect(m.metalness).toBeCloseTo(0.77)
      expect(m.color.getHexString()).toBe('af7329')
    }
    const centers = meshes.map((mesh) => new T.Box3().setFromObject(mesh).getCenter(new T.Vector3()))
    for (const xyz of [
      [1, 2, 3],
      [4, 5, 6],
    ]) {
      const { x, y, z } = new T.Vector3(...xyz).applyMatrix4(world.get(id)!)
      const desired = new T.Vector3(x, z, -y).multiplyScalar(0.001)
      expect(centers.some((c) => c.distanceTo(desired) < 1e-7)).toBe(true)
    }
  }
  const camera = root.getObjectByName('Studio_camera')!
  expect(camera.position.x).toBeCloseTo(expected.camera.position[0] * 0.001, 6)
}

describe('GLB portability', () => {
  it('respects per-instance color overrides and excludes hidden objects from export bounds', async () => {
    const project = applyCommands(createDocument('Vertex finishes', 'test'), [
      {
        op: 'create',
        node: {
          id: 'paint',
          name: 'Blue',
          geometry: { kind: 'source', source: 'box(20,20,20) | vcolor((1,0,0))' },
          material: { color: '#0000ff', metalness: 0, roughness: 0.5 },
        },
      },
      { op: 'create', node: { id: 'natural', name: 'Red', sourceId: 'paint', position: [30, 0, 0] } },
      {
        op: 'create',
        node: { id: 'hidden', name: 'Hidden group', visible: false, position: [0, 0, -100000] },
      },
      { op: 'create', node: { id: 'far', name: 'Hidden part', parentId: 'hidden', sourceId: 'paint' } },
      { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: 'paint', speed: 30 } },
    ])
    function colors(root: T.Object3D) {
      const pixels: string[] = []
      root.traverseVisible((o) => {
        if (!(o instanceof T.Mesh)) return
        const m = o.material as T.MeshStandardMaterial
        const c = m.color.clone()
        if (m.vertexColors) c.multiply(new T.Color().fromBufferAttribute(o.geometry.getAttribute('color'), 0))
        pixels.push(c.getHexString())
      })
      return pixels.sort()
    }
    const model = await build(project)
    const session = engine.createSession()
    try {
      const copy = cloneAssembly(model)
      expect(new T.Box3().setFromObject(copy.basis.children[0]).min.z).toBeCloseTo(model.bounds().min.z)
      expect(model.parts.get('far')!.anchor.parent).toBeTruthy()
      const expected = ['0000ff', 'ff0000']
      expect(colors(model.root)).toEqual(expected)
      for (const animated of [true, false]) {
        const blob = await exportGlb(project, model, { time: 0, animated, signal })
        const loaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
        expect(colors(loaded.scene)).toEqual(expected)
      }
      const output = exportSculta(project, { diagnostics: model.diagnostics })
      session.eval(output, { strict: true, unit: 'mm' })
      const glb = session.exportSceneBytes('glb')
      const loaded = await new GLTFLoader().parseAsync(glb.slice().buffer, '')
      expect(colors(loaded.scene)).toEqual(expected)
    } finally {
      session.free()
      model.dispose()
    }
  })
  it('exports selected time in metres and snapshots materials before concurrent edits', async () => {
    const model = await build()
    try {
      const part = model.parts.get('a')!
      const pose = part.anchor.matrixWorld.clone()
      const writing = exportGlb(doc, model, { time: 0.375, explode: 1, animated: false, signal })
      part.finish!.color.set('#225588')
      const blob = await writing
      expect(blob.type).toBe('model/gltf-binary')
      const loaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      expect(loaded.animations).toHaveLength(0)
      assertPose(loaded.scene, 0.375, 1)
      expect(part.anchor.matrixWorld.equals(pose)).toBe(true)
    } finally {
      model.dispose()
    }
  })

  it('bakes linked transforms and camera through the final fractional frame, then plays after import', async () => {
    const model = await build()
    try {
      const blob = await exportGlb(doc, model, { time: 0.41, animated: true, signal })
      const loaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      expect(loaded.animations).toHaveLength(1)
      const clip = loaded.animations[0]
      expect(clip.duration).toBeCloseTo(1.125)
      expect(new Set(clip.tracks.map((t) => t.name)).size).toEqual(clip.tracks.length)
      const mixer = new T.AnimationMixer(loaded.scene)
      mixer.clipAction(clip).play()
      for (const t of [0, 0.15, 0.5, 0.75, 1, 1.1]) {
        mixer.setTime(t)
        assertPose(loaded.scene, t)
      }
      mixer.stopAllAction()
    } finally {
      model.dispose()
    }
  })

  it('rejects empty or oversized animation and honors cancellation before allocating frames', async () => {
    const model = await build()
    const empty = new Assembly(new InProcessGeometry())
    try {
      const options = { time: 0, animated: true, signal }
      const huge = applyCommands(doc, [{ op: 'timeline', patch: { duration: 8000 } }])
      await expect(exportGlb(huge, model, options)).rejects.toThrow('duration')
      await expect(exportGlb(doc, empty, options)).rejects.toThrow('solid')
      const controller = new AbortController()
      controller.abort()
      await expect(exportGlb(doc, model, { ...options, signal: controller.signal })).rejects.toMatchObject({
        name: 'AbortError',
      })
    } finally {
      model.dispose()
      empty.dispose()
    }
  })
})
