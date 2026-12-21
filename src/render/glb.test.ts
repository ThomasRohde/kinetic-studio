import { parseDocument } from '../core'
import { reflectedAsset, reflectedGeometry } from './mirror'
import { collisionMeshes, extractMesh } from '../physics/mesh'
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

it('keeps installed geometry and surface bindings across camera, score and lighting edits', async () => {
  const model = await build()
  try {
    const first = model.generation
    const next = applyCommands(doc, [
      { op: 'camera', patch: { target: [0, 0, 45] } },
      { op: 'lighting', patch: { azimuth: 123 } },
      { op: 'motion', motion: { kind: 'spin', id: 'extra', targetId: 'a', axis: 'y', speed: 12 } },
      { op: 'sound', ids: ['a'], patch: { preset: 'brass' } },
    ])
    ;(await model.prepare(next, signal)).commit()
    expect(model.generation).toBe(first)
    const tinted = applyCommands(next, [{ op: 'finish', ids: ['a'], material: { color: '#005599' } }])
    ;(await model.prepare(tinted, signal)).commit()
    expect(model.generation).toBe(first + 1)
  } finally {
    model.dispose()
  }
})

it('retains the local snapshot across renames and placements, refreshing the stage only when moved', async () => {
  const model = await build()
  try {
    const first = model.generation,
      before = model.stage(doc),
      part = model.parts.get('a')!
    const next = applyCommands(doc, [{ op: 'update', id: 'a', patch: { name: 'New label' } }])
    const staged = await model.prepare(next, signal)
    expect(part.anchor.name).not.toBe('New label')
    staged.cleanup()
    expect(part.anchor.name).not.toBe('New label')
    ;(await model.prepare(next, signal)).commit()
    expect(part.anchor.name).toBe('New label')
    expect(model.stage(next)).toBe(before)
    const placed = applyCommands(next, [{ op: 'update', id: 'shaft', patch: { position: [810, 4, 0] } }])
    ;(await model.prepare(placed, signal)).commit()
    model.pose(evaluate(placed, 0).transforms)
    expect(model.generation).toBe(first)
    expect(model.stage(placed).max.x).toBeGreaterThan(before.max.x + 300)
    const hidden = applyCommands(placed, [{ op: 'update', id: 'shaft', patch: { visible: false } }])
    ;(await model.prepare(hidden, signal)).commit()
    expect(model.generation).toBe(first + 1)
  } finally {
    model.dispose()
  }
})

it('matches a full hierarchy update on every matrix of a large rig after seeks, hiding and a reparent', async () => {
  const project = applyCommands(
    doc,
    Array.from({ length: 300 }, (_, i) => ({
      op: 'create',
      node: {
        id: 'pin' + i,
        name: 'Pin ' + i,
        parentId: i % 7 ? 'a' : 'child',
        sourceId: 'a',
        position: [i, 0, 45],
        rotation: [i * 2, 1.3, -4.5],
        pivot: [2, 5, -4],
        scale: [1, 1.3, 0.7],
      },
    })),
  )
  const model = await build(project)
  const compare = (d: SceneDocument, t: number, skip?: string) => {
    model.pose(evaluate(d, t).transforms, skip)
    const poses = new Map<T.Object3D, T.Matrix4>()
    model.root.traverse((o) => poses.set(o, o.matrixWorld.clone()))
    model.root.updateMatrixWorld(true)
    expect([...poses].filter(([o, m]) => !m.equals(o.matrixWorld)).map(([o]) => o.id)).toEqual([])
    const now: T.Mesh[] = []
    model.root.traverseVisible((o) => {
      if (o instanceof T.Mesh) now.push(o)
    })
    expect(model.visibleMeshes.map((o) => o.id)).toEqual(now.map((o) => o.id))
  }
  try {
    for (const t of [0.45, 0, 1.125, 0.246]) compare(project, t)
    model.parts.get('shaft')!.anchor.rotation.set(0.7, 0.3, 0.2)
    compare(project, 0.5, 'shaft')
    const next = applyCommands(project, [
      { op: 'update', id: 'pin9', patch: { parentId: 'b' } },
      { op: 'update', id: 'hidden', patch: { visible: true } },
    ])
    ;(await model.prepare(next, signal)).commit()
    compare(next, 0.4)
  } finally {
    model.dispose()
  }
})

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

