import type { Score } from './events'
import type { AudioResult } from './mix'
import type { AcousticSource } from './schema'
import type { SceneDocument } from '../core/schema'

export const bins = 24
const rounded = (x: number) => +x.toFixed(6)
const bucket = (time: number, duration: number) =>
  Math.max(0, Math.min(bins - 1, Math.floor((time * bins) / duration)))

// Summarize activity in the score worker before throwing away the motion
// curves. A travel stream can last the whole take and stop halfway through.
export function activity(score: Score) {
  const sources = new Map<string, Uint8Array>()
  for (const s of score.streams) {
    const row = sources.get(s.sourceId) ?? new Uint8Array(bins)
    for (let i = 0; i < s.points.length; i++) {
      const p = s.points[i]
      if (p.speed <= 1e-6 && p.slip <= 1e-6 && s.kind !== 'bed') continue
      const first = bucket(Math.max(s.time, s.points[i - 1]?.time ?? s.time), score.duration)
      const last = bucket(Math.min(s.end, s.points[i + 1]?.time ?? s.end) - 1e-9, score.duration)
      row.fill(1, first, Math.max(first, last) + 1)
    }
    sources.set(s.sourceId, row)
  }
  return sources
}

export function timelineActivity(
  duration: number,
  hits: Score['hits'],
  sources: Map<string, Uint8Array>,
  choose: (id: string) => boolean,
) {
  const events = new Array<number>(bins).fill(0)
  const moving = new Array<number>(bins).fill(0)
  for (const h of hits) if (h.strikes.some((t) => choose(t.sourceId))) events[bucket(h.time, duration)]++
  for (const [id, row] of sources) if (choose(id)) row.forEach((v, i) => (moving[i] += v))
  return { binSeconds: rounded(duration / bins), events, sustainedSources: moving }
}

/** Linked stereo levels after room and limiter. Analyze the cropped
 * delivery samples, including tails from events before the crop. */
export function energy({ left, right, rate }: Pick<AudioResult, 'left' | 'right' | 'rate'>) {
  const peak: number[] = [],
    rms: number[] = [],
    quiet: number[][] = []
  const window = Math.round(rate * 0.02)
  let l = 0,
    r = 0,
    from = -1,
    high = 0,
    count = 0
  const stop = (end: number) => {
    if (from >= 0 && end - from >= window * 3) {
      count++
      if (quiet.length < 24) quiet.push([rounded(from / rate), rounded(end / rate)])
    }
    from = -1
  }
  for (let bin = 0; bin < bins; bin++) {
    const a = Math.floor((bin * left.length) / bins),
      b = Math.floor(((bin + 1) * left.length) / bins)
    let top = 0,
      sum = 0
    for (let i = a; i < b; i++) {
      const x = left[i],
        y = right[i]
      l += x * x
      r += y * y
      sum += x * x + y * y
      const v = Math.max(Math.abs(x), Math.abs(y))
      top = Math.max(top, v)
      high = Math.max(high, v)
      if ((i + 1) % window === 0 || i + 1 === left.length) {
        const edge = i - (i % window)
        if (high < 0.001) {
          if (from < 0) from = edge
        } else stop(edge)
        high = 0
      }
    }
    peak.push(rounded(top))
    rms.push(rounded(Math.sqrt(sum / Math.max(1, 2 * (b - a)))))
  }
  stop(left.length)
  return {
    binSeconds: rounded(left.length / rate / bins),
    peak,
    rms,
    stereoRms: [rounded(Math.sqrt(l / left.length)), rounded(Math.sqrt(r / left.length))],
    quiet,
    quietCount: count,
    units:
      'Linear full scale, L/R. Quiet ranges are seconds from start of this section, peaks below −60 dBFS for at least 60 ms in 20 ms windows.',
  }
}

function side(id: string) {
  const parts = id
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
  const l = parts.includes('left') || parts.includes('l'),
    r = parts.includes('right') || parts.includes('r')
  return l === r ? undefined : l ? 'left' : 'right'
}
export function reviewBindings(doc: SceneDocument, source: AcousticSource) {
  const out = []
  const id = source.targetId
  for (const [index, b] of (source.bindings ?? []).entries()) {
    const driveId = b.driveId ?? id
    const location = { targetId: id, index, driveId }
    if (['bed', 'pulse', 'distance', 'collision'].includes(b.kind)) {
      if (b.driveId) out.push({ ...location, reason: 'This binding does not read driveId.' })
      continue
    }
    if (id !== driveId && side(id) && side(driveId) && side(id) !== side(driveId))
      out.push({ ...location, reason: 'Opposite side labels. Confirm the remote drive is intentional.' })
    if (
      !doc.motions.some((m) => m.enabled && m.targetId === driveId) &&
      !doc.physics?.bodies.some((body) => body.targetId === driveId)
    )
      out.push({
        ...location,
        reason: 'No active local track or body. Parent motion alone will not drive this binding.',
      })
  }
  return out
}
