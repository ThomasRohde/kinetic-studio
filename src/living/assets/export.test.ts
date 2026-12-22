import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { applyCommands, createDocument } from '../../core'
import { worldMatrices, evaluate } from '../../core/motion'
import { AssetPool } from '../../assets'
import { runExport } from '../../interchange/run'
import { settings } from '../../interchange/plan'
import { sourceFor } from '../runtime'
import { indexAsset } from '../../../runtime/kinetic'
import { Player, bindMotion, readMotion } from '../../../runtime/motion'
import { imageGlobals } from '../people/imageGlobals.test-support'
import { clipKnots, makeModel } from './model'
import { materialize } from './envelope'
import { release } from './decode'
import { catalog } from './catalog'
import { localSource, reviewRights } from './rights'
import type { ModelAsset, ModelOptions, ModelSource } from './schema'
import { probes, randomTimes, checkMesh, meshes } from './export-probes.test-support'

const corpus = process.env.KINETIC_MODEL_CORPUS
const output = process.env.KINETIC_EXPORT_AUDIT_OUTPUT
const validator = process.env.KINETIC_GLTF_VALIDATOR
if (process.env.KINETIC_BLENDER_AUDIT) {
  it('passes Blender calibration and production files to a fresh independent glTF loader', async () => {
    const { blenderAudit } = await import('./blender-probes.test-support')
    await blenderAudit(
      process.env.KINETIC_BLENDER_AUDIT!,
      {
        operator: process.env.KINETIC_OPERATOR_GLB,
        animal: process.env.KINETIC_ANIMAL_GLB,
      },
      externalCheck,
    )
  }, 90000)
}
const pose = 0.367
const ids = ['lead', 'trail']

beforeEach(() => {
  imageGlobals()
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
  // No network access. The ordinary GLTFLoader below must work without any
  // codec configured, even if the original was a compressed companion set.
  const read = fetch
  vi.stubGlobal('fetch', async (input: Request | string) => {
    const url = typeof input === 'string' ? input : input.url
    if (url.startsWith('blob:')) return read(input)
    const file = url.endsWith('draco_decoder.wasm')
      ? 'draco/gltf/draco_decoder.wasm'
      : url.endsWith('basis_transcoder.wasm')
        ? 'basis/basis_transcoder.wasm'
        : ''
    if (!file) throw Error('Unexpected request ' + url)
    return new Response(Uint8Array.from(readFileSync('node_modules/three/examples/jsm/libs/' + file)))
  })
})
afterEach(() => vi.unstubAllGlobals())

type Sample = {
  name: string
  scale: number
  clip?: number
  loop?: boolean
  codec?: string
  companions?: string[]
  source?: Pick<ModelSource, 'creator' | 'license' | 'evidence' | 'attribution'>
}
const stag: Sample = { name: 'Stag', scale: 0.35 }
const samples: Sample[] = [stag]
if (corpus) {
  const meshopt = catalog.find((c) => c.key === 'Stag')!
  const rigged = catalog.find((c) => c.key === 'RiggedFigure')!
  samples.push(
    { name: 'Fox', scale: 0.01, clip: 1 },
    { name: 'RiggedFigure', scale: 1 },
    { name: 'AnimatedMorphCube', scale: 0.5 },
    {
      name: 'RobotExpressive',
      scale: 0.4,
      clip: 10,
      source: {
        creator: 'Tomás Laulhé and Don McCurdy',
        license: 'CC0-1.0',
        evidence: 'https://github.com/mrdoob/three.js/tree/r187/examples/models/gltf/RobotExpressive',
        attribution: 'Model by Tomás Laulhé, glTF conversion and modifications by Don McCurdy.',
      },
    },
    {
      name: 'RiggedFigure-Draco',
      scale: 1,
      companions: ['RiggedFigure0.bin'],
      source: {
        creator: rigged.creator,
        license: rigged.license,
        evidence: rigged.evidence,
        attribution: rigged.credit,
      },
    },
    ...['KHR', 'EXT'].map((ext) => ({
      name: 'Stag-' + ext,
      codec: ext + '_meshopt_compression',
      scale: 0.35,
      source: {
        creator: meshopt.creator,
        license: meshopt.license,
        evidence: meshopt.evidence,
        attribution: meshopt.credit + ' Locally recompressed with meshoptimizer.',
      },
    })),
  )
  if (output)
    samples.push({
      name: 'AnisotropyBarnLamp-KTX',
      scale: 1,
      clip: -1,
      companions: [
        'AnisotropyBarnLamp.bin',
        ...['normalbump', 'occlusionroughnessmetal', 'basecolor', 'anisotropy'].map(
          (t) => 'AnisotropyBarnLamp_' + t + '.ktx2',
        ),
      ],
      source: {
        creator: 'Eric Chadwick, Wayfair, LLC',
        license: 'CC-BY-4.0',
        evidence:
          'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/6927e3f720516e33929f0361d564a2c075f4b3d2/Models/AnisotropyBarnLamp',
        attribution: 'Copyright 2023 Wayfair, LLC. Eric Chadwick. CC BY 4.0.',
      },
    })
}

