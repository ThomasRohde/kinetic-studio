import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import {
  applyCommands,
  createDocument,
  evaluate,
  worldMatrices,
  type Command,
  type SceneDocument,
} from '../src/core'
import { rigger } from '../src/examples/rigger'
import { socketMatrix } from '../src/mechanics/solve'
import { exportGame, gamePreflight, type GameOptions } from '../src/interchange'
import { semanticSchema } from '../src/interchange/schema'
import { assemble } from '../src/interchange/batches'
import {
  disposeGlb,
  indexAsset,
  partMatrix,
  originalPart,
  partBounds,
  readGlb,
  setVisible,
  socketWorld,
} from '../runtime/kinetic'
import { bindMotion, followCamera, Player, readMotion } from '../runtime/motion'
import { rapierDescriptors } from '../runtime/physics'
import { makeAssembly, signal } from './interchange-fixture'

afterEach(() => vi.unstubAllGlobals())

const basis = new T.Matrix4().makeRotationX(-Math.PI / 2).scale(new T.Vector3().setScalar(0.001))
const xyz = (m: T.Matrix4) => new T.Vector3().setFromMatrixPosition(m)
const context = { time: 0, signal }
const scene = (commands: Command[]) => applyCommands(createDocument('Rig', 'rig'), commands)
const box = { kind: 'box', width: 20, depth: 30, height: 40 } as const
const surface: Command = { op: 'create', node: { id: 'pin', name: 'Pin', geometry: box } }
async function build(doc: SceneDocument, options: GameOptions) {
  const model = await makeAssembly(doc)
  try {
    const { blob, report } = await exportGame(doc, model, options, context)
    const rig = indexAsset(await readGlb(blob))
    return { rig, report }
  } finally {
    model.dispose()
  }
}

it('bakes the RIGGER arm, winch, cables, moving contact faces and all attachment frames', async () => {
  const doc = rigger().reduce(
    (d, batch) => applyCommands(d, batch.commands),
    createDocument('Rigger', 'rigger'),
  )
  const model = await makeAssembly(doc)
  try {
    const { blob, report } = await exportGame(
      doc,
      model,
      { profile: 'runtime', clipName: 'Place valve' },
      context,
    )
    const rig = indexAsset(await readGlb(blob))
    const player = new Player(rig)
    expect(rig.model.assemblies).toEqual(doc.assemblies?.map(({ id, rootId }) => ({ id, rootId })))
    expect(rig.model.occurrences).toEqual(
      doc.occurrences?.map(({ id, definitionId }) => ({ id, definitionId })),
    )
    expect(rig.model.sockets).toHaveLength(doc.attachments!.length)
    expect(player.current?.clip.name).toBe('Place valve')
    let peakMm = 0,
      axisDeg = 0
    for (const t of [0, 1.3, 3.54, 5.6, 7.372, 8.666, 9.117, 13.33, 14]) {
      player.seek(t)
      const world = worldMatrices(doc, evaluate(doc, t))
      for (const [id, matrix] of world) {
        if (!rig.parts.has(id)) continue
        const expected = basis.clone().multiply(matrix)
        const actual = partMatrix(rig, id)
        peakMm = Math.max(peakMm, xyz(expected).distanceTo(xyz(actual)) * 1000)
        const a = new T.Vector3(1, 0, 0).transformDirection(expected),
          b = new T.Vector3(1, 0, 0).transformDirection(actual)
        axisDeg = Math.max(axisDeg, T.MathUtils.radToDeg(a.angleTo(b)))
      }
      for (const pin of doc.attachments ?? []) {
        const a = socketMatrix(pin, world.get(pin.targetId)!).premultiply(basis)
        const b = socketWorld(rig, pin.id)
        peakMm = Math.max(peakMm, xyz(a).distanceTo(b.position) * 1000)
        axisDeg = Math.max(
          axisDeg,
          T.MathUtils.radToDeg(new T.Vector3(...pin.axis).transformDirection(a).angleTo(b.axis)),
        )
      }
    }
    if (process.env.KINETIC_LIFT_REPORT) console.log({ peakMm, axisDeg, report })
    expect(peakMm).toBeLessThan(0.05)
    expect(axisDeg).toBeLessThan(0.001)
    player.dispose()
    disposeGlb(rig.asset)
  } finally {
    model.dispose()
  }
}, 90000)

