import type { z } from 'zod'
import type { SceneDocument, Vec3 } from '../../core/schema'
import type { Job } from '../../production/jobs'
import type { Measurement } from '../../spatial/study'
import type { Study } from '../../spatial/query'
import type { captureSchema, ShotPlan, ViewState } from '../shots'
import type { Inspection, Mode, Plane, Scope } from './group'

export type Request = z.output<typeof captureSchema>
export interface Reading {
  row: Measurement
  datum?: Plane
  explode?: number
  repeat: Study
}
export function review(job: Pick<Job, 'options' | 'explode'>, row: Measurement): Reading {
  const { ground, interference, pose, surfaces } = (job.options as Study).cases[row.case]
  // A group can acquire a different closest witness after an edit.
  // Recheck the two actual solids to compare the same participants.
  const test = row.b
    ? {
        interference: {
          mode: interference!.mode,
          clearance: interference!.clearance,
          tolerance: interference!.tolerance,
          maxGap: interference!.maxGap,
          pairs: [[row.a, row.b] as [string, string]],
        },
      }
    : { ground: { ...ground!, ids: [row.a] } }
  return {
    row,
    explode: job.explode,
    datum: !row.b && ground ? { normal: ground.normal, offsetMm: ground.height } : undefined,
    repeat: {
      cases: {
        [row.case]: {
          ...test,
          ...(pose ? { pose } : {}),
          ...(surfaces ? { surfaces } : {}),
          time: row.time,
          limit: 1,
        },
      },
    },
  }
}
export function matches(a?: Reading, b?: Reading) {
  if (!a || !b) return a === b
  return a.explode === b.explode && JSON.stringify(a.repeat) === JSON.stringify(b.repeat)
}

export const views = ['iso', 'front', 'top', 'right', 'back', 'bottom', 'left', 'live', 'sheet'] as const
export type Draft = {
  mode: Mode
  bone?: string
  scope: Scope
  target: 'all' | 'selected' | 'parts' | 'parents'
  context: NonNullable<Inspection['context']>
  opacity: number
  angle: (typeof views)[number]
  ortho: boolean
  observe: boolean
  time: number
  interval: number
  cut?: { axis: number; coordinate: number; reverse: boolean }
  labels: boolean
}
export function defaults(d: SceneDocument, time: number, reading?: Reading): Draft {
  const some = d.selection.length > 0
  return {
    mode: reading ? 'clearance' : 'shaded',
    target: reading ? 'parts' : some ? 'selected' : 'all',
    scope: reading ? 'nodes' : 'subtrees',
    context: 'hide',
    opacity: 0.065,
    angle: 'iso',
    ortho: !!reading,
    observe: false,
    time: reading?.row.time ?? time,
    interval: Math.min(d.timeline.duration / 2, Math.max(1 / d.timeline.fps, d.timeline.duration / 12)),
    labels: false,
  }
}
export function cutPlane(cut: Draft['cut']): Plane | undefined {
  if (!cut) return
  const normal: Vec3 = [0, 0, 0]
  normal[cut.axis] = cut.reverse ? -1 : 1
  return { normal, offsetMm: normal[cut.axis] * cut.coordinate }
}
export function requestFor(
  doc: SceneDocument,
  d: Draft,
  live: ViewState,
  explode?: number,
  reading?: Reading,
): Request {
  const compare = d.angle === 'sheet'
  const { a, b } = reading?.row ?? {}
  const both = d.target === 'parts'
  let ids = d.target === 'selected' ? [...doc.selection] : undefined
  if (a && both) ids = [a]
  else if (a && d.target === 'parents') {
    const graph = new Map(doc.nodes.map((n) => [n.id, n.parentId]))
    ids = [...new Set((b ? [a, b] : [a]).map((id) => graph.get(id) ?? id))]
  }
  const time = reading?.row.time ?? d.time
  const span = Math.min(doc.timeline.duration / 2, d.interval)
  const start = Math.min(doc.timeline.duration - span * 2, Math.max(0, time - span))
  const times =
    d.observe && !reading ? [start, start + span, Math.min(doc.timeline.duration, start + span * 2)] : [time]
  const multiple = times.length > 1
  const sheet = compare || multiple
  const native = d.angle === 'live'
  return {
    inline: true,
    explode: (reading ? reading.explode : explode) ?? null,
    inspection: {
      ids,
      peers: b && both ? [b] : undefined,
      mode: d.mode,
      ...(d.mode === 'weights' && d.bone?.trim() ? { bone: d.bone.trim() } : {}),
      scope: both ? 'nodes' : d.target === 'parents' ? 'subtrees' : d.scope,
      context: ids ? d.context : 'hide',
      ghostOpacity: d.opacity,
      section: cutPlane(d.cut),
      datum: reading?.datum,
      ...(reading?.row.witness &&
      d.mode === 'clearance' &&
      reading.repeat.cases[reading.row.case].pose !== 'setup'
        ? { witness: [reading.row.witness.a.point, reading.row.witness.b.point] as [Vec3, Vec3] }
        : {}),
    },
    times,
    fixedFrame: true,
    views: compare ? (multiple ? ['front', 'iso'] : ['front', 'right', 'top', 'iso']) : undefined,
    view: d.angle === 'live' || d.angle === 'sheet' ? undefined : d.angle,
    camera: native ? live.camera : undefined,
    fit: !native,
    projection: native ? undefined : d.ortho ? 'orthographic' : 'perspective',
    columns: compare ? 2 : times.length,
    width: !sheet ? 1360 : multiple ? 720 : 816,
    height: !sheet ? 1000 : multiple ? (compare ? 440 : 780) : 600,
    labels: d.labels || sheet,
  }
}
export function freeze(args: Request, plan: Omit<ShotPlan, 'poses' | 'drawing'>): Request {
  return {
    inline: true,
    fixedFrame: true,
    cameras: plan.cells.slice(0, args.cameras?.length ?? args.views?.length ?? 1).map((c) => c.camera),
    captions: plan.cells.slice(0, args.cameras?.length ?? args.views?.length ?? 1).map((c) => c.view),
    stage: plan.stage,
    lighting: plan.lighting,
    width: plan.cellWidth,
    height: plan.cellHeight,
    explode: plan.explode,
    times: args.times ?? [plan.cells[0].time],
    columns: plan.columns,
    labels: plan.labels,
    inspection: args.inspection,
  }
}