async function register(pool: AssetPool, sample: Sample) {
  const file = sample.name + (sample.companions ? '.gltf' : '.glb')
  const dir = sample.name === stag.name ? 'public/living' : corpus!
  const blob = sample.codec
    ? (await (await import('./meshopt.test-support')).packed(sample.codec)).glb()
    : new Blob([Uint8Array.from(readFileSync(join(dir, file)))])
  if (!sample.source) return pool.registerUploadedModel(blob, file)
  const hash = createHash('sha256')
    .update(new Uint8Array(await blob.arrayBuffer()))
    .digest('hex')
  const source: ModelSource = {
    ...localSource(sample.name, hash),
    ...sample.source,
    allowed: ['game', 'model', 'animation'],
  }
  const companions = sample.companions?.map((f) => new File([Uint8Array.from(readFileSync(join(dir, f)))], f))
  return pool.registerModel(blob, file, { source, companions })
}

function fixture(asset: ModelAsset, pool: AssetPool, sample: Sample) {
  const choices = ids.map((_, i): ModelOptions => ({
    assetId: asset.id,
    clip: sample.clip ?? 0,
    scale: sample.scale,
    loop: sample.loop ?? false,
    speed: i ? -1 : 1,
    offset: i ? -1 / 12 : 0,
    ...(i && asset.model.slots.length ? { materials: [{ slot: 0, color: '#ac642e' }] } : {}),
  }))
  const doc = applyCommands(createDocument('Take', 'take'), [
    { op: 'asset', asset },
    {
      op: 'create',
      node: {
        id: 'stage',
        name: 'Stage',
        position: [712, -397, 173],
        rotation: [9, -7, 11],
        pivot: [42, 54, -38],
      },
    },
    ...ids.map((id, i) => ({
      op: 'create' as const,
      node: {
        id,
        parentId: 'stage',
        name: 'Actor',
        living: { kind: 'model' as const, options: choices[i] },
        position: [i ? -11421 : 1430, i ? 59510 : 770, 220] as [number, number, number],
        rotation: [12, 3, i ? -76 : 39] as [number, number, number],
        scale: [1.03, 1.03, 1.03] as [number, number, number],
      },
    })),
    { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'stage', axis: 'z', speed: 14 } },
    { op: 'timeline', patch: { fps: 30, duration: 1, loop: false } },
  ])
  const source = {
    living: doc.nodes.filter((n) => !!n.living).map((n) => sourceFor(doc, n.id, n.living!, pool)),
    geometries: [],
    textures: [],
    meshes: [],
    surfaces: [],
    triangles: 0,
  }
  return { doc, source, choices }
}