it('preserves independent source IDs and hit coordinates when filtering a shared draw', async () => {
  const doc = scene([
    { op: 'create', node: { id: 'carrier', name: 'Carrier' } },
    { op: 'material', id: 'paint', material: { color: '#9b3344' } },
    ...[0, 1, 2].map((i): Command => ({
      op: 'create',
      node: {
        id: 'bolt-' + i,
        name: 'Bolt',
        parentId: 'carrier',
        geometry: box,
        materialId: 'paint',
        position: [100 * i, 0, 0],
        mirror: i === 2 ? 'x' : undefined,
      },
    })),
    { op: 'motion', motion: { kind: 'spin', id: 'motion', targetId: 'carrier', speed: 360 } },
    { op: 'timeline', patch: { duration: 1, fps: 24 } },
  ])
  const { rig, report } = await build(doc, { profile: 'runtime' })
  const player = new Player(rig)
  const ray = new T.Raycaster(new T.Vector3(0.2, 0.1, 0), new T.Vector3(0, -1, 0))
  function hit(id: string) {
    const hits = ray.intersectObjects(rig.surfaces.filter(({ mesh }) => mesh.visible).map(({ mesh }) => mesh))
    expect(hits.length).toBeGreaterThan(0)
    expect(originalPart(rig, hits[0])?.part.id).toBe(id)
  }
  try {
    expect(report.inheritedNodes).toBe(3)
    expect(report.channels).toBe(1)
    expect(report.levels[0].draws).toBe(1)
    expect(rig.surfaces[0].ranges.map((x) => x[0])).toEqual(['bolt-0', 'bolt-1', 'bolt-2'])
    player.seek(0)
    hit('bolt-2')
    setVisible(rig, (id) => id === 'bolt-2')
    hit('bolt-2')
    const bounds = partBounds(rig)
    expect(bounds.getCenter(new T.Vector3()).x).toBeCloseTo(0.2, 6)
    expect(bounds.getSize(new T.Vector3()).x).toBeCloseTo(0.02, 6)
    player.seek(0.25)
    expect(xyz(partMatrix(rig, 'bolt-2')).z).toBeCloseTo(-0.2, 6)
    setVisible(rig, () => true)
    expect(rig.surfaces[0].mesh.geometry).toBe(rig.surfaces[0].geometry)
  } finally {
    player.dispose()
    disposeGlb(rig.asset)
  }
})

it('retains per-region shared finishes, material extensions and surface ownership after reload', async () => {
  const doc = scene([
    {
      op: 'material',
      id: 'case',
      material: { color: '#005566', clearcoat: 0.65, roughness: 0.24, metalness: 0.36 },
    },
    { op: 'material', id: 'lens', material: { color: '#ffeecc', transmission: 0.7, ior: 1.6 } },
    {
      op: 'create',
      node: {
        id: 'unit',
        name: 'Unit',
        geometry: {
          kind: 'source',
          scene: true,
          source: 'frame = box(12, 14, 18)\nwindow = box(4, 2, 9) | move(0, -8, 0)',
        },
        regions: { frame: 'case', window: 'lens' },
      },
    },
  ])
  const { rig } = await build(doc, { profile: 'runtime' })
  try {
    const surfaces = new Map(
      rig.surfaces.map(({ mesh, ranges }) => [ranges[0][5], mesh.material as T.MeshPhysicalMaterial]),
    )
    expect(surfaces.get('frame')?.name).toBe('case')
    expect(surfaces.get('frame')?.clearcoat).toBeCloseTo(0.65)
    expect(surfaces.get('frame')?.metalness).toBeCloseTo(0.36)
    expect(surfaces.get('frame')?.roughness).toBeCloseTo(0.24)
    expect(surfaces.get('window')?.name).toBe('lens')
    expect(surfaces.get('window')?.transmission).toBeCloseTo(0.7)
    expect(surfaces.get('window')?.ior).toBeCloseTo(1.6)
  } finally {
    disposeGlb(rig.asset)
  }
})

