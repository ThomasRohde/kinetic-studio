import { z } from 'zod'
import { idSchema, type SceneDocument } from '../core/schema'
import { invalid } from '../core/errors'
import { sourcePatch, presets, voiceFields, MAX_SOURCES, type SoundCommand } from '../sound/schema'
import { tune } from '../sound/author'
import type { AgentPorts, Result } from './ports'
import { checkIds } from './inspection'

const ids = z.array(idSchema).min(1).max(MAX_SOURCES)
export const soundFields = {
  ids: ids.optional(),
  setId: idSchema.optional(),
  patch: z
    .looseObject({})
    .optional()
    .describe(
      'Only changed sound fields. See studio_describe sound for controls, recordings and motion bindings.',
    ),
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
    .enum(['summary', 'presets', 'sources', 'events', 'streams', 'levels', 'profiles'])
    .default('summary'),
  ids: ids.optional(),
  selected: z.boolean().optional(),
  offset: z.int().min(0).max(8192).default(0),
  limit: z.int().min(1).max(40).default(12),
  time: z
    .number()
    .min(0)
    .optional()
    .describe('For levels, sample the live take here. For events and streams, start here.'),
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
  if (detail === 'presets') return { presets }
  if (!desk) return unavailable
  if (args.ids && selected) invalid('Use ids or selected.')
  const ids = selected ? doc.selection : args.ids
  const bad = checkIds(doc, ids)
  if (bad) return bad
  if (time !== undefined && time > doc.timeline.duration) invalid('Use a time within this timeline.')
  const choose = (id?: string) => !ids || (!!id && ids.includes(id))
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
          maxVoices: pcm.maxVoices,
          limited: pcm.limited,
        }
      : undefined,
    samplePreviews: desk.shareClips,
    selection: doc.selection.slice(0, 40),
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
          authored: doc.sound?.sources.find((s) => s.targetId === v.settings.targetId),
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

export const renderFields = {
  start: z.number().min(0).max(120).default(0),
  duration: z.number().min(0.001).max(120).optional(),
  play: z.boolean().default(false).describe('Only if the user has enabled sound. Never unlocks a speaker.'),
  inline: z
    .boolean()
    .default(false)
    .describe(
      'Up to 3 s of WAV as an audio content block. Only for clients that can process binary results outside chat.',
    ),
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
  const duration = args.duration ?? Math.min(doc.timeline.duration - start, inline ? 3 : play ? 10 : 120)
  if (duration < 0.001 || start + duration > Math.min(120, doc.timeline.duration) + 0.00001)
    invalid('Choose a section inside the first 120 s.')
  if ((inline && duration > 3) || (play && duration > 10))
    invalid('Limit inline previews to 3 s and playback previews to 10 s.')
  const locked = () => inline && !desk.shareClips && doc.sound?.sources.some((s) => s.clip)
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
  const pcm = await desk.render(doc, { rate: 48000, signal, start, duration })
  const info = {
    ok: true,
    ...timeline(doc, selectionRevision),
    previewId,
    start,
    duration,
    rate: pcm.rate,
    samples: pcm.left.length,
    peak: pcm.peak,
    rms: pcm.rms,
    preLimiter: pcm.inputPeak,
    compressed: pcm.over,
    maxVoices: pcm.maxVoices,
    loudest: pcm.channels
      .slice()
      .sort((a, b) => b.peak - a.peak)
      .slice(0, 10)
      .map(({ id, peak }) => ({ id, peak })),
    played: play,
    inline,
  }
  let data = ''
  if (inline) {
    const { encodeWav } = await import('../render/audio')
    const bytes = new Uint8Array(await encodeWav(pcm.left, pcm.right, pcm.rate).arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 16384)
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
    data = btoa(binary)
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
  if (play) desk.preview(pcm)
  return inline
    ? {
        content: [
          { type: 'text', text: JSON.stringify(info) },
          { type: 'audio', mimeType: 'audio/wav', data },
        ],
      }
    : info
}
