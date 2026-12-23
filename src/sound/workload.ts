import type { SceneDocument } from '../core/schema'
import {
  baseRate,
  MAX_MOTION_POINTS,
  MAX_VOICES,
  MAX_DRIVER_STEPS,
  MAX_CURVE_POINTS,
  MAX_STRIKES,
  MAX_SUSTAINS,
  productionDuration,
} from './schema'

export type AudioRange = { start?: number; duration?: number; rate?: number; bits?: 16 | 24 }
export const isContinuous = (kind: string) => ['bed', 'motor', 'travel', 'friction'].includes(kind)

/** Cheap synchronous planning, including the prefix needed to recover phases.
 * A driver might be motionless. Contact and trigger polyphony is only known
 * when the score is evaluated, so these estimates never prune the score. */
export function audioPlan(doc: SceneDocument, options: AudioRange = {}) {
  const { start = 0, duration = doc.timeline.duration - start, rate = baseRate, bits = 16 } = options
  const warnings: string[] = []
  const blockers: string[] = []
  const until = start + duration
  if (!Number.isFinite(until) || start < 0 || duration < 0.001 || until > doc.timeline.duration + 1e-5)
    blockers.push('Choose a sound range inside the timeline.')
  if (until > productionDuration + 1e-5)
    blockers.push(
      'Offline sound supports the first ' + productionDuration + ' seconds. Choose an earlier out point.',
    )
  if (![44100, 48000].includes(rate) || ![16, 24].includes(bits))
    blockers.push('Choose stereo at 44.1 or 48 kHz and 16 or 24 bits.')
  const list = doc.sound?.sources ?? []
  const solo = list.some((s) => s.solo)
  const active = list.filter((s) => !s.mute && (!solo || s.solo))
  if ((!active.length && !doc.sound?.tracks?.some((t) => !t.mute)) || doc.sound?.mix?.mute)
    warnings.push('No unmuted sources reach the master. The output will be silent.')
  if (doc.physics?.enabled && doc.physics.bake?.acoustic?.overflow)
    blockers.push('The physics bake exceeded its contact budget. Bake a shorter take before rendering sound.')
  let voices = 0,
    curves = 0,
    triggers = 0,
    travel = 0
  const living = new Map(doc.nodes.filter((n) => n.living).map((n) => [n.id, n.living]))
  for (const s of active) {
    const kind = living.get(s.targetId)?.kind
    if (kind && kind !== 'model' && s.foley !== false) {
      triggers++
      const layers =
        kind === 'terrain' || kind === 'mechanism' ? 3 : kind === 'tree' ? 2 : kind === 'person' ? 1 : 0
      curves += layers
      voices += layers * (s.clip?.layer ? 2 : 1)
    }
    for (const b of s.bindings ?? []) {
      if (!isContinuous(b.kind)) {
        triggers++
        continue
      }
      curves++
      if (b.kind === 'friction' && b.pressure === 0) continue
      if (b.kind === 'travel') travel++
      voices += s.clip?.layer ? 2 : 1
    }
  }
  if (voices > MAX_VOICES)
    warnings.push(
      'More than ' + MAX_VOICES + ' possible continuous voices. The render will stop if too many overlap.',
    )
  if (triggers || doc.physics?.enabled)
    warnings.push(
      'Voice estimates exclude triggers and contacts. Overlapping tails count toward the ' +
        MAX_VOICES +
        ' simultaneous voices.',
    )
  const prefix = Math.max(0, until)
  const samples = Math.ceil(prefix * 120) + 1
  const points = curves * samples
  if (points > MAX_MOTION_POINTS)
    blockers.push('The sound would exceed three million motion samples. Choose an earlier out point.')
  const assetIds = new Set(list.map((s) => s.clip?.assetId))
  const music = new Set((doc.sound?.tracks ?? []).filter((t) => !t.mute).map((t) => t.assetId))
  let clipBytes = 0
  for (const asset of doc.assets ?? []) {
    if (!('duration' in asset)) continue
    const samples = Math.ceil(asset.duration * baseRate)
    if (assetIds.has(asset.id)) clipBytes += samples * 4
    if (music.has(asset.id)) clipBytes += samples * 8
  }
  const frames = Math.round(duration * rate)
  const estimatedBytes = 44 + (frames * bits) / 4
  // Stereo block transfer, delay lines, listener path, decoded samples
  // and packed XYZS curves. Geometry, browser Blob storage and the scene
  // document are outside the audio working set.
  const workingBytes = Math.ceil(
    4 * 1024 ** 2 +
      clipBytes +
      points * 40 +
      samples * 96 +
      Math.min(MAX_VOICES, travel) * 196608 +
      (triggers || doc.physics?.enabled ? MAX_VOICES * 7.1 * 4 * baseRate : 0),
  )
  return {
    start,
    duration,
    rate,
    bits,
    sources: active.length,
    voices,
    voiceSeconds: voices * prefix,
    motionSamples: points,
    triggerBindings: triggers,
    renderFrames: Math.round(prefix * baseRate),
    limits: {
      outPoint: productionDuration,
      simultaneousVoices: MAX_VOICES,
      motionSamples: MAX_MOTION_POINTS,
      driverSteps: MAX_DRIVER_STEPS,
      contactSamples: MAX_CURVE_POINTS,
      hits: MAX_STRIKES,
      streams: MAX_SUSTAINS,
    },
    frames,
    estimatedBytes,
    workingBytes,
    warnings,
    blockers,
  }
}
