import { Vector3 } from 'three'
import { z } from 'zod'
import { evaluate, worldMatrices } from '../core/motion'
import { assemblyBounds, dimensions, type Measure } from '../core/bounds'
import { invalid, SceneError } from '../core/errors'
import { cameraSchema, idSchema, MAX_TIME, type Camera, type SceneDocument } from '../core/schema'
import { fitCamera, presets } from './lens'
import { stillDimensions, directedCamera } from './preview'
import { requireMechanicalPose } from '../mechanics/solve'

const views = {
  front: presets.Front,
  rear: presets.Back,
  back: presets.Back,
  right: presets.Right,
  left: presets.Left,
  top: presets.Top,
  bottom: presets.Bottom,
  iso: presets.Isometric,
  isometric: presets.Isometric,
}
const view = z.enum(Object.keys(views) as [keyof typeof views, ...(keyof typeof views)[]])
const time = z.number().min(0).max(MAX_TIME)
const dim = z.int().min(128).max(2048)
// Broadcast one override or use a rectangular angle × time grid.
export const captureSchema = z.strictObject({
  inline: z.boolean().default(false),
  width: dim.optional().describe('Per picture, in pixels. Max 12 pictures, 4 megapixels per sheet.'),
  height: dim.optional(),
  time: time.optional(),
  times: z.array(time).min(1).max(12).optional(),
  view: view.optional(),
  views: z.array(view).min(1).max(12).optional(),
  camera: cameraSchema.partial().optional(),
  projection: cameraSchema.shape.projection.optional(),
  fit: z
    .union([z.boolean(), z.array(idSchema).min(1).max(100)])
    .optional()
    .describe('Frame visible assembly or an array of IDs. Named views default to true.'),
  labels: z.boolean().optional(),
  columns: z.int().min(1).max(12).optional(),
})
export interface ViewState {
  camera: Camera
  aspect: number
  following: boolean
}
export interface Cell {
  time: number
  view: string
  camera: Camera
  cameraSource: 'live' | 'track' | 'authored' | 'override'
  x: number
  y: number
  framing?: ReturnType<typeof dimensions>
}
export interface ShotPlan {
  width: number
  height: number
  cellWidth: number
  cellHeight: number
  columns: number
  rows: number
  labels: boolean
  cells: Cell[]
  poses: Map<number, Map<string, number[]>>
}
export function planShots(
  d: SceneDocument,
  args: z.output<typeof captureSchema>,
  live: ViewState | undefined,
  timeline: { time: number; explode?: number },
  measure?: Measure,
  still = false,
): ShotPlan {
  if ((args.times && args.time !== undefined) || (args.views && args.view))
    invalid('Choose time or times, and view or views.')
  if (args.camera && (args.views || args.view)) invalid('Use a temporary camera or named views.')
  if (args.camera?.projection && args.projection && args.camera.projection !== args.projection)
    invalid('Use one projection.')
  const times = args.times ?? [args.time ?? timeline.time]
  const angles = args.views ?? [args.view]
  const count = times.length * angles.length
  if (count > 12) invalid('Limit a sheet to 12 images. Reduce views or times.')
  if (times.some((t) => t > d.timeline.duration))
    invalid('Capture within 0..' + d.timeline.duration + ' seconds.')
  const columns =
    args.columns ?? (angles.length > 1 && times.length > 1 ? angles.length : Math.ceil(Math.sqrt(count)))
  if (columns > count) invalid('Use no more columns than images.')
  const rows = Math.ceil(count / columns)
  const auto = stillDimensions(args.width ?? (count === 1 ? 640 : 384), live?.aspect ?? 16 / 9)
  const cellWidth = args.height ? (args.width ?? auto.width) : auto.width
  const cellHeight = args.height ?? auto.height
  const width = cellWidth * columns,
    height = cellHeight * rows
  if (!still && (width > 4096 || height > 4096 || width * height > 4194304))
    invalid('Limit a sheet to 4096 px per side and 4,194,304 pixels total. Use smaller cells or fewer views.')
  if (still && (width > 4096 || height > 4096 || width * height > 16777216)) invalid('Reduce still size.')
  const fit = args.fit ?? !!angles[0]
  if (Array.isArray(fit)) {
    const ids = new Set(d.nodes.map((n) => n.id))
    for (const id of fit)
      if (!ids.has(id))
        throw new SceneError('not_found', 'Unknown framing ID “' + id + '”. Inspect the tree.')
  }
  const timed = args.time !== undefined || !!args.times
  const tracked = directedCamera(d)
  const poses: ShotPlan['poses'] = new Map()
  const cells: Cell[] = []
  for (const time of times) {
    const frame = evaluate(d, time, timeline.explode)
    requireMechanicalPose(frame, time)
    const matrices = worldMatrices(d, frame)
    if (args.inline || still) poses.set(time, new Map(Array.from(matrices, ([id, m]) => [id, m.elements])))
    const box = fit
      ? assemblyBounds(d, matrices, measure, true).combined(Array.isArray(fit) ? fit : undefined)
      : undefined
    if (box?.isEmpty()) invalid('No visible solids to frame. Show the parts or omit fit.')
    for (const angle of angles) {
      const liveCamera = !timed && live && !live.following
      let camera: Camera = { ...(liveCamera ? live.camera : frame.camera), ...args.camera }
      if (args.projection) camera.projection = args.projection
      const ray = new Vector3(...camera.position).sub(new Vector3(...camera.target))
      if (!ray.lengthSq())
        invalid('Camera and target coincide at ' + time + ' s. Set a different position or target.')
      if (box) camera = fitCamera(camera, cellWidth / cellHeight, box, angle ? views[angle] : undefined)
      else if (angle)
        camera.position = new Vector3(...views[angle])
          .setLength(ray.length())
          .add(new Vector3(...camera.target))
          .toArray()
      cells.push({
        time,
        view: angle ?? (args.camera ? 'custom' : 'camera'),
        camera,
        cameraSource:
          angle || args.camera || fit || args.projection
            ? 'override'
            : liveCamera
              ? 'live'
              : tracked
                ? 'track'
                : 'authored',
        x: (cells.length % columns) * cellWidth,
        y: Math.floor(cells.length / columns) * cellHeight,
        framing: dimensions(box),
      })
    }
  }
  return {
    width,
    height,
    cellWidth,
    cellHeight,
    columns,
    rows,
    labels: args.labels ?? count > 1,
    cells,
    poses,
  }
}
