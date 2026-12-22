import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { it, expect, vi } from 'vitest'
import { createDocument, applyCommands } from '../../core'
import { Assembly } from '../../render/assembly'
import { GeometryClient } from '../../geometry'
import { snapshot } from '../../render/snapshot'
import { settings } from '../../interchange/plan'
import { runExport } from '../../interchange/run'
import { restoreCast, disposeOccurrence, poseCast } from '../runtime'
import { climateSchema } from '../schema'
import { carryLayers } from './author'
import { imageGlobals } from './imageGlobals.test-support'
import { deg, vec } from './math'
import { operatorPerson, personSchema, stationPeople } from './schema'

// Standard Node Blob port for GLTFExporter. The actual GLB is produced by
// runExport → encodeScene, then parsed by an independent GLTFLoader.
class Reader {
  result?: ArrayBuffer
  onloadend?: () => void
  async readAsArrayBuffer(blob: Blob) {
    this.result = await blob.arrayBuffer()
    this.onloadend?.()
  }
}

function maximum() {
  const peak = { error: 0, name: '', time: 0 }
  return {
    add(name: string, time: number, error: number) {
      if (!Number.isFinite(error)) throw Error('Non-finite error on ' + name + ' at ' + time)
      if (error > peak.error) Object.assign(peak, { error, name, time })
    },
    peak,
  }
}
function skins(root: T.Object3D) {
  const found = new Map<string, T.SkinnedMesh>()
  root.traverse((n) => {
    if (n instanceof T.SkinnedMesh) found.set(n.userData.wardrobe, n)
  })
  return found
}
function comparison(native: Map<string, T.SkinnedMesh>, loaded: Map<string, T.SkinnedMesh>) {
  const pos = maximum(),
    orientation = maximum(),
    vertex = maximum()
  const transform = new T.Matrix4().makeRotationX(Math.PI / 2).scale(vec(1000, 1000, 1000))
  const matrix = new T.Matrix4(),
    a = vec(),
    b = vec(),
    scale = vec()
  const qa = new T.Quaternion(),
    qb = new T.Quaternion()
  let poses = 0,
    bones = 0,
    vertices = 0
  const head = native.get('Skin and lips')!
  const other = loaded.get('Skin and lips')!
  return {
    compare(t: number) {
      poses++
      for (const [i, left] of head.skeleton.bones.entries()) {
        const right = other.skeleton.bones[i]
        const name = left.userData.semantic
        if (!name || name !== right.userData.semantic) throw Error('Lost joint ' + name)
        left.matrixWorld.decompose(a, qa, scale)
        matrix.multiplyMatrices(transform, right.matrixWorld).decompose(b, qb, scale)
        pos.add(name, t, a.distanceTo(b))
        orientation.add(name, t, qa.normalize().angleTo(qb.normalize()) / deg)
        bones++
      }
      for (const [name, mesh] of native) {
        const reload = loaded.get(name)!
        const count = mesh.geometry.attributes.position.count
        const stride = Math.max(1, Math.floor(count / 72))
        for (let i = 0; i < count; i += stride) {
          mesh.getVertexPosition(i, a).applyMatrix4(mesh.matrixWorld)
          reload.getVertexPosition(i, b).applyMatrix4(reload.matrixWorld).applyMatrix4(transform)
          vertex.add(name + ' ' + i, t, a.distanceTo(b))
          vertices++
        }
      }
    },
    report: () => ({
      poses,
      bones,
      vertices,
      position: pos.peak,
      orientation: orientation.peak,
      vertex: vertex.peak,
    }),
  }
}

const audit = process.env.KINETIC_LIVING_AUDIT === '1'

