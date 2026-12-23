import type { SceneDocument } from '../core/schema'
import { controls, cursor } from './curves'
import type { Score } from './events'
import { cameraAt, perspective } from './mix'
import { DEFAULT_REFERENCE } from './schema'

/** When everything happens, as plain numbers. A composer, a script or
 * another sound program can lay its own sounds and music on the exact
 * mechanism of the film, with no guess from the picture. */
export interface CueSheet {
  format: 'kinetic-cues'
  version: 1
  project: { id: string; name: string; revision: number }
  start: number
  duration: number
  fps: number
  units: string
  shots: { id: string; name: string; start: number; end: number }[]
  /** One row for each part and kind of trigger. Equal places belong together. */
  hits: {
    id: string
    name: string
    kind: string
    voice?: string
    note?: number
    time: number[]
    level: number[]
    pan: number[]
    distance: number[]
    tooth?: number[]
    tension?: number[]
  }[]
  /** Sustained motion, measured `rate` times each second from `start`. */
  motion: {
    id: string
    name: string
    kind: string
    start: number
    rate: number
    speed: number[]
    pan: number[]
  }[]
}
const round = (n: number, digits: number) => +n.toFixed(digits)
const rate = 20

export function cueSheet(
  doc: SceneDocument,
  score: Score,
  range: { start: number; duration: number },
): CueSheet {
  const { start, duration } = range,
    stop = start + duration
  const names = new Map(doc.nodes.map((n) => [n.id, n.name]))
  const mic = { amount: 1, reference: doc.sound?.mix?.reference ?? DEFAULT_REFERENCE }
  const heard = (time: number, point: Score['hits'][number]['point']) => {
    const view = cameraAt(score.cameras, time)
    const { l, r, away } = perspective(view, point, 1, mic)
    return { pan: round(r * r - l * l, 2), distance: round(away * mic.reference, 0) }
  }
  const groups = new Map<string, CueSheet['hits'][number]>()
  for (const hit of score.hits) {
    if (hit.time < start || hit.time >= stop) continue
    const at = heard(hit.time, hit.point)
    for (const v of hit.strikes) {
      const key = [v.sourceId, hit.kind, v.voice, v.pitched && v.hz].join('/')
      let row = groups.get(key)
      if (!row)
        groups.set(
          key,
          (row = {
            id: v.sourceId,
            name: names.get(v.sourceId) ?? v.sourceId,
            kind: hit.kind,
            ...(v.voice ? { voice: v.voice } : {}),
            ...(v.pitched ? { note: round(v.hz, 2) } : {}),
            time: [],
            level: [],
            pan: [],
            distance: [],
            ...(v.voice ? { tooth: [], tension: [] } : {}),
          }),
        )
      row.time.push(round(hit.time, 4))
      row.level.push(round(v.strength, 3))
      row.pan.push(at.pan)
      row.distance.push(at.distance)
      row.tooth?.push(v.tooth ?? 0)
      row.tension?.push(round(v.tension ?? 0.5, 3))
    }
  }
  const motion: CueSheet['motion'] = []
  for (const s of score.streams) {
    const from = Math.max(start, s.time),
      to = Math.min(stop, s.end)
    if (to <= from) continue
    const track = cursor(controls(s))
    const speed: number[] = [],
      pan: number[] = []
    for (let i = 0; i <= Math.floor((to - from) * rate); i++) {
      const time = from + i / rate
      const { a, b, u } = track.seek(time)
      speed.push(round((a.speed + (b.speed - a.speed) * u) * (a.direction || 1), 3))
      pan.push(heard(time, a.point).pan)
    }
    motion.push({
      id: s.sourceId,
      name: names.get(s.sourceId) ?? s.sourceId,
      kind: s.kind,
      start: round(from, 4),
      rate,
      speed,
      pan,
    })
  }
  return {
    format: 'kinetic-cues',
    version: 1,
    project: { id: doc.id, name: doc.name, revision: doc.revision },
    start,
    duration,
    fps: doc.timeline.fps,
    units:
      'Seconds on the timeline. level is linear before the mix. pan is −1 left to 1 right. distance is the apparent camera distance in mm. tension is 0 slack to 1 tight. speed is relative to the reference speed of the binding.',
    shots: (doc.shots ?? []).map(({ id, name, start, end }) => ({ id, name, start, end })),
    hits: [...groups.values()],
    motion,
  }
}
