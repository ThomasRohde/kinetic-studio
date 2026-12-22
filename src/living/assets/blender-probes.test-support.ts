import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { applyCommands, createDocument } from '../../core'
import { AssetPool } from '../../assets'
import { runExport } from '../../interchange/run'
import { settings } from '../../interchange/plan'
import { sourceFor } from '../runtime'
import { release } from './decode'
import { localSource } from './rights'
import { meshes, randomTimes } from './export-probes.test-support'

type Check = (bytes: Uint8Array) => Promise<unknown>
const digest = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex')

// Open each ordinary file with the same basis as Blender, without authoring
// controls. Store world-space samples for an independent evaluated-mesh pass.
async function measure(bytes: Uint8Array<ArrayBuffer>, production: boolean, check: Check) {
  const validation = await check(bytes)
  const { scene, animations, parser } = await new GLTFLoader().parseAsync(bytes.buffer, '')
  const basis = new T.Group()
  basis.rotation.x = Math.PI / 2
  basis.scale.setScalar(1000)
  basis.add(scene)
  const mixer = new T.AnimationMixer(scene)
  const action = animations.length ? mixer.clipAction(animations[0]).setLoop(T.LoopOnce, 1).play() : undefined
  if (action) action.clampWhenFinished = action.paused = true
  const duration = animations[0]?.duration ?? 0
  const times = production
    ? [0, 0.5, 1.25, 4, 8, 12, 16, 20, 24, 28, 30, duration, ...randomTimes().map((t) => duration * t)]
    : duration
      ? [0, 0.125, 0.25, 0.367, 0.5, 0.75, 1]
      : [0.367]
  const objects = meshes(scene)
  const joints = [...new Set(objects.flatMap((m) => (m instanceof T.SkinnedMesh ? m.skeleton.bones : [])))]
  const origin = new T.Vector3(),
    orientation = new T.Quaternion(),
    scale = new T.Vector3()
  try {
    const samples = times.map((time) => {
      if (action) {
        action.time = time
        mixer.update(0)
      }
      basis.updateMatrixWorld(true)
      return {
        time,
        joints: production
          ? joints.map((joint) => {
              joint.matrixWorld.decompose(origin, orientation, scale)
              return {
                name: joint.name,
                point: origin.toArray(),
                rotation: orientation.normalize().toArray(),
              }
            })
          : undefined,
        meshes: objects.flatMap((m) => {
          if (production && !(m instanceof T.SkinnedMesh)) return []
          const index = m.geometry.index
          const ids = index
            ? [...new Set(index.array)].sort((a, b) => a - b)
            : Array.from({ length: m.geometry.attributes.position.count }, (_, i) => i)
          const n = ids.length,
            count = Math.min(32, n)
          const points: number[][] = [],
            selected: number[] = [],
            box = new T.Box3()
          const point = new T.Vector3()
          for (let i = 0; i < n; i++) {
            if (production && i !== Math.floor((points.length * (n - 1)) / Math.max(count - 1, 1))) continue
            m.getVertexPosition(ids[i], point).applyMatrix4(m.matrixWorld)
            if (!point.toArray().every(Number.isFinite)) throw Error('Non-finite transfer reference')
            if (!production) box.expandByPoint(point)
            if (i === Math.floor((points.length * (n - 1)) / Math.max(count - 1, 1))) {
              points.push(point.toArray())
              selected.push(i)
            }
          }
          expect(points).toHaveLength(count)
          return [
            {
              name: m.name,
              index: parser.associations.get(m)?.meshes,
              owner: m.userData.sourceRanges?.[0]?.[0],
              count: n,
              points,
              selected,
              min: production ? undefined : box.min.toArray(),
              max: production ? undefined : box.max.toArray(),
              weights: m.morphTargetInfluences?.slice(),
            },
          ]
        }),
      }
    })
    return { sha256: digest(bytes), bytes: bytes.length, validation, duration, samples }
  } finally {
    mixer.stopAllAction()
    release(scene)
  }
}

export async function blenderAudit(
  folder: string,
  assets: { operator?: string; animal?: string },
  check: Check,
) {
  function save(name: string, data: unknown) {
    writeFileSync(join(folder, name + '.json'), JSON.stringify(data))
  }
  for (const [role, path] of Object.entries(assets)) {
    if (!path) continue
    const file = Uint8Array.from(readFileSync(path))
    const result = await measure(file, true, check)
    expect(result.duration).toBeGreaterThan(0)
    expect(result.samples[0].meshes.length).toBeGreaterThan(0)
    save(role + '-reference', result)
  }
  const bytes = Uint8Array.from(readFileSync(join(folder, 'Gauge.glb')))
  const pool = new AssetPool(),
    asset = await pool.registerModel(new Blob([bytes]), 'Gauge.glb', {
      source: {
        ...localSource('Gauge', digest(bytes)),
        creator: 'Kinetic Studio',
        license: 'original',
        allowed: ['game'],
      },
    })
  expect(asset.model.bones).toBeGreaterThan(2)
  expect(asset.model.clips).toHaveLength(1)
  expect(asset.model.morphs).toBeGreaterThan(0)
  const doc = applyCommands(createDocument('Gauge', 'gauge'), [
    { op: 'asset', asset },
    ...['near', 'far'].map((id, i) => ({
      op: 'create' as const,
      node: {
        id,
        name: 'Gauge',
        living: {
          kind: 'model' as const,
          options: { assetId: asset.id, clip: 0, ground: false, loop: false },
        },
        position: [i * 1_000_000, i * 321_000, 0] as [number, number, number],
      },
    })),
    { op: 'timeline', patch: { fps: 30, duration: 1, loop: false } },
  ])
  const source = {
    living: doc.nodes.map((n) => sourceFor(doc, n.id, n.living!, pool)),
    geometries: [],
    textures: [],
    meshes: [],
    surfaces: [],
    triangles: 0,
  }
  save('Gauge-reference', await measure(bytes, false, check))
  for (const profile of ['articulated', 'static'] as const) {
    const { blob } = await runExport(
      { doc, source, time: 0.367, options: settings(doc, { profile, fps: 120 }) },
      new AbortController().signal,
    )
    const file = new Uint8Array(await blob.arrayBuffer())
    writeFileSync(join(folder, 'Gauge-' + profile + '.glb'), file)
    save('Gauge-' + profile + '-reference', await measure(file, false, check))
  }
}
