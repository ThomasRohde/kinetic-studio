import { z } from 'zod'
import { idSchema, isAudio, type SceneDocument } from '../core/schema'
import { invalid } from '../core/errors'
import {
  sourcePatch,
  presets,
  contactKinds,
  spaces,
  frictionMaterials,
  productionDuration,
  soundDuration,
  voiceFields,
  MAX_SOURCES,
  type SoundCommand,
  hasSound,
} from '../sound/schema'
import { audioPlan } from '../sound/workload'
import { timelineActivity, reviewBindings } from '../sound/metering'
import { tune } from '../sound/author'
import type { AgentPorts, Result } from './ports'
import { checkIds } from './inspection'

const ids = z.array(idSchema).min(1).max(MAX_SOURCES)
export const soundFields = {
  ids: ids.optional(),
  setId: idSchema.optional(),
  patch: z.looseObject({}).optional().describe('Changed fields only. See studio_describe sound.'),
  scale: z
    .enum(['major', 'minor', 'pentatonic'])
    .optional()
    .describe('Tune in supplied order, starting at root.'),
  root: voiceFields.shape.note,
  taper: z.boolean().optional().describe('With scale, shorten upper decays by up to 34%.'),
  reset: z.boolean().optional(),
  replace: z.boolean().optional(),
  copyFrom: idSchema.optional(),
}
const author = z.strictObject({
  ...soundFields,
  projectId: idSchema,
  revision: z.int(),
  selectionRevision: z.int().optional(),
  label: z.string().optional(),
})
export async function applySound(ports: AgentPorts, args: z.output<typeof author>, signal: AbortSignal) {
  const { store } = ports,
    doc = store.getSnapshot()
  if (args.ids && args.setId) invalid('Choose IDs or a selection set.')
  if (!args.ids && !args.setId && args.selectionRevision === undefined)
    invalid('Read scene_inspect detail selection and supply selectionRevision.')
  const targets =
    args.ids ?? (args.setId ? doc.selectionSets?.find((s) => s.id === args.setId)?.ids : doc.selection)
  if (!targets?.length || targets.length > MAX_SOURCES || new Set(targets).size !== targets.length)
    invalid('Choose 1–256 distinct components in order.')
  const bad = checkIds(doc, targets)
  if (bad) return bad
  const { scale, root, taper, copyFrom, reset, replace } = args
  if (reset && (args.patch || scale || copyFrom || replace))
    invalid('Use reset on its own to remove the source.')
  if (!scale && (taper || root)) invalid('Choose a scale when setting its root or taper.')
  if (!args.patch && !copyFrom && !scale && !reset) invalid('Supply patch, copyFrom, scale or reset.')
  let patch = sourcePatch.parse(args.patch ?? {})
  if (copyFrom) {
    const ref = doc.sound?.sources.find((s) => s.targetId === copyFrom)
    if (!ref) invalid('Choose a component with sound to copy.')
    const { targetId, ...copy } = ref
    patch = { ...copy, ...patch }
  }
  const edits: SoundCommand[] = scale
    ? tune(targets, scale, root, patch, taper)
    : [{ op: 'sound', ids: targets, patch: reset ? null : patch }]
  const result = await store.apply(
    edits.map((c) => (c.op === 'sound' ? { ...c, replace: !!(replace || copyFrom) } : c)),
    {
      label: args.label ?? (reset ? 'Remove sound' : scale ? 'Tune ' + scale + ' scale' : 'Edit sound'),
      actor: 'agent',
      expectedProjectId: args.projectId,
      expectedRevision: args.revision,
      expectedSelectionRevision: args.selectionRevision,
      signal,
    },
  )
  return { projectId: result.id, revision: result.revision, changed: targets, applied: targets.length }
}
export const soundQuery = z.strictObject({
  detail: z
    .enum([
      'summary',
      'presets',
      'sources',
      'compact',
      'activity',
      'bindings',
      'events',
      'streams',
      'levels',
      'profiles',
      'workload',
      'check',
      'cues',
    ])
    .default('summary'),
  ids: ids.optional(),
  selected: z.boolean().optional(),
  offset: z.int().min(0).max(8192).default(0),
  limit: z.int().min(1).max(40).default(12),
  includeAuthored: z.boolean().optional(),
  time: z.number().min(0).optional().describe('Levels time or start for events, streams and workload.'),
  duration: z.number().positive().optional(),
  assetId: idSchema.optional().describe('With check, an imported recording in place of the mix.'),
  picture: z.boolean().optional().describe('With check, add a PNG of pitch, triggers, faults and loudness.'),
})
const unavailable = { ok: false, code: 'unavailable', message: 'Sound is unavailable in this editor.' }
function timeline(doc: SceneDocument, selectionRevision: number) {
  return { projectId: doc.id, revision: doc.revision, selectionRevision }
}
export async function inspectSound(
  ports: AgentPorts,
  args: z.output<typeof soundQuery>,
  signal: AbortSignal,
): Promise<Result> {
  const doc = ports.preview?.() ?? ports.store.getSnapshot(),
    desk = ports.sound
  const { detail, selected, time, limit, offset } = args
  if (detail === 'presets') return { presets, frictionMaterials, contactKinds, spaces }
  if (detail === 'workload') {
    if (selected || args.ids) invalid('Workload covers the whole output mix. Omit ids and selected.')
    const plan = audioPlan(doc, { start: time, duration: args.duration })
    const sizes = (rate: number) => {
      const samples = Math.max(0, Math.round(plan.duration * rate))
      return { 16: 44 + 4 * samples, 24: 44 + 6 * samples }
    }
    return {
      ...timeline(doc, ports.store.selectionRevision),
      ...plan,
      wavBytes: { 44100: sizes(44100), 48000: sizes(48000) },
      tip: 'Stereo WAV byte counts by sample rate and bit depth. Continuous voice-seconds include the prefix. Triggered voices are evaluated during synthesis.',
    }
  }
  if (detail === 'check') {
    if (selected || args.ids)
      invalid('The check covers the whole mix or one recording. Omit ids and selected.')
    return desk ? checkSound(ports, args, signal) : unavailable
  }
  if (detail === 'cues') {
    if (selected || args.ids) invalid('Cues cover the whole mix. Omit ids and selected.')
    if (!desk) return unavailable
    const start = time ?? 0
    const cues = await desk.cues(doc, {
      rate: 48000,
      signal,
      start,
      duration: args.duration ?? doc.timeline.duration - start,
    })
    if (JSON.stringify(cues).length > 60000)
      return {
        ok: false,
        code: 'invalid',
        message:
          'This list is too long for one answer. Read a shorter section with time and duration, or save the whole list with project_export format cues.',
      }
    return { ok: true, ...timeline(doc, ports.store.selectionRevision), cues }
  }
  if (args.assetId || args.picture) invalid('Use assetId and picture with detail check.')
  if (args.duration !== undefined) invalid('Use duration with workload, check or cues.')
  if (!desk) return unavailable
  if (args.ids && selected) invalid('Use ids or selected.')
  const ids = selected ? doc.selection : args.ids
  const bad = checkIds(doc, ids)
  if (bad) return bad
  if (time !== undefined && time > doc.timeline.duration) invalid('Use a time within this timeline.')
  const scope = ids && new Set(ids)
  const choose = (id?: string) => !scope || (!!id && scope.has(id))
  const previewId = ports.simulation?.previewId
  const selectionRevision = ports.store.selectionRevision
  const summary = await desk.analyze(doc, signal)
  signal.throwIfAborted()
  const current = ports.preview?.() ?? ports.store.getSnapshot()
  if (
    current.id !== doc.id ||
    current.revision !== doc.revision ||
    ports.simulation?.previewId !== previewId ||
    (selected && selectionRevision !== ports.store.selectionRevision)
  )
    return {
      ok: false,
      code: 'stale',
      message: 'The sound changed during inspection. Read the current take again.',
    }
  const { streams, hits, voices, warnings, dropped } = summary
  const pcm = desk.busy ? undefined : desk.pcm
  const names = new Map(doc.nodes.map((n) => [n.id, n.name]))
  const t = time ?? ports.timeline?.().time ?? 0
  const info = {
    ...timeline(doc, selectionRevision),
    version: 1,
    previewId,
    recording: previewId ? 'preview' : doc.physics?.bake ? 'baked' : 'none',
    sources: voices.length,
    events: hits.length,
    streams: streams.length,
    dropped,
    warnings,
    duration: summary.duration,
    mix: doc.sound?.mix ?? {},
    playback: {
      enabled: desk.enabled,
      audible: desk.audible,
      playing: desk.playing,
      clock: desk.clock(),
      frameClock: desk.frameClock,
      meterMode: desk.meterMode,
      context: desk.contextState,
      meter: desk.readMeter(),
      busy: desk.busy,
      error: desk.error || undefined,
      time: ports.timeline?.().time,
      resources: desk.resources,
      ms: Math.round(desk.ms),
    },
    output: pcm
      ? {
          peak: pcm.peak,
          rms: pcm.rms,
          preLimiter: pcm.inputPeak,
          compressed: pcm.over,
          compressedFrames: pcm.compressedFrames,
          maxVoices: pcm.maxVoices,
          limited: pcm.limited,
        }
      : undefined,
    samplePreviews: desk.shareClips,
    selection: doc.selection.slice(0, 40),
  }
  if (detail === 'activity')
    return {
      ...timeline(doc, selectionRevision),
      duration: summary.duration,
      masterMuted: !!doc.sound?.mix?.mute,
      ...timelineActivity(summary.duration, hits, summary.activity, choose),
      energy: ids ? undefined : pcm?.energy,
      tip: ids
        ? 'Filtered score. Counts mark triggers and active continuous sources, excluding tails. Measure the complete mix with sound_render.'
        : pcm?.energy
          ? 'Score counts and measured monitor levels.'
          : 'Score counts exclude tails. Use sound_render to measure actual levels without playback.',
    }
  if (detail === 'compact' || detail === 'bindings') {
    const rows = voices.filter((v) => choose(v.settings.targetId))
    const counts = new Map<string, number>()
    for (const hit of hits)
      for (const strike of hit.strikes) counts.set(strike.sourceId, (counts.get(strike.sourceId) ?? 0) + 1)
    const details = detail === 'bindings'
    const list = rows.slice(offset, offset + limit)
    const review = list.flatMap((v) => reviewBindings(doc, v.settings))
    return {
      ...timeline(doc, selectionRevision),
      total: rows.length,
      nextOffset: offset + limit < rows.length ? offset + limit : null,
      items: list.map(({ settings: s, body }) =>
        details
          ? { id: s.targetId, bindings: s.bindings ?? [] }
          : {
              id: s.targetId,
              preset: body.preset,
              profile: s.profile,
              note: s.note,
              clip: s.clip?.assetId,
              gain: s.gain,
              mute: s.mute,
              solo: s.solo,
              hits: counts.get(s.targetId) ?? 0,
              bindings: s.bindings?.map((b) =>
                [b.kind, b.driveId, b.axis, b.otherId]
                  .map((v) => v ?? null)
                  .slice(0, b.otherId ? 4 : b.axis ? 3 : b.driveId ? 2 : 1),
              ),
            },
      ),
      review: review.length ? review.slice(0, 16) : undefined,
      reviewCount: review.length,
      tip: details
        ? 'Advisories are heuristic. Cross-part drives can be intentional.'
        : 'Bindings [kind,driveId,axis,otherId]. Missing drive means self. Use bindings or sources with ids for detail.',
    }
  }
  if (detail === 'summary') return info
  const page = (rows: unknown[]) => ({
    ...info,
    total: rows.length,
    items: rows.slice(offset, offset + limit),
    nextOffset: offset + limit < rows.length ? offset + limit : null,
  })
  if (detail === 'profiles') return page(doc.sound?.profiles ?? [])
  if (detail === 'levels')
    return {
      ...page(
        (pcm?.channels ?? [])
          .filter((v) => choose(v.id))
          .map((c) => ({
            targetId: c.id,
            name: names.get(c.id),
            peak: c.peak,
            level: c.levels[Math.floor(t * 25)] ?? 0,
          }))
          .sort((a, b) => b.level - a.level || b.peak - a.peak),
      ),
      time: t,
      available: !!pcm,
      tip: pcm
        ? 'Linear channel peaks at the chosen time before master limiting.'
        : 'Click Enable sound to monitor playback. Use sound_render for offline levels.',
    }
  if (detail === 'sources')
    return page(
      voices
        .filter((v) => choose(v.settings.targetId))
        .map((v) => ({
          targetId: v.settings.targetId,
          name: names.get(v.settings.targetId),
          ...v,
          ...(args.includeAuthored
            ? { authored: doc.sound?.sources.find((s) => s.targetId === v.settings.targetId) }
            : {}),
        })),
    )
  if (detail === 'events')
    return page(
      hits.filter(
        (e) =>
          e.time >= (time ?? 0) &&
          (e.strikes.some((v) => choose(v.sourceId)) ||
            choose(e.contact?.a) ||
            choose(e.contact?.b) ||
            choose(e.partner)),
      ),
    )
  return page(streams.filter((e) => e.end >= (time ?? 0) && (choose(e.sourceId) || choose(e.otherId))))
}

