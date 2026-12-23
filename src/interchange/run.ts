import { deliveryReview, licensingMessages } from '../living/delivery'
import { selectedActions, standalone } from './actions'
import { digest } from '../production/transfer'
import { budgetIssues } from './budgets'
import type { SceneDocument } from '../core/schema'
import { evaluate } from '../core/motion'
import { motionScope } from '../render/glbSampling'
import type { Snapshot } from '../render/snapshot'
import { checkPose, sampleTake } from './animation'
import { metadata, writeClip } from './metadata'
import { archiveLimit, type EntryName } from '../../runtime/archive'
import { encodeScene, type ExportScene } from './encode'
import { restorePieces } from './geometry'
import { detail } from './detail'
import { collisions } from './collision'
import { hierarchy } from './hierarchy'
import { bundle } from './bundle'
import { inspectPlan, type GamePreflight, type Settings } from './plan'
import type { ExportContext } from './schema'

export type Request = {
  doc: SceneDocument
  source?: Snapshot
  options: Settings
  time: number
  explode?: number
  legacy?: boolean
}
export type LevelReport = Awaited<ReturnType<typeof encodeScene>>['stats'] & {
  errorMm: number
  suppressed: number
  distanceM?: number
  shapes?: number
  movingShapes?: number
}
export type GameReport = GamePreflight & {
  diagnostics: ReturnType<typeof budgetIssues>
  fingerprint: string
  bytes: number
  elapsedMs: number
  probes: number
  channels: number
  keys: number
  levels: LevelReport[]
}
export type GameResult = { blob: Blob; ext: 'glb' | 'kinetic.clip.json' | 'zip'; report: GameReport }

const readme = [
  'Kinetic Studio · Runtime asset bundle',
  '',
  'Load full.glb, medium.glb or distant.glb with Three.js GLTFLoader.',
  'Each GLB is self-contained. They use the same timeline and source IDs.',
  'Read scene.userData.kinetic for the hierarchy, sockets, units and clip metadata.',
  'Find the original part from mesh.userData.sourceRanges and raycast faceIndex.',
  'collision.glb contains preview geometry. Read scene.userData.kinetic.colliders',
  'for local shapes. Offsets and dimensions use millimetres. Angles use degrees.',
  'Where present, motion.kinetic.clip.json needs a compatible Kinetic player.',
  'Open this ZIP in the standalone Three.js example to inspect the package.',
  'See manifest.json for file sizes, source revision, detail metrics and warnings.',
].join('\n')

