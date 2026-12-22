import * as T from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { invalid } from '../../core/errors'
import type { AssetPool } from '../../assets/pool'
import { decodeScene, release } from './decode'
import { modelSchema, type ModelAsset, type ModelOptions } from './schema'
import { preparedModel } from './stage'
import { verifiedCandidate } from './catalog'
import type { makeTraversal } from './traverse'
import type { MechanismLink } from '../people/targets'
import type { makeImportedRig } from '../people/retarget'

interface Resource {
  refs: number
  pending: ReturnType<typeof decodeScene>
}
// Three binds disposal callbacks to materials and textures per renderer.
// Sharing these across a persistent viewport and a short-lived turntable
// would retain the detached canvas and its DOM until the final scene closed.
// Share validated arrays by Blob, and live GPU resources by rendering scope.
export function modelResources() {
  return new WeakMap<Blob, Map<number, Resource>>()
}
const viewport = modelResources()

function acquire(
  blob: Blob,
  normalized: ArrayBuffer,
  names: string[],
  index: number,
  sources: ReturnType<typeof modelResources>,
) {
  const pool = sources.get(blob) ?? new Map<number, Resource>()
  sources.set(blob, pool)
  let entry = pool.get(index)
  if (!entry) {
    entry = { refs: 0, pending: decodeScene(normalized, names, index) }
    pool.set(index, entry)
  }
  entry.refs++
  let freed = false
  return {
    result: entry.pending,
    release: () => {
      if (freed) return
      freed = true
      if (--entry.refs === 0) {
        if (pool.get(index) === entry) pool.delete(index)
        void entry.pending.then(
          ({ scene }) => release(scene),
          () => {},
        )
      }
    },
  }
}

export function clipTime(options: ModelOptions, from: number, to: number, t: number) {
  const start = options.start ?? from,
    end = options.end ?? to
  if (start < from - 1e-6 || end > to + 1e-6 || start > end) invalid('Trim inside the source clip range.')
  if (!Number.isFinite(t)) invalid('Choose a finite animation time.')
  const span = end - start
  if (!span) return start
  const speed = options.speed ?? 1
  const raw = (t - (options.offset ?? 0)) * Math.abs(speed)
  const elapsed =
    options.loop === false
      ? Math.min(span, Math.max(0, raw))
      : raw >= 0
        ? raw % span
        : ((raw % span) + span) % span
  return speed < 0 ? end - elapsed : start + elapsed
}

// Invert clipTime over an absolute Studio interval. A uniform bake misses
// short source events, holds and loop seams. Collect unique source knots
// before expanding cycles, even if hundreds of joints share the same grid.
export function clipKnots(
  options: ModelOptions,
  timing: { start: number; end: number } | undefined,
  clip: T.AnimationClip | undefined,
  duration: number,
  start = 0,
) {
  const events = new Map<number, boolean>()
  const end = options.traverse ? Math.min(duration, options.traverse.duration) : duration
  const speed = options.speed ?? 1,
    rate = Math.abs(speed)
  const lo = options.start ?? timing?.start ?? 0,
    hi = options.end ?? timing?.end ?? 0
  if (!Number.isFinite(duration) || !Number.isFinite(start) || duration < start)
    invalid('Choose a finite animation interval.')
  if (!clip || !rate || !(hi > lo) || end < start || options.retarget)
    return { times: [] as number[], steps: [] as number[] }
  const looping = options.loop !== false
  const period = (hi - lo) / rate
  if (!Number.isFinite(period)) return { times: [] as number[], steps: [] as number[] }
  const offset = options.offset ?? 0
  const limit = 36001
  function tooMany(): never {
    return invalid(
      'More than 36,001 source events. Shorten the take, reduce playback speed or trim the source clip.',
    )
  }
  const source = new Map<number, boolean>([
    [lo, looping],
    [hi, looping],
  ])
  const firstTime = (key: number) => offset + (speed < 0 ? hi - key : key - lo) / rate
  for (const track of clip.tracks) {
    const stepped = track.getInterpolation() === T.InterpolateDiscrete
    for (const key of track.times) {
      if (key < lo || key > hi) continue
      // Short shots of a long source only consume the keys they can reach.
      if (!looping || end - start < period) {
        const base = firstTime(key)
        if (
          looping
            ? Math.ceil((start - base) / period) > Math.floor((end - base) / period)
            : base < start || base > end
        )
          continue
      }
      source.set(key, stepped || !!source.get(key))
      if (source.size > limit + 2) tooMany()
    }
  }
  let expanded = 0
  for (const [key, step] of source) {
    // Both ends denote the same seam. Emit just the playback start.
    if (looping && key === (speed < 0 ? lo : hi)) continue
    const base = firstTime(key)
    const first = looping ? Math.ceil((start - base) / period) : 0
    const last = looping ? Math.floor((end - base) / period) : 0
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first >= limit) tooMany()
    expanded += Math.max(0, last - first + 1)
    if (expanded > 2 * limit) tooMany()
    for (let i = first; i <= last; i++) {
      const time = base + period * i
      if (time < start || time > end) continue
      events.set(time, step || !!events.get(time))
      if (events.size > limit) tooMany()
    }
  }
  if (options.traverse && end === options.traverse.duration && !events.has(end)) events.set(end, false)
  const times = [...events.keys()].sort((a, b) => a - b)
  return { times, steps: times.filter((t) => events.get(t)) }
}