it('preserves a 1 m physical reference, 1780 mm standing adult and distant markers in one GLB', async () => {
  const recipe = {
    kind: 'person' as const,
    options: personSchema.parse({
      height: 1780,
      action: 'rest',
      helmet: false,
      hairstyle: 'shaved',
      cloth: 'off',
      variation: false,
    }),
  }
  const references = [
    { id: 'metre', position: [45000.125, -13600.5, 910.25] as [number, number, number], edge: 1000 },
    { id: 'pilot', position: [381206.937, -918244.119, 26475.931] as [number, number, number], edge: 32 },
    { id: 'rear', position: [-812492.843, 870210.357, 4162.95] as [number, number, number], edge: 19 },
  ]
  const doc = applyCommands(createDocument('Scale confirmation', 'reference'), [
    {
      op: 'create',
      node: {
        id: 'adult',
        name: 'Reference adult',
        position: [47381.6, -13600.5, 410.25],
        rotation: [0, 0, 29],
        living: recipe,
      },
    },
    ...references.map(({ id, position, edge }) => ({
      op: 'create' as const,
      node: {
        id,
        name: id,
        position,
        geometry: { kind: 'box' as const, width: edge, depth: edge, height: edge },
      },
    })),
    { op: 'timeline', patch: { fps: 24, duration: 1, loop: false } },
  ])
  // Use analytical boxes as the dimensional references. The snapshot,
  // assembly transforms, exporter and independent decoder are the same
  // ones used for assemblies containing solids and living occurrences.
  const model = new Assembly(new GeometryClient())
  const material = new T.MeshStandardMaterial()
  const shapes: T.BufferGeometry[] = []
  for (const { id, edge } of references) {
    const shape = new T.BoxGeometry(edge, edge, edge)
    shapes.push(shape)
    const anchor = new T.Group(),
      origin = new T.Group(),
      solid = new T.Group()
    anchor.userData.kineticId = id
    model.parts.set(id, { anchor, origin, solid })
    model.root.add(anchor)
    anchor.add(origin)
    origin.add(solid)
    solid.add(new T.Mesh(shape, material))
  }
  const source = snapshot(model)
  source.living = [{ id: 'adult', recipe }]
  imageGlobals()
  vi.stubGlobal('FileReader', Reader)
  try {
    const { blob } = await runExport(
      {
        doc,
        time: 0,
        options: settings(doc, { profile: 'static', fps: 24, separateIds: references.map((r) => r.id) }),
        source,
      },
      new AbortController().signal,
    )
    const gltf = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
    const viewer = new T.Group()
    viewer.rotation.x = Math.PI / 2
    viewer.scale.setScalar(1000)
    viewer.add(gltf.scene)
    viewer.updateMatrixWorld(true)
    const metrics = references.map(({ id, position, edge }) => {
      const owner = viewer.getObjectByName(id)!
      expect(owner?.userData.kineticId).toBe(id)
      const box = new T.Box3().setFromObject(owner, true)
      const measured = box.getCenter(vec())
      return {
        id,
        position,
        measured: measured.toArray(),
        center: measured.distanceTo(vec(...position)),
        edge,
        error: Math.max(
          ...box
            .getSize(vec())
            .toArray()
            .map((n) => Math.abs(n - edge)),
        ),
      }
    })
    const rig = skins(viewer)
    const head = rig.get('Skin and lips')!
    const sole = rig.get('Work leather and reinforcements')!
    const crown = new T.Box3().setFromObject(head, true).max.z
    const floor = new T.Box3().setFromObject(sole, true).min.z
    const height = crown - floor
    const heightError = Math.abs(height - 1780)
    const baseError = Math.abs(floor - 410.25)
    const span = (key: 'measured' | 'position') => vec(...metrics[1][key]).distanceTo(vec(...metrics[2][key]))
    const distanceError = Math.abs(span('measured') - span('position'))
    if (audit || process.env.KINETIC_PEOPLE_AUDIT === '1')
      console.info(
        'CALIBRATION ' +
          JSON.stringify({
            metrics,
            crown,
            floor,
            height,
            heightError,
            baseError,
            distanceError,
            bytes: blob.size,
          }),
      )
    for (const result of metrics) {
      expect(result.error).toBeLessThan(0.1)
      expect(result.center).toBeLessThan(result.id === 'metre' ? 0.1 : 1)
    }
    expect(heightError).toBeLessThan(0.1)
    expect(baseError).toBeLessThan(0.1)
    expect(distanceError).toBeLessThan(1)
    viewer.traverse((node) => {
      if (node instanceof T.Mesh) {
        node.geometry.dispose()
        if (node instanceof T.SkinnedMesh) node.skeleton.dispose()
        for (const m of [node.material].flat()) {
          if (m instanceof T.MeshStandardMaterial) m.map?.dispose()
          m.dispose()
        }
      }
    })
  } finally {
    model.dispose()
    model.client.dispose()
    for (const geometry of shapes) geometry.dispose()
    material.dispose()
    vi.unstubAllGlobals()
  }
}, 30000)

