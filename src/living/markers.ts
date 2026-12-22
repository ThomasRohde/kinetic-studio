import type { SceneDocument } from '../core/schema'
import type { Timing } from '../../runtime/format'
import { motionSource } from './people/schema'
import { actionWindows, stationTime } from './people/clock'
import { hoofEvents } from './nature/paths'

export function registerCues(
  doc: SceneDocument,
  visible: ReadonlySet<string>,
  timing: Timing,
  warnings: Set<string>,
) {
  const cues: NonNullable<Timing['events']> = []
  const start = timing.sourceStart ?? 0,
    end = start + timing.duration
  let overflow = false
  for (const n of doc.nodes) {
    const r = n.living
    if (!r || !visible.has(n.id)) continue
    const put = (t: number, label: string) => {
      if (t < start || t > end) return
      if (cues.length >= 8192) {
        overflow = true
        return
      }
      cues.push([t - start, n.id, label])
    }
    if (r.kind === 'person' || (r.kind === 'model' && r.options.retarget)) {
      const m = doc.nodes.find((o) => o.id === r.mechanismId)?.living
      const p = r.kind === 'person' ? r.options : motionSource(r.options.retarget!)
      for (const w of actionWindows(p, end, m?.kind === 'mechanism' ? m.options : undefined))
        for (const e of w.events) put(e.time, e.name)
    } else if (r.kind === 'mechanism') {
      if (r.options.kind === 'hoist') {
        for (const [t, name] of [
          [11, 'receive'],
          [14, 'attach hook'],
          [17, 'hoist'],
          [21, 'traverse'],
          [27, 'lower'],
          [31, 'seat'],
          [31.46, 'pin inserted'],
          [36.3, 'locked'],
        ] as const)
          put(stationTime(t, r.options.hoistTime), name)
      } else {
        put(14, 'turn')
        put(21, 'valve set')
      }
    } else if (r.kind === 'animal' && r.options.species === 'raven') {
      if (r.options.motion === 'fly') put(r.options.takeoff, 'launch')
    } else if (r.kind === 'herd' || r.kind === 'animal') {
      const steps = hoofEvents(r.options, 16384)
      for (const e of steps) put(e.time, e.id + ' ' + e.foot)
      if (steps.length === 16384 && steps[steps.length - 1].time < end) overflow = true
    }
  }
  if (overflow)
    warnings.add(
      'Event list truncated at the per-take or hoof contact limit. Split the shot for detailed markers.',
    )
  if (cues.length) timing.events = cues.sort((a, b) => a[0] - b[0])
}