describe('Local reflection and shared PBR', () => {
  it('reflects tangents and reverses winding without breaking uv seams or groups', () => {
    const g = new T.BoxGeometry(1, 2, 3)
    g.computeTangents()
    const mirror = new T.Matrix4().makeScale(-1, 1, 1)
    for (const before of [g, g.toNonIndexed()]) {
      const after = reflectedGeometry(before, mirror)
      expect(after.groups).toEqual(before.groups)
      expect(after.attributes.uv.array).toEqual(before.attributes.uv.array)
      for (let i = 0; i < after.attributes.tangent.count; i++) {
        expect(after.attributes.tangent.getW(i)).toBe(-before.attributes.tangent.getW(i))
        expect(after.attributes.tangent.getX(i)).toBeCloseTo(-before.attributes.tangent.getX(i))
      }
      const v = (i: number) =>
        new T.Vector3().fromBufferAttribute(after.attributes.position, after.index!.getX(i))
      for (let i = 0; i < after.index!.count; i += 3) {
        const face = new T.Triangle(v(i), v(i + 1), v(i + 2)).getNormal(new T.Vector3())
        expect(
          face.dot(new T.Vector3().fromBufferAttribute(after.attributes.normal, after.index!.getX(i))),
        ).toBeCloseTo(1)
      }
    }
  })
  it('handles nested instanced matrices without reflecting children of the scene node', async () => {
    const model = await build()
    try {
      const root = new T.Group()
      const inst = new T.InstancedMesh(new T.BoxGeometry(2, 1, 4), new T.MeshStandardMaterial(), 2)
      inst.setMatrixAt(0, new T.Matrix4().makeTranslation(3, 5, 1))
      inst.setMatrixAt(1, new T.Matrix4().makeRotationY(0.2).setPosition(7, 4, 0))
      root.add(inst)
      root.rotation.z = 0.7
      root.position.x = 5
      const points = extractMesh(root).vertices
      for (const [k, axis] of (['x', 'y', 'z'] as const).entries()) {
        const mirrored = reflectedAsset({ model: root, diagnostics: model.diagnostics('a')! }, axis)
        const reflected = extractMesh(mirrored.model)
        points.forEach((v, i) => expect(reflected.vertices[i]).toBeCloseTo(v * (i % 3 === k ? -1 : 1), 5))
      }
    } finally {
      model.dispose()
    }
  })
  it.each(['x', 'y', 'z'] as const)(
    'matches pick, collider, GLB and Sculta under a rotated parent · %s',
    async (axis) => {
      const k = ['x', 'y', 'z'].indexOf(axis)
      const project = applyCommands(createDocument(), [
        { op: 'material', id: 'steel', material: { color: '#5599ff', metalness: 0.8 } },
        { op: 'create', node: { id: 'rig', name: 'Rig', rotation: [22, 15, 4], position: [3, -7, 8] } },
        {
          op: 'create',
          node: {
            id: 'part',
            name: 'Part',
            materialId: 'steel',
            geometry: { kind: 'source', source: 'body=box(2,4,6) | move(4,5,6)' },
            position: [-20, -20, 0],
          },
        },
        {
          op: 'create',
          node: {
            id: 'ref',
            name: 'Return',
            sourceId: 'part',
            mirror: axis,
            parentId: 'rig',
            position: [7, 9, 10],
            pivot: [0, 1, 0],
            rotation: [21, 2, 80],
          },
        },
        { op: 'create', node: { id: 'pin', name: 'Pin', parentId: 'ref', position: [1, 0, 0] } },
        { op: 'body', body: { targetId: 'ref', type: 'fixed', colliders: [{ kind: 'mesh' }] } },
      ])
      const model = await build(project)
      const session = engine.createSession()
      try {
        expect(model.builds).toBe(1)
        const diag = model.diagnostics('ref')!
        expect(diag.watertight).toBe(true)
        expect(diag.volume).toBeCloseTo(48)
        expect(diag.min[k]).toBeCloseTo(-model.diagnostics('part')!.max[k])
        const meshes = collisionMeshes(project, (id) => model.parts.get(id)?.solid)
        const ref = meshes.get('ref')!
        const bounds = new T.Box3().setFromArray(ref.vertices)
        const local = new T.Vector3(4, 5, 6)
        local.setComponent(k, -local.getComponent(k))
        expect(bounds.getCenter(new T.Vector3()).distanceTo(local)).toBeLessThan(1e-5)
        const mat = worldMatrices(project, evaluate(project, 0)).get('ref')!
        const center = local.clone().applyMatrix4(mat)
        const v = new T.Vector3(1, 0, 0).transformDirection(mat)
        const hits = new T.Raycaster(
          center.clone().addScaledVector(v, 15),
          v.clone().negate(),
        ).intersectObject(model.parts.get('ref')!.solid!)
        expect(hits[0].distance).toBeCloseTo(14, 4)
        expect(
          model.parts
            .get('pin')!
            .anchor.getWorldPosition(new T.Vector3())
            .distanceTo(new T.Vector3(1, 0, 0).applyMatrix4(mat)),
        ).toBeLessThan(1e-5)
        const output = await exportGlb(project, model, { time: 0, animated: false, signal })
        const loaded = await new GLTFLoader().parseAsync(await output.arrayBuffer(), '')
        const group = loaded.scene.getObjectByProperty('name', 'Return')!
        const pos = new T.Box3().setFromObject(group).getCenter(new T.Vector3())
        expect(
          pos.distanceTo(new T.Vector3(center.x, center.z, -center.y).multiplyScalar(0.001)),
        ).toBeLessThan(1e-6)
        const text = exportSculta(project, { diagnostics: model.diagnostics })
        const result = session.eval(text, { strict: true, unit: 'mm' })
        expect(result.ok).toBe(true)
        const part = result.parts.ks0_2_ref
        expect(part.volume).toBeCloseTo(48, 4)
        const worldBounds = bounds.clone().applyMatrix4(mat)
        part.bbox_min.forEach((x, i) => expect(x).toBeCloseTo(worldBounds.min.getComponent(i), 4))
        const next = applyCommands(project, [
          { op: 'material', id: 'steel', material: { color: '#112233' }, replace: true },
        ])
        const staged = await model.prepare(next, signal)
        staged.commit()
        expect(model.builds).toBe(1)
        expect(model.parts.get('ref')!.finish).toBe(model.parts.get('part')!.finish)
        expect(model.parts.get('ref')!.finish?.color.getHexString()).toBe('112233')
      } finally {
        model.dispose()
        session.free()
      }
    },
  )
})

