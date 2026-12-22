import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { it, expect, vi } from 'vitest'
import { applyCommands, createDocument } from '../../core'
import { runExport } from '../../interchange/run'
import { settings } from '../../interchange/plan'
import { herdPopulation, herdSchema } from './schema'
import { makeHerd } from './wildlife'
import { vec, DEG, hash } from './mesh'

// Node's Blob implements arrayBuffer. Use the same binary export branch
// as FileReader in a browser without fabricating a GLB or animation.
class BlobReader {
  result?: ArrayBuffer
  onloadend?: () => void
  async readAsArrayBuffer(blob: Blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend?.()
  }
}
function maximum() {
  let error = 0,
    joint = '',
    time = 0
  return {
    add(name: string, t: number, value: number) {
      if (!Number.isFinite(value)) throw Error('Non-finite measurement on ' + name + ' at ' + t)
      if (value > error) {
        error = value
        joint = name
        time = t
      }
    },
    report: () => ({ error, joint, time }),
  }
}
function collect() {
  const position = maximum(),
    orientation = maximum(),
    vertex = maximum()
  let poses = 0,
    bones = 0,
    vertices = 0
  const toStudio = new T.Matrix4().makeRotationX(Math.PI / 2).scale(vec(1000, 1000, 1000))
  const p = vec(),
    q = vec(),
    a = new T.Quaternion(),
    b = new T.Quaternion()
  const matrix = new T.Matrix4(),
    scale = vec()
  return {
    measure(native: T.SkinnedMesh, loaded: T.SkinnedMesh, t: number) {
      for (const [i, left] of native.skeleton.bones.entries()) {
        const right = loaded.skeleton.bones[i]
        const name = left.userData.joint
        if (right.userData.joint !== name) throw Error('Lost joint ' + name)
        left.matrixWorld.decompose(p, a, scale)
        matrix.multiplyMatrices(toStudio, right.matrixWorld).decompose(q, b, scale)
        position.add(name, t, p.distanceTo(q))
        orientation.add(name, t, a.normalize().angleTo(b.normalize()) / DEG)
        bones++
      }
      const n = native.geometry.attributes.position.count
      const step = Math.max(1, Math.floor(n / 256))
      for (let i = 0; i < n; i += step) {
        native.getVertexPosition(i, p).applyMatrix4(native.matrixWorld)
        loaded.getVertexPosition(i, q).applyMatrix4(loaded.matrixWorld).applyMatrix4(toStudio)
        vertex.add('vertex ' + i, t, p.distanceTo(q))
        vertices++
      }
      poses++
    },
    report: () => ({
      poses,
      bones,
      vertices,
      position: position.report(),
      orientation: orientation.report(),
      vertex: vertex.report(),
    }),
  }
}

const audit = process.env.KINETIC_LIVING_AUDIT === '1'
it.each(audit ? [24, 120, 240] : [240])(
  'reloads a deer through the articulated GLB exporter at %i Hz',
  async (fps) => {
    const id = 'moor-stag'
    const options = herdSchema.parse({ ...herdPopulation, count: 1 })
    const recipe = { kind: 'herd' as const, options }
    const doc = applyCommands(createDocument('Stag calibration', 'wildlife-accuracy'), [
      {
        op: 'create',
        node: {
          id,
          name: 'Moor stag',
          position: [86400, -5800, 14433],
          rotation: [0, 0, 31],
          living: recipe,
        },
      },
      { op: 'timeline', patch: { duration: 36, fps, loop: false } },
      { op: 'climate', climate: { speed: 4, direction: 225, gust: 0.2, mist: 0, keys: [] } },
    ])
    const native = makeHerd(options)
    native.root.position.set(86400, -5800, 14433)
    native.root.rotation.z = 31 * DEG
    const mesh = native.root.children[0].children[0] as T.SkinnedMesh
    const source = {
      living: [{ id, recipe }],
      textures: [],
      surfaces: [],
      geometries: [],
      meshes: [],
      triangles: 0,
    }
    vi.stubGlobal('FileReader', BlobReader)
    try {
      const { blob, report } = await runExport(
        { doc, time: 0, options: settings(doc, { profile: 'articulated', fps }), source },
        new AbortController().signal,
      )
      const result = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
      const bones = result.scene.children.find((obj) => obj instanceof T.SkinnedMesh) as T.SkinnedMesh
      expect(bones).toBeInstanceOf(T.SkinnedMesh)
      expect(bones.geometry.attributes.position.count).toBe(mesh.geometry.attributes.position.count)
      expect(bones.skeleton.bones).toHaveLength(25)
      expect(result.animations).toHaveLength(1)
      const mixer = new T.AnimationMixer(result.scene)
      const action = mixer.clipAction(result.animations[0])
      action.setLoop(T.LoopOnce, 1)
      action.clampWhenFinished = true
      const keys = collect(),
        between = collect()
      const sample = (t: number, sink: ReturnType<typeof collect>) => {
        action.reset().play()
        mixer.setTime(t)
        result.scene.updateMatrixWorld(true)
        native.seek(t)
        native.root.updateMatrixWorld(true)
        sink.measure(mesh, bones, t)
      }
      for (let i = 0; i < 121; i++) sample(Math.round(((i * 17) % 121) * 0.3 * fps) / fps, keys)
      for (let i = 0; i < 160; i++) sample(hash(6419, i, 12) * 36, between)
      for (const f of [
        0.032, 0.045, 0.1, 0.103, 0.105, 0.165, 0.17, 0.214, 0.3, 0.45, 0.59, 0.75, 0.89, 0.91, 0.985,
      ])
        sample(36 * f, between)
      if (audit) for (let i = 0; i < 36 * fps; i++) sample((i + 0.5) / fps, between)
      const exact = keys.report(),
        interpolated = between.report()
      if (audit)
        console.info(
          'NATURE ' +
            JSON.stringify({
              item: 'GLB stag',
              data: {
                fps,
                bytes: blob.size,
                channels: report.channels,
                keys: report.keys,
                exact,
                interpolated,
              },
            }),
        )
      mixer.stopAllAction()
      mixer.uncacheRoot(result.scene)
      bones.geometry.dispose()
      bones.skeleton.dispose()
      for (const m of [bones.material].flat()) m.dispose()
      // All rates must preserve exported keys. The highest fidelity profile
      // also has an accuracy contract for poses between those keys.
      for (const p of fps === 240 ? [exact, interpolated] : [exact]) {
        expect(p.position.error).toBeLessThan(1)
        expect(p.orientation.error).toBeLessThan(0.25)
        expect(p.vertex.error).toBeLessThan(2)
      }
    } finally {
      native.dispose()
      vi.unstubAllGlobals()
    }
  },
  30000,
)
