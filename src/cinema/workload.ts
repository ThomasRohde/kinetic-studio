import type { SceneDocument } from '../core/schema'
import { audioPlan } from '../sound/workload'

export type MovieRange = {
  height?: number
  fps?: number
  start?: number
  duration?: number
  compact?: boolean
  includeSound?: boolean
}
export const memoryLimit = 160 * 1024 ** 2
export const fileLimit = 4 * 1024 ** 3
const indexLimit = 96 * 1024 ** 2
export const storageAdvice = 'Use a browser with private file storage, select Compact, or shorten the range.'

export function privateFiles() {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function'
  } catch {
    // Sandboxed documents can deny access even to the storage getter.
    return false
  }
}

/** Deterministic output dimensions and media clocks. Actual codec support,
 * GPU allocation and free storage are probed on the rendering host. */
export function moviePlan(doc: SceneDocument, width: number, options: MovieRange = {}) {
  const {
    height = Math.max(2, 2 * Math.round((width * 9) / 32)),
    fps = doc.timeline.fps,
    start = 0,
    duration = doc.timeline.duration - start,
    compact = false,
    includeSound = false,
  } = options
  const warnings: string[] = []
  const blockers: string[] = []
  if (
    ![width, height].every((x) => Number.isSafeInteger(x) && x >= 2 && x <= 4096 && x % 2 === 0) ||
    width * height > 4096 * 2160
  )
    blockers.push('Use even sides from 2 to 4,096 pixels within 4,096 × 2,160 total pixels.')
  if (
    !Number.isFinite(start + duration) ||
    start < 0 ||
    duration < 0.001 ||
    start + duration > doc.timeline.duration + 1e-5
  )
    blockers.push('Choose a movie range inside the timeline.')
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) blockers.push('Choose a frame rate from 1 to 240 fps.')
  // Exclude the end point and avoid phantom frames such as 1.1 * 100.
  const frames = Math.ceil(duration * fps - 1e-8)
  const bitrate = Math.round(
    compact
      ? Math.min(20e6, Math.max(1e6, width * height * fps * 0.1))
      : Math.min(60e6, Math.max(3e6, width * height * fps * 0.23)),
  )
  const audioRate = includeSound ? (compact ? 128000 : 192000) : 0
  const audio = includeSound ? audioPlan(doc, { start, duration }) : undefined
  if (audio) {
    blockers.push(...audio.blockers)
    warnings.push(...audio.warnings)
  }
  const estimatedBytes = Math.ceil(((duration * (bitrate + audioRate)) / 8) * 1.01 + 32 * frames + 16384)
  const storage = estimatedBytes >= 24 * 1024 ** 2 && privateFiles() ? ('file' as const) : ('memory' as const)
  if (estimatedBytes > fileLimit)
    blockers.push('This output could exceed 4 GiB. Use Compact or a shorter range.')
  else if (storage === 'memory' && estimatedBytes > memoryLimit)
    blockers.push('In-memory movies are limited to 160 MiB. ' + storageAdvice)
  else if (storage === 'memory' && estimatedBytes >= 24 * 1024 ** 2)
    warnings.push(
      'Private file storage is unavailable. This browser will hold the compressed movie in memory.',
    )
  // O(number of samples) MP4/WebM indexing, bounded separately from media bytes.
  const indexBytes = Math.ceil((frames + (includeSound ? duration * 50 : 0)) * 192)
  if (indexBytes > indexLimit)
    blockers.push('The media index could exceed 96 MiB. Choose a lower frame rate or shorter range.')
  const workingBytes = Math.ceil(
    width * height * 48 +
      indexBytes +
      (audio?.workingBytes ?? 0) +
      (storage === 'file' ? 4 * 1024 ** 2 : 2 * estimatedBytes),
  )
  return {
    width,
    height,
    start,
    duration,
    fps,
    frames,
    bitrate,
    audioRate,
    estimatedBytes,
    workingBytes,
    storage,
    limits: { encodedBytes: storage === 'file' ? fileLimit : memoryLimit, indexBytes: indexLimit },
    indexBytes,
    warnings,
    blockers,
  }
}

/** Source time is absolute. Encoded time starts at zero for any range. */
export function movieClock(plan: ReturnType<typeof moviePlan>, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= plan.frames) throw Error('Frame outside this movie.')
  const pts = index / plan.fps
  return {
    time: plan.start + pts,
    pts,
    end: index === plan.frames - 1 ? plan.duration : (index + 1) / plan.fps,
  }
}