async function externalCheck(bytes: Uint8Array) {
  if (!validator) return
  const tool = createRequire(import.meta.url)(resolve(validator))
  expect(tool.version()).toBe('2.0.0-dev.3.10')
  const { issues } = await tool.validateBytes(bytes, { maxIssues: 20000 })
  const { numErrors, numWarnings, numHints, numInfos } = issues
  const messages = (issues.messages as { severity: number; code: string }[]).filter((m) => m.severity < 2)
  expect.soft(numErrors, JSON.stringify(messages.slice(0, 5))).toBe(0)
  return { numErrors, numWarnings, numHints, numInfos, codes: [...new Set(messages.map((m) => m.code))] }
}

async function exercise(sample: Sample, profile: 'static' | 'articulated' | 'runtime', fps: number) {
  const pool = new AssetPool(),
    asset = await register(pool, sample)
  const { doc, source, choices } = fixture(asset, pool, sample)
  const animated = profile !== 'static'
  const { blob, report } = await runExport(
    { doc, source, time: pose, options: settings(doc, { profile, fps }) },
    new AbortController().signal,
  )
  expect(report.animated).toBe(animated)
  const bytes = await blob.arrayBuffer()
  const file = sample.name + (sample.loop ? '-loop' : '') + '-' + profile + '-' + fps
  if (output) {
    mkdirSync(output, { recursive: true })
    writeFileSync(join(output, file + '.glb'), new Uint8Array(bytes))
  }
  const validation = await externalCheck(new Uint8Array(bytes))
  const loaded = await new GLTFLoader().parseAsync(bytes, '')
  const { scene, animations } = loaded
  const rights = scene.userData.kineticLiving
  expect(rights.provenance.assets).toHaveLength(1)
  expect(rights.provenance.assets[0].hash).toBe(asset.hash)
  expect(rights.provenance.assets[0].dependencies).toHaveLength(asset.model.files.length)
  expect(rights.credits).toContain(asset.sources[0].license)
  expect(rights.credits).toContain(asset.sources[0].creator)
  expect(animations).toHaveLength(animated ? 1 : 0)
  if (animated) expect(animations[0].duration).toBeCloseTo(1, 6)
  const basis = new T.Group()
  basis.rotation.x = Math.PI / 2
  basis.scale.setScalar(1000)
  basis.add(scene)
  const mixer = new T.AnimationMixer(scene)
  const action = animated ? mixer.clipAction(animations[0]).setLoop(T.LoopOnce, 1).play() : undefined
  if (action) action.clampWhenFinished = action.paused = true

  // A fresh project must treat an arbitrary GLB's embedded claims as untrusted.
  const otherPool = new AssetPool()
  const returned = await otherPool.registerUploadedModel(blob, 'Again.glb')
  expect(reviewRights([returned], 'game').blocked).toBe(true)
  expect(returned.model.clips).toHaveLength(animated ? 1 : 0)
  const originalLabels = asset.model.joints.map((j) => j.name)
  expect(returned.model.joints.map((j) => j.name).sort()).toEqual(
    [...originalLabels, ...originalLabels].sort(),
  )
  const again = await makeModel({ assetId: returned.id, ground: false, loop: false }, otherPool, returned)
  const expected = await Promise.all(
    choices.map(async (opts) => {
      const actor = await makeModel(opts, pool, asset),
        frame = new T.Group()
      frame.matrixAutoUpdate = false
      frame.add(actor.root)
      return { actor, frame, remaining: meshes(actor.root) }
    }),
  )
  try {
    const ordinary = meshes(scene),
      reimported = meshes(again.root)
    expect(ordinary.length).toBeGreaterThan(0)
    expect(reimported).toHaveLength(ordinary.length)
    const fromSource = ordinary.map((target) => {
      const id = target.userData.sourceRanges[0][0]
      const { remaining } = expected[ids.indexOf(id)]
      const index = remaining.findIndex(
        (m) =>
          m instanceof T.SkinnedMesh === target instanceof T.SkinnedMesh &&
          m.geometry.attributes.position.count === target.geometry.attributes.position.count,
      )
      expect(index).toBeGreaterThanOrEqual(0)
      const [source] = remaining.splice(index, 1)
      checkMesh(source, target)
      return { id, source, target }
    })
    for (const entry of expected) expect(entry.remaining).toHaveLength(0)
    const fromFile = ordinary.map((source, i) => {
      const target = reimported[i]
      checkMesh(source, target)
      return { id: fromSource[i].id, source, target }
    })
    const sampleKeys = probes(),
      between = probes(),
      reimport = probes(),
      portable = probes()
    function seekSource(t: number) {
      const transforms = worldMatrices(doc, evaluate(doc, t))
      for (const [i, { actor, frame }] of expected.entries()) {
        frame.matrix.copy(transforms.get(ids[i])!)
        frame.updateMatrixWorld(true)
        actor.seek(t)
      }
    }
    function inspect(t: number, key: boolean) {
      seekSource(t)
      if (action) {
        action.time = t
        mixer.update(0)
      }
      basis.updateMatrixWorld(true)
      again.seek(t)
      ;(key ? sampleKeys : between).pose(fromSource, t)
      reimport.pose(fromFile, t)
    }
    if (animated) {
      for (let i = 0; i <= fps; i++) inspect(i / fps, true)
      for (const t of randomTimes()) inspect(t, false)
    } else inspect(pose, true)
    if (!animated && sample.clip !== -1) {
      const options = settings(doc, { profile: 'clip', fps, start: 0.125, end: 0.875 })
      const out = await runExport({ doc, source, time: pose, options }, new AbortController().signal)
      expect(out.ext).toBe('kinetic.clip.json')
      const file = await readMotion(out.blob)
      expect(file.version).toBe(2)
      expect(file.kineticLiving).toMatchObject({
        credits: expect.stringContaining(asset.sources[0].creator),
        provenance: { delivery: 'animation', assets: [{ hash: asset.hash }] },
      })
      expect(file.timing.sourceStart).toBe(0.125)
      expect(file.timing.duration).toBe(0.75)
      expect(file.deformation?.curves.length).toBeGreaterThan(0)
      const rig = indexAsset(loaded)
      const player = new Player(rig)
      try {
        player.use(bindMotion(rig, file))
        for (const t of [0, 0.75, ...randomTimes().map((t) => t * 0.75)]) {
          seekSource(t + 0.125)
          player.seek(t)
          basis.updateMatrixWorld(true)
          portable.pose(fromSource, t)
        }
      } finally {
        player.dispose()
      }
    }
    const result = {
      file,
      profile,
      fps,
      bytes: blob.size,
      channels: report.channels,
      meshes: ordinary.length,
      skins: ordinary.filter((m) => m instanceof T.SkinnedMesh).length,
      uv: ordinary.filter((m) => m.geometry.attributes.uv).length,
      textures: returned.model.textures,
      morphs: returned.model.morphs,
      validation,
      keys: sampleKeys.result,
      between: between.result,
      reimport: reimport.result,
      portable: portable.result,
    }
    if (output) writeFileSync(join(output, file + '.json'), JSON.stringify(result, null, 2))
    if (asset.model.bones) expect(result.keys.joints).toBeGreaterThan(0)
    if (asset.model.morphs) expect(result.keys.weights).toBeGreaterThan(0)
    for (const measured of [result.keys, result.reimport]) {
      expect(measured.jointMm.value).toBeLessThan(0.1)
      expect(measured.angleDeg.value).toBeLessThan(0.01)
      expect(measured.vertexMm.value).toBeLessThan(0.1)
      expect(measured.morph.value).toBeLessThan(0.0001)
    }
    for (const measured of [result.between, result.portable]) {
      expect(measured.jointMm.value).toBeLessThanOrEqual(1)
      expect(measured.angleDeg.value).toBeLessThanOrEqual(0.25)
      expect(measured.vertexMm.value).toBeLessThanOrEqual(2)
    }
  } finally {
    for (const { actor } of expected) actor.dispose()
    again.dispose()
    mixer.stopAllAction()
    release(scene)
  }
}

