import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, it, expect, vi } from 'vitest'
import * as T from 'three'
import { createDocument, SceneStore, applyCommands } from '../../core'
import { AssetPool, importProject, exportProject } from '../../assets'
import { needs, recover, relink, scan } from '../../assets/recovery'
import { readProjectIndex } from '../../assets/package'
import { modelSchema, type ModelOptions } from './schema'
import { livingRows } from '../schedule'
import {
  catalog,
  candidateSource,
  filterCatalog,
  providerLeads,
  matchingCandidates,
  fetchModel,
  searchModels,
  clearDownloads,
} from './catalog'
import { makeModel, clipTime, modelResources } from './model'
import { combineSources, reviewRights } from './rights'
import { materialize } from './envelope'
import { inspectImage } from '../../assets/image'
import { inspectModel } from './stage'
import { inspectKtx2 } from './basis'
import { imageGlobals } from '../people/imageGlobals.test-support'
import { proposeReplacement, replacementCommands } from './replacement'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  clearDownloads()
})

function synth(interpolation = 'LINEAR') {
  const values =
    interpolation === 'CUBICSPLINE'
      ? [0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 0]
      : [0, 0, 0, 2, 0, 0]
  const data = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 3, ...values])
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Same name', children: [1] },
      { name: 'Same name', mesh: 0 },
    ],
    buffers: [{ byteLength: data.byteLength }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 8 },
      { buffer: 0, byteOffset: 44, byteLength: values.length * 4 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, type: 'SCALAR', count: 2, min: [1], max: [3] },
      { bufferView: 2, componentType: 5126, type: 'VEC3', count: values.length / 3 },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    animations: [
      {
        channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
        samplers: [{ input: 1, output: 2, interpolation }],
      },
    ],
  }
  return {
    json,
    data,
    glb: () => new Blob([materialize(json, [new Uint8Array(data.buffer)], data.byteLength)]),
  }
}
function wildlife(key: string) {
  const bytes = readFileSync('public/living/' + key + '.glb')
  const candidate = catalog.find((c) => c.key === key)!
  return { file: new Blob([Uint8Array.from(bytes)]), candidate, source: candidateSource(candidate) }
}
describe('registered model pipeline', () => {
  it('places trimmed and looping clip strips in Studio seconds at any playback rate', async () => {
    const pool = new AssetPool()
    const asset = await pool.registerModel(synth().glb(), 'Test')
    const periods = (settings: Partial<ModelOptions>) => {
      const doc = applyCommands(createDocument('Take', 'take'), [
        { op: 'asset', asset },
        {
          op: 'create',
          node: {
            id: 'actor',
            name: 'Actor',
            living: { kind: 'model', options: { assetId: asset.id, clip: 0, ...settings } },
          },
        },
        { op: 'timeline', patch: { fps: 24, duration: 4, loop: false } },
      ])
      return livingRows(doc)
        .find((r) => r.id === 'actor')!
        .periods.map((p) => [p.start, p.end])
    }
    const take = { start: 1.25, end: 2.75, speed: -2, loop: false }
    expect(periods({ ...take, offset: 1.5 })).toEqual([[1.5, 2.25]])
    expect(periods({ ...take, offset: -0.5 })).toEqual([[0, 0.25]])
    expect(periods({ ...take, offset: -2 })).toEqual([])
    expect(periods({ ...take, offset: 5 })).toEqual([])
    expect(periods({ speed: 2, offset: 0.25 })).toEqual([
      [0, 0.25],
      [0.25, 1.25],
      [1.25, 2.25],
      [2.25, 3.25],
      [3.25, 4],
    ])
    expect(periods({ speed: 0 })).toEqual([])
  })

  it.each(['LINEAR', 'CUBICSPLINE', 'STEP'])(
    'preserves %s with a nonzero start, source names, nested frames and independently sampled times',
    async (method) => {
      const pool = new AssetPool()
      const asset = await pool.registerModel(synth(method).glb(), 'Test')
      expect(asset.model.dimensions).toEqual([1000, 0, 1000])
      expect(asset.model.clips[0]).toMatchObject({ name: 'Clip 1', start: 1, end: 3, duration: 2 })
      const a = await makeModel({ assetId: asset.id, loop: false }, pool, asset)
      const b = await makeModel({ assetId: asset.id, speed: -1 }, pool, asset)
      const get = (actor: typeof a) => actor.root.getObjectByName('gltf_node_1')!
      expect(get(a).userData.sourceName).toEqual('Same name')
      expect(get(a).parent?.userData.sourceName).toEqual('Same name')
      a.seek(1)
      b.seek(0)
      expect(get(a).getWorldPosition(new T.Vector3()).x).toBeCloseTo(method === 'STEP' ? 0 : 1000, 4)
      expect(get(b).getWorldPosition(new T.Vector3()).x).toBeCloseTo(2000, 4)
      a.seek(2)
      expect(get(a).position.x).toEqual(2)
      a.seek(0)
      expect(get(a).position.x).toEqual(0)
      a.dispose()
      b.dispose()
    },
  )
  it.each(['LINEAR', 'STEP', 'CUBICSPLINE'])(
    'samples %s quaternion keys and preserves the source tangent orientation',
    async (interpolation) => {
      const { json, data } = synth(interpolation)
      const zero = [0, 0, 0, 0],
        q0 = [0, 0, 0, 1],
        q1 = [0, Math.SQRT1_2, 0, Math.SQRT1_2]
      const values =
        interpolation === 'CUBICSPLINE'
          ? [...zero, ...q0, 0, 0.4, 0, 0, ...zero, ...q1, ...zero]
          : [...q0, ...q1]
      const bytes = new Float32Array([...data.slice(0, 11), ...values])
      Object.assign(json.buffers[0], { byteLength: bytes.byteLength })
      Object.assign(json.bufferViews[2], { byteLength: values.length * 4 })
      Object.assign(json.accessors[2], { type: 'VEC4', count: values.length / 4 })
      json.animations[0].channels[0].target.path = 'rotation'
      const pool = new AssetPool(),
        asset = await pool.registerModel(
          new Blob([materialize(json, [new Uint8Array(bytes.buffer)], bytes.byteLength)]),
          'Rotation',
        )
      const actor = await makeModel({ assetId: asset.id, loop: false }, pool, asset)
      actor.seek(1)
      const actual = actor.root.getObjectByName('gltf_node_1')!.quaternion
      const expected =
        interpolation === 'STEP'
          ? new T.Quaternion()
          : new T.Quaternion(
              0,
              Math.SQRT1_2 * 0.5 + (interpolation === 'CUBICSPLINE' ? 0.1 : 0),
              0,
              (1 + Math.SQRT1_2) / 2,
            ).normalize()
      expect(actual.y).toBeCloseTo(expected.y, 6)
      expect(actual.w).toBeCloseTo(expected.w, 6)
      actor.seek(2)
      expect(actual.y).toBeCloseTo(Math.SQRT1_2, 6)
      actor.dispose()
    },
  )
  it('accepts a bounded sparse position override and verifies its deformed dimensions', async () => {
    const { json, data } = synth()
    const bytes = new Uint8Array(data.byteLength + 16)
    bytes.set(new Uint8Array(data.buffer))
    bytes[data.byteLength] = 2
    new Float32Array(bytes.buffer, data.byteLength + 4, 3).set([0, 2, 0])
    Object.assign(json.buffers[0], { byteLength: bytes.byteLength })
    json.bufferViews.push(
      { buffer: 0, byteOffset: data.byteLength, byteLength: 1 },
      { buffer: 0, byteOffset: data.byteLength + 4, byteLength: 12 },
    )
    Object.assign(json.accessors[0], {
      max: [1, 2, 0],
      sparse: { count: 1, indices: { bufferView: 3, componentType: 5121 }, values: { bufferView: 4 } },
    })
    const pool = new AssetPool()
    const asset = await pool.registerModel(
      new Blob([materialize(json, [bytes], bytes.byteLength)]),
      'Small sparse primitive',
    )
    expect(asset.model.dimensions).toEqual([1000, 0, 2000])
  })
  it.each(['Stag', 'Deer', 'Wolf'])(
    'imports real %s skin, clips and credits with shared mesh storage and independent poses',
    async (key) => {
      const pool = new AssetPool()
      const { file, candidate, source } = wildlife(key)
      const asset = await pool.registerModel(file, key, { source })
      if (process.env.KINETIC_MODEL_CORPUS) {
        const m = asset.model
        console.log(
          JSON.stringify({
            key,
            nodes: m.nodes,
            triangles: m.triangles,
            dimensions: m.dimensions,
            vertices: m.vertices,
            bones: m.bones,
            skins: m.skins,
            clips: m.clips.map((c) => [c.name, c.duration]),
            slots: m.slots,
            resolution: m.resolution,
            memory: m.memory,
          }),
        )
      }
      expect(asset.hash).toBe(candidate.hash)
      expect(candidate).toMatchObject({
        sourceMm: asset.model.dimensions,
        triangles: asset.model.triangles,
        joints: asset.model.bones,
        materials: asset.model.materials,
        textures: asset.model.textures,
        decodedBytes: asset.model.memory,
      })
      expect(asset.model.bones).toBeGreaterThan(30)
      expect(asset.model.clips.map((c) => c.name)).toEqual(['Walk', 'Idle', 'Eating', 'Gallop'])
      const opts = { assetId: asset.id, scale: candidate.scale }
      const a = await makeModel(opts, pool, asset)
      const b = await makeModel({ ...opts, clip: 1 }, pool, asset)
      const get = (actor: typeof a) => actor.root.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh
      expect(get(a).skeleton).not.toBe(get(b).skeleton)
      expect(get(a).geometry).toBe(get(b).geometry)
      const preview = await makeModel(opts, pool, asset, undefined, modelResources())
      expect(get(a).material).not.toBe(get(preview).material)
      expect(get(a).geometry).not.toBe(get(preview).geometry)
      const disposed = vi.fn()
      const material = [get(preview).material].flat()[0]
      material.addEventListener('dispose', disposed)
      preview.dispose()
      await Promise.resolve()
      expect(disposed).toHaveBeenCalledOnce()
      const before = get(a).skeleton.boneMatrices!.slice()
      const other = get(b).skeleton.boneMatrices!.slice()
      a.seek(0.223)
      expect(get(a).skeleton.boneMatrices).not.toEqual(before)
      expect(get(b).skeleton.boneMatrices).toEqual(other)
      a.seek(0)
      expect(get(a).skeleton.boneMatrices).toEqual(before)
      a.dispose()
      b.seek(0.5)
      b.dispose()
      const review = reviewRights([asset], 'game')
      expect(review.blocked).toBe(false)
      expect(review.manifest.assets[0].sources[0].verified).toBe(true)
      expect(review.credits).toContain('Quaternius')
    },
  )
  it('recognizes everyday names and keeps provider links separate from verified imports', async () => {
    expect(filterCatalog('street lamps').map((c) => c.key)).toEqual(['Lantern'])
    expect(filterCatalog('people').map((c) => c.key)).toEqual(['RiggedFigure'])
    expect(filterCatalog('running foxes').map((c) => c.key)).toEqual(['Fox'])
    expect(filterCatalog('walking wolves').map((c) => c.key)).toEqual(['Wolf'])
    expect(filterCatalog('houseplant').map((c) => c.key)).toEqual(['DiffuseTransmissionPlant'])
    expect(filterCatalog('fish').map((c) => c.key)).toEqual(['BarramundiFish'])
    expect(filterCatalog('avocados').map((c) => c.key)).toEqual(['Avocado'])
    expect(matchingCandidates(filterCatalog('cars'), { maxTriangles: 5000 })).toEqual([])
    const available = new Set(['SheenChair', 'ChairDamaskPurplegold', 'UnknownChair'])
    expect(providerLeads(available, 'chairs', {})).toHaveLength(2)
    expect(providerLeads(available, 'chairs', { license: 'CC0-1.0' })).toEqual([
      {
        name: 'Sheen chair',
        license: 'CC0-1.0',
        review: expect.stringContaining('/Models/SheenChair/README.md#legal'),
      },
    ])
    expect(providerLeads(available, 'chairs', { maxBytes: 20000 })).toEqual([])
    expect(providerLeads(available, 'chairs', { offline: true })).toEqual([])
    expect(providerLeads(new Set(), 'chairs', {})).toEqual([])
    await expect(fetchModel(new AssetPool(), 'SheenChair')).rejects.toThrow(/reviewed/)
  })
  it('compares dimensions, motion, rig, style, triangle cost and offline rights', () => {
    const rows = matchingCandidates(catalog, {
      rig: 'quadrupeds',
      animation: 'walking',
      offline: true,
      license: 'CC0-1.0',
      category: 'animals',
      style: 'low-poly',
      maxTriangles: 4000,
      minHeightMm: 1000,
      maxHeightMm: 2000,
    })
    expect(rows.map((c) => c.key)).toEqual(['Stag', 'Deer'])
    expect(matchingCandidates(rows, { maxBytes: 1_000_000 }).map((c) => c.key)).toEqual(['Deer'])
    expect(filterCatalog('quadrupeds walking GLB')).toHaveLength(4)
  })
  it.each(['Stag', 'Deer', 'Wolf'])(
    'samples the imported %s against the slope, measures raw and corrected skin, and seeks reversibly',
    async (key) => {
      const pool = new AssetPool(),
        { file, candidate, source } = wildlife(key)
      const asset = await pool.registerModel(file, key, { source })
      const route = {
        from: [0, 3500],
        to: [0, -3500],
        duration: 6,
        terrain: { slope: 8, relief: 0, width: 15000, depth: 15000 },
      }
      const opts = { assetId: asset.id, clip: 0, scale: candidate.scale }
      for (const offset of [0, 40, ...(key === 'Stag' ? [-1] : [])]) {
        const plant = offset !== -1
        const actor = await makeModel(
          modelSchema.parse({
            ...opts,
            traverse: {
              ...route,
              hoofOffset: plant ? offset : 0,
              plant,
              showContacts: true,
              showTrails: true,
            },
          }),
          pool,
          asset,
        )
        const initial = actor.inspect(0)
        expect(initial.path![2]).toBeGreaterThan(0)
        const samples = key === 'Stag' ? 360 : 60
        let active = 0,
          air = 0,
          gap = 0,
          raw = 0,
          drift = 0,
          reach = 0,
          angle = 0,
          worstTime = 0,
          joint = ''
        for (let i = 0; i <= samples; i++) {
          actor.seek((6 * i) / samples)
          const pose = actor.inspect((6 * i) / samples)
          for (const c of pose.contacts!) {
            if (!('rawGap' in c)) throw Error('Expected terrain walk measurements')
            if (!c.active) {
              air++
              continue
            }
            active++
            if (c.gap > gap) {
              worstTime = (6 * i) / samples
              joint = c.joint
              gap = c.gap
            }
            raw = Math.max(raw, Math.abs(c.rawGap))
            drift = Math.max(drift, c.driftMm ?? 0)
            reach = Math.max(reach, c.reachMm)
            angle = Math.max(angle, c.angle)
          }
        }
        expect(actor.inspect(7).path![2]).toBeLessThan(0)
        expect(actor.inspect(0)).toEqual(initial)
        if (process.env.KINETIC_MODEL_CORPUS)
          console.log(
            JSON.stringify({
              species: key,
              offset,
              plant,
              active,
              air,
              gap,
              raw,
              drift,
              reach,
              angle,
              worstTime,
              joint,
            }),
          )
        expect(active).toBeGreaterThan(samples)
        expect(air).toBeGreaterThan(0)
        if (plant) {
          expect(gap).toBeGreaterThanOrEqual(offset * 0.8)
          expect(gap).toBeLessThan(5 + offset)
          expect(drift).toBeLessThan(5)
          expect(reach).toBeLessThan(0.01)
        } else {
          expect(gap).toBeGreaterThan(15)
          expect(gap).toBeCloseTo(raw)
          expect(drift).toBeGreaterThan(60)
        }
        actor.dispose()
      }
    },
  )
  it('binds original bytes to the document, and reopens the portable package with an empty pool', async () => {
    const pool = new AssetPool()
    const { file, source } = wildlife('Deer')
    const asset = await pool.registerModel(file, 'Doe', { source, id: 'deer' })
    const store = new SceneStore(createDocument('Walk', 'study'), (doc) => pool.bind(doc))
    const project = await store.apply([
      { op: 'asset', asset },
      {
        op: 'create',
        node: {
          id: 'doe',
          name: 'Doe',
          living: { kind: 'model', options: { assetId: 'deer', clip: 2, scale: 0.32 } },
        },
      },
    ])
    const bundle = exportProject(project, pool)
    expect(bundle.ext).toEqual('kinetic')
    const next = new AssetPool()
    const reopened = await importProject(bundle.blob, next)
    expect(reopened.assets).toEqual([asset])
    expect(await next.blob(asset).arrayBuffer()).toEqual(await file.arrayBuffer())
    const corrupted = new Blob([bundle.blob.slice(0, -1), new Uint8Array([221])])
    await expect(importProject(corrupted, next)).rejects.toThrow()
    expect(next.blob(asset).size).toEqual(file.size)
  })
  it('rejects invalid names, sparse data and destructive resource requests before allowing the next valid file', async () => {
    const pool = new AssetPool()
    const bad = synth()
    bad.json.nodes[0].children = [0]
    await expect(pool.registerModel(bad.glb(), 'Circular')).rejects.toThrow(/Cyclic/)
    const oversized = synth()
    oversized.json.accessors[0].count = 500_000_000
    await expect(pool.registerModel(oversized.glb(), 'Oversized')).rejects.toThrow(/count/)
    const nan = synth()
    nan.data[0] = NaN
    await expect(pool.registerModel(nan.glb(), 'NaN')).rejects.toThrow(/numeric/)
    const invalid = synth()
    Object.assign(invalid.json.accessors[0], {
      sparse: { count: 2, indices: { bufferView: 0, componentType: 5121 }, values: { bufferView: 0 } },
    })
    await expect(pool.registerModel(invalid.glb(), 'Sparse')).rejects.toThrow(/Sparse/)
    const draco = synth()
    Object.assign(draco.json, { extensionsUsed: ['KHR_draco_mesh_compression'] })
    await expect(pool.registerModel(draco.glb(), 'Draco')).rejects.toThrow(/KHR_draco/)
    const c = new AbortController()
    c.abort()
    await expect(pool.registerModel(synth().glb(), 'Cancel', { signal: c.signal })).rejects.toThrow()
    expect((await pool.registerModel(synth().glb(), 'Good')).model.triangles).toBe(1)
    expect(modelSchema.safeParse({ assetId: 'a', scale: -1 }).success).toBe(false)
  })
  it('bounds documents, accessor growth and nested external references before decoding', async () => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const pool = new AssetPool()
    const tooDeep = new Blob(['['.repeat(5000) + ']'.repeat(5000)])
    await expect(pool.registerModel(tooDeep, 'Deep')).rejects.toThrow(/nesting/)
    const tooMany = new Blob(['[' + '[],'.repeat(500_001) + '[]]'])
    await expect(pool.registerModel(tooMany, 'Wide')).rejects.toThrow(/structure/)
    const external = synth()
    Object.assign(external.json, {
      extensionsUsed: ['KHR_materials_clearcoat'],
      materials: [{ extensions: { KHR_materials_clearcoat: { uri: 'https://example.invalid/map' } } }],
    })
    await expect(pool.registerModel(external.glb(), 'External')).rejects.toThrow(/Nested/)
    const required = synth()
    Object.assign(required.json, { extensionsRequired: ['PRIVATE_unknown'] })
    await expect(pool.registerModel(required.glb(), 'Required')).rejects.toThrow(/PRIVATE_unknown/)
    const expanded = synth()
    Object.assign(expanded.json, {
      extensionsUsed: ['KHR_texture_basisu'],
      accessors: [{ count: 4_000_000, type: 'MAT4' }],
    })
    await expect(pool.registerModel(expanded.glb(), 'Expansion')).rejects.toThrow(/128 MiB/)
    const sparse = synth()
    Object.assign(sparse.json, {
      accessors: Array(3).fill({ count: 4_000_000, type: 'SCALAR', sparse: { count: 1 } }),
    })
    await expect(pool.registerModel(sparse.glb(), 'Sparse')).rejects.toThrow(/Sparse lookup/)
    const huge = synth()
    Object.assign(huge.json, { nodes: Array(4097).fill({}) })
    await expect(pool.registerModel(huge.glb(), 'Nodes')).rejects.toThrow(/nodes/)
    const ignored = synth()
    Object.assign(ignored.json.nodes[0], {
      extras: { uri: 'https://example.invalid/image', note: '[{},'.repeat(50) },
    })
    const legal = await pool.registerModel(ignored.glb(), 'Recovery')
    expect(legal.model.triangles).toBe(1)
    expect(request).not.toHaveBeenCalled()
  })
  it('limits declared KTX2 expansion, layers, level bounds and pixels before decoding', () => {
    const bytes = new ArrayBuffer(136),
      view = new DataView(bytes)
    view.setUint32(0, 0xab4b5458)
    view.setUint32(4, 0x203230bb)
    view.setUint32(8, 0x0d0a1a0a)
    const set = (p: number, n: number) => view.setUint32(p, n, true)
    set(16, 1)
    set(20, 4)
    set(24, 4)
    set(36, 1)
    set(40, 1)
    set(48, 104)
    set(52, 16)
    set(80, 120)
    set(88, 16)
    set(96, 16)
    expect(inspectKtx2(bytes, 16)).toEqual({ width: 4, height: 4 })
    expect(() => inspectKtx2(bytes, 15)).toThrow(/pixel budget/)
    for (const [offset, value] of [
      [20, 16384],
      [32, 5],
      [36, 6],
      [40, 14],
      [44, 3],
      [80, 124],
      [88, 70],
      [96, 8_000_000],
    ]) {
      const before = view.getUint32(offset, true)
      set(offset, value)
      expect(() => inspectKtx2(bytes, 16_777_216)).toThrow()
      set(offset, before)
    }
  })
  it('resolves companion buffers from explicit selections only and retains original bytes', async () => {
    const pool = new AssetPool()
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { json, data } = synth()
    const companion = new File([data], 'mesh.bin')
    function withUri(uri: string) {
      Object.assign(json.buffers[0], { uri })
      return new Blob([JSON.stringify(json)])
    }
    for (const uri of [
      'https://untrusted.invalid/example.bin',
      '../mesh.bin',
      '%2e%2e/mesh.bin',
      'C:\\mesh.bin',
      '//share/model.bin',
      'neighbor.bin',
    ])
      await expect(pool.registerModel(withUri(uri), 'mesh', { companions: [companion] })).rejects.toThrow()
    const asset = await pool.registerModel(withUri('buffers/mesh.bin'), 'mesh', { companions: [companion] })
    expect(asset.mime).toBe('application/vnd.kinetic.gltf')
    expect(asset.model.files.map((f) => f.name)).toEqual(['model.gltf', 'mesh.bin'])
    expect(fetch).not.toHaveBeenCalled()
    const p2 = new AssetPool()
    await p2.hydrate({ assets: [asset] }, [pool.blob(asset)])
    expect(p2.blob(asset).size).toEqual(asset.size)
  })
  it('recovers intact glTF members without trusting damaged or truncated package bytes', async () => {
    const pool = new AssetPool()
    const { json, data } = synth()
    Object.assign(json.buffers[0], { uri: 'mesh.bin' })
    const source = new Blob([JSON.stringify(json)])
    const buffer = new File([data], 'mesh.bin')
    const asset = await pool.registerModel(source, 'Component', { companions: [buffer] })
    const doc = applyCommands(createDocument('Production', 'relink'), [{ op: 'asset', asset }])
    const file = exportProject(doc, pool).blob
    const broken = new Uint8Array(await file.arrayBuffer())
    broken[broken.length - 1] ^= 1
    const damaged = new Blob([broken])
    const missingHead = new Uint8Array(await file.arrayBuffer())
    missingHead[missingHead.length - buffer.size - 1] ^= 1
    for (const [input, original] of [
      [damaged, buffer],
      [file.slice(0, -8), buffer],
      [new Blob([missingHead]), source],
    ] as const) {
      const fresh = new AssetPool()
      await expect(importProject(input, fresh)).rejects.toThrow()
      const plan = await scan(await readProjectIndex(input))
      expect(needs(plan)).toHaveLength(1)
      expect(needs(plan)[0].size).toBe(original.size)
      await expect(relink(plan, [new Blob([new Uint8Array(original.size)])])).rejects.toThrow(
        /matching originals/,
      )
      await expect(recover(plan, fresh)).rejects.toThrow(/remaining/)
      expect(() => fresh.blob(asset)).toThrow()
      const restored = await recover(await relink(plan, [new File([original], 'renamed')]), fresh)
      expect(restored.id).not.toBe(doc.id)
      expect(restored.assets).toEqual(doc.assets)
      expect(await fresh.blob(asset).arrayBuffer()).toEqual(await pool.blob(asset).arrayBuffer())
    }
    const header = new Uint8Array(await file.arrayBuffer())
    header[header.length - asset.size] ^= 1
    const restored = await scan(await readProjectIndex(new Blob([header])))
    expect(needs(restored)).toEqual([])
    await expect(recover(restored, new AssetPool())).resolves.toMatchObject({ revision: 0 })
  })
  it('checks private fields, explicit output restrictions, attribution and provenance union', async () => {
    const pool = new AssetPool()
    const { file, source } = wildlife('Wolf')
    const a = await pool.registerModel(file, 'Wolf', { source })
    const b = await pool.registerModel(file, 'Wolf local')
    b.sources[0] = {
      ...b.sources[0],
      license: 'restricted',
      allowed: ['render'],
      creator: 'User',
      url: 'https://private.invalid?token=hidden',
      evidence: 'C:\\local\\photo.jpg',
    }
    const combined = combineSources(a, b)
    expect(combined.id).toBe(a.id)
    expect(combined.sources).toHaveLength(2)
    expect(reviewRights([combined], 'model').blocked).toBe(true)
    const review = reviewRights([combined], 'render')
    expect(review.blocked).toBe(false)
    expect(review.issues[0].severity).toBe('review')
    expect(JSON.stringify(review)).not.toMatch(/private\.invalid|hidden|photo\.jpg/)
    expect(
      reviewRights([{ ...b, sources: [{ ...b.sources[0], license: 'CC-BY-4.0' }] }], 'render').blocked,
    ).toBe(true)
    expect(filterCatalog('quadruped walk offline')).toHaveLength(3)
    expect(clipTime({ assetId: 'a', speed: -2, start: 1, end: 5 }, 0, 7, 0.25)).toBe(4.5)
  })
  it('decodes an offline snapshot inside its host worker and verifies the original metadata again', async () => {
    const file = synth().glb()
    const asset = await new AssetPool().registerModel(file, 'Measured')
    vi.stubGlobal('WorkerGlobalScope', class {})
    const forbidden = vi.fn(() => {
      throw Error('Nested workers unavailable')
    })
    vi.stubGlobal('Worker', forbidden)
    const { preparedModel } = await import('./stage')
    expect((await preparedModel(file, asset)).record.hash).toEqual(asset.hash)
    await expect(preparedModel(file, { ...asset, hash: '0'.repeat(64) })).rejects.toThrow(/no longer matches/)
    expect(forbidden).not.toHaveBeenCalled()
  })
  it('aborts a running worker, handles error and timeout, and recovers in the same asset pool', async () => {
    const pool = new AssetPool(),
      file = synth().glb()
    const asset = await pool.registerModel(file, 'Prior')
    const terminate = vi.fn()
    let crash = () => {}
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        onerror = () => {}
        postMessage() {
          crash = () => this.onerror()
        }
      },
    )
    const c = new AbortController()
    const cancelled = inspectModel(file, [], c.signal)
    c.abort()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    const broken = pool.registerModel(file, 'Broken')
    await Promise.resolve()
    crash()
    await expect(broken).rejects.toThrow(/worker stopped/)
    vi.useFakeTimers()
    const timeout = inspectModel(file)
    const check = expect(timeout).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(30_001)
    await check
    expect(terminate).toHaveBeenCalledTimes(3)
    vi.unstubAllGlobals()
    expect(pool.blob(asset).size).toBe(file.size)
    expect((await pool.registerModel(file, 'Retry')).hash).toBe(asset.hash)
  })
  it('rejects changed or unavailable catalogue bytes and reuses a complete, verified local download', async () => {
    const pool = new AssetPool(),
      { file } = wildlife('Stag')
    const send = vi
      .fn()
      .mockResolvedValueOnce(new Response(new Uint8Array([0]), { status: 404 }))
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response('[]', { headers: { 'Content-Length': '9999999' } }))
      .mockResolvedValueOnce(new Response('changed'))
      .mockResolvedValueOnce(new Response(file))
    vi.stubGlobal('fetch', send)
    await expect(searchModels('', undefined, true)).rejects.toThrow(/unavailable/)
    await expect(searchModels('', undefined, true)).rejects.toThrow(/hash mismatch/)
    await expect(fetchModel(pool, 'Stag')).rejects.toThrow(/grown/)
    await expect(fetchModel(pool, 'Stag')).rejects.toThrow(/hash mismatch/)
    const first = await fetchModel(pool, 'Stag')
    const other = await fetchModel(pool, 'Stag')
    expect(pool.blob(first)).toBe(pool.blob(other))
    expect(send).toHaveBeenCalledTimes(5)
    expect(send.mock.calls[0][1]).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    })
    const original = {
      ...other,
      sources: [{ ...other.sources[0], attribution: 'forged', license: 'unknown' as const }],
    }
    expect(reviewRights([original], 'render').credits).not.toContain('forged')
  })
  it('recognizes a renamed bundled file by hash and keeps edited files unverified', async () => {
    const { file, candidate } = wildlife('Wolf')
    const pool = new AssetPool()
    const same = await pool.registerUploadedModel(file, 'Unrelated file name.glb')
    expect(same.hash).toEqual(candidate.hash)
    expect(pool.blob(same).size).toEqual(candidate.bytes)
    expect(same.sources[0]).toMatchObject({ provider: 'Quaternius', license: 'CC0-1.0' })
    const different = await pool.registerUploadedModel(synth().glb(), 'Wolf.glb')
    expect(different.sources[0]).toMatchObject({ provider: 'local', license: 'unknown' })
    expect(reviewRights([different], 'app').blocked).toBe(true)
  })
  it('maps renamed joints and reordered clips across linked uses in one command batch and flags ambiguous names', async () => {
    const pool = new AssetPool(),
      { file } = wildlife('Deer')
    const a = await pool.registerModel(file, 'Old', { id: 'deer' })
    const b = structuredClone(a)
    b.model.clips.reverse()
    b.model.slots.reverse()
    b.model.joints[0].name = 'Changed'
    const { map, changes } = proposeReplacement(a, b)
    expect(changes.some((c) => c.kind === 'joint' && c.reason === 'missing')).toBe(true)
    expect(map.clip[0]).toBe(3)
    const store = new SceneStore(createDocument('Walk', 'study'), (doc) => pool.bind(doc))
    const doc = await store.apply([
      { op: 'asset', asset: a },
      {
        op: 'create',
        node: {
          id: 'doe',
          name: 'Doe',
          living: { kind: 'model', options: { assetId: 'deer', clip: 2, scale: 0.32 } },
        },
      },
      {
        op: 'create',
        node: {
          id: 'doe2',
          name: 'Doe 2',
          living: { kind: 'model', options: { assetId: 'deer', materials: [{ slot: 0, color: '#444444' }] } },
        },
      },
    ])
    const commands = replacementCommands(doc, b, map)
    expect(commands).toHaveLength(3)
    expect(commands[1]).toMatchObject({
      op: 'update',
      id: 'doe',
      patch: { living: { options: { clip: 1, scale: 0.32 } } },
    })
    expect(commands[2]).toMatchObject({
      op: 'update',
      id: 'doe2',
      patch: { living: { options: { clip: 3, materials: [{ slot: 6, color: '#444444' }] } } },
    })
    const duplicated = structuredClone(a)
    duplicated.model.clips[2].name = duplicated.model.clips[0].name
    expect(proposeReplacement(a, duplicated).map.clip[0]).toBe(-2)
    b.model.clips[2].name = b.model.clips[3].name
    const conflict = proposeReplacement(a, b)
    expect(conflict.changes.some((c) => c.reason === 'ambiguous')).toBe(true)
    expect(() => replacementCommands(doc, b, conflict.map)).toThrow(/Resolve/)
    await expect(store.apply(commands)).rejects.toThrow()
    expect(store.getSnapshot().assets![0]).toEqual(a)
  })
  it('reimports an original fitted wardrobe and facial animation through the same bounded model preflight', async () => {
    imageGlobals()
    const { stationPeople, personSchema } = await import('../people/schema')
    const { runExport } = await import('../../interchange/run')
    const { settings } = await import('../../interchange/plan')
    const recipe = {
      kind: 'person' as const,
      options: personSchema.parse({
        ...stationPeople[0],
        action: 'walk',
        cloth: 'off',
        cues: [
          { time: 0, mouth: 0 },
          { time: 0.5, mouth: 1 },
        ],
      }),
    }
    const id = 'crew'
    const doc = applyCommands(createDocument('Wardrobe', 'wardrobe'), [
      { op: 'create', node: { id, name: 'Crew', living: recipe } },
      { op: 'timeline', patch: { fps: 24, duration: 1, loop: false } },
    ])
    const source = {
      living: [{ id, recipe }],
      geometries: [],
      textures: [],
      meshes: [],
      surfaces: [],
      triangles: 0,
    }
    vi.stubGlobal(
      'FileReader',
      class {
        result?: ArrayBuffer
        onloadend?: () => void
        async readAsArrayBuffer(blob: Blob) {
          this.result = await blob.arrayBuffer()
          this.onloadend?.()
        }
      },
    )
    const { blob } = await runExport(
      { doc, time: 0, options: settings(doc, { profile: 'articulated', fps: 24 }), source },
      new AbortController().signal,
    )
    const pool = new AssetPool(),
      asset = await pool.registerModel(blob, 'Crew.glb')
    const actor = await makeModel({ assetId: asset.id }, pool, asset)
    const skins: T.SkinnedMesh[] = []
    actor.root.traverse((m) => {
      if (m instanceof T.SkinnedMesh) skins.push(m)
    })
    expect(skins.length).toBeGreaterThan(7)
    expect(asset.model.morphs).toBeGreaterThan(0)
    expect(asset.model.textures).toBeGreaterThan(0)
    expect(asset.model.clips).toHaveLength(1)
    const before = skins[0].skeleton.boneMatrices!.slice()
    actor.seek(0.5)
    expect(skins[0].skeleton.boneMatrices).not.toEqual(before)
    actor.seek(0)
    expect(skins[0].skeleton.boneMatrices).toEqual(before)
    if (process.env.KINETIC_MODEL_CORPUS)
      console.log(
        JSON.stringify({
          wardrobe: skins.length,
          bytes: asset.size,
          bones: asset.model.bones,
          triangles: asset.model.triangles,
          morphs: asset.model.morphs,
          clips: asset.model.clips.length,
        }),
      )
    actor.dispose()
  }, 30000)
})

