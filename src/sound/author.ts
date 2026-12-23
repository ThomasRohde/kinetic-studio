import { invalid } from '../core/errors'
import type { SceneDocument, SceneNode } from '../core/schema'
import {
  contactTriggers,
  MAX_PROFILES,
  MAX_SOURCES,
  type AcousticSource,
  type SoundCommand,
  type Sound,
  type Voice,
  type Mix,
  type SoundPatch,
  type SoundTrack,
  MAX_TRACKS,
} from './schema'

export function resolveVoice(sound: Sound | undefined, source: AcousticSource): AcousticSource {
  const profile = source.profile && sound?.profiles?.find((p) => p.id === source.profile)
  if (!profile) return source
  const { id, ...defaults } = profile
  return { ...defaults, ...source }
}
export function editSound(doc: SceneDocument, cmd: SoundCommand) {
  const prev: Sound = doc.sound ?? { version: 1, sources: [] }
  if (cmd.op === 'mix') {
    const mix = { ...prev.mix, ...cmd.patch }
    for (const [k, v] of Object.entries(mix)) if (v === null) Reflect.deleteProperty(mix, k)
    doc.sound = { ...prev, mix: mix as Mix }
  } else if (cmd.op === 'soundtrack') {
    const tracks = [...(prev.tracks ?? [])]
    const at = tracks.findIndex((t) => t.id === cmd.id)
    if (cmd.patch === null) {
      if (at < 0) invalid('Choose a recording on the timeline.')
      tracks.splice(at, 1)
    } else {
      const next = { ...tracks[at], id: cmd.id } as SoundTrack
      for (const [k, v] of Object.entries(cmd.patch)) {
        if (v === null) Reflect.deleteProperty(next, k)
        else if (v !== undefined) Reflect.set(next, k, v)
      }
      if (!next.assetId) invalid('Give a new soundtrack the assetId of an imported recording.')
      tracks.splice(at < 0 ? tracks.length : at, 1, next)
    }
    doc.sound = { ...prev, tracks }
  } else if (cmd.op === 'acousticProfile') {
    const profiles = (prev.profiles ?? []).filter((p) => p.id !== cmd.id)
    if (cmd.patch) profiles.push({ id: cmd.id, ...cmd.patch })
    else if (profiles.length === (prev.profiles ?? []).length) invalid('Choose a saved acoustic profile.')
    doc.sound = { ...prev, profiles }
  } else {
    const sources = new Map(prev.sources.map((s) => [s.targetId, s]))
    if (new Set(cmd.ids).size !== cmd.ids.length) invalid('Choose each sound source once.')
    for (const targetId of cmd.ids) {
      if (cmd.patch === null) {
        sources.delete(targetId)
        continue
      }
      const next = { ...(cmd.replace ? {} : sources.get(targetId)), targetId } as AcousticSource
      for (const [k, v] of Object.entries(cmd.patch)) {
        if (v === null) Reflect.deleteProperty(next, k)
        else if (v !== undefined) Reflect.set(next, k, v)
      }
      sources.set(targetId, next)
    }
    doc.sound = { ...prev, sources: [...sources.values()] }
  }
}
export function removeSounds(doc: SceneDocument, removed: Set<string>) {
  if (!doc.sound) return
  doc.sound = {
    ...doc.sound,
    sources: doc.sound.sources
      .filter((s) => !removed.has(s.targetId))
      .map((s) => {
        const bindings = s.bindings?.filter(
          (b) => !(b.driveId && removed.has(b.driveId)) && !(b.otherId && removed.has(b.otherId)),
        )
        return bindings?.length === s.bindings?.length ? s : { ...s, bindings }
      }),
  }
}
export function checkSound(doc: SceneDocument, nodes: Map<string, SceneNode>) {
  const sound = doc.sound
  if (!sound) return
  const profiles = new Set(sound.profiles?.map((p) => p.id))
  const targets = new Set<string>()
  if (profiles.size !== (sound.profiles?.length ?? 0) || profiles.size > MAX_PROFILES)
    invalid('Use up to 64 distinct acoustic profiles.')
  if (sound.sources.length > MAX_SOURCES) invalid('Use up to 256 sound sources.')
  const tracks = sound.tracks ?? []
  if (tracks.length > MAX_TRACKS || new Set(tracks.map((t) => t.id)).size !== tracks.length)
    invalid('Use up to 8 recordings on the timeline, each with its own ID.')
  for (const { id, assetId, start = 0, end } of tracks) {
    const sample = doc.assets?.find((a) => a.id === assetId)
    if (!sample || !('duration' in sample))
      invalid('Missing recording “' + assetId + '” for soundtrack “' + id + '”. Remove the track first.')
    if (start >= (end ?? sample.duration) || (end ?? 0) > sample.duration + 0.00001)
      invalid('The start of soundtrack “' + id + '” must precede its end within the recording.')
  }
  for (const source of sound.sources) {
    const { targetId, profile, clip } = source
    if (!nodes.has(targetId) || targets.has(targetId))
      invalid('Sound needs a unique, existing component. Check “' + targetId + '”.')
    targets.add(targetId)
    if (profile && !profiles.has(profile))
      invalid('Missing shared acoustic profile “' + profile + '”. Unlink its users before removing it.')
    if (clip) {
      const sample = doc.assets?.find((a) => a.id === clip.assetId)
      if (!sample || !('duration' in sample))
        invalid('Missing audio sample “' + clip.assetId + '”. Detach the recording before removing it.')
      if ((clip.start ?? 0) >= (clip.end ?? sample.duration) || (clip.end ?? 0) > sample.duration + 0.00001)
        invalid('The sample start must precede its end within the original recording.')
    }
    for (const binding of source.bindings ?? []) {
      if (binding.kind === 'distance' && !binding.otherId) invalid('A distance trigger needs another object.')
      const friction = binding.kind === 'friction'
      if (friction && !binding.material) invalid('Choose the friction material.')
      if (!friction && (binding.material || binding.pressure !== undefined))
        invalid('Use material and pressure with a friction binding.')
      if (binding.voice && !contactTriggers.some((k) => k === binding.kind))
        invalid('Use a contact voice with a ' + contactTriggers.join(', ') + ' binding.')
      if (binding.tension !== undefined && !binding.voice) invalid('Use tension with a contact voice.')
      if (Array.isArray(binding.tension) && binding.tension[0] === binding.tension[1])
        invalid('Tension needs two different driver values, first slack and then tight.')
      const drive = friction ? (binding.driveId ?? targetId) : targetId
      if (binding.otherId && (!nodes.has(binding.otherId) || binding.otherId === drive))
        invalid('Choose a different existing body for the sound partner.')
      if (binding.driveId && !nodes.has(binding.driveId))
        invalid('Missing sound driver “' + binding.driveId + '”.')
      if (binding.kind === 'pulse' && (binding.interval ?? 1) < 0.01)
        invalid('Allow at least 10 ms between pulses.')
    }
  }
}
export function profileOf(source: AcousticSource): Voice {
  const {
    preset,
    note,
    pitch,
    decay,
    damping,
    hardness,
    brightness,
    roughness,
    harmonicity,
    strike,
    velocity,
  } = source
  return Object.fromEntries(
    Object.entries({
      preset,
      note,
      pitch,
      decay,
      damping,
      hardness,
      brightness,
      roughness,
      harmonicity,
      strike,
      velocity,
    }).filter(([, v]) => v !== undefined),
  ) as Voice
}
export function sourceFor(doc: SceneDocument, targetId: string) {
  const src = doc.sound?.sources.find((s) => s.targetId === targetId)
  return src && resolveVoice(doc.sound, src)
}
export function frequency(note: number | string) {
  if (typeof note === 'number') return note
  const semitone =
    'C D EF G A B'.indexOf(note[0].toUpperCase()) + (note[1] === '#' ? 1 : note[1] === 'b' ? -1 : 0)
  return 440 * 2 ** ((12 * (Number(note.at(-1)) + 1) + semitone - 69) / 12)
}
export const scales = {
  major: [0, 2, 4, 5, 7, 9, 11],
  pentatonic: [0, 2, 4, 7, 9],
  minor: [0, 2, 3, 5, 7, 8, 10],
}
export function tune(
  ids: string[],
  scale: keyof typeof scales,
  root: string | number = 'C4',
  patch: SoundPatch = {},
  taper = false,
): SoundCommand[] {
  const steps = scales[scale]
  return ids.map((id, i) => ({
    op: 'sound',
    ids: [id],
    patch: {
      ...patch,
      note: +(frequency(root) * 2 ** (Math.floor(i / steps.length) + steps[i % steps.length] / 12)).toFixed(
        4,
      ),
      ...(taper
        ? {
            decay: +Math.min(
              7,
              (patch.decay ?? 1.65) * (1 - (i * 0.34) / Math.max(1, ids.length - 1)),
            ).toFixed(3),
          }
        : {}),
    },
  }))
}