for (const sample of samples) {
  if (
    !output &&
    !sample.codec &&
    sample !== stag &&
    !existsSync(join(corpus!, sample.name + (sample.companions ? '.gltf' : '.glb')))
  )
    continue
  for (const profile of ['static', 'articulated'] as const) {
    it(
      'round-trips two ' + sample.name + ' occurrences through the ' + profile + ' GLB profile',
      async () => {
        await exercise(sample, profile, 120)
      },
      90000,
    )
  }
  if (output && sample.clip !== -1)
    it(
      'probes ' + sample.name + ' in the 30 Hz runtime profile',
      async () => {
        await exercise(sample, 'runtime', 30)
      },
      90000,
    )
}
if (output)
  it('checks a repeating Gallop against the source in both directions', async () => {
    await exercise({ ...stag, clip: 3, loop: true }, 'articulated', 30)
  }, 90000)

it('blends an imported Walk into a separate reversed Gallop with matching local joint poses', async () => {
  const pool = new AssetPool(),
    asset = await register(pool, stag)
  const walk = fixture(asset, pool, stag)
  const run = fixture(asset, pool, { ...stag, clip: 3, loop: true })
  const signal = new AbortController().signal
  const base = await runExport(
    { ...walk, options: settings(walk.doc, { profile: 'articulated' }), time: pose },
    signal,
  )
  const sidecar = await runExport(
    { ...run, options: settings(run.doc, { profile: 'clip' }), time: pose },
    signal,
  )
  const rig = indexAsset(await new GLTFLoader().parseAsync(await base.blob.arrayBuffer(), ''))
  const player = new Player(rig)
  const left = await makeModel(walk.choices[1], pool, asset)
  const right = await makeModel(run.choices[1], pool, asset)
  function skin(root: T.Object3D, id?: string) {
    const first = meshes(root).find(
      (m) => m instanceof T.SkinnedMesh && (!id || m.userData.sourceRanges[0][0] === id),
    )
    return (first as T.SkinnedMesh).skeleton.bones
  }
  try {
    const a = skin(left.root),
      b = skin(right.root),
      mixed = skin(rig.asset.scene, 'trail')
    expect(mixed).toHaveLength(38)
    player.seek(0.35)
    player.blend(bindMotion(rig, await readMotion(sidecar.blob)), 0.25)
    let position = 0,
      angle = 0
    for (const t of [0, ...randomTimes().map((v) => v * 0.25), 0.25, 0.4]) {
      left.seek(0.35 + t)
      right.seek(t)
      player.seek(t)
      const alpha = T.MathUtils.smoothstep(t, 0, 0.25)
      for (const [i, joint] of mixed.entries()) {
        const p = a[i].position.clone().lerp(b[i].position, alpha)
        const q = a[i].quaternion.clone().normalize().slerp(b[i].quaternion.clone().normalize(), alpha)
        position = Math.max(position, p.distanceTo(joint.position))
        angle = Math.max(angle, T.MathUtils.radToDeg(q.angleTo(joint.quaternion.clone().normalize())))
      }
    }
    expect(position).toBeLessThan(1e-4)
    expect(angle).toBeLessThan(0.01)
  } finally {
    player.dispose()
    release(rig.asset.scene)
    left.dispose()
    right.dispose()
  }
}, 30000)