/** Faults and measurements for an agent that cannot listen. */
async function checkSound(
  ports: AgentPorts,
  args: z.output<typeof soundQuery>,
  signal: AbortSignal,
): Promise<Result> {
  const desk = ports.sound!,
    { store } = ports,
    { assetId, picture } = args
  const doc = ports.preview?.() ?? store.getSnapshot()
  const asset = assetId ? doc.assets?.find((a) => a.id === assetId) : undefined
  if (assetId && !(asset && isAudio(asset))) invalid('Choose an imported audio recording.')
  if (assetId && (args.time !== undefined || args.duration !== undefined))
    invalid('A recording is checked in full. Omit time and duration.')
  const start = args.time ?? 0,
    duration = args.duration ?? Math.min(soundDuration, doc.timeline.duration - start)
  if (
    !asset &&
    (duration < 0.1 || duration > soundDuration || start + duration > doc.timeline.duration + 1e-5)
  )
    invalid('Choose a section from 0.1 to ' + soundDuration + ' s inside the timeline.')
  if (!asset && !hasSound(doc)) invalid('Add sound to a component, or check a recording with assetId.')
  const review = await desk.check(doc, {
    rate: 48000,
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    start,
    duration,
    picture,
    asset: asset && isAudio(asset) ? asset : undefined,
  })
  const latest = store.getSnapshot()
  if (latest.id !== doc.id || latest.revision !== doc.revision)
    return { ok: false, code: 'stale', message: 'The sound changed during the check. Check it again.' }
  const { picture: png, sources, faults, trace: _, ...levels } = review
  const info = {
    ok: true,
    ...timeline(doc, store.selectionRevision),
    ...(assetId ? { assetId } : { start }),
    ...levels,
    faultCount: faults.length,
    faults: faults.slice(0, 40),
    sources: assetId ? undefined : sources.slice(0, 40),
    sourceCount: assetId ? undefined : sources.length,
    ...(picture && !png
      ? { tip: 'This browser cannot draw the picture. The measurements are complete.' }
      : {}),
    units:
      'Times in seconds. Loudness in LUFS, curve one value for each second. truePeak in dBTP. For each source: pitched 0 noisy to 1 pure tone, brightness in Hz, ring in ms to -20 dB, variation in dB between neighbouring hits.',
  }
  if (!png) return info
  return {
    content: [
      { type: 'text', text: JSON.stringify(info) },
      { type: 'image', mimeType: 'image/png', data: base64(new Uint8Array(png)) },
    ],
  }
}
function base64(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(binary)
}