it('preserves UV seams, tangent signs, region membership and normals under shear, reflection and a hard vertex cap', () => {
  const frame = new T.Group(),
    dest = new Map([['bolt', { frame, matrix: new T.Matrix4().makeScale(-1, 2, 1) }]])
  const source = new T.BoxGeometry(1, 2, 3, 7, 7, 7)
  source.computeTangents()
  const material = new T.MeshStandardMaterial()
  const local = new T.Matrix4().makeRotationZ(0.71)
  const transform = dest.get('bolt')!.matrix.clone().multiply(local)
  const result = assemble(
    { scene: new T.Scene(), anchors: new Map(), animations: [], dest },
    [
      {
        owner: 'bolt',
        name: 'Bolt',
        geometry: source,
        material,
        local,
        cast: true,
        receive: true,
        region: 'cap',
      },
    ],
    256,
  )
  expect(result.draws).toBeGreaterThan(1)
  expect(result.triangles).toBe(source.index!.count / 3)
  const p = new T.Vector3(),
    q = new T.Vector3(),
    n = new T.Vector3()
  let j = 0,
    error = 0
  for (const o of frame.children as T.Mesh<T.BufferGeometry>[]) {
    const g = o.geometry,
      attributes = g.attributes
    expect(o.userData.sourceRanges[0][5]).toBe('cap')
    expect(attributes.position.count).toBeLessThanOrEqual(256)
    for (let i = 0; i < g.index!.count; i++, j++) {
      const after = g.index!.getX(i)
      const before = source.index!.getX(j + (j % 3 === 0 ? 0 : j % 3 === 1 ? 1 : -1))
      p.fromBufferAttribute(attributes.position, after)
      q.fromBufferAttribute(source.attributes.position, before).applyMatrix4(transform)
      error = Math.max(error, p.distanceTo(q))
      n.fromBufferAttribute(attributes.normal, after)
      q.fromBufferAttribute(source.attributes.normal, before).applyNormalMatrix(
        new T.Matrix3().getNormalMatrix(transform),
      )
      error = Math.max(error, n.distanceTo(q))
      if (
        attributes.tangent.getW(after) !== -source.attributes.tangent.getW(before) ||
        attributes.uv.getX(after) !== source.attributes.uv.getX(before) ||
        attributes.uv.getY(after) !== source.attributes.uv.getY(before)
      )
        error = Infinity
    }
    g.dispose()
  }
  expect(j).toBe(source.index!.count)
  expect(error).toBeLessThan(1e-6)
  material.dispose()
  source.dispose()
})

