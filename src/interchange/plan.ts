import type { SceneDocument } from '../core/schema'
import type { Assembly } from '../render/assembly'
import { initialGrid, motionScope, samplingRate, type MotionScope } from '../render/glbSampling'
import { snapshot, type Snapshot } from '../render/snapshot'
import { gameOptionsSchema, type DetailLevel, type GameOptions } from './schema'
import { mechanicalChannels, mechanicalTurns } from '../mechanics/graph'
import { proxyPlan } from './proxyPlan'

export const MiB = 1024 * 1024
export const geometryLimit = 160 * MiB
export const outputLimit = 256 * MiB
export const defaults = {
  profile: 'articulated',
  aspect: 16 / 9,
  clipName: 'Kinetic',
  translationMm: 0.02,
  rotationDeg: 0.0005,
  scaleError: 0.00002,
  collision: 'box',
  lod: 'full',
  batchVertices: 65535,
} as const
export function settings(doc: SceneDocument, input: GameOptions) {
  const values = gameOptionsSchema.parse(input)
  const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined))
  return { fps: doc.timeline.fps, ...defaults, ...clean } as GameOptions &
    Required<Pick<GameOptions, keyof typeof defaults | 'fps'>>
}
export type Settings = ReturnType<typeof settings>
export function reduction(settings: Settings, level: DetailLevel) {
  const distant = level === 'distant'
  // A single budget in a bundle describes the distant variant.
  const medium = !distant && settings.profile === 'bundle'
  return {
    ratio:
      settings.ratio === undefined
        ? distant
          ? 0.18
          : 0.5
        : medium
          ? Math.sqrt(settings.ratio)
          : settings.ratio,
    maxErrorMm:
      settings.maxErrorMm === undefined ? undefined : Math.max(1e-5, settings.maxErrorMm / (medium ? 3 : 1)),
  }
}
export function geometryCost(source: Snapshot) {
  const costs = source.geometries.map((g) =>
    g.attributes.reduce((n, a) => n + a.array.byteLength, g.index?.byteLength ?? 0),
  )
  const geometry = costs.reduce((a, b) => a + b, 0)
  const expanded = source.meshes.reduce((sum, m) => sum + costs[m.geometry], 0)
  const images = [...new Set(source.textures.map((image) => image.data))].reduce(
    (sum, x) => sum + x.byteLength,
    0,
  )
  // The final UV chart and its split seams are known only after simplification.
  // Reserve one vec4 per mapped vertex and one temporary MikkTSpace workspace
  // for the largest region. Actual encoded arrays are bounded separately.
  const charts = new Set<number>()
  let tangents = 0,
    expandedTangents = 0,
    tangentScratch = 0
  const normal = source.surfaces.map((s) => s.maps.some((m) => m.slot === 'normalMap'))
  for (const mesh of source.meshes) {
    if (!mesh.surfaces.some((s) => normal[s])) continue
    const g = source.geometries[mesh.geometry]
    const position = g.attributes.find((a) => a.name === 'position')!
    const count = position.array.length / position.itemSize
    expandedTangents += 16 * count
    if (!charts.has(mesh.geometry)) {
      charts.add(mesh.geometry)
      tangents += 16 * count
      tangentScratch = Math.max(tangentScratch, 128 * (g.index?.length ?? count))
    }
  }
  return { geometry, expanded, images, tangents, expandedTangents, tangentScratch }
}

// Sum the widths of potentially changing channels. Each channel has one
// float32 time per row plus three (vector) or four (quaternion) values.
// The upper scenario is prior to fitting, sharing and glTF container bytes.
function motionCost({ sparse, targets, limit }: MotionScope, samples: number) {
  const channels = mechanicalChannels(sparse)
  function add(id: string, channel: 'position' | 'rotation' | 'scale') {
    if (!channels.has(id)) channels.set(id, new Set())
    channels.get(id)!.add(channel)
  }
  for (const m of sparse.motions) {
    if (m.targetId === '$camera') continue
    const channel =
      m.kind === 'keys' || m.kind === 'oscillate'
        ? m.property
        : m.kind === 'crank' || m.kind === 'orbit' || m.kind === 'explode'
          ? 'position'
          : 'rotation'
    if (channel === 'rotation' || channel === 'scale' || channel === 'position') add(m.targetId, channel)
  }
  for (const p of sparse.physics?.bake?.tracks ?? []) {
    add(p.targetId, 'position')
    add(p.targetId, 'rotation')
  }
  if (targets.has('$camera')) {
    add('$camera', 'position')
    add('$camera', 'rotation')
    if (sparse.shots?.length) add('$camera', 'scale')
  }
  let bytes = 0
  for (const id of targets)
    for (const property of channels.get(id) ?? []) bytes += property === 'rotation' ? 20 : 16
  const rows = samples ? limit : 0
  return {
    base: samples * bytes,
    maxKeyBytes: rows * bytes,
    maxPoseBytes:
      rows * (80 * targets.size + (mechanicalTurns(sparse).length ? 24 * sparse.nodes.length : 0)),
  }
}

