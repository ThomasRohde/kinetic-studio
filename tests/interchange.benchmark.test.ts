import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { afterAll, expect, it, vi } from 'vitest'
import { parseDocument, evaluate, worldMatrices, type SceneDocument } from '../src/core'
import { keyTimes } from '../src/core/keys'
import { snapshot, type Snapshot } from '../src/render/snapshot'
import { exportGlb } from '../src/render/glb'
import { exportGame } from '../src/interchange'
import { readArchive } from '../runtime/archive'
import { bindMotion, Player, readMotion } from '../runtime/motion'
import { indexAsset, partMatrix, readGlb, disposeGlb, type Rig } from '../runtime/kinetic'
import { makeAssembly, signal } from './interchange-fixture'

// Opt in with an isolated reference directory. The checked-in suite contains
// no customer project, mesh, animation or screenshot. Results stay ignored.
const root = process.env.KINETIC_REFERENCE
const runName = process.env.KINETIC_BENCH_RUN
if (runName && !/^[a-z][a-z0-9-]{0,40}$/.test(runName)) throw Error('Use a short benchmark run name.')
const out = path.resolve('.test', runName || 'p23', 'interchange/benchmark')
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const basis = new T.Matrix4().makeRotationX(-Math.PI / 2).scale(new T.Vector3().setScalar(0.001))
const xyz = new T.Vector3()
type Poses = { sampleTime: number; nodes: { id: string; worldMatrix: number[] }[] }[]
const units = (m: T.Matrix4) => m.clone().premultiply(basis)
const q = (m: T.Matrix4) => {
  const a = new T.Quaternion()
  m.decompose(xyz, a, xyz)
  return a.normalize()
}
const dist = (a: T.Matrix4, b: T.Matrix4) =>
  1000 * new T.Vector3().setFromMatrixPosition(a).distanceTo(xyz.setFromMatrixPosition(b))
const angle = (a: T.Matrix4, b: T.Matrix4) => T.MathUtils.radToDeg(q(a).angleTo(q(b)))
const max = () => ({ value: 0, time: 0, id: '' })
type Peak = ReturnType<typeof max>
function record(metric: Peak, v: number, t: number, id: string) {
  if (!Number.isFinite(v)) throw Error('Non-finite pose for ' + id + ' at ' + t)
  if (v > metric.value) Object.assign(metric, { value: v, time: t, id })
}
function moments(doc: SceneDocument, source: Poses) {
  const times = new Set([
    0,
    doc.timeline.duration,
    0.00001,
    doc.timeline.duration - 0.00001,
    ...source.map((p) => p.sampleTime),
    20.01,
    23.51,
    38.125,
    41.59375,
    60.125,
    73.125,
  ])
  for (const m of doc.motions) if (m.kind === 'keys') for (const t of keyTimes(m)) times.add(t)
  let seed = 23
  for (let i = 0; i < 83; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    times.add((seed / 2 ** 32) * doc.timeline.duration)
  }
  return [...times].sort((a, b) => a - b)
}

function summary(rig: Rig) {
  const geometries = new Set<T.BufferGeometry>(),
    materials = new Set<T.Material>(),
    ids = new Set<string>()
  let triangles = 0,
    nodes = 0
  rig.asset.scene.traverse(() => nodes++)
  for (const { mesh, geometry: g, ranges } of rig.surfaces) {
    const n = (g.index?.count ?? g.attributes.position.count) / 3
    expect(ranges.reduce((a, r) => a + r[4], 0)).toBe(n)
    for (const [id] of ranges) ids.add(id)
    geometries.add(g)
    for (const m of [mesh.material].flat()) materials.add(m)
    triangles += n
  }
  return {
    nodes,
    solids: ids.size,
    draws: rig.surfaces.length,
    triangles,
    materials: materials.size,
    geometries: geometries.size,
    frames: rig.anchors.size,
    channels: rig.asset.animations[0]?.tracks.length,
  }
}