it('round trips a separate take, rejects stale bindings and checks structural changes before playback', async () => {
  const base = scene([
    surface,
    { op: 'timeline', patch: { duration: 2, fps: 24 } },
    { op: 'create', node: { parentId: 'pin', id: 'new', name: 'New child', geometry: box } },
    { op: 'motion', motion: { kind: 'spin', id: 'wheel', targetId: 'pin', speed: 360 } },
  ])
  const next = applyCommands(base, [
    { op: 'motion', motion: { kind: 'spin', id: 'wheel', targetId: 'pin', speed: -720 } },
    { op: 'motion', motion: { kind: 'spin', id: 'other', targetId: 'new', speed: 5 } },
    { op: 'finish', ids: ['new'], material: { color: '#995533', metalness: 0.1, roughness: 0.5 } },
  ])
  const model = await makeAssembly(base)
  const { rig } = await build(base, { profile: 'articulated' })
  const compressed = (await build(base, { profile: 'runtime' })).rig
  const player = new Player(rig)
  try {
    const options = { profile: 'clip', clipName: 'Return' } as const
    const file = await readMotion((await exportGame(next, model, options, context)).blob)
    const playable = bindMotion(rig, file)
    expect(playable.clip.name).toBe('Return')
    // A finish edit can promote the document without moving a single
    // rest frame. The companion format of the exported take stays at v1.
    const promoted = applyCommands(next, [
      { op: 'update', id: 'new', patch: { shading: { mode: 'smooth', crease: 28 } } },
    ])
    const changedFinish = await readMotion((await exportGame(promoted, model, options, context)).blob)
    expect(promoted.version).toBe(4)
    expect(promoted.version).not.toBe(rig.model.source.version)
    expect(bindMotion(rig, changedFinish).clip.tracks.map((t) => t.values)).toEqual(
      playable.clip.tracks.map((t) => t.values),
    )
    expect(() => bindMotion(rig, { ...file, source: { ...file.source, version: 99 } })).toThrow(
      'document version',
    )
    expect(() => bindMotion(rig, { ...changedFinish, fingerprint: 'wrong' })).toThrow('Different model')
    player.use(playable)
    for (const t of [0.714, 2, 0.1, 1.922]) {
      player.seek(t)
      for (const [id, matrix] of worldMatrices(next, evaluate(next, t))) {
        const expected = basis.clone().multiply(matrix).elements
        const world = partMatrix(rig, id)
        expect(world.elements.every((v, i) => Math.abs(v - expected[i]) < 1e-7)).toBe(true)
      }
    }
    player.use(player.base())
    player.seek(0.25)
    expect(new T.Vector3(1, 0, 0).transformDirection(partMatrix(rig, 'pin')).z).toBeCloseTo(-1, 6)
    expect(() => bindMotion(compressed, file)).toThrow('independent frame')
    const edited = applyCommands(next, [{ op: 'update', id: 'new', patch: { position: [0, 0, 1] } }])
    const mismatch = await readMotion((await exportGame(edited, model, options, context)).blob)
    expect(() => bindMotion(rig, mismatch)).toThrow('Different model')
    const stale = structuredClone(file)
    stale.parts[0].rest.scale[0] = 4
    expect(() => bindMotion(rig, stale)).toThrow('rest pose')
    const overlap = structuredClone(file)
    overlap.channels[0].times[1] = 0
    expect(() => bindMotion(rig, overlap)).toThrow('overlapping key')
    expect(() => bindMotion(rig, { ...file, channels: [...file.channels, file.channels[0]] })).toThrow(
      'Duplicate channels',
    )
    const bad = structuredClone(file)
    bad.channels[0].values[1] = NaN
    expect(() => bindMotion(rig, bad)).toThrow('samples')
  } finally {
    player.dispose()
    disposeGlb(rig.asset)
    disposeGlb(compressed.asset)
    model.dispose()
  }
})

it('uses projection cuts and variable orthographic framing in a portrait camera take', async () => {
  const doc = scene([
    surface,
    { op: 'timeline', patch: { duration: 2, fps: 24 } },
    {
      op: 'shot',
      shot: {
        id: 'diagram',
        name: 'Diagram',
        start: 0.4,
        end: 1.55,
        transition: 'linear',
        from: { projection: 'orthographic', position: [0, 0, 1000], target: [0, 0, 0], fov: 50 },
        to: { projection: 'orthographic', position: [0, 0, 2000], target: [0, 0, 0], fov: 32 },
      },
    },
  ])
  const { rig, report } = await build(doc, { profile: 'articulated', aspect: 0.6 })
  const player = new Player(rig)
  try {
    expect(report.warnings.join(' ')).toContain('Lens')
    for (const t of [0, 0.3999, 0.4, 0.4001, 0.72, 1.5499, 1.55, 2]) {
      player.seek(t)
      const c = evaluate(doc, t).camera
      const target = c.projection === 'orthographic' ? new T.OrthographicCamera() : new T.PerspectiveCamera()
      const camera = followCamera(target, rig.camera, rig.model.timing, t)
      expect(camera, 'projection at ' + t).toBeTruthy()
      expect(target.position.distanceTo(new T.Vector3(...c.position).applyMatrix4(basis))).toBeLessThan(1e-5)
      const short = Math.tan((c.fov * Math.PI) / 360)
      if (target instanceof T.OrthographicCamera)
        expect(target.right).toBeCloseTo((short * c.position[2]) / 1000, 5)
      else expect(Math.tan((target.fov * Math.PI) / 360) * target.aspect).toBeCloseTo(short, 5)
    }
  } finally {
    player.dispose()
    disposeGlb(rig.asset)
  }
})

