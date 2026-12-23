import { intendedUse, licensingMessages } from '../living/delivery'
import { z } from 'zod'
import type { Studio } from '../studio'
import { exportProject } from '../assets'
import { snapshotBytes } from '../core/document'
import { cameraSchema, colorSchema, idSchema, type SceneDocument } from '../core/schema'
import { invalid, SceneError } from '../core/errors'
import { exportSculta } from '../geometry'
import { gameOptionsSchema, type GameOptions } from '../interchange/schema'
import { gamePreflight } from '../interchange/plan'
import { moviePlan } from '../cinema/workload'
import { audioPlan } from '../sound/workload'
import { hasSound } from '../sound/schema'
import { planStudy } from '../spatial/study'
import { studySchema } from '../spatial/query'
import type { Job, JobRunner, JobSeed, Product, Workload } from './jobs'

const seconds = z.number().min(0).max(86400)
const dimension = z.int().min(2).max(4096)
const range = { start: seconds.optional(), duration: seconds.optional() }
const lens = {
  width: dimension.optional(),
  height: dimension.optional(),
  background: colorSchema.optional(),
  camera: cameraSchema.optional(),
  quality: z.enum(['draft', 'standard', 'high']).optional(),
}
const fps = z.number().min(1).max(240).optional()
const aspect = z.number().min(0.1).max(10).optional()
const glb = z.strictObject({ aspect, fps: z.int().min(1).max(240).optional() })
export const settings = {
  project: z.strictObject({}),
  glb,
  animated: glb,
  game: gameOptionsSchema,
  video: z.strictObject({
    ...range,
    ...lens,
    fps,
    container: z.enum(['auto', 'mp4', 'webm']).optional(),
    compact: z.boolean().optional(),
    includeSound: z.boolean().optional(),
  }),
  png: z.strictObject({ ...lens, time: seconds.optional() }),
  wav: z.strictObject({
    ...range,
    rate: z.union([z.literal(44100), z.literal(48000)]).default(48000),
    bits: z.union([z.literal(16), z.literal(24)]).default(16),
    camera: cameraSchema.optional(),
    stem: z.enum(['machine', 'direct', 'room', 'soundtrack']).optional(),
  }),
  cues: z.strictObject({ ...range }),
  sculta: z.strictObject({ ids: z.array(idSchema).max(12000).optional() }),
  validation: studySchema,
}
export const productName: Record<Product, string> = {
  project: 'Editable project',
  glb: 'Static GLB',
  animated: 'Animated GLB',
  game: 'Game asset',
  png: 'Still image',
  video: 'Movie',
  wav: 'Soundtrack',
  cues: 'Sound events',
  sculta: 'Sculta source',
  validation: 'Clearance study',
}
const glbSettings = (format: Product, options: GameOptions): GameOptions =>
  format === 'game'
    ? options
    : {
        ...options,
        profile: format === 'animated' ? 'articulated' : 'static',
      }

