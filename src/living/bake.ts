import * as T from 'three'
import { deformation } from './channels'
import { rigGrid } from './sampling'
import { evaluate, worldMatrices } from '../core/motion'
import type { Hierarchy } from '../interchange/hierarchy'
import type { ExportScene } from '../interchange/encode'
import { disposeOccurrence, poseCast, restoreCast, type Source } from './runtime'
import { deliveryReview } from './delivery'

// Allocate a channel only if a sample actually differs. Repeated static geometry,
// bind offsets and wardrobe nodes are common, even in a small production.
function recorder(nodes: T.Object3D[], times: Float32Array) {
  const tracks: T.KeyframeTrack[] = []
  const sample: ((i: number) => void)[] = []
  let bytes = 0
  function watch(node: T.Object3D, field: string, read: () => number[]) {
    const first = read(),
      n = first.length
    if (!n) return
    let values: Float32Array | undefined
    sample.push((i) => {
      const row = read()
      if (!values) {
        if (row.every((v, k) => v === first[k])) return
        bytes += times.length * n * 4
        if (bytes > 96 * 1024 ** 2)
          throw Error('Rig tracks exceed 96 MiB. Shorten this take or lower the animation sample rate.')
        values = new Float32Array(times.length * n)
        for (let j = 0; j < i; j++) values.set(first, j * n)
        const Type =
          field === 'quaternion'
            ? T.QuaternionKeyframeTrack
            : field === 'morphTargetInfluences'
              ? T.NumberKeyframeTrack
              : T.VectorKeyframeTrack
        tracks.push(new Type(node.uuid + '.' + field, times, values))
      }
      if (row.length !== n || !row.every(Number.isFinite))
        throw Error('Invalid animation sample on ' + node.name + ' at ' + times[i] + ' s.')
      if (field === 'quaternion' && i && row.reduce((sum, v, k) => sum + v * values![(i - 1) * 4 + k], 0) < 0)
        for (let j = 0; j < 4; j++) row[j] = -row[j]
      values.set(row, i * n)
    })
  }
  for (const o of nodes) {
    watch(o, 'position', () => o.position.toArray())
    watch(o, 'scale', () => o.scale.toArray())
    watch(o, 'quaternion', () => o.quaternion.toArray())
    if (o instanceof T.Mesh && o.morphTargetInfluences?.length)
      watch(o, 'morphTargetInfluences', () => o.morphTargetInfluences!.slice())
  }
  return {
    tracks,
    record: (i: number) => {
      for (const write of sample) write(i)
    },
  }
}