it('reports the offending time instead of certifying a collapsed cable', async () => {
  const doc = scene([
    { op: 'create', node: { id: 'route', name: 'Route' } },
    { op: 'create', node: { id: 'lift', name: 'Hook', position: [125, -100, 0] } },
    { op: 'timeline', patch: { duration: 1, fps: 24 } },
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        targetId: 'lift',
        id: 'hoist',
        axis: 'y',
        property: 'position',
        keys: [
          { time: 0, value: -100, interpolation: 'step' },
          { time: 0.5, value: 0 },
        ],
      },
    },
    {
      op: 'constraint',
      constraint: {
        kind: 'cable',
        id: 'rope',
        targetId: 'route',
        radius: 1.5,
        segments: 16,
        from: [-10, -100, 0],
        to: { nodeId: 'lift' },
        via: [
          { center: [0, 0, 0], wrap: 'cw', radius: 10 },
          { center: [120, 0, 0], axis: [0, 0, -1], wrap: 'ccw', radius: 10 },
        ],
      },
    },
  ])
  expect(evaluate(doc, 0).mechanics?.[0].status).toBe('ok')
  expect(evaluate(doc, 0.5).mechanics?.[0].status).toBe('error')
  const model = await makeAssembly(doc)
  try {
    await expect(exportGame(doc, model, { profile: 'runtime' }, context)).rejects.toThrow(
      'Constraint "rope" at 0.5 s',
    )
  } finally {
    model.dispose()
  }
})

it('protects joints, sockets and explicit subtrees while suppressing disposable details only on reduced levels', async () => {
  const doc = scene([
    { op: 'create', node: { id: 'root', name: 'Root' } },
    ...['discard', 'wheel', 'socket', 'knob', 'saved', 'rounded'].map((id): Command => ({
      op: 'create',
      node: {
        id,
        name: id,
        parentId: 'root',
        geometry: { kind: 'sphere', radius: 20, segments: 32 },
        semantic: id === 'knob' ? { interactionId: 'press' } : id === 'discard' ? { lod: 'near' } : undefined,
      },
    })),
    { op: 'attachment', attachment: { id: 'a', targetId: 'socket', position: [0, 0, 5] } },
    { op: 'motion', motion: { id: 'spin', targetId: 'wheel', kind: 'spin', speed: 60 } },
  ])
  const options: GameOptions = {
    profile: 'runtime',
    ratio: 0.25,
    maxErrorMm: 2,
    preserveIds: ['saved'],
    suppressIds: ['knob', 'wheel', 'saved', 'socket'],
  }
  const full = await build(doc, options)
  const reduced = await build(doc, { ...options, lod: 'distant' })
  try {
    const original = full.report.levels[0],
      lod = reduced.report.levels[0]
    expect(original.solids).toBe(6)
    expect(lod.solids).toBe(5)
    expect(lod.suppressed).toBe(1)
    expect(lod.errorMm).toBeLessThanOrEqual(2)
    expect(lod.triangles).toBeLessThan((original.triangles * 5) / 6)
    const ranges = reduced.rig.surfaces.flatMap((x) => x.ranges)
    for (const id of ['wheel', 'socket', 'knob', 'saved'])
      expect(ranges.find(([owner]) => owner === id)?.[4]).toEqual(original.triangles / 6)
    expect(ranges.some(([id]) => id === 'discard')).toBe(false)
    expect(doc.nodes).toHaveLength(7)
  } finally {
    disposeGlb(full.rig.asset)
    disposeGlb(reduced.rig.asset)
  }
})