export const renderFields = {
  start: z.number().min(0).max(productionDuration).default(0),
  duration: z.number().min(0.001).max(productionDuration).optional(),
  play: z.boolean().default(false).describe('Only if the user has enabled sound. Never unlocks a speaker.'),
  inline: z.boolean().default(false).describe('Up to 3 s WAV. Only for audio-aware clients.'),
}
const request = z.strictObject(renderFields)
export async function renderSound(
  ports: AgentPorts,
  args: z.output<typeof request>,
  signal: AbortSignal,
): Promise<Result> {
  const { sound: desk, store } = ports
  if (!desk) return unavailable
  const { inline, play, start } = args
  const doc = ports.preview?.() ?? store.getSnapshot(),
    previewId = ports.simulation?.previewId
  const selectionRevision = store.selectionRevision
  const viewRevision = store.viewRevision
  const duration =
    args.duration ?? Math.min(doc.timeline.duration - start, inline ? 3 : play ? 10 : productionDuration)
  if (duration < 0.001 || start + duration > Math.min(productionDuration, doc.timeline.duration) + 0.00001)
    invalid('Choose a section inside the first ' + productionDuration + ' s.')
  if ((inline && duration > 3) || (play && duration > 10))
    invalid('Limit inline previews to 3 s and playback previews to 10 s.')
  const locked = () =>
    inline && !desk.shareClips && (doc.sound?.tracks?.length || doc.sound?.sources.some((s) => s.clip))
  if (locked())
    return {
      ok: false,
      code: 'permission',
      message:
        'A recording is attached. Request Allow sample previews in Sound or use project_export format wav for a user-reviewed file.',
    }
  if (play && !desk.audible)
    return {
      ok: false,
      code: 'permission',
      message:
        'Ask the user to click Enable sound and unmute the mix first. Offline analysis works without playback.',
    }
  const budget = AbortSignal.timeout(90000)
  const options = { rate: 48000 as const, signal: AbortSignal.any([signal, budget]), start, duration }
  const run = async () => {
    try {
      return duration > soundDuration ? await desk.measure(doc, options) : await desk.render(doc, options)
    } catch (error) {
      if (!signal.aborted && budget.aborted)
        throw new DOMException(
          'Sound measurement exceeded 90 s. Choose a shorter section or use project_export format wav for a background job.',
          'TimeoutError',
        )
      throw error
    }
  }
  const pcm = await run()
  const info = {
    ok: true,
    ...timeline(doc, selectionRevision),
    viewRevision,
    previewId,
    start,
    duration,
    rate: pcm.rate,
    samples: 'samples' in pcm ? pcm.samples : pcm.left.length,
    energy: pcm.energy,
    peak: pcm.peak,
    rms: pcm.rms,
    preLimiter: pcm.inputPeak,
    compressed: pcm.over,
    compressedFrames: pcm.compressedFrames,
    maxVoices: pcm.maxVoices,
    voiceSeconds: pcm.seconds,
    limited: pcm.limited,
    activeChannels: pcm.channels.filter((channel) => channel.peak > 0).length,
    loudest: pcm.channels
      .slice()
      .sort((a, b) => b.peak - a.peak)
      .slice(0, 10)
      .map(({ id, peak }) => ({ id, peak })),
    played: play,
    inline,
  }
  let data = ''
  if (inline && 'left' in pcm) {
    const { encodeWav } = await import('../render/audio')
    data = base64(new Uint8Array(await encodeWav(pcm.left, pcm.right, pcm.rate).arrayBuffer()))
  }
  signal.throwIfAborted()
  const latest = store.getSnapshot()
  if (
    latest.id !== doc.id ||
    latest.revision !== doc.revision ||
    ports.simulation?.previewId !== previewId ||
    locked()
  )
    return { ok: false, code: 'stale', message: 'The sound changed during rendering. Inspect it again.' }
  if (play && 'left' in pcm) desk.preview(pcm)
  return inline
    ? {
        content: [
          { type: 'text', text: JSON.stringify(info) },
          { type: 'audio', mimeType: 'audio/wav', data },
        ],
      }
    : info
}