export function prepareWork(studio: Studio, format: Product, raw: unknown = {}): JobSeed {
  const { doc, model, view } = studio
  const { time, explode } = view.timeline()
  const nodes = doc.nodes.length
  const options: Record<string, unknown> = settings[format].parse(raw)
  let estimate: Workload
  if ('camera' in options && options.camera) {
    const lens = cameraSchema.parse(options.camera)
    if (lens.position.every((x, i) => x === lens.target[i]))
      invalid('Use distinct camera and target coordinates.')
  }
  switch (format) {
    case 'validation': {
      const study = planStudy(doc, options, time, (id) => model.diagnostics(id)?.triangles)
      estimate = study.estimate
      break
    }
    case 'game':
    case 'glb':
    case 'animated': {
      const config = glbSettings(format, options)
      const g = gamePreflight(doc, model, config, explode)
      const issues = [...g.issues]
      if (format === 'animated' && !g.animated)
        issues.push(
          'No visible motion to bake. Add animation, enable a constraint or choose a static 3D scene.',
        )
      estimate = {
        ...g,
        feasible: issues.length === 0,
        issues,
        blockers: issues,
        estimatedBytes: g.outputBytes,
        workingBytes: g.memoryBytes,
        strategies: [
          'Articulated output shares geometry. Runtime batches rigid subtrees.',
          'Keep full detail for critical moving parts.',
          'Lower sample rate for slow movement.',
        ],
      }
      break
    }
    case 'video': {
      const input = settings.video.parse(options)
      const width = input.width ?? 1920,
        includeSound = input.includeSound ?? hasSound(doc)
      options.includeSound = includeSound
      const movie = moviePlan(doc, width, { ...input, includeSound })
      const { blockers } = movie
      if (includeSound && !hasSound(doc)) blockers.push('Add a source in Sound or export a silent movie.')
      if (!hasSound(doc)) movie.warnings.push('This project has no sound. The movie will be silent.')
      if (typeof VideoEncoder === 'undefined')
        blockers.push('WebCodecs is unavailable. Try animated GLB and WAV.')
      if (includeSound && typeof AudioEncoder === 'undefined')
        blockers.push('Audio encoding is unavailable. Export WAV and clear Include sound.')
      estimate = {
        ...movie,
        feasible: !blockers.length,
        nodes,
        audio: includeSound ? audioPlan(doc, input) : undefined,
        includeSound,
        shots: input.camera ? 0 : (doc.shots?.length ?? 0),
        container: input.container ?? 'auto',
        quality: input.quality ?? 'standard',
        strategies: [
          'Use Compact to lower the encoded bitrate.',
          'Use a short range to check a cut before encoding the full film.',
        ],
      }
      break
    }
    case 'wav': {
      const audio = audioPlan(doc, settings.wav.parse(options))
      if (!hasSound(doc)) audio.blockers.push('Add a source in Sound to export audio.')
      estimate = {
        ...audio,
        nodes,
        feasible: !audio.blockers.length,
        strategies: ['Use a shorter range, or mute unused sources.', '16-bit PCM produces a smaller file.'],
      }
      break
    }
    case 'cues': {
      const audio = audioPlan(doc, settings.cues.parse(options))
      if (!doc.sound?.sources.length) audio.blockers.push('Add a source in Sound to list its events.')
      estimate = {
        nodes,
        sources: audio.sources,
        feasible: !audio.blockers.length,
        estimatedBytes: 4096 + audio.sources * 24000,
        workingBytes: audio.workingBytes,
        warnings: [],
        blockers: audio.blockers,
        strategies: ['The JSON file gives the time, level and side of every hit. No sound is rendered.'],
      }
      break
    }
    case 'png': {
      const input = settings.png.parse(options)
      const width = input.width ?? 1920,
        height = input.height ?? Math.max(2, Math.round((width * 9) / 16))
      const blockers: string[] = []
      if (input.time !== undefined && input.time > doc.timeline.duration)
        blockers.push('Choose a still time inside the timeline.')
      if (input.camera === undefined && input.time === undefined && !view.viewState().following)
        options.camera = view.viewState().camera
      estimate = {
        width,
        height,
        nodes,
        feasible: !blockers.length,
        frames: 1,
        estimatedBytes: width * height * 4,
        workingBytes: width * height * 56,
        warnings: [],
        blockers,
        limits: { width: 4096, height: 4096 },
        strategies: ['Reduce pixels or disable shadows in Draft.'],
      }
      break
    }
    case 'sculta': {
      const bytes = snapshotBytes(doc)
      estimate = {
        nodes,
        feasible: true,
        estimatedBytes: bytes,
        workingBytes: bytes * 4,
        warnings: [
          'Only solid recipes and current transforms are portable. Check named regions and complex scripts in the destination.',
        ],
      }
      break
    }
    case 'project': {
      const bytes =
        snapshotBytes(doc) + (doc.assets?.length ? 16 + doc.assets.reduce((n, a) => n + a.size, 0) : 0)
      estimate = {
        nodes,
        feasible: true,
        estimatedBytes: bytes,
        workingBytes: bytes * 2,
        exactBytes: true,
        warnings: doc.assets?.length
          ? ['Includes original assets and any embedded metadata, including location.']
          : [],
      }
      break
    }
  }
  let rights: JobSeed['rights']
  const use = intendedUse(format, options.profile)
  if (use && doc.assets?.length) {
    const { blockers, warnings, review } = licensingMessages(doc, use, {
      format,
      profile: options.profile,
      includeSound: options.includeSound,
    })
    if (review.included) rights = review
    if (blockers.length) {
      estimate.feasible = false
      estimate.blockers = [...(estimate.blockers ?? []), ...blockers]
      if (Array.isArray(estimate.issues)) estimate.issues = [...estimate.issues, ...blockers]
    }
    estimate.warnings = [...estimate.warnings, ...warnings]
  }
  if (studio.simulation.previewing && format !== 'png') {
    estimate.feasible = false
    estimate.blockers = [
      ...(estimate.blockers ?? []),
      'Bake or reset the physics preview before starting this operation.',
    ]
  }
  return {
    format,
    title: productName[format],
    time,
    explode,
    options,
    estimate,
    rights,
    previewId: studio.simulation.previewId,
  }
}