const duration = 6
const walk = carryLayers({ ...stationPeople[0], action: 'idle' }, 0)
const bodies = [
  personSchema.parse({
    ...operatorPerson,
    offset: 10,
    strips: [
      {
        id: 'voice',
        action: 'speak',
        name: 'Radio',
        start: 0.3,
        duration: 3.6,
        trimOut: 3.6,
        mask: 'face',
        fadeIn: 0.65,
        fadeOut: 0.65,
      },
    ],
  }),
  personSchema.parse({
    ...walk,
    strips: [
      ...walk.strips,
      {
        id: 'point',
        action: 'reach',
        name: 'Reach',
        start: 0.75,
        duration: 4.3,
        trimOut: 4.3,
        mask: 'arms',
        fadeIn: 0.8,
        fadeOut: 0.8,
      },
    ],
    cues: [
      { time: 0, mouth: 0 },
      { time: 1.55, mouth: 0.75 },
      { time: 1.75, mouth: 0.05 },
      { time: 2, mouth: 0.4 },
    ],
  }),
]
for (const options of bodies) {
  it.each(audit ? [24, 120, 240] : [240])(
    'round-trips the ' + options.rig + ' rig, morphs and skinned wardrobe at %i Hz',
    async (fps) => {
      const id = 'roundtrip-' + options.rig
      const recipe = { kind: 'person' as const, options }
      const climate = climateSchema.parse({ speed: 4.2, direction: 221, gust: 0.23 })
      const doc = applyCommands(createDocument('Wardrobe accuracy', id), [
        {
          op: 'create',
          node: {
            id,
            name: 'Wardrobe test',
            position: [38000, -13600, 410],
            rotation: [0, 0, 29],
            living: recipe,
          },
        },
        { op: 'timeline', patch: { duration, fps, loop: false } },
        { op: 'climate', climate },
      ])
      const living = [{ id, recipe }]
      const source = { living, geometries: [], textures: [], meshes: [], surfaces: [], triangles: 0 }
      const signal = new AbortController().signal
      const native = await restoreCast(living, new T.Group(), signal)
      const actor = native.get(id)!
      actor.frame.position.set(38000, -13600, 410)
      actor.frame.rotation.z = 29 * deg
      const original = skins(actor.frame)
      vi.stubGlobal('FileReader', Reader)
      imageGlobals()
      try {
        const { blob, report } = await runExport(
          { doc, time: 0, options: settings(doc, { profile: 'articulated', fps }), source },
          signal,
        )
        const gltf = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
        const loaded = skins(gltf.scene)
        expect([...loaded.keys()].sort()).toEqual([...original.keys()].sort())
        expect(loaded.size).toBeGreaterThan(7)
        for (const [name, mesh] of original)
          expect(loaded.get(name)?.geometry.attributes.position.count).toBe(
            mesh.geometry.attributes.position.count,
          )
        const coat = [...loaded.values()].find((m) => m.userData.wardrobe.includes('coveralls'))!
        const skin = [...loaded.values()].find((m) => m.userData.wardrobe === 'Skin and lips')!
        for (const garment of [coat, skin]) {
          const native = original.get(garment.userData.wardrobe)!
          const map = (garment.material as T.MeshStandardMaterial).map!
          const pixels = (native.material as T.MeshStandardMaterial).map!.image as { data: Uint8Array }
          const reloaded = map.image as { data: Uint8Array }
          expect(Buffer.from(reloaded.data).equals(Buffer.from(pixels.data))).toBe(true)
          expect(map.wrapS).toBe(T.RepeatWrapping)
          expect(map.colorSpace).toBe(T.SRGBColorSpace)
        }
        expect(gltf.animations).toHaveLength(1)
        const mixer = new T.AnimationMixer(gltf.scene)
        const action = mixer.clipAction(gltf.animations[0])
        action.setLoop(T.LoopOnce, 1)
        action.clampWhenFinished = true
        const exact = comparison(original, loaded),
          between = comparison(original, loaded)
        function sample(t: number, sink: ReturnType<typeof comparison>) {
          action.reset().play()
          mixer.setTime(t)
          gltf.scene.updateMatrixWorld(true)
          poseCast(native, t, climate)
          sink.compare(t)
        }
        // Seek out of order. Exercise contact, reach, bends, blinks and fades.
        for (let i = 0; i < 121; i++)
          sample(Math.round((((i * 17) % 121) / 120) * duration * fps) / fps, exact)
        let seed = 93277
        for (let i = 0; i < 151; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          sample((seed / 4294967296) * duration, between)
        }
        for (const t of [0.301, 0.75, 0.93, 1.3, 1.77, 2.4, 2.798, 2.8, 2.812, 3.8, 4, 4.89, 5, 5.712])
          sample(t, between)
        if (audit) for (let i = 0; i < duration * fps; i++) sample((i + 0.5) / fps, between)
        const keys = exact.report(),
          offGrid = between.report()
        if (audit || process.env.KINETIC_PEOPLE_AUDIT === '1')
          console.info(
            'PEOPLE ' +
              JSON.stringify({
                item: 'Reloaded human',
                data: {
                  rig: options.rig,
                  fps,
                  bytes: blob.size,
                  channels: report.channels,
                  keys: report.keys,
                  exact: keys,
                  offGrid,
                },
              }),
          )
        mixer.stopAllAction()
        mixer.uncacheRoot(gltf.scene)
        for (const mesh of loaded.values()) {
          mesh.geometry.dispose()
          mesh.skeleton.dispose()
          for (const m of [mesh.material].flat()) {
            if (m instanceof T.MeshStandardMaterial) m.map?.dispose()
            m.dispose()
          }
        }
        for (const result of fps === 240 ? [keys, offGrid] : [keys]) {
          expect(result.position.error, result.position.name + ' at ' + result.position.time).toBeLessThan(1)
          expect(
            result.orientation.error,
            result.orientation.name + ' at ' + result.orientation.time,
          ).toBeLessThan(0.25)
          expect(result.vertex.error, result.vertex.name + ' at ' + result.vertex.time).toBeLessThan(2)
        }
      } finally {
        disposeOccurrence(actor)
        vi.unstubAllGlobals()
      }
    },
    90000,
  )
}