export function proxyPieces(rows: Source[]) {
  return rows.flatMap(({ bounds, id, hidden }) => {
    if (!bounds || hidden) return []
    const box = new T.Box3(new T.Vector3(...bounds.min), new T.Vector3(...bounds.max))
    const size = box.getSize(new T.Vector3()).max(new T.Vector3(0.01, 0.01, 0.01))
    return [
      {
        owner: id,
        name: id + ' • pose envelope',
        cast: false,
        receive: false,
        geometry: new T.BoxGeometry(...size.toArray()),
        local: new T.Matrix4().makeTranslation(box.getCenter(new T.Vector3())),
        material: new T.MeshStandardMaterial(),
      },
    ]
  })
}
export async function bakeLiving(input: ExportScene, h: Hierarchy, level: string) {
  const { doc, signal, take, options, frame } = input
  const clipOnly = options.profile === 'clip'
  const sources = (input.living ?? []).filter(
    (s) => !clipOnly || !['terrain', 'tree'].includes(s.recipe.kind),
  )
  const root = new T.Group()
  const cast = await restoreCast(sources, root, signal)
  const detached: { parent: T.Object3D; mesh: T.SkinnedMesh }[] = []
  const dispose = () => {
    for (const { parent, mesh } of detached) parent.add(mesh)
    for (const o of cast.values()) {
      o.frame.add(o.instance.root)
      disposeOccurrence(o)
    }
  }
  try {
    const start = take?.timing.sourceStart ?? 0,
      duration = take?.timing.duration ?? doc.timeline.duration
    const grid = take ? rigGrid(cast, start, duration, options.fps) : undefined
    const samples = grid?.times.length ?? 1
    // Local bone motion belongs below the occurrence origin. Rigid transforms
    // are already authored by the hierarchy; use world matrices only for IK.
    const linked = sources.some(
      (s) => (s.recipe.kind === 'person' || s.recipe.kind === 'model') && s.recipe.mechanismId,
    )
    const initial = worldMatrices(doc, frame)
    const follow = linked && !!(doc.motions.length || doc.constraints?.length || doc.physics?.bake)
    // Wind and plant LOD are runtime effects. Arrange the landscape once.
    // Recomputing its full 50k-instance palette for every joint sample changes
    // neither the clip payload nor the camera used for this level.
    const rigs = new Map([...cast].filter(([, o]) => !['terrain', 'tree'].includes(o.source.recipe.kind)))
    function pose(t: number, all = false) {
      const matrices = follow ? worldMatrices(doc, evaluate(doc, t, input.explode)) : initial
      poseCast(
        all ? cast : rigs,
        t,
        doc.climate!,
        level === 'distant' ? [800000, 0, 0] : level === 'medium' ? [110000, 0, 0] : frame.camera.position,
        matrices,
      )
    }
    pose(take ? start : (input.at ?? 0), true)
    const nodes: T.Object3D[] = []
    let draws = 0,
      triangles = 0,
      vertices = 0
    for (const [id, o] of cast) {
      if (o.source.hidden) continue
      const kind = o.source.recipe.kind
      o.instance.root.traverse((node) => {
        if (node.userData.diagnostic) node.visible = false
      })
      let index = 0
      o.instance.root.traverseVisible((node) => {
        if (kind !== 'terrain' && kind !== 'tree') {
          node.userData.kineticControl = id + '/' + index++
          nodes.push(node)
        }
        if (!node.name) node.name = id + '_' + nodes.length
      })
    }
    if (samples * nodes.length > 6000000)
      throw Error(
        'Pose evaluation exceeds six million joint and object samples. Export a smaller group or shorter sequence.',
      )
    if (take && nodes.length) {
      const { times, seek } = grid!
      const { record, tracks } = recorder(nodes, times)
      let last = performance.now()
      for (let i = 1; i < samples; i++) {
        if (performance.now() - last > 25) {
          await new Promise((r) => setTimeout(r, 0))
          signal.throwIfAborted()
          last = performance.now()
        }
        pose(seek[i])
        record(i)
      }
      if (tracks.length) {
        const clip = h.animations[0] ?? new T.AnimationClip(take.timing.name, duration, [])
        if (!h.animations.length) h.animations.push(clip)
        clip.tracks.push(...tracks)
        input.liveTracks = tracks.length
        input.liveKeys = tracks.length * samples
      }
      pose(start)
      if (clipOnly || (options.profile === 'bundle' && level === 'full'))
        input.deformation = deformation(nodes, tracks, times)
    }
    const palette = new Set<T.BufferAttribute | T.InterleavedBufferAttribute>()
    for (const [id, o] of cast) {
      if (o.source.hidden) continue
      const anchor = h.dest.get(id)
      if (!anchor) throw Error('Living occurrence lost its origin: ' + id)
      const { recipe } = o.source
      const body = o.instance.root
      const skins: T.SkinnedMesh[] = []
      body.userData.living = { id, kind: recipe.kind }
      if (recipe.kind === 'mechanism')
        body.userData.driveModel = { kind: recipe.options.kind, hoistTime: recipe.options.hoistTime }
      if (recipe.kind === 'person') body.userData.rig = recipe.options.rig
      if (recipe.kind === 'model' && recipe.options.retarget) body.userData.rigMap = recipe.options.retarget
      if (recipe.kind === 'model')
        body.traverse((node) => {
          const label = node.userData.sourceName
          if (typeof label === 'string' && label.trim()) node.name = label.trim().slice(0, 128)
        })
      body.traverseVisible((node) => {
        // Tiny double-precision overshoots (e.g. identity from inverse bind
        // times current matrix) violate glTF's strict [-1,1] component range.
        node.quaternion.normalize()
        if (!(node instanceof T.Mesh)) return
        const colors = node.geometry.getAttribute('color')
        if (colors && !palette.has(colors)) {
          palette.add(colors)
          for (let i = 0; i < colors.count; i++)
            for (let j = 0; j < colors.itemSize; j++) {
              const v = colors.getComponent(i, j)
              if (v > 1 || v < 0) colors.setComponent(i, j, T.MathUtils.clamp(v, 0, 1))
            }
        }
        const g = node.geometry,
          vc = g.attributes.position.count,
          tc = (g.index?.count ?? vc) / 3
        if (!tc || (node instanceof T.InstancedMesh && !node.count)) {
          node.visible = false
          return
        }
        const count = node instanceof T.InstancedMesh ? node.count : 1
        if (node instanceof T.SkinnedMesh) {
          const weights = g.getAttribute('skinWeight'),
            joints = g.getAttribute('skinIndex')
          if (weights && joints)
            for (let i = 0; i < weights.count; i++)
              for (let j = 0; j < 4; j++)
                if (!weights.getComponent(i, j) && joints.getComponent(i, j)) joints.setComponent(i, j, 0)
          if (!node.children.length) skins.push(node)
        }
        draws++
        vertices += vc * count
        triangles += tc * count
        node.userData.sourceRanges = [[id, 0, vc, 0, tc]]
        node.userData.kineticShadows = [node.castShadow, node.receiveShadow]
        if (g.hasAttribute('flex')) node.userData.canopy = true
      })
      anchor.frame.add(body)
      // Skinning is already in joint world space. Keep the armature on the
      // semantic occurrence and emit leaf skins as scene roots (glTF 2.0).
      for (const mesh of skins) {
        detached.push({ parent: mesh.parent!, mesh })
        mesh.userData.livingOwner = id
        h.scene.add(mesh)
        mesh.position.set(0, 0, 0)
        mesh.scale.setScalar(1)
        mesh.quaternion.identity()
      }
    }
    const permissions = deliveryReview(doc, input.delivery ?? 'game')
    h.scene.userData.kineticLiving = {
      version: 1,
      climate: doc.climate,
      light: {
        environment: doc.lighting.environment,
        azimuth: doc.lighting.azimuth,
        elevation: doc.lighting.elevation,
        background: doc.lighting.background,
        exposure: doc.lighting.exposure,
        intensity: doc.lighting.intensity,
        envIntensity: doc.lighting.envIntensity,
        toneMapping: doc.lighting.rendering?.toneMapping,
      },
      provenance: permissions.manifest,
      credits: permissions.credits,
    }
    if (take && !h.animations.length)
      throw Error('No changing skeletal, morph or transform channels. Choose a static pose for this scene.')
    return { draws, triangles, vertices, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