export function validateModel(options: ModelOptions, asset: ModelAsset) {
  if (asset.id !== options.assetId) invalid('Model reference does not match the selected asset.')
  if (!asset.model.scenes[options.scene ?? asset.model.scene])
    invalid('Selected scene is missing. Choose another scene or relink the model.')
  const clip = options.retarget ? -1 : (options.clip ?? (asset.model.clips.length ? 0 : -1))
  if (options.traverse) {
    if (options.retarget)
      invalid('Choose one motion driver. Terrain walk and humanoid retargeting cannot drive the same model.')
    if (
      !verifiedCandidate(asset)?.original ||
      asset.model.clips[clip]?.name !== 'Walk' ||
      options.start !== undefined ||
      options.end !== undefined ||
      options.loop === false ||
      options.speed === 0
    )
      invalid(
        'Choose the full looping Walk clip on Stag, Deer or Wolf and a nonzero speed for a terrain walk.',
      )
  }
  if (clip >= 0) {
    const c = asset.model.clips[clip]
    if (!c) invalid('Selected clip is missing. Choose another clip or relink the model.')
    clipTime(options, c.start, c.end, 0)
  }
  const slots = new Set<number>()
  for (const material of options.materials ?? []) {
    if (slots.has(material.slot) || !asset.model.slots[material.slot])
      invalid('Check overridden material slots. A slot is missing or duplicated.')
    slots.add(material.slot)
  }
}