describe('GLB portability', () => {
  it('samples the combined rotation of an unparented planet, its carrier and an additive drive', async () => {
    const project = applyCommands(createDocument(), [
      { op: 'timeline', patch: { fps: 5, duration: 1 } },
      {
        op: 'create',
        node: { id: 'sun', name: 'Sun', geometry: { kind: 'box', width: 3, depth: 2, height: 1 } },
      },
      { op: 'create', node: { id: 'carrier', name: 'Carrier', sourceId: 'sun', position: [0, 0, -2] } },
      { op: 'create', node: { id: 'planet', name: 'Planet', sourceId: 'sun', position: [5, 0, 0] } },
      { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'carrier', speed: 360 } },
      {
        op: 'motion',
        motion: {
          id: 'mesh',
          kind: 'gear',
          targetId: 'planet',
          carrierId: 'carrier',
          sourceId: 'sun',
          sourceTeeth: 48,
          teeth: 12,
        },
      },
      { op: 'motion', motion: { id: 'trim', kind: 'spin', targetId: 'planet', speed: 1800 } },
      { op: 'motion', motion: { id: 'reverse', kind: 'spin', targetId: 'sun', speed: -360 } },
      {
        op: 'motion',
        motion: {
          id: 'zero',
          kind: 'keys',
          targetId: 'sun',
          property: 'rotation',
          axis: 'z',
          keys: [
            { time: 0, value: 0, interpolation: 'step' },
            { time: 0.537, value: 220 },
          ],
        },
      },
    ])
    const model = await build(project)
    try {
      const blob = await exportGlb(project, model, { time: 0, animated: true, signal })
      const parsed = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      const mixer = new T.AnimationMixer(parsed.scene)
      mixer.clipAction(parsed.animations[0]).play()
      const planet = parsed.scene.getObjectByName('Planet')!
      for (const t of [0.017, 0.153, 0.372, 0.536, 0.538, 0.748, 0.962]) {
        mixer.setTime(t)
        const degrees = 5040 * t - (t < 0.537 ? 0 : 880)
        expect(evaluate(project, t).transforms.get('planet')!.rotation[2]).toBeCloseTo(degrees)
        const q = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), T.MathUtils.degToRad(degrees))
        expect(planet.quaternion.angleTo(q), 'planet at ' + t).toBeLessThan(0.001)
      }
      mixer.stopAllAction()
    } finally {
      model.dispose()
    }
  })

  it('retains fast vector turns, off-grid steps and reversed motion after glTF reload', async () => {
    const pingPong = { hold: [0.4, 0.613] as [number, number], returnEnd: 1.013 }
    const project = applyCommands(createDocument(), [
      {
        op: 'create',
        node: { id: 'arm', name: 'Arm', geometry: { kind: 'box', width: 1, depth: 2, height: 3 } },
      },
      { op: 'timeline', patch: { fps: 5, duration: 1.1 } },
      { op: 'create', node: { id: 'pinion', name: 'Pinion', sourceId: 'arm', position: [4, 0, 0] } },
      { op: 'create', node: { id: 'dial', name: 'Dial', sourceId: 'arm', position: [8, 0, 0] } },
      {
        op: 'motion',
        motion: {
          kind: 'gear',
          id: 'overdrive',
          targetId: 'pinion',
          sourceId: 'arm',
          sourceTeeth: 48,
          teeth: 12,
        },
      },
      {
        op: 'motion',
        motion: {
          kind: 'link',
          id: 'readout',
          targetId: 'dial',
          sourceId: 'pinion',
          sourceAxis: 'z',
          axis: 'y',
          ratio: -1.5,
        },
      },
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
      for (const t of [0.017, 0.125, 0.272, 0.274, 0.51, 0.728, 0.739, 0.741, 0.885, 0.975]) {
        mixer.setTime(t)
        const pose = evaluate(project, t).transforms.get('arm')!
        expect(arm.position.distanceTo(new T.Vector3(...pose.position))).toBeLessThan(1e-4)
        for (const [name, axis] of [
          ['Pinion', 2],
          ['Dial', 1],
        ] as const) {
          const driven = parsed.scene.getObjectByName(name)!
          const degrees = evaluate(project, t).transforms.get(name.toLowerCase())!.rotation[axis]
          const expected = new T.Quaternion().setFromAxisAngle(
            new T.Vector3().setComponent(axis, 1),
            T.MathUtils.degToRad(degrees),
          )
          expect(driven.quaternion.angleTo(expected), name + ' at ' + t).toBeLessThan(0.001)
        }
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
        // The GLB now encodes the green-axis correction in TANGENT.w.
        // GLTFLoader negates Y on materials only for implicit derivatives.
        expect(live.material.normalScale.toArray()).toEqual([0.6, -0.6])
        expect(restored.normalScale.toArray()).toEqual([0.6, 0.6])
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
          expect(original.material.normalScale.toArray()).toEqual([0.6, -0.6])
          expect(copy.material.normalScale.toArray()).toEqual([0.6, 0.6])
          expect(original.geometry.attributes.tangent).toBeUndefined()
          const { normal, position, tangent } = copy.geometry.attributes
          expect(tangent.count).toBe(position.count)
          const index = copy.geometry.index
          const corner = (i: number) => (index ? index.getX(i) : i)
          let compared = 0
          // Reconstruct dP/dV independently, then check the signed height
          // perturbation of every non-collapsed face, including UV rotation.
          for (let i = 0; i < (index?.count ?? position.count); i += 3) {
            const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)]
            const u = dst.getX(b) - dst.getX(a),
              v = dst.getY(b) - dst.getY(a)
            const s = dst.getX(c) - dst.getX(a),
              t = dst.getY(c) - dst.getY(a)
            const det = u * t - s * v
            if (Math.abs(det) < 1e-6) continue
            const p = new T.Vector3().fromBufferAttribute(position, a)
            const dv = new T.Vector3()
              .fromBufferAttribute(position, c)
              .sub(p)
              .multiplyScalar(u)
              .addScaledVector(new T.Vector3().fromBufferAttribute(position, b).sub(p), -s)
              .divideScalar(det)
            for (const j of [a, b, c]) {
              const green = new T.Vector3()
                .fromBufferAttribute(normal, j)
                .cross(new T.Vector3().fromBufferAttribute(tangent, j))
                .multiplyScalar(tangent.getW(j))
              expect(green.length()).toBeCloseTo(1, 5)
              expect(copy.material.normalScale.y * Math.sign(green.dot(dv))).toBe(-0.6)
            }
            compared++
          }
          expect(compared).toBeGreaterThan(30)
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
      {
        op: 'create',
        node: { id: 'natural', name: 'Red', sourceId: 'paint', material: null, position: [30, 0, 0] },
      },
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
    const legacy = parseDocument({
      ...project,
      version: 2,
      nodes: project.nodes.map(({ inheritMaterial, ...n }) => n),
    })
    const model = await build(legacy)
    const session = engine.createSession()
    try {
      const copy = cloneAssembly(model)
      expect(new T.Box3().setFromObject(copy.basis.children[0]).min.z).toBeCloseTo(model.bounds().min.z)
      expect(model.parts.get('far')!.anchor.parent).toBeTruthy()
      const expected = ['0000ff', 'ff0000']
      expect(colors(model.root)).toEqual(expected)
      ;(await model.prepare(project, signal)).commit()
      model.pose(evaluate(project, 0).transforms)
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