it('blocks unresolved rights before writing game or animation bytes', async () => {
  const pool = new AssetPool(),
    asset = await register(pool, stag)
  const unknown = { ...asset, sources: [localSource('Local import', asset.hash)] }
  const { doc, source } = fixture(unknown, pool, stag)
  for (const profile of ['runtime', 'clip'] as const)
    await expect(
      runExport(
        { doc, source, time: pose, options: settings(doc, { profile }) },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/permission/)
})

it('retains a two-millisecond STEP pulse between bake frames, including a reversed occurrence', async () => {
  const values = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0.404, 0.406, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0,
  ])
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Step', mesh: 0 }],
    buffers: [{ byteLength: values.byteLength }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 16 },
      { buffer: 0, byteOffset: 52, byteLength: 48 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, type: 'SCALAR', count: 4, min: [0], max: [1] },
      { bufferView: 2, componentType: 5126, type: 'VEC3', count: 4 },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    animations: [
      {
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
        samplers: [{ input: 1, output: 2, interpolation: 'STEP' }],
      },
    ],
  }
  const bytes = materialize(json, [new Uint8Array(values.buffer)], values.byteLength)
  const hash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
  const pool = new AssetPool(),
    asset = await pool.registerModel(new Blob([bytes]), 'Pulse.glb', {
      source: { ...localSource('Pulse', hash), creator: 'Test', license: 'original', allowed: ['game'] },
    })
  const { doc, source } = fixture(asset, pool, { name: 'Pulse', scale: 1 })
  const { blob } = await runExport(
    { doc, source, time: pose, options: settings(doc, { profile: 'articulated', fps: 30 }) },
    new AbortController().signal,
  )
  const { scene, animations } = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
  const mixer = new T.AnimationMixer(scene)
  mixer.clipAction(animations[0]).play()
  for (const [i, mesh] of meshes(scene).entries()) {
    const t = i ? 1 - 0.405 - 1 / 12 : 0.405
    for (const [offset, x] of [
      [-0.002, 0],
      [0, 1],
      [0.002, 0],
    ]) {
      mixer.setTime(t + offset)
      expect(mesh.position.x).toBeCloseTo(x, 5)
    }
  }
  mixer.stopAllAction()
  release(scene)
})