it('exports body-owned compound, manual, primitive and surface proxies, then builds a metre-scale Rapier world', async () => {
  const doc = scene([
    { op: 'create', node: { id: 'rig', name: 'Rig', semantic: { category: 'machine' } } },
    ...(['box', 'sphere', 'capsule', 'hull', 'mesh', 'compound'] as const).map((kind, i): Command => ({
      op: 'create',
      node: {
        id: kind,
        name: kind,
        parentId: 'rig',
        geometry:
          kind === 'compound'
            ? { kind: 'source', scene: true, source: '_p=box(10,20,30)\ninst(_p,at=[(1,2,3),(41,5,6)])' }
            : kind === 'mesh'
              ? { kind: 'sphere', radius: 23, segments: 24 }
              : box,
        position: [100 * i, 0, 20],
        semantic: { collision: kind },
      },
    })),
    {
      op: 'create',
      node: {
        id: 'pin',
        name: 'Pin',
        parentId: 'rig',
        geometry: box,
        semantic: { collision: 'mesh', category: 'switch' },
      },
    },
    {
      op: 'create',
      node: { id: 'grip', name: 'Grip', parentId: 'rig', geometry: box, semantic: { collision: 'manual' } },
    },
    {
      op: 'create',
      node: {
        id: 'foot',
        name: 'Foot',
        parentId: 'rig',
        semantic: {
          collision: 'manual',
          proxies: [
            { kind: 'cylinder', height: 80, radius: 14, position: [0, 0, 100] },
            { kind: 'capsule', length: 10, radius: 8, rotation: [90, 0, 0] },
          ],
        },
      },
    },
    { op: 'create', node: { id: 'excluded', name: 'Excluded', geometry: box } },
    { op: 'physics', patch: { enabled: true } },
    { op: 'body', body: { targetId: 'grip', type: 'dynamic', colliders: [{ kind: 'sphere', radius: 16 }] } },
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'move',
        targetId: 'pin',
        property: 'position',
        axis: 'z',
        keys: [
          { time: 0, value: 0 },
          { time: 1, value: 430 },
        ],
      },
    },
  ])
  const { rig, report } = await build(doc, {
    profile: 'collision',
    collisionIds: ['rig'],
    batchVertices: 256,
  })
  const player = new Player(rig)
  const { default: R } = await import('@dimforge/rapier3d-compat')
  await R.init()
  const world = new R.World(new T.Vector3(0, 0, 0))
  try {
    expect(report.warnings.join(' ')).toContain('moving triangle meshes converted')
    const specs = rapierDescriptors(R, rig)
    expect(specs.find((s) => s.id === 'excluded')).toBeUndefined()
    const shapes = rig.model.colliders!
    expect(shapes.map((s) => s.kind)).toEqual(
      expect.arrayContaining(['box', 'sphere', 'capsule', 'cylinder', 'hull', 'mesh']),
    )
    expect(shapes.filter((s) => s.id === 'compound')).toHaveLength(2)
    expect(shapes.find((s) => s.id === 'pin')?.kind).toBe('hull')
    const bodies = new Map(
      specs.map((s) => {
        const body = world.createRigidBody(s.desc)
        for (const c of s.colliders) world.createCollider(c, body)
        return [s.id, body]
      }),
    )
    expect(bodies.get('grip')!.isDynamic()).toBe(true)
    expect(bodies.get('grip')!.collider(0).radius()).toBeCloseTo(0.016)
    expect(bodies.get('box')!.collider(0).halfExtents()!.z).toBeCloseTo(0.02)
    expect(bodies.get('foot')!.collider(0).halfHeight()).toBeCloseTo(0.04)
    expect(bodies.get('foot')!.collider(0).translation().y).toBeCloseTo(0.1)
    expect(bodies.get('foot')!.collider(1).halfHeight()).toBeCloseTo(0.005)
    expect(bodies.get('mesh')!.collider(0).indices()!.length).toBeGreaterThan(36)
    const pin = specs.find((s) => s.id === 'pin')!
    expect(pin.category).toBe('switch')
    expect(pin.body).toBe('kinematic')
    player.seek(1)
    pin.next(bodies.get('pin')!)
    world.step()
    expect(bodies.get('pin')!.translation().y).toBeCloseTo(0.43)
  } finally {
    world.free()
    player.dispose()
    disposeGlb(rig.asset)
  }
}, 30000)

it('supports explicitly authored group proxies without visual geometry', async () => {
  const doc = scene([
    {
      op: 'create',
      node: {
        id: 'trigger',
        name: 'Trigger',
        semantic: { collision: 'manual', proxies: [{ kind: 'box', size: [120, 130, 140] }] },
      },
    },
  ])
  const { rig } = await build(doc, { profile: 'collision' })
  expect(rig.model.colliders?.[0].size).toEqual([120, 130, 140])
  disposeGlb(rig.asset)
})