// Point this at a small, locally authorized collection for a structural check.
// Header and scene tests in Node cannot prove raster decoding or GPU fidelity.
if (process.env.KINETIC_MODEL_CORPUS) {
  const dir = process.env.KINETIC_MODEL_CORPUS
  for (const [sample, extension] of [
    ['RiggedFigure-Draco', 'KHR_draco_mesh_compression'],
    ['AnisotropyBarnLamp-KTX', 'KHR_texture_basisu'],
  ]) {
    const path = join(dir, sample + '.gltf')
    if (existsSync(path))
      it(
        'decodes ' + sample + ' with the bundled codec and keeps compressed original bytes',
        async () => {
          vi.stubGlobal('self', globalThis)
          vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({
            ...inspectImage(await blob.arrayBuffer()),
            close() {},
          }))
          const localFetch = fetch
          vi.stubGlobal('fetch', async (input: Request | string) => {
            const url = typeof input === 'string' ? input : input.url
            if (url.startsWith('blob:')) return localFetch(input)
            const path = url.endsWith('draco_decoder.wasm')
              ? 'draco/gltf/draco_decoder.wasm'
              : url.endsWith('basis_transcoder.wasm')
                ? 'basis/basis_transcoder.wasm'
                : ''
            if (!path) throw Error('Unexpected request')
            return new Response(Uint8Array.from(readFileSync('node_modules/three/examples/jsm/libs/' + path)))
          })
          const original = readFileSync(path)
          const doc = JSON.parse(original.toString())
          expect(doc.extensionsUsed).toContain(extension)
          const names =
            sample === 'RiggedFigure-Draco'
              ? ['RiggedFigure0.bin']
              : [
                  'AnisotropyBarnLamp.bin',
                  'AnisotropyBarnLamp_normalbump.ktx2',
                  'AnisotropyBarnLamp_occlusionroughnessmetal.ktx2',
                  'AnisotropyBarnLamp_basecolor.ktx2',
                  'AnisotropyBarnLamp_anisotropy.ktx2',
                ]
          const companions = names.map(
            (name) => new File([Uint8Array.from(readFileSync(join(dir, name)))], name),
          )
          const pool = new AssetPool()
          const source = new Blob([Uint8Array.from(original)])
          const damaged = companions.slice()
          if (sample === 'RiggedFigure-Draco') {
            const bytes = new Uint8Array(await companions[0].arrayBuffer())
            const index = doc.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression.bufferView
            bytes[doc.bufferViews[index].byteOffset ?? 0] = 0
            damaged[0] = new File([bytes], names[0])
          } else {
            const bytes = await companions[1].arrayBuffer()
            new DataView(bytes).setUint32(20, 65535, true)
            damaged[1] = new File([bytes], names[1])
          }
          await expect(pool.registerModel(source, sample, { companions: damaged })).rejects.toThrow(
            /Draco|KTX2|4,096/,
          )
          const asset = await pool.registerModel(source, sample, { companions })
          expect(asset.model.extensions).toContain(extension)
          expect(asset.model.files).toHaveLength(names.length + 1)
          const { triangles, bones, clips, textures, warnings, dimensions, resolution } = asset.model
          console.log(
            JSON.stringify({
              sample,
              triangles,
              bones,
              clips: clips.length,
              textures,
              warnings,
              dimensions,
              resolution,
              hash: asset.hash,
            }),
          )
          const actor = await makeModel({ assetId: asset.id }, pool, asset)
          actor.seek(0.2)
          if (sample === 'RiggedFigure-Draco') {
            expect(bones).toEqual(19)
            expect(clips).toHaveLength(1)
            expect(actor.root.getObjectByProperty('isSkinnedMesh', true)).toBeDefined()
          } else {
            expect(textures).toEqual(4)
            expect(resolution).toEqual([2048, 2048])
            expect(warnings.join(' ')).toContain('KTX2')
          }
          actor.dispose()
          expect((await pool.registerModel(synth().glb(), 'Next valid')).model.triangles).toBe(1)
        },
        20_000,
      )
  }
  it('measures selected public samples without network or private files', async () => {
    vi.stubGlobal('self', globalThis)
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => ({
      ...inspectImage(await blob.arrayBuffer()),
      close() {},
    }))
    for (const key of [
      'Fox',
      'CesiumMan',
      'RiggedFigure',
      'Lantern',
      'WaterBottle',
      'CesiumMilkTruck',
      'AnimatedMorphCube',
      'DiffuseTransmissionPlant',
      'RobotExpressive',
    ]) {
      const pool = new AssetPool()
      const bytes = readFileSync(join(dir, key + '.glb'))
      const asset = await pool.registerModel(new Blob([Uint8Array.from(bytes)]), key)
      const m = asset.model
      const obj = await makeModel({ assetId: asset.id }, pool, asset)
      const item = catalog.find((c) => c.key === key)
      if (item)
        expect(item).toMatchObject({
          sourceMm: m.dimensions,
          triangles: m.triangles,
          joints: m.bones,
          materials: m.materials,
          textures: m.textures,
          decodedBytes: m.memory,
          resolution: m.resolution,
          clips: m.clips.map((c) => c.name),
        })
      if (['RiggedFigure', 'CesiumMan', 'RobotExpressive'].includes(key)) {
        const { suggestMapping } = await import('../people/retarget')
        const map = suggestMapping(m.joints).map(({ semantic, node }) => ({ semantic, node }))
        const options = modelSchema.parse({
          assetId: asset.id,
          clip: 0,
          scale: 1700 / m.dimensions[2],
          retarget: { action: 'walk', map },
        })
        const retargeted = await makeModel(options, pool, asset)
        const matrices = () =>
          Array.from(
            (retargeted.root.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh).skeleton
              .boneMatrices!,
          )
        const before = matrices()
        retargeted.seek(0.37)
        const pose = matrices()
        expect(pose).not.toEqual(before)
        expect(pose.every(Number.isFinite)).toBe(true)
        retargeted.seek(0)
        expect(matrices()).toEqual(before)
        const probe = retargeted.inspect(0.37)
        expect(probe.retarget?.action).toEqual('walk')
        expect(matrices()).toEqual(before)
        retargeted.seek(0.37)
        expect(matrices()).toEqual(pose)
        const store = new SceneStore(createDocument('Retime', 'study'), (doc) => pool.bind(doc))
        const project = await store.apply([
          { op: 'asset', asset },
          { op: 'create', node: { id: 'actor', name: key, living: { kind: 'model', options } } },
        ])
        const next = new AssetPool()
        const reopened = await importProject(exportProject(project, pool).blob, next)
        expect(reopened.nodes[0].living?.options).toEqual(options)
        const again = await makeModel(options, next, asset)
        again.seek(0.37)
        expect(
          Array.from(
            (again.root.getObjectByProperty('isSkinnedMesh', true) as T.SkinnedMesh).skeleton.boneMatrices!,
          ),
        ).toEqual(pose)
        retargeted.dispose()
        again.dispose()
      }
      obj.seek(0.125)
      obj.dispose()
      console.log(
        JSON.stringify({
          key,
          hash: asset.hash,
          bytes: asset.size,
          nodes: m.nodes,
          triangles: m.triangles,
          dimensions: m.dimensions,
          vertices: m.vertices,
          bones: m.bones,
          skins: m.skins,
          clips: m.clips.map((c) => [c.name, c.duration]),
          morphs: m.morphs,
          slots: m.materials,
          textures: m.textures,
          pixels: m.pixels,
          resolution: m.resolution,
          memory: m.memory,
          warnings: m.warnings,
        }),
      )
      expect(m.triangles).toBeGreaterThan(0)
    }
  }, 30000)
}
