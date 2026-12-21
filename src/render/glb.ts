import * as T from 'three'
import { CAMERA_ID, evaluate, type Camera, type Frame, type SceneDocument, type Vec3 } from '../core'
import { assignPose, type Assembly } from './assembly'
import { embedSurfaces } from './surfaces/export'
import { textureSlots } from './surfaces/material'
import { textureView } from './surfaces/images'
import { keyTimes, returnTime, rotationSamples } from '../core/keys'

export interface GlbOptions {
  time: number
  explode?: number
  animated: boolean
  signal: AbortSignal
}

const MAX_SAMPLES = 36_001
const MAX_NODE_SAMPLES = 2_000_000
const MAX_GEOMETRY_BYTES = 160 * 1024 * 1024

// Keep existing local matrices, including instanced GLB translations, intact.
// The outer transform reverses the coordinate conversion in millimetres().
function metres([x, y, z]: Vec3) {
  return new T.Vector3(x, z, -y).multiplyScalar(0.001)
}

function makeCamera(c: Camera) {
  const distance = Math.max(0.000001, metres(c.position).distanceTo(metres(c.target)))
  const height = distance * Math.tan((c.fov * Math.PI) / 360)
  const near = distance / 5000,
    far = Math.max(distance * 250, 0.5)
  const camera =
    c.projection === 'perspective'
      ? new T.PerspectiveCamera(c.fov, 1, near, far)
      : new T.OrthographicCamera(-height, height, height, -height, near, far)
  camera.name = 'Studio camera'
  return camera
}

/** Snapshot the visual model synchronously. An edit during sampling cannot
 * alter export materials or node transforms. The immutable attribute buffers
 * are shared, but any transient exporter index/normal changes are private. */
export function cloneAssembly(model: Assembly) {
  const root = model.root.clone()
  // Box3.setFromObject includes invisible meshes. Remove hidden subtrees
  // from the export copy so that they cannot displace the video shadow floor.
  function prune(parent: T.Object3D) {
    for (const child of [...parent.children]) {
      if (child.visible) prune(child)
      else parent.remove(child)
    }
  }
  prune(root)
  // GLTFLoader enables vertex colors whenever COLOR_0 exists, even when
  // the source mesh's current studio material has vertexColors disabled.
  const native = new Map<T.BufferGeometry, T.BufferGeometry>()
  const uniform = new Map<T.BufferGeometry, T.BufferGeometry>()
  const materials = new Map<T.Material, T.Material>()
  const textures = new Map<T.Texture, T.Texture>()
  const anchors = new Map<string, T.Object3D>()
  let bytes = 0,
    visibleMeshes = 0
  function material(source: T.Material) {
    let m = materials.get(source)
    if (!m) {
      m = source.clone()
      if (m instanceof T.MeshStandardMaterial) {
        m.wireframe = false
        // Keep UV transforms and WebGL ownership local to the export. A
        // cloned view shares only the underlying immutable pixel payload.
        for (const slot of textureSlots) {
          const texture = m[slot]
          if (!texture) continue
          let view = textures.get(texture)
          if (!view) {
            view = textureView(texture)
            textures.set(texture, view)
          }
          m[slot] = view
        }
      }
      materials.set(source, m)
    }
    return m
  }
  root.traverseVisible((o) => {
    if (typeof o.userData.kineticId === 'string') anchors.set(o.userData.kineticId, o)
    if (!(o instanceof T.Mesh)) return
    visibleMeshes++
    const source: T.BufferGeometry = o.geometry
    const omitColors = source.hasAttribute('color') && ![o.material].flat().some((m) => m.vertexColors)
    const geometry = omitColors ? uniform : native
    let copy = geometry.get(source)
    if (!copy) {
      copy = new T.BufferGeometry()
      copy.name = source.name
      copy.setIndex(source.index)
      bytes += source.index?.array.byteLength ?? 0
      for (const [name, attribute] of Object.entries(source.attributes)) {
        if (name === 'color' && omitColors) continue
        copy.setAttribute(name, attribute)
        bytes += attribute.array.byteLength
      }
      if (bytes > MAX_GEOMETRY_BYTES)
        throw Error('GLB exceeds 160 MiB of geometry. Hide some solids or reduce their detail.')
      for (const group of source.groups) copy.addGroup(group.start, group.count, group.materialIndex)
      geometry.set(source, copy)
    }
    o.geometry = copy
    o.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material)
  })
  if (!visibleMeshes) throw Error('Add or reveal a solid before exporting a GLB.')
  const basis = new T.Group()
  basis.name = 'Z up · mm'
  basis.rotation.x = -Math.PI / 2
  basis.scale.setScalar(0.001)
  basis.add(root)
  const dispose = () => {
    for (const allocation of [native, uniform, materials, textures]) {
      for (const item of allocation.values()) item.dispose()
      allocation.clear()
    }
  }
  return { basis, anchors, dispose, bytes }
}

function uniqueNames(root: T.Scene) {
  const used = new Set<string>()
  const suffix = new Map<string, number>()
  root.traverseVisible((o) => {
    if (!o.name) return
    const base = T.PropertyBinding.sanitizeNodeName(o.name) || 'Object'
    let name = base,
      n = suffix.get(base) ?? 2
    while (used.has(name)) name = base + '_' + n++
    suffix.set(base, n)
    used.add(name)
    o.name = name
  })
}