export function outputName(doc: Pick<SceneDocument, 'name'>, ext: string, suffix = '') {
  const name =
    doc.name
      .replace(/[^\p{L}\p{N}\-_. ]+/gu, ' ')
      .trim()
      .slice(0, 100) || 'Kinetic'
  return name + suffix + '.' + ext
}
export async function makeOutput(
  studio: Studio,
  job: Job,
  signal: AbortSignal,
  progress: Parameters<JobRunner>[2],
) {
  const { format, options, time, explode, estimate } = job
  const preview = studio.simulation.previewing
  if (format === 'png' && studio.simulation.previewId !== job.previewId)
    throw new SceneError(
      'stale',
      'The physics preview changed while this still was queued. Check the current pose and start another still.',
    )
  if (preview && format !== 'png') throw Error('Bake or reset the active physics preview before exporting.')
  const base = format === 'png' ? studio.view.sample() : studio.doc
  const doc = { ...base, camera: job.camera ?? base.camera, selection: job.selection ?? base.selection }
  const out = (
    file: { blob: Blob; ext: string; cleanup?: () => void | Promise<void> },
    suffix = '',
    summary?: Record<string, unknown>,
  ) => ({
    artifact: { blob: file.blob, name: outputName(doc, file.ext, suffix), cleanup: file.cleanup },
    summary,
  })
  const width = Number(estimate.width),
    height = Number(estimate.height)
  switch (format) {
    case 'project':
      return out(exportProject(doc, studio.assets))
    case 'glb':
    case 'animated':
    case 'game': {
      const { exportGame } = await import('../interchange')
      signal.throwIfAborted()
      const config = glbSettings(format, options)
      const game = await exportGame(
        doc,
        studio.model,
        config,
        { time, explode, signal, progress },
        format !== 'game',
      )
      return out(
        game,
        format === 'animated' ? ' - motion' : format === 'game' ? ' - ' + game.report.profile : '',
        game.report,
      )
    }
    case 'png': {
      const input = settings.png.parse(options)
      progress(0.14, 'Rendering still')
      const blob = await studio.view.still(width, signal, {
        ...input,
        height,
        time: input.time ?? time,
        explode,
        doc,
      })
      return out({ blob, ext: 'png' })
    }
    case 'video': {
      const { video } = await import('../render/video')
      const { includeSound, ...input } = settings.video.parse(options)
      signal.throwIfAborted()
      const file = await video(
        studio.view,
        doc,
        width,
        signal,
        (value, stage) => progress(value, stage ?? 'Encoding'),
        {
          ...input,
          height,
          explode: explode ?? null,
          audio: includeSound ? studio.sound : undefined,
        },
      )
      return out(file, '', file.summary)
    }
    case 'wav': {
      const { camera, ...input } = settings.wav.parse(options)
      const blob = await studio.sound.wav(doc, {
        ...input,
        view: camera,
        explode: explode ?? null,
        signal,
        progress: (value) => progress(value, 'Rendering stereo PCM'),
      })
      return out({ blob, ext: 'wav' }, input.stem ? ' - ' + input.stem : '')
    }
    case 'cues': {
      const cues = await studio.sound.cues(doc, {
        ...settings.cues.parse(options),
        rate: 48000,
        explode: explode ?? null,
        signal,
        progress: (value) => progress(value, 'Listing sound events'),
      })
      const summary = {
        hits: cues.hits.reduce((n, row) => n + row.time.length, 0),
        motion: cues.motion.length,
      }
      return out(
        { blob: new Blob([JSON.stringify(cues)], { type: 'application/json' }), ext: 'cues.json' },
        '',
        summary,
      )
    }
    case 'sculta': {
      const source = exportSculta(doc, {
        time,
        explode,
        ids: settings.sculta.parse(options).ids ?? [],
        diagnostics: studio.model.diagnostics,
      })
      return out({ blob: new Blob([source], { type: 'text/plain;charset=utf-8' }), ext: 'sculta' })
    }
    default:
      throw Error('Select an output format.')
  }
}