it('blocks missing, huge and incompatible exports before work, then recovers after cancellation', async () => {
  const doc = scene([
    surface,
    { op: 'motion', motion: { kind: 'spin', id: 'turn', targetId: 'pin', speed: 360 } },
  ])
  const model = await makeAssembly(doc)
  try {
    const huge = applyCommands(doc, [{ op: 'timeline', patch: { duration: 600 } }])
    const plan = gamePreflight(huge, model, { profile: 'articulated', fps: 240 })
    expect(plan.feasible).toBe(false)
    expect(plan.issues.join(' ')).toContain('duration')
    const proxy = gamePreflight(doc, model, { profile: 'collision', collision: 'manual' })
    expect(proxy.feasible).toBe(false)
    expect(proxy.issues.join(' ')).toContain('manual proxies')
    const unknown = gamePreflight(doc, model, { profile: 'bundle', separateIds: ['missing'] })
    expect(unknown.issues.join(' ')).toContain('Unknown part')
    const request = new AbortController()
    await expect(
      exportGame(
        doc,
        model,
        { profile: 'runtime' },
        {
          time: 0,
          signal: request.signal,
          progress: (p) => {
            if (p >= 0.02) request.abort()
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const { report } = await exportGame(doc, model, { profile: 'runtime' }, context)
    expect(report.levels[0].solids).toBe(1)
    expect(report.maxKeyBytes).toBeGreaterThanOrEqual(report.keys * 20)
    expect(report.maxPoseBytes).toBeGreaterThanOrEqual(report.samples * 80)
    expect(semanticSchema.safeParse({ jointAxis: [0, 0, 0] }).success).toBe(false)
    expect(
      semanticSchema.safeParse({
        custom: [
          { key: 'test', value: 1 },
          { key: 'test', value: 2 },
        ],
      }).success,
    ).toBe(false)
  } finally {
    model.dispose()
  }
})

it('retains the unwrapped hidden input of a visible pinion, omits unrelated branches and brackets decimal steps', async () => {
  const doc = scene([
    surface,
    { op: 'create', node: { id: 'hidden', name: 'Hidden driver', visible: false } },
    { op: 'create', node: { id: 'other', name: 'Unrelated fast motion', visible: false } },
    { op: 'motion', motion: { kind: 'spin', id: 'speed', targetId: 'hidden', speed: 360 } },
    { op: 'motion', motion: { kind: 'spin', id: 'unused', targetId: 'other', speed: 100000 } },
    {
      op: 'motion',
      motion: {
        kind: 'gear',
        id: 'ratio',
        targetId: 'pin',
        sourceId: 'hidden',
        teeth: 4,
        sourceTeeth: 48,
        axis: 'z',
      },
    },
    {
      op: 'motion',
      motion: {
        kind: 'keys',
        id: 'step',
        targetId: 'pin',
        property: 'position',
        axis: 'x',
        keys: [
          { time: 0, value: 0, interpolation: 'step' },
          { time: 0.4, value: 90 },
        ],
      },
    },
    { op: 'timeline', patch: { duration: 1, fps: 3 } },
  ])
  const { rig, report } = await build(doc, { profile: 'runtime' })
  const player = new Player(rig)
  try {
    expect(report.dependencies).toBe(2)
    expect(report.visibleNodes).toBe(1)
    expect(report.targets).toBe(1)
    expect(report.samples).toBeGreaterThan(48)
    expect(rig.parts.has('hidden')).toBe(false)
    for (const t of [0.3999, 0.4, 0.4001, 0.5123, 0.875, 1]) {
      player.seek(t)
      const actual = partMatrix(rig, 'pin')
      const expected = basis.clone().multiply(worldMatrices(doc, evaluate(doc, t)).get('pin')!)
      expect(xyz(actual).distanceTo(xyz(expected))).toBeLessThan(1e-8)
      expect(
        new T.Vector3(1, 0, 0)
          .transformDirection(actual)
          .angleTo(new T.Vector3(1, 0, 0).transformDirection(expected)),
      ).toBeLessThan(1e-5)
    }
  } finally {
    player.dispose()
    disposeGlb(rig.asset)
  }
})