function physical(rig: Rig, source: Snapshot, world: Map<string, T.Matrix4>, time: number) {
  const pieces = new Map(source.meshes.map((m) => [m.owner, m]))
  const positionMm = max(),
    normalDeg = max()
  const a = new T.Vector3(),
    b = new T.Vector3()
  let vertices = 0
  for (const { mesh, geometry: g, ranges } of rig.surfaces)
    for (const [id, first, count, , faces] of ranges) {
      const piece = pieces.get(id)!
      const src = source.geometries[piece.geometry]
      const positions = src.attributes.find((a) => a.name === 'position')!.array
      const normals = src.attributes.find((a) => a.name === 'normal')!.array
      if (positions.length !== count * 3 || src.index?.length !== faces * 3)
        throw Error('Wrong source range at ' + id)
      const matrix = units(world.get(id)!).multiply(new T.Matrix4().fromArray(piece.local))
      const na = new T.Matrix3().getNormalMatrix(matrix),
        nb = new T.Matrix3().getNormalMatrix(mesh.matrixWorld)
      for (let i = 0; i < count; i++) {
        a.fromArray(positions, i * 3).applyMatrix4(matrix)
        b.fromBufferAttribute(g.attributes.position, first + i).applyMatrix4(mesh.matrixWorld)
        record(positionMm, a.distanceTo(b) * 1000, time, id)
        a.fromArray(normals, i * 3).applyNormalMatrix(na)
        b.fromBufferAttribute(g.attributes.normal, first + i).applyNormalMatrix(nb)
        record(normalDeg, T.MathUtils.radToDeg(a.angleTo(b)), time, id)
      }
      vertices += count
    }
  return { vertices, positionMm, normalDeg }
}