export async function makeModel(
  raw: ModelOptions,
  pool: Pick<AssetPool, 'blob'>,
  asset: ModelAsset,
  signal?: AbortSignal,
  scope = viewport,
) {
  const options = modelSchema.parse(raw)
  validateModel(options, asset)
  const index = options.scene ?? asset.model.scene
  const blob = pool.blob(asset)
  const prepared = await preparedModel(blob, asset, signal)
  const source = acquire(blob, prepared.normalized, prepared.names, index, scope)
  const owned = new Set<T.Material | T.Skeleton>()
  const root = new T.Group()
  root.name = asset.name
  root.userData.modelAsset = asset.id
  let mixer: T.AnimationMixer | undefined,
    disposed = false
  let traverse: ReturnType<typeof makeTraversal> | undefined
  let driver: ReturnType<typeof makeImportedRig> | undefined
  function dispose() {
    if (disposed) return
    disposed = true
    traverse?.dispose()
    mixer?.stopAllAction()
    if (mixer) mixer.uncacheRoot(mixer.getRoot())
    for (const obj of owned) obj.dispose()
    owned.clear()
    root.clear()
    source.release()
  }
  try {
    const resource = await source.result
    signal?.throwIfAborted()
    const scene = clone(resource.scene)
    const basis = new T.Group()
    basis.name = 'glTF metres · Y up'
    basis.rotation.x = Math.PI / 2
    basis.scale.setScalar(1000 * (options.scale ?? 1))
    basis.add(scene)
    root.add(basis)
    const materials = new Map<T.Material, T.Material>()
    function override(base: T.Material) {
      const choice = options.materials?.find((m) => m.slot === base.userData.slot)
      if (!choice) return base
      if (materials.has(base)) return materials.get(base)!
      const next = base.clone()
      if ('color' in next && next.color instanceof T.Color) next.color.set(choice.color)
      owned.add(next)
      materials.set(base, next)
      return next
    }
    const skinned: T.SkinnedMesh[] = []
    scene.traverse((m) => {
      if (m instanceof T.SkinnedMesh) {
        owned.add(m.skeleton)
        skinned.push(m)
      }
      if (m instanceof T.Mesh) {
        // Avoid retaining a disposed image on the renderer's shared shadow
        // uniforms when switching between textured and plain models.
        m.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
        owned.add(m.customDepthMaterial)
      }
      if (m instanceof T.Mesh && options.materials?.length)
        m.material = Array.isArray(m.material) ? m.material.map(override) : override(m.material)
    })
    const clipIndex = options.retarget ? -1 : (options.clip ?? (asset.model.clips.length ? 0 : -1))
    const timing = asset.model.clips[clipIndex]
    let action: T.AnimationAction | undefined
    if (clipIndex >= 0) {
      const animation = resource.animations[resource.clips.indexOf(clipIndex)]
      if (!animation) invalid('This clip has no tracks in that scene. Select rest pose or a matching clip.')
      mixer = new T.AnimationMixer(scene)
      action = mixer.clipAction(animation)
      action.setLoop(T.LoopOnce, 1)
      action.clampWhenFinished = true
      action.play()
      action.paused = true
    }
    const bounded = (t: number) => (options.traverse ? T.MathUtils.clamp(t, 0, options.traverse.duration) : t)
    const time = (t: number) => (timing ? clipTime(options, timing.start, timing.end, bounded(t)) : null)
    let current = 0
    let walk: ReturnType<ReturnType<typeof makeTraversal>['seek']> | undefined
    function seek(
      seconds: number,
      _wind = 0,
      _eye?: [number, number, number],
      _direction?: number,
      link?: MechanismLink,
    ) {
      if (disposed) return
      current = seconds
      if (driver) driver.seek(seconds, link)
      else if (traverse)
        walk = traverse.seek(bounded(seconds), (time(seconds)! - timing.start) / timing.duration)
      else if (action && timing) {
        action.time = time(seconds)!
        mixer!.update(0)
      }
      root.updateMatrixWorld(true)
      for (const mesh of skinned) mesh.skeleton.update()
    }
    seek(0)
    if (options.traverse) {
      const { makeTraversal } = await import('./traverse')
      signal?.throwIfAborted()
      traverse = makeTraversal(
        root,
        basis,
        skinned,
        options.traverse,
        timing.duration,
        options.speed ?? 1,
        options.scale ?? 1,
        (fraction) => {
          action!.time = timing.start + fraction * timing.duration
          mixer!.update(0)
        },
      )
      seek(0)
    } else if (options.ground !== false) {
      const box = new T.Box3().setFromObject(root, true)
      basis.position.z = -box.min.z
      seek(0)
    }
    if (options.retarget) {
      const { makeImportedRig } = await import('../people/retarget')
      signal?.throwIfAborted()
      driver = makeImportedRig(root, options.retarget)
      seek(0)
    }
    function inspect(t: number, link?: MechanismLink) {
      const restore = current
      if (traverse && current !== t) seek(t)
      const gait = walk
      if (traverse && current !== restore) seek(restore)
      const retarget = driver?.inspect(t, link)
      return {
        id: asset.id,
        scene: index,
        clip: retarget?.action ?? timing?.name ?? 'Rest pose',
        clipIndex,
        time: time(t),
        retarget,
        ...(options.retarget?.sockets ? { contacts: retarget?.measurements } : {}),
        ...gait,
        triangles: asset.model.triangles,
        bones: asset.model.bones,
        skins: asset.model.skins,
        morphs: asset.model.morphs,
        materials: asset.model.slots.slice(0, 24),
        scale: options.scale ?? 1,
        dimensionsMm: asset.model.scenes[index].dimensions.map((n) => n * (options.scale ?? 1)),
        source: 'Y-up metres',
        basis: 'Z-up millimetres',
        ground: options.ground !== false,
      }
    }
    const knots = (duration: number, start = 0) =>
      clipKnots(options, timing, action?.getClip(), duration, start)
    return { root, seek, inspect, dispose, knots }
  } catch (e) {
    dispose()
    throw e
  }
}