export function inspectPlan(doc: SceneDocument, options: Settings, scope: MotionScope, source?: Snapshot) {
  const { profile, fps } = options
  const issues: string[] = []
  const warnings: string[] = []
  if (!globalThis.crypto?.subtle)
    issues.push('Model fingerprints need a secure context. Open Studio on HTTPS or localhost.')
  const start = options.start ?? 0,
    end = options.end ?? doc.timeline.duration,
    duration = end - start
  if (duration < 0.001 || end > doc.timeline.duration)
    issues.push('Set clip In and Out to a positive interval within the timeline.')
  if (profile === 'static' && (options.start !== undefined || options.end !== undefined))
    issues.push('A static GLB uses the playhead. Remove the clip range.')
  const clip = profile === 'clip'
  const bundle = profile === 'bundle'
  const collision = profile === 'collision'
  const batched = profile === 'runtime' || profile === 'static' || bundle
  const living = doc.nodes.filter((n) => n.living && scope.visible.has(n.id))
  const animate = living.some((n) => {
    const r = n.living!
    if (r.kind === 'model') {
      const a = doc.assets?.find((a) => a.id === r.options.assetId)
      return !!(
        r.options.retarget ||
        r.options.traverse ||
        (a && 'model' in a && a.model.clips.length && r.options.clip !== -1 && r.options.speed !== 0)
      )
    }
    return r.kind !== 'terrain' && r.kind !== 'tree'
  })
  if (living.length) {
    if (clip)
      warnings.push(
        'Requires the matching 2.4 rig, hierarchy, wardrobe and source assets. Bone and shape channels use a Kinetic motion file. No model geometry is included.',
      )
    warnings.push(
      'Living surfaces use sampled joint transforms and morph weights. Wind uses the Studio runtime. Other viewers show still foliage. ' +
        (options.optimization?.instancing === 'off'
          ? 'Portable plant placements use individual draws and shared buffers.'
          : 'Instanced plants require EXT_mesh_gpu_instancing.'),
    )
    if (bundle || collision)
      warnings.push(
        'Living collisions are initial-pose envelopes. Joint motion does not drive collision proxies.',
      )
    if (living.some((n) => n.living?.kind === 'terrain'))
      warnings.push(
        'Plant detail is fixed at the starting camera for the full GLB. Medium and distant files use coarser vegetation.',
      )
  }
  const animated = profile !== 'static' && (scope.targets.size > 0 || (animate && !collision))
  const actions = new Map(doc.timeline.actions?.map((a) => [a.id, a]))
  const selected = options.actionIds ?? []
  // The delivered file can still look correct, so say which controls are absent.
  if (animated && actions.size && !selected.length) {
    const ids = [...actions.keys()]
    warnings.push(
      'No named actions selected. This export has one take and leaves out ' +
        ids.slice(0, 6).join(', ') +
        (ids.length > 6 ? ' and ' + (ids.length - 6) + ' more' : '') +
        '. To include them, select them in a game export (actionIds).',
    )
  }
  let bindings = 0
  if (new Set(selected).size !== selected.length) issues.push('Choose each action ID only once.')
  if (selected.length && !animated) issues.push('Named actions need an animated profile and visible motion.')
  if (clip && selected.length > 1)
    issues.push('Select one named action for a standalone clip, or export a bundle.')
  for (const id of selected) {
    const a = actions.get(id)
    if (!a) {
      issues.push('Unknown action ' + id + '. Refresh the action list.')
      continue
    }
    if ('action_' + id === options.clipName) issues.push('Rename the take to avoid action_' + id + '.')
    if (a.rangeSeconds[0] < start || a.rangeSeconds[1] > end)
      issues.push('Action ' + id + ' is outside the export range. Widen In and Out.')
    bindings += a.bindings.length
    for (const { partId, property } of a.bindings) {
      if (
        (partId !== '$camera' && !scope.visible.has(partId)) ||
        (property !== 'deformation' && !scope.targets.has(partId))
      ) {
        issues.push(
          'Action ' + id + ' needs visible motion for ' + partId + '.' + property + '. Check its mask.',
        )
        break
      }
      if (
        property === 'deformation' &&
        (collision || (clip && (a.rangeSeconds[0] !== start || a.rangeSeconds[1] !== end)))
      ) {
        issues.push(
          'Action ' +
            id +
            ' needs a visual model or matching full-range actor clip. Set In and Out to its exact range.',
        )
        break
      }
    }
  }
  const rate = samplingRate(scope.sparse)
  const { geometry, expanded, images, tangents, expandedTangents, tangentScratch } = source
    ? geometryCost(source)
    : { geometry: 0, expanded: 0, images: 0, tangents: 0, expandedTangents: 0, tangentScratch: 0 }
  const visible = scope.visible.size
  const nodes = doc.nodes.length
  const animatedNodes = animated ? scope.writers : 0
  const inheritedNodes = animated ? scope.moving.size - scope.writers : 0
  const staticNodes = visible - animatedNodes - inheritedNodes
  const solidIds = new Set(source?.meshes.map((m) => m.owner))
  for (const n of living) solidIds.add(n.id)
  const solids = solidIds.size
  const sourceTriangles = source?.triangles ?? 0
  const sourceDraws =
    source?.meshes.reduce((n, m) => n + (m.multiple ? source.geometries[m.geometry].groups.length : 1), 0) ??
    0
  let samples = 1
  if (animated) {
    samples = Math.ceil(duration * rate) + 1
    try {
      samples = initialGrid(scope, start, end).length
    } catch (e) {
      issues.push((e as Error).message)
    }
  } else if (clip)
    issues.push('No visible motion to bake. Add animation, enable a constraint or record physics.')
  if (!clip && !collision && !source?.meshes.length && !living.length)
    issues.push('Add or reveal a solid before exporting a GLB.')
  if (geometry > geometryLimit)
    issues.push('GLB exceeds 160 MiB of geometry. Hide some solids or reduce their detail.')
  const collections = [
    batched ? options.preserveIds : undefined,
    batched ? options.suppressIds : undefined,
    collision || bundle ? options.collisionIds : undefined,
    batched || collision ? options.separateIds : undefined,
  ]
  const all = new Set(doc.nodes.map((n) => n.id))
  const unknown = [...new Set(collections.flat())].filter((id) => id && !all.has(id))
  if (unknown.length)
    issues.push(
      'Unknown part "' +
        unknown.slice(0, 4).join('", "') +
        (unknown.length > 4 ? '" and ' + (unknown.length - 4) + ' more.' : '".') +
        ' Update the export selection.',
    )
  if ((collision || bundle) && source && !proxyPlan(doc, scope, options, solidIds).length)
    issues.push(
      'No collision shapes in this selection. Assign manual proxies, include a visible solid or choose an automatic shape.',
    )
  if (nodes > visible)
    warnings.push(nodes - visible + ' hidden nodes omitted. Hidden drivers still contribute to the bake.')
  if (!clip && !collision)
    warnings.push(
      living.length
        ? 'Lighting and weather are Kinetic metadata. The player recreates the sun, sky and haze with approximate reflections and optional shadows. Other viewers must supply lighting. Bloom and contact shading stay in Studio.'
        : 'Lighting, environment, shadows and viewport effects are viewer settings. Recreate them in the destination.',
    )
  if (doc.sound)
    warnings.push('Audio stays in the project. Export a soundtrack separately for synchronized playback.')
  if (doc.physics?.enabled && !doc.physics.bake)
    warnings.push('Unrecorded physics uses the setup pose. Record the simulation to include its motion.')
  if (
    animated &&
    (doc.shots?.length || (scope.targets.has('$camera') && doc.camera.projection === 'orthographic'))
  )
    warnings.push('Camera pose is baked. Lens changes use Kinetic metadata and require a compatible player.')
  if (animated && doc.constraints?.some((c) => c.enabled))
    warnings.push('Constraints and cables become transform keys. Live solvers stay in Studio.')
  if (
    batched &&
    options.lod === 'full' &&
    !bundle &&
    (options.ratio || options.maxErrorMm || options.suppressIds?.length)
  )
    warnings.push(
      'Full detail retains every triangle. Choose medium or distant for reduction and suppression.',
    )
  if (batched && expanded + expandedTangents > geometryLimit)
    warnings.push(
      'Repeated parts may exceed the 160 MiB batching budget. Preserve hierarchy with articulated GLB if needed.',
    )
  if ((bundle || collision) && animated && options.collision === 'mesh')
    warnings.push('Moving colliders use convex hulls. Only static geometry uses triangle meshes.')
  if (animated && scope.targets.size * samples > 1_000_000)
    warnings.push(
      'Adaptive refinement may exceed 2 million target samples. Lower fps or shorten the animation if needed.',
    )
  const nodeSamples = animated ? scope.targets.size * samples : 0
  // Evaluate the uniform skeletal clock separately from adaptive rigid motion.
  // Reserve TRS plus morph weights for all controls. The recorder actually
  // allocates on first change only. Imported knots may increase the grid.
  const actors = {
    occurrences: 0,
    controls: 0,
    bones: 0,
    draws: 0,
    triangles: 0,
    bytes: 0,
    weights: 0,
    images: 0,
  }
  for (const s of source?.living ?? []) {
    const b = s.budget
    if (!b || s.hidden) continue
    actors.occurrences++
    actors.bones += b.bones
    actors.draws += b.draws
    actors.triangles += b.triangles
    actors.bytes += b.meshes
    actors.images += b.surfaces
    if (!['tree', 'terrain'].includes(s.recipe.kind)) {
      actors.controls += b.nodes
      actors.weights += b.morphs
    }
  }
  const grid = animated && actors.controls && !collision ? Math.max(1, Math.ceil(duration * fps) + 1) : 0
  const jointSamples = grid * actors.controls
  const potential = Math.round(4 * grid * (10 * actors.controls + actors.weights))
  const rigBytes = Math.min(96 * MiB, potential)
  if (jointSamples > 6_000_000 || grid > 36_001)
    issues.push(
      'The selected rig interval exceeds six million control samples or 36,001 clock ticks. Shorten it or export fewer actors.',
    )
  if (potential > 96 * MiB)
    warnings.push(
      'All controls changing would exceed 96 MiB of rig keys. Constant channels cost no keys. The recorder stops at the limit.',
    )
  const actionBytes = bindings * (160 + 20 * samples)
  if (actionBytes > 128 * MiB)
    issues.push('Action masks exceed 128 MiB of sampled channels. Select fewer actions or lower fps.')
  const records = 320 * (visible + actors.controls) + actionBytes
  const { base: poseBytes, maxKeyBytes, maxPoseBytes } = motionCost(scope, animated ? samples : 0)
  const glb =
    records +
    (batched ? expanded + expandedTangents : geometry + tangents) +
    images +
    poseBytes +
    actors.bytes +
    actors.images +
    rigBytes
  const clipBytes = records + poseBytes * 4 + (rigBytes * 4) / 3
  const proxyBytes =
    records + solids * 400 + poseBytes + (['mesh', 'hull'].includes(options.collision) ? expanded : 0)
  const outputBytes = Math.round(
    bundle ? glb * 2.2 + clipBytes + proxyBytes : clip ? clipBytes : collision ? proxyBytes : glb,
  )
  const memoryBytes = Math.round(
    geometry +
      images * 2 +
      actors.bytes +
      actors.images +
      rigBytes +
      nodeSamples * 92 +
      Math.max(glb, clipBytes) * 2 +
      outputBytes +
      (collision || clip ? 0 : tangentScratch),
  )
  return {
    feasible: issues.length === 0,
    actionIds: selected,
    actionBindings: bindings,
    budgets: options.optimization?.budgets,
    costBasis: 'estimate' as 'estimate' | 'encoded',
    issues,
    warnings,
    nodes,
    visibleNodes: visible,
    animatedNodes,
    inheritedNodes,
    staticNodes,
    targets: animated ? scope.targets.size : 0,
    dependencies: animated ? scope.sparse.nodes.length : 0,
    samples,
    nodeSamples,
    maxSamples: scope.limit,
    maxKeyBytes,
    maxPoseBytes,
    memoryBytes,
    outputBytes,
    duration,
    fps,
    effectiveFps: rate,
    profile,
    animated,
    solids,
    sourceTriangles,
    sourceDraws,
    living: { ...actors, grid, jointSamples, rigBytes },
    strategy: animated
      ? 'Uniform grid plus keys, reversals, cuts and physics ticks. Adaptive refinement for angular travel and interpolation error.'
      : 'Capture one evaluated pose.',
  }
}
export type GamePreflight = ReturnType<typeof inspectPlan>

export function gamePreflight(
  doc: SceneDocument,
  model: Assembly,
  input: GameOptions = {},
  explode?: number,
) {
  const options = settings(doc, input)
  const scope = motionScope(doc, options.fps, explode)
  try {
    return inspectPlan(doc, options, scope, gameSource(model, options))
  } catch (error) {
    const estimate = inspectPlan(doc, options, scope)
    return { ...estimate, feasible: false, issues: [(error as Error).message] }
  }
}

/** A motion-only file needs the living source for sampling but no CAD
 * geometry, contact textures or rigid vertex buffers. */
export function gameSource(model: Assembly, options: Settings) {
  if (options.profile !== 'clip') return snapshot(model)
  if (model.cast?.size) return snapshot(model, new Set(model.cast.keys()))
}