async function parity(
  doc: SceneDocument,
  source: Snapshot,
  full: Rig,
  grouped: Rig,
  reference: Poses,
  original: ArrayBuffer,
  motion?: Awaited<ReturnType<typeof readMotion>>,
) {
  const previous = await new GLTFLoader().parseAsync(original, '')
  const old = new Map<string, T.Object3D>()
  previous.scene.traverse((o) => {
    if (o.userData.kineticId) old.set(o.userData.kineticId, o)
  })
  // The externally grouped reference bakes post-pivot offsets into the
  // mesh vertices on leaf frames, while the Studio pose API returns the
  // post-pivot origin. Restore that unit frame without reading a child mesh.
  const pivots = new Map(
    doc.nodes.map((n) => [n.id, new T.Matrix4().makeTranslation(-n.pivot[0], -n.pivot[1], -n.pivot[2])]),
  )
  const mixer = new T.AnimationMixer(previous.scene)
  const action = mixer.clipAction(previous.animations[0]).setLoop(T.LoopOnce, 1).play()
  action.clampWhenFinished = true
  const p1 = new Player(full),
    p2 = new Player(grouped)
  if (motion) {
    p1.use(bindMotion(full, motion))
    p2.use(bindMotion(grouped, motion))
  }
  const times = moments(doc, reference)
  const matrix = (id: string) => full.origins.get(id)!.matrixWorld
  const worldMm = max(),
    worldDeg = max(),
    groupMm = max(),
    groupDeg = max(),
    priorMm = max(),
    priorDeg = max()
  const cameraMm = max(),
    cameraDeg = max(),
    priorCameraMm = max(),
    priorCameraDeg = max()
  const archivedMm = max(),
    archivedDeg = max(),
    commonMm = max(),
    commonDeg = max(),
    checks = []
  const camera = new T.PerspectiveCamera()
  for (const t of times) {
    const f = evaluate(doc, t),
      world = worldMatrices(doc, f)
    p1.seek(t)
    p2.seek(t)
    action.paused = false
    action.time = t
    mixer.update(0)
    previous.scene.updateMatrixWorld(true)
    for (const [id, m] of world) {
      const expected = units(m)
      const actual = matrix(id)
      record(worldMm, dist(actual, expected), t, id)
      record(worldDeg, angle(actual, expected), t, id)
      const optimized = partMatrix(grouped, id)
      record(groupMm, dist(optimized, expected), t, id)
      record(groupDeg, angle(optimized, expected), t, id)
      const o = old.get(id)?.matrixWorld.clone().multiply(pivots.get(id)!)
      if (o) {
        record(commonMm, dist(optimized, expected), t, id)
        record(commonDeg, angle(optimized, expected), t, id)
        record(priorMm, dist(o, expected), t, id)
        record(priorDeg, angle(o, expected), t, id)
      }
    }
    const archived = reference.find((p) => p.sampleTime === t)
    if (archived)
      for (const n of archived.nodes) {
        const expected = units(new T.Matrix4().fromArray(n.worldMatrix))
        record(archivedMm, dist(matrix(n.id), expected), t, n.id)
        record(archivedDeg, angle(matrix(n.id), expected), t, n.id)
      }
    camera.position.fromArray(f.camera.position).applyMatrix4(basis)
    camera.lookAt(xyz.fromArray(f.camera.target).applyMatrix4(basis))
    camera.updateMatrixWorld(true)
    for (const rig of [full, grouped]) {
      record(cameraMm, dist(rig.camera.matrixWorld, camera.matrixWorld), t, 'camera')
      record(cameraDeg, angle(rig.camera.matrixWorld, camera.matrixWorld), t, 'camera')
    }
    record(priorCameraMm, dist(previous.cameras[0].matrixWorld, camera.matrixWorld), t, 'camera')
    record(priorCameraDeg, angle(previous.cameras[0].matrixWorld, camera.matrixWorld), t, 'camera')
    if (t === 0 || t === 41.5 || t === 73.125 || t === 78) checks.push(physical(grouped, source, world, t))
  }
  const turns = ['rotor', 'idlerLine', 'tensionRoll'].map((id) => {
    const start = evaluate(doc, 0).transforms.get(id)!.rotation[2]
    const end = evaluate(doc, doc.timeline.duration).transforms.get(id)!.rotation[2]
    const track = grouped.asset.animations[0].tracks.find(
      (track) => track.name === grouped.anchors.get(id)!.name + '.quaternion',
    )!
    const values = track.values
    let degrees = 0
    for (let i = 4; i < values.length; i += 4) {
      const qa = new T.Quaternion().fromArray(values, i - 4).normalize()
      const qb = new T.Quaternion().fromArray(values, i).normalize()
      const delta = qa.invert().multiply(qb)
      expect(delta.w).toBeGreaterThan(0)
      degrees += 2 * T.MathUtils.radToDeg(Math.atan2(delta.z, delta.w))
    }
    expect(degrees).toBeCloseTo(end - start, 3)
    return { id, source: (end - start) / 360, exported: degrees / 360 }
  })
  p1.dispose()
  p2.dispose()
  mixer.stopAllAction()
  disposeGlb(previous)
  return {
    times: times.length,
    turns,
    commonMm,
    commonDeg,
    worldMm,
    worldDeg,
    groupMm,
    groupDeg,
    priorMm,
    priorDeg,
    cameraMm,
    cameraDeg,
    priorCameraMm,
    priorCameraDeg,
    archivedMm,
    archivedDeg,
    checks,
  }
}

afterAll(() => vi.unstubAllGlobals())

