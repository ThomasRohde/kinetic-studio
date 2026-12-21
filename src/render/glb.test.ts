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
import { installImageFixture, paintFixture } from './surfaces/fixtures'

// Node lacks FileReader. Use the same binary Blob path as the browser exporter.
class BlobReader {
  result?: ArrayBuffer
  onloadend?: () => void
  async readAsArrayBuffer(blob: Blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend?.()
  }
}
beforeAll(() => {
  vi.stubGlobal('FileReader', BlobReader)
  installImageFixture()
})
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
  it('retains fast vector turns, off-grid steps and reversed motion after glTF reload', async () => {
    const pingPong = { hold: [0.4, 0.613] as [number, number], returnEnd: 1.013 }
    const project = applyCommands(createDocument(), [
      {
        op: 'create',
        node: { id: 'arm', name: 'Arm', geometry: { kind: 'box', width: 1, depth: 2, height: 3 } },
      },
      { op: 'timeline', patch: { fps: 5, duration: 1.1 } },
      {
        op: 'motion',
        motion: {
          id: 'turn',
          targetId: 'arm',
          kind: 'keys',
          property: 'rotation',
          keys: [
            { time: 0, value: [0, 0, 0] },
            { time: 0.4, value: [0, 0, 720] },
          ],
          pingPong,
        },
      },
      {
        op: 'motion',
        motion: {
          id: 'trip',
          targetId: 'arm',
          kind: 'keys',
          property: 'position',
          keys: [
            { time: 0, value: [0, 0, 0], interpolation: 'step' },
            { time: 0.273, value: [10, 5, 0] },
          ],
          pingPong,
        },
      },
    ])
    const model = await build(project)
    try {
      const blob = await exportGlb(project, model, { time: 0, animated: true, signal })
      const parsed = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      const mixer = new T.AnimationMixer(parsed.scene)
      mixer.clipAction(parsed.animations[0]).play()
      const arm = parsed.scene.getObjectByName('Arm')!
      for (const t of [0.125, 0.272, 0.274, 0.51, 0.728, 0.739, 0.741, 0.885, 0.975]) {
        mixer.setTime(t)
        const pose = evaluate(project, t).transforms.get('arm')!
        expect(arm.position.distanceTo(new T.Vector3(...pose.position))).toBeLessThan(1e-4)
        expect(
          arm.quaternion.angleTo(
            new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), (pose.rotation[2] * Math.PI) / 180),
          ),
        ).toBeLessThan(0.001)
      }
    } finally {
      model.dispose()
    }
  })
  it('round-trips an animated textured part with packed pixels, mirrored wrapping and baked UVs', async () => {
    const { assets, material, read } = paintFixture()
    const project = applyCommands(createDocument('Plating', 'plating'), [
      ...assets.map((asset) => ({ op: 'asset' as const, asset })),
      {
        op: 'create',
        node: { id: 'disc', name: 'Disc', geometry: { kind: 'cylinder', radius: 8, height: 2 }, material },
      },
      {
        op: 'create',
        node: {
          id: 'link',
          name: 'Linked',
          sourceId: 'disc',
          position: [24, 0, 0],
          material: { ...material, mapping: { mode: 'cylindrical', rotation: -35 } },
        },
      },
      { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: 'disc', speed: 60 } },
      { op: 'timeline', patch: { duration: 0.5, fps: 12 } },
    ])
    const model = new Assembly(new InProcessGeometry(), read)
    const mesh = (o: T.Object3D) =>
      o.getObjectByProperty('isMesh', true) as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>
    const rgba = (texture: T.Texture | null) => Array.from((texture!.image as { data: Uint8Array }).data)
    try {
      const staged = await model.prepare(project, signal)
      staged.commit()
      const live = mesh(model.parts.get('disc')!.solid!)
      const linked = mesh(model.parts.get('link')!.solid!)
      expect(live.geometry).toBe(linked.geometry)
      expect(live.material.map!.source).toBe(linked.material.map!.source)
      expect(live.material.map!.colorSpace).toBe(T.SRGBColorSpace)
      expect(live.material.normalMap!.colorSpace).toBe(T.NoColorSpace)
      const before = live.material.map!.matrix.clone()
      const snapshot = cloneAssembly(model)
      const preview = mesh(snapshot.anchors.get('disc')!)
      expect(preview.material.map).not.toBe(live.material.map)
      expect(preview.material.map!.source).toBe(live.material.map!.source)
      expect(preview.material.map!.matrix.equals(before)).toBe(true)
      snapshot.dispose()
      expect(read).toHaveBeenCalledTimes(4)
      for (const animated of [false, true]) {
        const output = await exportGlb(project, model, { time: 0, animated, signal })
        const loaded = await new GLTFLoader().parseAsync(await output.arrayBuffer(), '')
        expect(loaded.animations).toHaveLength(animated ? 1 : 0)
        const disc = mesh(loaded.scene.getObjectByName('Disc')!)
        const restored = disc.material
        expect(restored.transparent).toBe(true)
        expect(restored.opacity).toBeCloseTo(0.8)
        expect(restored.clearcoat).toBeCloseTo(0.4)
        expect(restored.emissiveIntensity).toBeCloseTo(2)
        expect(restored.aoMapIntensity).toBeCloseTo(0.4)
        expect(restored.normalScale.toArray()).toEqual([0.6, -0.6])
        expect(restored.map!.wrapS).toBe(T.MirroredRepeatWrapping)
        expect(restored.map!.wrapT).toBe(T.MirroredRepeatWrapping)
        expect(restored.map!.minFilter).toBe(T.LinearMipmapLinearFilter)
        expect(rgba(restored.map)).toEqual([188, 188, 188, 64, 255, 255, 255, 128])
        expect(rgba(restored.aoMap)).toEqual([11, 128, 199, 255])
        expect(rgba(restored.normalMap)).toEqual([128, 191, 255, 255])
        expect(rgba(restored.emissiveMap)).toEqual([0, 0, 0, 128, 255, 255, 255, 255])
        expect(rgba(restored.metalnessMap)).toEqual([255, 128, 239, 255])
        expect(restored.roughnessMap).toBe(restored.metalnessMap)
        for (const [original, copy] of [
          [live, disc],
          [linked, mesh(loaded.scene.getObjectByName('Linked')!)],
        ]) {
          const src = original.geometry.getAttribute('uv'),
            dst = copy.geometry.getAttribute('uv')
          for (let i = 0; i < src.count; i++) {
            const expected = new T.Vector2(src.getX(i), src.getY(i)).applyMatrix3(
              original.material.map!.matrix,
            )
            expect(dst.getX(i)).toBeCloseTo(expected.x, 5)
            expect(dst.getY(i)).toBeCloseTo(expected.y, 5)
          }
        }
      }
      expect(live.material.map!.matrix.equals(before)).toBe(true)
      expect(rgba(live.material.map)).toEqual([0, 0, 0, 128, 255, 255, 255, 255])
    } finally {
      model.dispose()
    }
  })

  it('exports a recorded dynamic body with no conventional motion tracks', async () => {
    const values = Array.from({ length: 7 }, (_, step) => [2 * step, 0, -step * step, 0, 0, 0, 1]).flat()
    const project = applyCommands(createDocument('Drop', 'drop'), [
      {
        op: 'create',
        node: { id: 'ball', name: 'Ball', geometry: { kind: 'sphere', radius: 2, segments: 12 } },
      },
      { op: 'timeline', patch: { duration: 0.1, fps: 60 } },
      { op: 'physics', patch: { enabled: true, hz: 60 } },
      { op: 'body', body: { targetId: 'ball', type: 'dynamic', colliders: [{ kind: 'sphere', radius: 2 }] } },
      { op: 'bake', bake: { steps: 6, hz: 60, tracks: [{ targetId: 'ball', values }] } },
    ])
    const model = await build(project)
    try {
      expect(project.motions).toHaveLength(0)
      const blob = await exportGlb(project, model, { time: 0, animated: true, signal })
      const loaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      const mixer = new T.AnimationMixer(loaded.scene)
      mixer.clipAction(loaded.animations[0]).play()
      mixer.setTime(0.05)
      const pose = loaded.scene.getObjectByName('Ball')!.getWorldPosition(new T.Vector3())
      expect(pose.distanceTo(new T.Vector3(0.006, -0.009, 0))).toBeLessThan(1e-8)
      mixer.stopAllAction()
    } finally {
      model.dispose()
    }
  })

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