function sampleTimes(doc: SceneDocument) {
  const { duration, fps } = doc.timeline
  const count = Math.ceil(duration * fps) + 1
  if (count > MAX_SAMPLES || count * doc.nodes.length > MAX_NODE_SAMPLES) {
    throw Error(
      'GLB animation exceeds 36,001 samples or 2 million node samples. Reduce duration or fps, or export the current pose.',
    )
  }
  // Distinct double precision times can collapse in a float32 glTF track.
  // Preserve exact knot values and both sides of step jumps, even on returns.
  const times = new Map<number, number>()
  const add = (t: number) => {
    if (t < 0 || t > duration) return
    times.set(Math.fround(t), t)
    if (times.size > MAX_SAMPLES || times.size * doc.nodes.length > MAX_NODE_SAMPLES)
      throw Error('GLB animation exceeds the sample budget. Reduce fps, keys or duration.')
  }
  for (let i = 0; i < count; i++) add(Math.min(duration, i / fps))
  for (const m of doc.motions)
    if (m.enabled && m.kind === 'keys') {
      for (const t of keyTimes(m)) add(t)
      rotationSamples(m, add, duration)
      for (let i = 1; i < m.keys.length; i++) {
        if (m.keys[i - 1].interpolation !== 'step') continue
        const t = m.keys[i].time
        add(t - Math.max(1e-6, t * 2 ** -22))
        if (m.pingPong) {
          const reverse = returnTime(t, m.pingPong)
          add(reverse + Math.max(1e-6, reverse * 2 ** -22))
        }
      }
    }
  add(duration)
  return [...times.values()].sort((a, b) => a - b)
}

class Samples {
  readonly position: Float32Array
  readonly rotation: Float32Array
  readonly scale: Float32Array

  constructor(
    readonly node: T.Object3D,
    count: number,
  ) {
    this.position = new Float32Array(count * 3)
    this.rotation = new Float32Array(count * 4)
    this.scale = new Float32Array(count * 3)
  }
  record(i: number) {
    this.node.position.toArray(this.position, i * 3)
    this.node.scale.toArray(this.scale, i * 3)
    const r = this.rotation,
      j = i * 4
    this.node.quaternion.toArray(r, j)
    // Consecutive quaternions should occupy the same hemisphere for glTF
    // clients that interpolate without an explicit shortest-arc correction.
    if (j && r[j - 4] * r[j] + r[j - 3] * r[j + 1] + r[j - 2] * r[j + 2] + r[j - 1] * r[j + 3] < 0) {
      for (let k = j; k < j + 4; k++) r[k] = -r[k]
    }
  }
  tracks(times: Float32Array) {
    function changes(a: Float32Array, width: number) {
      if (!a.every(Number.isFinite))
        throw Error('GLB contains an invalid transform. Check linked motion or scale.')
      return a.some((v, i) => v !== a[i % width])
    }
    const id = this.node.uuid
    const tracks: T.KeyframeTrack[] = []
    if (changes(this.position, 3))
      tracks.push(new T.VectorKeyframeTrack(id + '.position', times, this.position))
    if (changes(this.rotation, 4))
      tracks.push(new T.QuaternionKeyframeTrack(id + '.quaternion', times, this.rotation))
    if (changes(this.scale, 3)) tracks.push(new T.VectorKeyframeTrack(id + '.scale', times, this.scale))
    return tracks
  }
}

export async function exportGlb(doc: SceneDocument, model: Assembly, options: GlbOptions): Promise<Blob> {
  const { animated, signal, explode } = options
  signal.throwIfAborted()
  const times = animated ? sampleTimes(doc) : [options.time]
  const first = evaluate(doc, times[0], explode)
  const { basis, anchors, bytes: geometryBytes } = cloneAssembly(model)
  const scene = new T.Scene()
  const camera = makeCamera(first.camera)
  scene.name = doc.name
  scene.add(basis, camera)
  uniqueNames(scene)
  function pose(frame: Frame) {
    for (const [id, anchor] of anchors) {
      const transform = frame.transforms.get(id)
      if (!transform || !anchor.children[0]) throw Error('The active scene changed. Retry GLB export.')
      assignPose(anchor, anchor.children[0], transform)
    }
    camera.position.copy(metres(frame.camera.position))
    camera.lookAt(metres(frame.camera.target))
  }
  pose(first)
  const animations: T.AnimationClip[] = []
  if (animated) {
    const sampled = new Set(doc.motions.filter((m) => m.enabled).map((m) => m.targetId))
    if (doc.physics?.enabled) for (const track of doc.physics.bake?.tracks ?? []) sampled.add(track.targetId)
    const targets: Samples[] = []
    for (const id of sampled) {
      const node = id === CAMERA_ID ? camera : anchors.get(id)
      if (node) targets.push(new Samples(node, times.length))
    }
    if (!targets.length) throw Error('No visible motion to bake. Add animation or export the current pose.')
    let lastYield = performance.now()
    for (const [i, time] of times.entries()) {
      if (performance.now() - lastYield > 12) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        lastYield = performance.now()
      }
      if (i) pose(evaluate(doc, time, explode))
      for (const target of targets) target.record(i)
    }
    const seconds = new Float32Array(times)
    const tracks = targets.flatMap((target) => target.tracks(seconds))
    if (!tracks.length)
      throw Error(
        'Nothing changes at this frame rate. Check motion, duration and exploded view, or export the current pose.',
      )
    animations.push(new T.AnimationClip('Kinetic', doc.timeline.duration, tracks))
    pose(first)
  }
  await embedSurfaces(basis, MAX_GEOMETRY_BYTES - geometryBytes, signal)
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
  signal.throwIfAborted()
  const bytes = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    onlyVisible: true,
    animations,
    trs: true,
  })
  signal.throwIfAborted()
  if (!(bytes instanceof ArrayBuffer)) throw Error('GLB exporter returned an unexpected format.')
  return new Blob([bytes], { type: 'model/gltf-binary' })
}