export async function runExport(
  request: Request,
  signal: AbortSignal,
  progress?: ExportContext['progress'],
): Promise<GameResult> {
  const started = performance.now()
  signal.throwIfAborted()
  const { doc, source, options, time, explode, legacy } = request
  const { profile, aspect, fps } = options
  const scope = motionScope(doc, fps, explode)
  const use = legacy ? 'model' : profile === 'clip' ? 'animation' : 'game'
  const rights = licensingMessages(doc, use, { profile })
  if (rights.blockers.length) throw Error(rights.blockers[0])
  const pre = inspectPlan(doc, options, scope, source)
  if (!pre.feasible) throw Error(pre.issues[0])
  const warnings = new Set([...pre.warnings, ...rights.warnings])
  const at = pre.animated ? (options.start ?? 0) : time
  const frame = evaluate(doc, at, explode)
  checkPose(frame, at, warnings)
  progress?.(0.06, 'Checking ' + scope.visible.size.toLocaleString('en-US') + ' visible nodes')
  const sampled = pre.animated
    ? await sampleTake(doc, scope, options, { time, explode, progress, signal }, warnings, legacy)
    : undefined
  const take = sampled?.channels.length || (source?.living?.length && sampled) ? sampled : undefined
  if (!take && (profile === 'clip' || (legacy && profile === 'articulated')))
    throw Error('No visible motion to bake. Add animation, check exploded view, or export the current pose.')
  if (!take && sampled) warnings.add('No changing channels were found. The GLB contains the evaluated pose.')
  if (take && doc.version === 5)
    (await import('../living/markers')).registerCues(doc, scope.visible, take.timing, warnings)
  progress?.(0.43, 'Recording rest pose and source IDs')
  const model = await metadata(doc, scope.visible, aspect, take, frame)
  model.actions = selectedActions(doc, options)
  if (model.actions) model.capabilities = { version: 1, required: ['actions/1'] }
  signal.throwIfAborted()
  let input: ExportScene | undefined
  const levels: LevelReport[] = []
  const result = (blob: Blob, ext: GameResult['ext']): GameResult => {
    const diagnostics = budgetIssues(options, levels, blob.size, doc.revision)
    const block = diagnostics.find((i) => i.severity === 'block')
    if (block) throw Error(block.message)
    for (const i of diagnostics) warnings.add(i.message)
    const report: GameReport = {
      diagnostics,
      ...pre,
      costBasis: 'encoded',
      animated: !!take,
      warnings: [...warnings],
      levels,
      fingerprint: model.fingerprint,
      bytes: blob.size,
      elapsedMs: performance.now() - started,
      samples: sampled?.samples ?? 1,
      probes: sampled?.probes ?? 0,
      nodeSamples: (sampled?.samples ?? 0) * scope.targets.size,
      channels: (take?.channels.length ?? 0) + (take ? (input?.liveTracks ?? 0) : 0),
      keys:
        (take?.channels.reduce((sum, c) => sum + c.times.length, 0) ?? 0) +
        (take ? (input?.liveKeys ?? 0) : 0),
    }
    progress?.(1, 'Ready')
    return { blob, ext, report }
  }
  if (profile === 'clip' && take && !source?.living?.length)
    return result(writeClip(model, standalone(take, model.actions?.[0]).take, signal), 'kinetic.clip.json')
  if (!source) throw Error('Missing solid snapshot. Refresh the scene and export again.')
  const all = profile === 'articulated' || !!legacy
  input = {
    delivery: use,
    living: source.living,
    at,
    explode,
    doc,
    scope,
    options,
    frame,
    take,
    model,
    signal,
    all,
  }
  if (profile === 'clip' && take) {
    const h = hierarchy(doc, scope, model, options, frame, take, true)
    const actor = await (await import('../living/bake')).bakeLiving(input, h, 'full')
    try {
      const clip = standalone(take, model.actions?.[0], input.deformation)
      return result(
        writeClip(model, clip.take, signal, clip.deformation, h.scene.userData.kineticLiving),
        'kinetic.clip.json',
      )
    } finally {
      actor.dispose()
    }
  }
  const files = new Map<EntryName, Blob>()
  const pack = profile === 'bundle'
  const { pieces, dispose } = await restorePieces(source, signal, profile !== 'collision')
  let pending = 0
  function store(name: EntryName, blob: Blob) {
    if ((pending += blob.size) > archiveLimit)
      throw Error('A bundle exceeds 512 MiB. Export individual variants or reduce texture resolution.')
    files.set(name, blob)
  }
  try {
    const variants = pack
      ? (['full', 'medium', 'distant'] as const)
      : profile === 'collision'
        ? []
        : [all ? ('full' as const) : options.lod]
    for (const [i, level] of variants.entries()) {
      progress?.(0.46 + (pack ? 0.12 * i : 0), 'Preparing ' + level + ' geometry')
      const reduced = await detail(input, pieces, level)
      progress?.(pack ? 0.52 + 0.12 * i : 0.76, 'Writing ' + level + ' GLB')
      const { blob, stats, livingTriangles } = await encodeScene(input, reduced.pieces, level)
      if (level === 'full' && stats.triangles - livingTriangles !== pre.sourceTriangles)
        throw Error('Source and export triangle counts differ. Inspect material regions before exporting.')
      // Suggested 1 px projected error on a 1080 px short axis.
      const distanceM = (reduced.errorMm * 0.001 * 540) / Math.tan((frame.camera.fov * Math.PI) / 360)
      levels.push({ ...stats, errorMm: reduced.errorMm, suppressed: reduced.suppressed, distanceM })
      if (!pack) return result(blob, 'glb')
      store(`${level}.glb`, blob)
    }
    progress?.(pack ? 0.83 : 0.55, 'Fitting collision shapes')
    const proxies = await collisions(
      input,
      source.living?.length
        ? [...pieces, ...(await import('../living/bake')).proxyPieces(source.living)]
        : pieces,
      warnings,
    )
    const collision = { ...input, model: { ...model, colliders: proxies.colliders } }
    const { blob, stats } = await encodeScene(collision, proxies.pieces, 'collision')
    levels.push({
      ...stats,
      errorMm: 0,
      suppressed: 0,
      shapes: proxies.colliders.length,
      movingShapes: proxies.colliders.filter((s) => s.moving).length,
    })
    if (!pack) return result(blob, 'glb')
    store('collision.glb', blob)
    const permission = deliveryReview(doc, 'game')
    if (take) {
      const motionRights = deliveryReview(doc, 'game', { profile: 'clip' })
      store(
        'motion.kinetic.clip.json',
        writeClip(
          // The companion represents the complete take. Named subsets
          // belong to the GLBs and the bundle action index.
          { ...model, actions: undefined, capabilities: undefined },
          take,
          signal,
          input.deformation,
          source.living?.length
            ? {
                version: 1,
                climate: doc.climate,
                credits: motionRights.credits,
                provenance: motionRights.manifest,
              }
            : undefined,
        ),
      )
    }
    if (permission.included) {
      store('CREDITS.md', new Blob([permission.credits]))
      store('provenance.json', new Blob([JSON.stringify(permission.manifest, null, 2)]))
    }
    store('README.txt', new Blob([readme]))
    const entries = []
    for (const [file, data] of files) {
      signal.throwIfAborted()
      entries.push({ file, bytes: data.size, sha256: await digest(data) })
    }
    const manifest = {
      format: 'kinetic-runtime',
      version: 1,
      options,
      actions: model.actions,
      capabilities:
        model.capabilities || levels.some((l) => l.choices?.instances)
          ? {
              version: 1,
              required: [
                ...(model.capabilities?.required ?? []),
                ...(levels.some((l) => l.choices?.instances) ? ['instance-owners/1'] : []),
              ],
            }
          : undefined,
      source: model.source,
      fingerprint: model.fingerprint,
      frame: model.frame,
      camera: model.camera,
      aspect,
      levels,
      clip: take
        ? {
            file: 'motion.kinetic.clip.json',
            name: take.timing.name,
            duration: take.timing.duration,
            fps,
          }
        : undefined,
      files: entries,
      warnings: [...warnings, ...budgetIssues(options, levels, 0, doc.revision).map((i) => i.message)],
    }
    store('manifest.json', new Blob([JSON.stringify(manifest, null, 2)]))
    progress?.(0.95, 'Checking and packing runtime files')
    return result(await bundle(files, signal), 'zip')
  } finally {
    dispose()
  }
}
