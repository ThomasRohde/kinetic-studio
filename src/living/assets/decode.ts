import * as T from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { invalid } from '../../core/errors'
import { clean, link, checkAccessors, label, type Row } from './check'
import { checkGraph } from './graph'
import { materialize, readModelInput } from './envelope'
import { modelInfoSchema, type ModelInfo, type ModelRecord } from './schema'

export interface Prepared {
  record: ModelRecord
  normalized: ArrayBuffer
  names: string[]
}

export function release(scene: T.Object3D) {
  const disposable = new Set<{ dispose: () => void }>()
  const images = new Set<ImageBitmap>()
  scene.traverse((m) => {
    if (!(m instanceof T.Mesh)) return
    disposable.add(m.geometry)
    if (m instanceof T.SkinnedMesh) disposable.add(m.skeleton)
    for (const material of [m.material].flat()) {
      disposable.add(material)
      for (const field of Object.values(material)) {
        if (!(field instanceof T.Texture)) continue
        disposable.add(field)
        if (typeof ImageBitmap !== 'undefined' && field.image instanceof ImageBitmap) images.add(field.image)
      }
    }
  })
  for (const obj of disposable) obj.dispose()
  for (const bitmap of images) bitmap.close()
}

function selected(bytes: ArrayBuffer, index: number) {
  const n = new DataView(bytes).getUint32(12, true)
  const d: Row = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, n)))
  const scene = d.scenes[index]
  if (!scene) invalid('Choose a scene included in this model.')
  const members = new Set<number>()
  function add(id: number) {
    members.add(id)
    for (const child of d.nodes[id].children ?? []) add(child)
  }
  for (const root of scene.nodes) add(root)
  const clips: number[] = []
  const animations: Row[] = []
  for (const [i, clip] of (d.animations ?? []).entries()) {
    const channels = clip.channels.filter((c: Row) => members.has(c.target.node))
    if (channels.length) {
      clips.push(i)
      animations.push({ ...clip, channels })
    }
  }
  if (
    d.scenes.length === 1 &&
    clips.length === (d.animations?.length ?? 0) &&
    animations.every((a, i) => a.channels.length === d.animations[i].channels.length)
  )
    return { bytes, clips }
  d.animations = animations
  d.scene = 0
  d.scenes = [scene]
  const binary = new Uint8Array(bytes, 28 + n)
  return { bytes: materialize(d, [binary], binary.byteLength), clips }
}

export async function decodeScene(normalized: ArrayBuffer, names: string[], index: number) {
  const { bytes, clips } = selected(normalized, index)
  const manager = new T.LoadingManager()
  let failed = false
  manager.onError = () => {
    failed = true
  }
  manager.setURLModifier((url) => {
    // Only image object URLs created internally by GLTFLoader from the newly
    // normalized binary views reach the loading manager.
    if (!url.startsWith('blob:')) invalid('External requests are disabled for imported models.')
    return url
  })
  const gltf: GLTF = await new GLTFLoader(manager).parseAsync(bytes, '')
  try {
    if (failed) invalid('Texture decode failed. Re-export a complete model using PNG or JPEG maps.')
    const scene = gltf.scene
    scene.updateMatrixWorld(true)
    scene.traverse((obj) => {
      const ref = gltf.parser.associations.get(obj)
      if (ref?.nodes !== undefined) {
        obj.userData.sourceIndex = ref.nodes
        obj.userData.sourceName = names[ref.nodes]
      }
      if (!obj.matrixWorld.elements.every(Number.isFinite)) invalid('A node transform is not finite.')
      if (obj instanceof T.Mesh) {
        obj.castShadow = true
        obj.receiveShadow = true
        if (obj instanceof T.SkinnedMesh || obj.morphTargetInfluences) obj.frustumCulled = false
        for (const m of [obj.material].flat()) {
          const slot = gltf.parser.associations.get(m)?.materials
          if (slot !== undefined) m.userData.slot = slot
        }
      }
    })
    return { scene, animations: gltf.animations, clips }
  } catch (e) {
    release(gltf.scene)
    throw e
  }
}

export async function prepare(input: Blob, companions?: readonly File[]): Promise<Prepared> {
  const source = await readModelInput(input, companions)
  const { d, extensions, warnings } = clean(source.json)
  const resources = await link(d, source, warnings)
  const { specs, expanded } = checkAccessors(d, resources)
  const { scene, names, stats, renormalized } = checkGraph(d, specs)
  if (renormalized)
    warnings.push(
      'The decoder normalized ' + renormalized + ' vertex weight sets to one. Original bytes are retained.',
    )
  const memory = expanded + Math.ceil((resources.pixels * 16) / 3)
  if (memory > 256 * 1024 ** 2)
    invalid('Decoded model exceeds the 256 MiB budget. Use smaller maps or a lower-detail mesh.')
  if (d.cameras?.length) {
    warnings.push('Source cameras retained in the original file. Studio uses its own active lens.')
    delete d.cameras
    for (const node of d.nodes) delete node.camera
  }
  const normalized = materialize(d, resources.chunks, resources.binaryLength)
  const scenes: ModelInfo['scenes'] = []
  for (let i = 0; i < d.scenes.length; i++) {
    const loaded = await decodeScene(normalized, names, i)
    try {
      const box = new T.Box3().setFromObject(loaded.scene, true)
      const size = box.getSize(new T.Vector3())
      if (box.isEmpty() || !size.toArray().every(Number.isFinite) || !size.length())
        invalid('No finite model bounds for scene ' + i + '.')
      const dimensions = [size.x, size.z, size.y].map((v) => Math.round(v * 1e6) / 1000) as [
        number,
        number,
        number,
      ]
      scenes.push({ name: label(d.scenes[i].name, 'Scene ' + (i + 1)), dimensions })
      for (const clip of loaded.animations)
        if (!clip.validate()) invalid('The animation decoder rejected a track in ' + clip.name + '.')
    } finally {
      release(loaded.scene)
    }
  }
  const dimensions = scenes[scene].dimensions
  if (Math.max(...dimensions) > 20000 || Math.max(...dimensions) < 10)
    warnings.push('Check physical scale. Source units are metres. Enter a known dimension before placement.')
  const model = modelInfoSchema.parse({
    ...stats,
    format: source.files[0].name.endsWith('.glb') ? 'GLB' : 'glTF',
    scene,
    scenes,
    dimensions,
    memory,
    textures: resources.textures,
    pixels: resources.pixels,
    resolution: resources.resolution,
    extensions,
    warnings,
    files: source.files,
  })
  return { normalized, names, record: { blob: source.blob, mime: source.mime, hash: source.hash, model } }
}