it('projects source knots through trim, offset, speed, loop, reverse and absolute shot bounds', () => {
  const clip = new T.AnimationClip('Clip', 4, [
    new T.NumberKeyframeTrack('A.value', [1, 2.25, 4], [0, 1, 0], T.InterpolateDiscrete),
    new T.NumberKeyframeTrack('B.value', [1, 2.5, 4], [0, 1, 0]),
  ])
  const span = { start: 1, end: 4 }
  const options = { assetId: 'asset', start: 2, end: 3, speed: 2, offset: 0.125 }
  expect(clipKnots(options, span, clip, 1, 0.2)).toEqual({
    times: [0.25, 0.375, 0.625, 0.75, 0.875],
    steps: [0.25, 0.625, 0.75],
  })
  expect(clipKnots({ ...options, speed: -2 }, span, clip, 1, 0.2)).toEqual({
    times: [0.375, 0.5, 0.625, 0.875, 1],
    steps: [0.5, 0.625, 1],
  })
  expect(clipKnots({ ...options, loop: false }, span, clip, 1)).toEqual({
    times: [0.125, 0.25, 0.375, 0.625],
    steps: [0.25],
  })
  expect(clipKnots({ ...options, speed: 0 }, span, clip, 1)).toEqual({ times: [], steps: [] })
  expect(() => clipKnots({ ...options, end: 2.000001 }, span, clip, 1)).toThrow(/source events/)
  const long = new T.AnimationClip('Long', 40000, [
    new T.NumberKeyframeTrack(
      'A.value',
      Float32Array.from({ length: 40000 }, (_, i) => i),
      new Float32Array(40000),
    ),
  ])
  expect(
    clipKnots({ assetId: 'asset', loop: false }, { start: 0, end: 40000 }, long, 601, 600).times,
  ).toEqual([600, 601])
})