function assertFidelity(poses: Awaited<ReturnType<typeof parity>>) {
  expect(poses.times).toBeGreaterThanOrEqual(447)
  expect(poses.worldMm.value).toBeLessThan(1)
  expect(poses.groupMm.value).toBeLessThan(1)
  expect(poses.worldDeg.value).toBeLessThan(0.01)
  expect(poses.groupDeg.value).toBeLessThan(0.01)
  expect(poses.archivedMm.value).toBeLessThan(1)
  expect(poses.archivedDeg.value).toBeLessThan(0.01)
  expect(poses.cameraMm.value).toBeLessThan(3)
  expect(poses.cameraDeg.value).toBeLessThan(0.01)
  expect(poses.checks).toHaveLength(4)
  for (const c of poses.checks) {
    expect(c.positionMm.value).toBeLessThan(1)
    expect(c.normalDeg.value).toBeLessThan(0.01)
  }
}

// Independently exercise the files actually delivered by the browser. The
// second take was exported after a fresh import, so the project ID differs.
// The rig and all its rest frames still have to match.
const delivery = process.env.KINETIC_DELIVERY
it.skipIf(!root || !delivery)(
  'verifies the downloaded animated GLB, optimized ZIP and standalone take against the recorded master',
  async () => {
    const master = await readFile(path.resolve(root!, 'kinetic/leviathan.kinetic.json'))
    expect(digest(master)).toBe('8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
    const saved: Poses = JSON.parse(await readFile(path.resolve(root!, 'reports/studio-poses.json'), 'utf8'))
    const old = await readFile(path.resolve(root!, 'exports/runtime/leviathan.glb'))
    expect(digest(old)).toBe('d37b4990c07997f32b3f4d58def74be17b66faa12c4f538369ccd2039cd16328')
    const hashes: Record<string, string> = {}
    const delivered = async (name: string) => {
      const bytes = await readFile(path.resolve(delivery!, name))
      hashes[name] = digest(bytes)
      return new Blob([Uint8Array.from(bytes)])
    }
    const doc = parseDocument(JSON.parse(master.toString('utf8')))
    const model = await makeAssembly(doc)
    try {
      const source = snapshot(model)
      const archive = await readArchive(await delivered('runtime.zip'))
      const take = await readMotion(await delivered('lift.kinetic.clip.json'))
      const full = indexAsset(await readGlb(await delivered('leviathan.glb')))
      const grouped = indexAsset(await readGlb(archive.get('full.glb')!))
      try {
        expect(take.source.id).not.toBe(full.model.source.id)
        const finishes = doc.materials!.map((m) => m.shared).sort()
        for (const rig of [full, grouped]) {
          expect(summary(rig)).toMatchObject({
            solids: 3735,
            triangles: 640486,
            materials: 17,
            channels: 151,
          })
          const names = new Set(rig.surfaces.flatMap(({ mesh }) => [mesh.material].flat().map((m) => m.name)))
          expect([...names].sort()).toEqual(finishes)
          expect(rig.surfaces.every(({ ranges }) => ranges.every((r) => !!r[5]))).toBe(true)
          expect((rig.camera as T.PerspectiveCamera).aspect).toBeCloseTo(16 / 9, 7)
        }
        expect(summary(full).draws).toBe(3735)
        expect(summary(grouped).draws).toBeLessThanOrEqual(747)
        const reference = Uint8Array.from(old).buffer
        const embedded = await parity(doc, source, full, grouped, saved, reference)
        const separate = await parity(doc, source, full, grouped, saved, reference, take)
        const evidence = { hashes, full: summary(full), grouped: summary(grouped), embedded, separate }
        await mkdir(out, { recursive: true })
        await writeFile(path.join(out, 'delivered.json'), JSON.stringify(evidence, null, 2))
        assertFidelity(embedded)
        assertFidelity(separate)
      } finally {
        disposeGlb(full.asset)
        disposeGlb(grouped.asset)
      }
    } finally {
      model.dispose()
    }
  },
  240000,
)

it.skipIf(!root)(
  'round-trips the unchanged 78-second field master and all runtime variants',
  async () => {
    await mkdir(out, { recursive: true })
    const master = path.resolve(root!, 'kinetic/leviathan.kinetic.json')
    const bytes = await readFile(master)
    const hash = digest(bytes)
    expect(hash).toBe('8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
    const saved: Poses = JSON.parse(await readFile(path.resolve(root!, 'reports/studio-poses.json'), 'utf8'))
    const external = await readFile(path.resolve(root!, 'exports/runtime/leviathan.glb'))
    expect(digest(external)).toBe('d37b4990c07997f32b3f4d58def74be17b66faa12c4f538369ccd2039cd16328')
    const start = performance.now()
    const doc = parseDocument(JSON.parse(bytes.toString('utf8')))
    const model = await makeAssembly(doc)
    const compileMs = performance.now() - start
    try {
      const source = snapshot(model)
      const begin = performance.now()
      const direct = await exportGlb(doc, model, { time: 0, animated: true, aspect: 16 / 9, fps: 24, signal })
      const directMs = performance.now() - begin
      await writeFile(path.join(out, 'articulated.glb'), new Uint8Array(await direct.arrayBuffer()))
      const result = await exportGame(
        doc,
        model,
        { profile: 'bundle', clipName: 'Awakening', fps: 24, aspect: 16 / 9 },
        { time: 0, signal },
      )
      await writeFile(path.join(out, 'asset.zip'), new Uint8Array(await result.blob.arrayBuffer()))
      const archive = await readArchive(result.blob)
      for (const [filename, blob] of archive)
        await writeFile(path.join(out, filename), new Uint8Array(await blob.arrayBuffer()))
      const full = indexAsset(await readGlb(direct))
      const grouped = indexAsset(await readGlb(archive.get('full.glb')!))
      const counts = summary(full),
        optimized = summary(grouped)
      const finishes = doc.materials!.map((m) => m.shared).sort()
      for (const rig of [full, grouped]) {
        const names = new Set(rig.surfaces.flatMap(({ mesh }) => [mesh.material].flat().map((m) => m.name)))
        expect([...names].sort()).toEqual(finishes)
        expect(rig.surfaces.every(({ ranges }) => ranges.every((r) => !!r[5]))).toBe(true)
      }
      expect(counts).toMatchObject({
        frames: 3996,
        draws: 3735,
        solids: 3735,
        triangles: 640486,
        materials: 17,
        channels: 151,
      })
      expect(optimized).toMatchObject({ solids: 3735, triangles: 640486, materials: 17, channels: 151 })
      expect(optimized.draws).toBeLessThanOrEqual(747)
      expect((grouped.camera as T.PerspectiveCamera).aspect).toBeCloseTo(16 / 9, 7)
      const motion = await readMotion(archive.get('motion.kinetic.clip.json')!)
      for (const name of ['medium.glb', 'distant.glb', 'collision.glb'] as const) {
        const rig = indexAsset(await readGlb(archive.get(name)!))
        const report = summary(rig)
        expect(report.solids).toBe(3735)
        const player = new Player(rig)
        player.use(bindMotion(rig, motion))
        player.seek(41.5)
        const target = units(worldMatrices(doc, evaluate(doc, 41.5)).get('rotor')!)
        expect(dist(partMatrix(rig, 'rotor'), target)).toBeLessThan(1)
        player.dispose()
        disposeGlb(rig.asset)
      }
      const poses = await parity(doc, source, full, grouped, saved, Uint8Array.from(external).buffer)
      const report = {
        os: os.release(),
        cpu: os.cpus()[0].model,
        logical: os.cpus().length,
        node: process.version,
        hash,
        revision: doc.revision,
        compileMs,
        directMs,
        directBytes: direct.size,
        counts,
        optimized,
        report: result.report,
        poses,
      }
      await writeFile(path.join(out, 'measurements.json'), JSON.stringify(report, null, 2))
      console.log(JSON.stringify(report))
      assertFidelity(poses)
      expect(digest(await readFile(master))).toBe(hash)
      disposeGlb(full.asset)
      disposeGlb(grouped.asset)
    } finally {
      model.dispose()
    }
  },
  180000,
)
