import { motionSource } from './people/schema'
import type { SceneDocument, SceneNode } from '../core/schema'
import type { ActionWindow } from './people/clock'
import { actionWindows, stationTime } from './people/clock'
import { Route } from './nature/paths'

export interface Marker {
  name: string
  time: number
}
export interface Period {
  name: string
  start: number
  end: number
}
export interface Lane {
  id: string
  name: string
  label: string
  start: number
  end: number
  markers: Marker[]
  periods: Period[]
  strip?: string
  muted?: boolean
  role: 'cast' | 'machine' | 'weather' | 'strip' | 'lens'
}
export function livingRows(doc: SceneDocument, only = false) {
  const rows: Lane[] = [],
    { duration } = doc.timeline
  if (!doc.climate) return rows
  const selected = new Set(doc.selection)
  const lane = (id: string, name: string, label: string, role: Lane['role'] = 'cast'): Lane => ({
    id,
    name,
    label,
    role,
    start: 0,
    end: duration,
    markers: [],
    periods: [],
  })
  if (!only && doc.shots?.length) {
    const row = lane('$shots', 'Shot sequence', String(doc.shots.length), 'lens')
    row.periods = doc.shots.map(({ name, start, end }) => ({ name, start, end }))
    rows.push(row)
  }
  if (!only && doc.climate.keys.length) {
    const row = lane('$wind', 'Wind', doc.climate.direction + '°', 'weather')
    row.markers = doc.climate.keys.map(({ time, speed }) => ({ time, name: speed + ' m/s' }))
    rows.push(row)
  }
  for (const n of doc.nodes) {
    const r = n.living
    if (!r || (only && !selected.has(n.id)) || !n.visible) continue
    switch (r.kind) {
      case 'tree':
      case 'terrain':
        break
      case 'person': {
        const p = r.options,
          l = r.mechanismId ? doc.nodes.find((o) => o.id === r.mechanismId)?.living : undefined
        const base = lane(n.id, n.name, p.action)
        rows.push(base)
        const strips = new Map<string, Lane>()
        for (const strip of p.strips ?? []) {
          const child = {
            ...lane(n.id, strip.name, strip.mask, 'strip'),
            strip: strip.id,
            start: strip.start,
            end: Math.min(duration, strip.start + strip.duration),
            muted: strip.muted,
          }
          strips.set(strip.id, child)
          rows.push(child)
        }
        const windows = actionWindows(
          p,
          Math.min(duration, 1800),
          l?.kind === 'mechanism' ? l.options : undefined,
        )
        for (const w of windows) {
          const key = strips.get(w.id) ?? base
          if (key.markers.length < 256) key.markers.push(...w.events.slice(0, 256 - key.markers.length))
          key.periods.push(...intervals(w))
        }
        for (const k of p.cues ?? [])
          if (k.time <= duration && base.markers.length < 256)
            base.markers.push({ time: k.time, name: 'Expression' })
        break
      }
      case 'mechanism': {
        const m = r.options,
          row = lane(n.id, n.name, m.kind, 'machine')
        const cues: [number, number, string][] =
          m.kind === 'valve'
            ? [
                [14, 16.3, 'Turn'],
                [16.3, 16.75, 'Resist'],
                [16.75, 21, 'Open'],
                [21, 23.2, 'Pressure'],
              ]
            : [
                [0, 11, 'Carry'],
                [11, 14, 'Receive'],
                [14, 17, 'Hook'],
                [17, 21, 'Lift'],
                [21, 27, 'Traverse'],
                [28, 31, 'Lower'],
                [31, 38, 'Seat & lock'],
              ]
        row.periods = cues.map(([a, b, name]) => ({
          name,
          start: stationTime(a, m.hoistTime),
          end: stationTime(b, m.hoistTime),
        }))
        rows.push(row)
        break
      }
      case 'model': {
        const asset = doc.assets?.find((a) => a.id === r.options.assetId)
        const clip = asset && 'model' in asset ? asset.model.clips[r.options.clip ?? 0] : undefined
        const m = r.options
        const row = lane(n.id, n.name, m.retarget?.action ?? clip?.name ?? 'Rest')
        if (m.retarget) {
          const linked = doc.nodes.find((o) => o.id === r.mechanismId)?.living
          for (const w of actionWindows(
            motionSource(m.retarget),
            Math.min(duration, 1800),
            linked?.kind === 'mechanism' ? linked.options : undefined,
          )) {
            row.markers.push(...w.events.slice(0, 256 - row.markers.length))
            row.periods.push(...intervals(w))
          }
        }
        if (clip && !m.retarget) {
          const length = ((m.end ?? clip.end) - (m.start ?? clip.start)) / Math.abs(m.speed ?? 1)
          if (Number.isFinite(length) && length > 0) {
            // clipTime subtracts the Studio offset before applying playback speed.
            const onset = m.offset ?? 0
            const phase = onset % length
            const first = m.loop === false ? onset : phase > 0 ? phase - length : phase
            const until = Math.min(duration, m.traverse?.duration ?? duration)
            for (let i = 0; i < 96; i++) {
              const t = first + i * length
              if (t >= until) break
              const start = Math.max(0, t)
              const end = Math.min(until, t + length)
              if (end > start) row.periods.push({ start, end, name: clip.name })
              if (m.loop === false) break
            }
          }
        }
        if (clip || m.retarget || m.traverse) rows.push(row)
        break
      }
      default: {
        const row = lane(n.id, n.name, r.kind === 'animal' ? r.options.motion : r.options.count + ' animals')
        row.end = Math.min(r.options.duration, duration)
        rows.push(row)
        break
      }
    }
  }
  return rows
}
// A small adaptive graph for the active hero. Limit its work to visible lanes.
export function gaitBands(n: SceneNode | undefined, duration: number) {
  const r = n?.living
  if (r?.kind !== 'animal' && r?.kind !== 'herd') return []
  const route = new Route(r.options, r.kind === 'herd' ? r.options.hero : 0)
  const phases: Period[] = []
  for (let i = 0; i < 96; i++) {
    const t = (duration * i) / 96
    const name = route.pose(t).gait
    if (phases.at(-1)?.name === name) phases.at(-1)!.end = (duration * (i + 1)) / 96
    else phases.push({ name, start: t, end: (duration * (i + 1)) / 96 })
  }
  return phases
}
function intervals(w: ActionWindow) {
  const result: Period[] = []
  const events = new Map(w.events.map((e) => [e.name, e.time]))
  for (const grip of ['rail', 'rim', 'control', 'component', 'latch', '']) {
    const prefix = grip ? grip + '-' : ''
    const a = events.get(prefix + 'grip'),
      b = events.get(prefix + 'release') ?? events.get('release')
    if (a !== undefined && b !== undefined)
      result.push({ start: Math.min(a, b), end: Math.max(a, b), name: grip || 'Hold' })
  }
  return result
}
