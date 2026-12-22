import { afterEach, expect, it, vi } from 'vitest'
import * as T from 'three'
import { mkdir, writeFile } from 'node:fs/promises'
import {
  applyCommands,
  createDocument,
  serializeDocument,
  parseDocument,
  type Command,
  type SceneDocument,
} from '../src/core'
import { gantry } from '../src/examples/gantry'
import { gameOptionsSchema, gamePreflight, exportGame, type GameOptions } from '../src/interchange'
import {
  loadGameAsset,
  studioPoint,
  proxyWorld,
  selectDetail,
  unpackGame,
  readMotion,
  type ProxyShape,
} from '../runtime/game'
import { makeAssembly, signal } from './interchange-fixture'
import { ownerInfo, shapeRows, surfaceRows } from '../src/interchange/inspection'
import { trimChannel } from '../src/interchange/actions'
import { encodedCost } from '../runtime/cost'

afterEach(() => vi.unstubAllGlobals())
const context = { signal, time: 0 }
const plan = gameOptionsSchema.parse({
  profile: 'bundle',
  fps: 24,
  actionIds: ['crane.travel', 'crane.lift', 'gate.open'],
  collisionIds: ['power_box', 'gate0', 'gate2'],
  optimization: {
    policy: 'balanced',
    instancing: 'auto',
    budgets: { full: { modelDraws: 180, triangles: 40000 }, deliveryBytes: 8388608, onExceeded: 'warn' },
  },
})
const fixture = () => applyCommands(createDocument('Gantry', 'gantry'), gantry()[0].commands)
async function produce(doc: SceneDocument, options: GameOptions) {
  const model = await makeAssembly(doc)
  try {
    return await exportGame(doc, model, options, context)
  } finally {
    model.dispose()
  }
}
it('round trips a working gantry with independent control across every delivered level', async () => {
  const doc = fixture()
  expect(parseDocument(serializeDocument(doc))).toEqual(doc)
  const { blob, report } = await produce(doc, plan)
  if (process.env.KINETIC_GANTRY) {
    await mkdir('.test/adapter', { recursive: true })
    await writeFile('.test/adapter/gantry.zip', new Uint8Array(await blob.arrayBuffer()))
    await writeFile('.test/adapter/gantry.kinetic.json', serializeDocument(doc))
    await writeFile('.test/adapter/gantry-options.json', JSON.stringify(plan, null, 2))
  }
  const archive = await unpackGame(blob)
  expect(archive.verified).toBe(true)
  expect(archive.record.actions.length).toBe(3)
  expect(report.costBasis).toBe('encoded')
  expect(report.diagnostics).toHaveLength(0)
  const source = await loadGameAsset(blob)
  const a = source.instantiate(),
    b = source.instantiate()
  const controls = a.interactions.require('hoist')
  expect(controls.id).toBe('gantry')
  const marker = new T.Object3D()
  a.attach('load', marker)
  a.actions.sample('crane.travel', 0.6)
  a.actions.sample('crane.lift', 0.25)
  a.actions.sample('gate.open', 0.5)
  const rest = b.frame('truck').position.x
  expect(rest).toBe(-1090)
  expect(a.colliders('power_box')[0].halfExtents!.toArray()).toEqual([0.79, 0.925, 0.22])
  expect(studioPoint([-2, 3, 7]).toArray()).toEqual([-0.002, 0.007, -0.003])
  const ref = a.socket('sling').position
  for (const level of a.levels) {
    a.setDetail(level)
    a.update(0)
    expect(a.frame('truck').position.x).toBeCloseTo(632, 3)
    expect(a.frame('load').position.z).toBeCloseTo(-2047.5, 3)
    expect(a.frame('gate0').position.x).toBeCloseTo(-1242.5, 3)
    expect(a.socket('sling').position.distanceTo(ref)).toBeLessThan(0.00001)
    expect(marker.parent).toBe(a.rig.origins.get('load'))
    expect(a.colliders('gate0')).toHaveLength(1)
    expect(ownerInfo(a.rig, 'truck').bindings).toEqual(['crane.travel'])
  }
  expect(shapeRows(a.rig, 'power_box')[0].corners).toHaveLength(8)
  expect(surfaceRows(a.rig, 'power_box').length).toBeGreaterThan(0)
  expect(a.actions.active).toHaveLength(3)
  a.actions.reverse('crane.travel')
  a.update(0.4)
  expect(a.frame('truck').position.x).toBeCloseTo(345, 3)
  a.actions.pause('crane.travel')
  a.update(0.4)
  expect(a.frame('truck').position.x).toBeCloseTo(345, 3)
  a.actions.stop('crane.travel', 'rest')
  expect(a.frame('truck').position.x).toBe(rest)
  source.dispose()
  expect(source.resources.instances).toBe(2)
  expect(() => source.instantiate()).toThrow('DISPOSED')
  a.dispose()
  a.dispose()
  expect(marker.parent).toBeNull()
  expect(b.frame('truck').position.x).toBe(rest)
  b.dispose()
  expect(source.resources.levels).toBe(0)
}, 30000)
it('retains the rest fingerprint, trims exact endpoints, rejects conflicting actions before mutation and blends them', async () => {
  const f = fixture(),
    base = f.timeline.actions![0]
  const action = { ...base, id: 'slide', name: 'Partial', rangeSeconds: [1.25, 2.75] as [number, number] }
  const doc = applyCommands(f, [{ op: 'timeline', patch: { actions: [...f.timeline.actions!, action] } }])
  const { blob } = await produce(doc, { profile: 'runtime', actionIds: [base.id, action.id] })
  const source = await loadGameAsset(blob)
  const a = source.instantiate()
  const x = () => a.frame('truck').position.x
  a.actions.sample('crane.travel', 0)
  expect(() => a.actions.play('slide')).toThrow('CONFLICT')
  expect(x()).toBe(-1090)
  a.actions.crossfade('slide', 0.5)
  a.setDetail('full')
  a.update(0.25)
  expect(x()).toBeCloseTo(-1090 + (2870 * 1.5) / 8, 3)
  a.update(0.25)
  expect(x()).toBeCloseTo(-1090 + (2870 * 1.75) / 4, 3)
  a.actions.sample('slide', 1)
  expect(x()).toBeCloseTo(-1090 + (2870 * 2.75) / 4, 3)
  const { blob: clip } = await produce(doc, { profile: 'clip', actionIds: ['slide'] })
  const file = await readMotion(clip)
  expect(file.channels[0].times).toEqual([0, 1.5])
  expect(file.timing.sourceStart).toBe(1.25)
  expect(file.timing.duration).toBe(1.5)
  expect(() => a.actions.add({ ...file, fingerprint: 'wrong' })).toThrow()
  a.actions.add(file, 'external')
  a.actions.sample('external', 0, { policy: 'replace' })
  expect(x()).toBeCloseTo(-1090 + (2870 * 1.25) / 4, 3)
  a.dispose()
  source.dispose()
}, 30000)
it('protects authored masks and strict budgets without overwriting an earlier result', async () => {
  const doc = fixture(),
    base = doc.timeline.actions![0]
  for (const a of [
    { ...base, name: 'Other' },
    { ...base, id: 'other' },
    { ...base, id: 'bad', name: 'Bad', rangeSeconds: [-1, 4] },
    { ...base, bindings: [] },
    { ...base, bindings: [{ partId: 'none', property: 'scale' }] },
  ]) {
    expect(() => applyCommands(doc, [{ op: 'timeline', patch: { actions: [base, a] } } as Command])).toThrow()
  }
  const model = await makeAssembly(doc)
  try {
    expect(gamePreflight(doc, model, { actionIds: ['missing'] }).feasible).toBe(false)
    expect(gamePreflight(doc, model, { ...plan, profile: 'clip' }).feasible).toBe(false)
    const options = gameOptionsSchema.parse({
      profile: 'runtime',
      optimization: { budgets: { full: { modelDraws: 1 }, deliveryBytes: 10 } },
    })
    const ok = await exportGame(doc, model, options, context)
    expect(ok.report.diagnostics.map((d) => d.field)).toEqual(['deliveryBytes', 'modelDraws'])
    options.optimization!.budgets = { full: { modelDraws: 1 }, onExceeded: 'block' }
    await expect(exportGame(doc, model, options, context)).rejects.toThrow(
      /full modelDraws measured .*limit 1/,
    )
    expect((await encodedCost(ok.blob)).draws).toBeGreaterThan(1)
  } finally {
    model.dispose()
  }
}, 20000)
it('measures all eight rotated and reflected corners separately from shape dimensions and capsule length', async () => {
  const { blob } = await produce(fixture(), { profile: 'runtime' })
  const s = await loadGameAsset(blob)
  const a = s.instantiate()
  a.root.scale.set(-1.3, 1.1, 0.7)
  a.root.rotation.set(0.13, -0.25, 0.78)
  a.update(0)
  const proxy: ProxyShape = {
    ...a.colliders('power_box')[0].shape,
    offset: [35, -88, 240],
    rotation: [21, -38, 55],
  }
  const p = proxyWorld(a.rig, proxy)
  for (const x of [-790, 790])
    for (const y of [-220, 220])
      for (const z of [-925, 925]) {
        const local = new T.Vector3(x, y, z)
          .applyEuler(new T.Euler(...(proxy.rotation.map(T.MathUtils.degToRad) as [number, number, number])))
          .add(new T.Vector3(...proxy.offset))
        const world = local.applyMatrix4(a.matrix('power_box'))
        expect(Math.min(...p.corners.map((v) => v.distanceTo(world)))).toBeLessThan(1e-6)
      }
  const c = proxyWorld(a.rig, { ...proxy, kind: 'capsule', radius: 200, length: 510 })
  expect(c.straightLength).toBe(0.51)
  expect(c.dimensions!.y).toBeCloseTo(0.91)
  a.dispose()
  s.dispose()
})
it('instances one hundred lamps, filters and picks each occurrence, retains incompatible draws and frees resources', async () => {
  const box = { kind: 'box' as const, width: 27, depth: 30, height: 40 }
  const doc = applyCommands(createDocument('Lamps'), [
    { op: 'create', node: { id: 'rail', name: 'Rail' } },
    { op: 'material', id: 'paint', material: { color: '#48a0ba' } },
    ...Array.from({ length: 100 }, (_, i): Command => ({
      op: 'create',
      node: {
        id: 'lamp' + i,
        name: 'Lamp',
        parentId: 'rail',
        position: [i * 50, 0, 0],
        geometry: box,
        materialId: 'paint',
      },
    })),
    {
      op: 'create',
      node: {
        id: 'mirror',
        name: 'Mirror',
        parentId: 'rail',
        geometry: box,
        position: [0, 200, 0],
        mirror: 'x',
        materialId: 'paint',
      },
    },
    {
      op: 'create',
      node: {
        id: 'sign',
        name: 'Sign',
        parentId: 'rail',
        geometry: box,
        position: [0, 300, 0],
        material: { color: '#ff8811' },
      },
    },
    {
      op: 'create',
      node: {
        id: 'glass',
        name: 'Glass',
        parentId: 'rail',
        geometry: box,
        position: [0, 400, 0],
        material: { color: '#effafe', opacity: 0.4 },
      },
    },
  ])
  const options = gameOptionsSchema.parse({
    profile: 'runtime',
    separateIds: ['sign'],
    optimization: { policy: 'low-memory' },
  })
  const { blob, report } = await produce(doc, options)
  const full = report.levels[0]
  expect(full.choices!.instances).toBeGreaterThanOrEqual(100)
  expect(full.requiredExtensions).toContain('EXT_mesh_gpu_instancing')
  expect(full.draws).toBeLessThanOrEqual(5)
  const off = await produce(doc, { ...options, optimization: { policy: 'low-memory', instancing: 'off' } })
  expect(off.report.levels[0].geometryBytes).toBeGreaterThan(full.geometryBytes)
  const source = await loadGameAsset(blob)
  const a = source.instantiate(),
    b = source.instantiate()
  a.update(0)
  b.update(0)
  function hit(instance: typeof a, i: number) {
    const ray = new T.Raycaster(new T.Vector3(i * 0.05, 0.2, 0), new T.Vector3(0, -1, 0))
    const h = ray.intersectObject(instance.rig.asset.scene)[0]
    return h ? instance.resolveHit(h)?.part.id : undefined
  }
  for (let i = 0; i < 100; i++) expect(hit(a, i)).toBe('lamp' + i)
  a.setVisible('lamp28', false)
  expect(hit(a, 28)).toBeUndefined()
  expect(hit(a, 29)).toBe('lamp29')
  expect(hit(b, 28)).toBe('lamp28')
  expect(a.bounds('lamp29').getCenter(new T.Vector3()).x).toBeCloseTo(1.45)
  expect(() => a.overrideMaterial('lamp29', () => {})).toThrow('separateIds')
  a.overrideMaterial('sign', (m) => {
    m.opacity = 0.1
  })
  expect(b.rig.surfaces.find((s) => s.ranges[0][0] === 'sign')!.mesh.material).toMatchObject({ opacity: 1 })
  a.setVisible('lamp28', true)
  expect(hit(a, 28)).toBe('lamp28')
  a.dispose()
  b.dispose()
  for (let n = 0; n < 20; n++) {
    source.instantiate().dispose()
    expect(source.resources.instances).toBe(0)
  }
  source.dispose()
}, 30000)
it('uses a hysteresis band and retains exact quaternion endpoints', () => {
  const e = new Map([
    ['full', 0],
    ['medium', 2],
    ['distant', 6],
  ] as const)
  const view = { viewportHeight: 1000, fovDeg: 90, distanceM: 1 }
  for (let i = 0; i < 40; i++) {
    view.distanceM = i % 2 ? 0.93 : 1.04
    expect(selectDetail('full', e, view)).toBe('full')
    expect(selectDetail('medium', e, view)).toBe('medium')
  }
  expect(selectDetail('full', e, { ...view, distanceM: 5 })).toBe('distant')
  const t = trimChannel(
    { times: Float32Array.of(0, 1, 2), values: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, -1) },
    true,
    0.5,
    1,
  )
  expect([...t.times]).toEqual([0, 0.5, 1])
  expect(t.values[2]).toBeCloseTo(Math.SQRT1_2)
  expect(t.values[11]).toBeCloseTo(-Math.SQRT1_2)
})
