import { z } from 'zod'

// Independent of the renderer and of browser audio support. Scene documents
// only carry declarative, validated controls, never executable DSP or samples.
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/)
const unit = z.number().min(0).max(1)
const amount = z.number().min(0).max(4)
const gain = z.number().min(-80).max(12)
export const presets = [
  'steel',
  'brass',
  'aluminum',
  'copper',
  'castIron',
  'glass',
  'ceramic',
  'hardwood',
  'softwood',
  'rubber',
  'plastic',
  'stone',
  'felt',
] as const
const note = z.union([
  z.number().min(24).max(9500),
  z.string().regex(/^[A-Ga-g][#b]?[1-8]$/, 'Use Hz or a pitch such as C4, F#5 or Bb3'),
])
const acoustic = {
  preset: z.enum(presets),
  note,
  pitch: z.number().min(-36).max(36),
  decay: z.number().min(0.014).max(7),
  damping: unit,
  hardness: unit,
  brightness: unit,
  roughness: unit,
  harmonicity: unit,
  strike: unit,
  velocity: unit,
}
export const voiceFields = z.strictObject(acoustic).partial()
export const frictionMaterials = [
  'fabric',
  'nylon',
  'leather',
  'rubber',
  'slidingMetal',
  'cable',
  'scrape',
  'belt',
] as const
export type FrictionMaterial = (typeof frictionMaterials)[number]
/** What touches what. A contact voice replaces the plain struck part. */
export const contactKinds = ['ratchet', 'gear', 'escapement', 'latch', 'tap', 'spring', 'wing'] as const
export type ContactKind = (typeof contactKinds)[number]
/** Triggers that a contact voice can sound. */
export const contactTriggers = ['gear', 'tick', 'turn', 'cross', 'distance', 'pulse'] as const
export const bindingKinds = [
  'gear',
  'motor',
  'tick',
  'turn',
  'cross',
  'distance',
  'pulse',
  'collision',
  'travel',
  'bed',
  'friction',
] as const
export const bindingSchema = z.strictObject({
  kind: z.enum(bindingKinds),
  gain: gain.optional(),
  note: note.optional(),
  decay: acoustic.decay.optional(),
  axis: z.enum(['x', 'y', 'z']).optional(),
  property: z.enum(['position', 'rotation']).optional(),
  teeth: z.int().min(1).max(2000).optional(),
  interval: z.number().min(0.001).max(100000).optional(),
  phase: z.number().min(-1e7).max(1e7).optional(),
  direction: z.enum(['both', 'up', 'down']).optional(),
  otherId: id.optional(),
  driveId: id.optional(),
  reference: z.number().min(0.001).max(1e7).optional(),
  material: z.enum(frictionMaterials).optional(),
  pressure: amount.optional(),
  voice: z.enum(contactKinds).optional(),
  /** 0 slack to 1 tight, or the driver values that are slack and tight. */
  tension: z
    .union([unit, z.tuple([z.number().min(-1e7).max(1e7), z.number().min(-1e7).max(1e7)])])
    .optional(),
})
const clip = z.strictObject({
  assetId: id,
  start: z.number().min(0).max(120).optional(),
  end: z.number().positive().max(120).optional(),
  rate: z.number().min(0.125).max(8).optional(),
  loop: z.boolean().optional(),
  layer: z.boolean().optional(),
})
const fields = {
  ...acoustic,
  profile: id,
  foley: z.boolean(),
  ground: z.enum(['steel', 'gravel', 'grass']),
  gain,
  send: gain,
  mute: z.boolean(),
  solo: z.boolean(),
  impact: amount,
  roll: amount,
  slip: amount,
  threshold: z.number().min(0).max(1e5),
  clip,
  bindings: z.array(bindingSchema).max(8),
}
type Patch<T extends Record<string, z.ZodType>> = { [P in keyof T]: z.ZodOptional<z.ZodNullable<T[P]>> }
function sparse<T extends Record<string, z.ZodType>>(shape: T) {
  return z.strictObject(
    Object.fromEntries(Object.entries(shape).map(([k, f]) => [k, f.nullish()])) as Patch<T>,
  )
}
export const sourcePatch = sparse(fields)
const source = z.strictObject(fields).partial().extend({ targetId: id })
const profile = voiceFields.extend({ id })
/** Places with a natural tail. Without one, the mix keeps its short echoes. */
export const spaces = ['cabinet', 'room', 'workshop', 'hall'] as const
export type Space = (typeof spaces)[number]
const mixFields = {
  gain,
  room: unit,
  spatial: unit,
  seed: z.int().min(0).max(0x7fffffff),
  mute: z.boolean(),
  space: z.enum(spaces),
  /** How much the microphone moves with the camera, from 0 to 1. */
  perspective: unit,
  /** Apparent camera distance in mm that keeps the level of a source. */
  reference: z.number().min(1).max(1e7),
}
export const mixSchema = z.strictObject(mixFields).partial()
/** A finished stereo recording on the timeline, such as music or ambience. */
const trackFields = z.strictObject({
  assetId: id,
  /** Timeline seconds at which it starts. */
  at: z.number().min(0).max(600).optional(),
  /** Trim inside the recording, in seconds. */
  start: z.number().min(0).max(120).optional(),
  end: z.number().positive().max(120).optional(),
  gain: gain.optional(),
  fadeIn: z.number().min(0).max(60).optional(),
  fadeOut: z.number().min(0).max(60).optional(),
  /** Decibels that a loud machine pushes this recording down. */
  duck: z.number().min(0).max(24).optional(),
  mute: z.boolean().optional(),
})
const track = trackFields.extend({ id })
export type SoundTrack = z.infer<typeof track>
export const MAX_SOURCES = 256,
  MAX_PROFILES = 64,
  MAX_TRACKS = 8
export const soundSchema = z.strictObject({
  version: z.literal(1),
  sources: z.array(source).max(MAX_SOURCES),
  profiles: z.array(profile).max(MAX_PROFILES).optional(),
  mix: mixSchema.optional(),
  tracks: z.array(track).max(MAX_TRACKS).optional(),
})
export const soundCommands = [
  z.strictObject({
    op: z.literal('sound'),
    ids: z.array(id).min(1).max(MAX_SOURCES),
    patch: sourcePatch.nullable(),
    replace: z.boolean().optional(),
  }),
  z.strictObject({ op: z.literal('mix'), patch: sparse(mixFields) }),
  z.strictObject({
    op: z.literal('soundtrack'),
    id,
    patch: sparse(trackFields.shape).nullable(),
  }),
  z.strictObject({ op: z.literal('acousticProfile'), id, patch: voiceFields.nullable() }),
] as const
export type AcousticSource = z.infer<typeof source>
export type Voice = z.infer<typeof voiceFields>
export type SoundPatch = z.infer<typeof sourcePatch>
export type Binding = z.infer<typeof bindingSchema>
export type Sound = z.infer<typeof soundSchema>
/** Whether a project makes any sound: a part, or a recording by itself. */
export const hasSound = (doc: { sound?: Sound }) => !!(doc.sound?.sources.length || doc.sound?.tracks?.length)
/** Why playback and exports have no sound, or undefined if a part can be heard.
 * It reads the settings only. A source with no events is not found here. */
export function silence({ sound }: { sound?: Sound }) {
  if (!hasSound({ sound })) return 'This project has no sound.'
  if (sound!.mix?.mute) return 'The mix is muted.'
  if ([...sound!.sources, ...(sound!.tracks ?? [])].every((v) => v.mute)) return 'All sounds are muted.'
}
export type Preset = (typeof presets)[number]
export type Mix = z.infer<typeof mixSchema>
export type SoundCommand = z.infer<(typeof soundCommands)[number]>
export const soundDuration = 120
// Live Web Audio buffers use soundDuration. Offline production pulls PCM
// blocks and retains only motion controls, delay lines and active voices.
export const productionDuration = 600
export const MAX_VOICES = 40
export const MAX_MOTION_POINTS = 3_000_000
export const MAX_STRIKES = 8192
export const MAX_SUSTAINS = 8192
export const MAX_CURVE_POINTS = 160000
export const MAX_DRIVER_STEPS = 12_000_000
/** Apparent distance in mm at which perspective changes nothing. */
export const DEFAULT_REFERENCE = 600
export const baseRate = 48000
