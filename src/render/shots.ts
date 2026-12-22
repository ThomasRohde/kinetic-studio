import { measureAt } from '../production/tracking'
import { Box3, Vector3 } from 'three'
import { z } from 'zod'
import { evaluate, worldMatrices } from '../core/motion'
import { assemblyBounds, dimensions, boxOf, type Measure, type Bounds } from '../core/bounds'
import { invalid, SceneError } from '../core/errors'
import {
  cameraSchema,
  idSchema,
  MAX_TIME,
  lightingSchema,
  vec3Schema,
  type Camera,
  type SceneDocument,
} from '../core/schema'
import { inspectionSchema, inspected, type Drawing } from './inspection/group'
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
  explode: z.number().min(0).max(1).nullable().optional(),
  estimate: z.boolean().optional(),
  inspection: inspectionSchema.optional(),
  fixedFrame: z
    .boolean()
    .optional()
    .describe(
      'Hold a common lens per angle across all times. When fitting, use the union of the sampled bounds.',
    ),
  captions: z
    .array(
      z
        .string()
        .regex(
          /^(?:front|rear|back|right|left|top|bottom|iso|isometric|camera|custom|lens (?:[1-9]|1[0-2]))$/,
        ),
    )
    .min(1)
    .max(12)
    .optional(),
  cameras: z
    .array(cameraSchema)
    .min(1)
    .max(12)
    .optional()
    .describe('Replay exact lenses, in order, for each time. Omit views and fit.'),
  lighting: lightingSchema.optional(),
  stage: z
    .strictObject({ min: vec3Schema, max: vec3Schema })
    .optional()
    .describe('Optional fixed world bounds for lighting and floor.'),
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
  stage?(doc: SceneDocument, explode?: number): Bounds | undefined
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
  targetBounds?: ReturnType<typeof dimensions>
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
  drawing?: Drawing
  inspection?: ReturnType<typeof inspected>['summary']
  lighting?: SceneDocument['lighting']
  stage?: Bounds
  fixedFrame?: boolean
  explode?: number | null
  workload?: ReturnType<typeof captureWork>
}

function captureWork(
  doc: SceneDocument,
  selection: ReturnType<typeof inspected>,
  width: number,
  height: number,
  count: number,
  cellPixels: number,
  still: boolean,
) {
  const { draws, triangles, unknown, drawing } = selection
  const samples = count * triangles
  const pixels = width * height
  const blockers: string[] = [],
    warnings: string[] = []
  if (samples > 18000000)
    blockers.push('Split the times or isolate fewer parts. More than 18 million triangle samples.')
  if (draws > 24000)
    warnings.push('Estimated draws exceed the 24,000 mesh snapshot limit. Isolate fewer parts.')
  if (unknown) warnings.push('Missing geometry diagnostics. Triangle counts are lower bounds.')
  if (drawing.section)
    warnings.push(
      'The open cut uses the original surface triangles. A clipped outline is not a solid section.',
    )
  if (!still && pixels > 1000000)
    warnings.push('Detailed PNGs can exceed the inline limit. Reduce the size or request individual cells.')
  return {
    feasible: !blockers.length,
    blockers,
    warnings,
    cells: count,
    pixels,
    triangles,
    unknown,
    triangleSamples: samples,
    rasterTriangles: samples * (drawing.mode === 'shadedWire' ? 2 : 1),
    drawsPerCell: draws,
    estimatedBytes: pixels * 4,
    workingBytes: pixels * 4 + cellPixels * 56 + doc.nodes.length * count * 128,
    limits: {
      cells: 12,
      pixels: still ? 16777216 : 4194304,
      triangleSamples: 18000000,
      meshes: 24000,
      snapshotBytes: 192 * 1024 ** 2,
      inlineBytes: 2849980,
      deadlineMs: 45000,
    },
    basis:
      'Exact gate, cell and pixel counts. Source triangles from component diagnostics. Mesh draws are approximate. Working bytes estimate pose matrices and render buffers, excluding shared mesh, texture and compression memory. Output bytes are raw RGBA before PNG compression.',
  }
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
  if (args.cameras && (args.camera || args.view || args.views || args.projection || args.fit))
    invalid('Replay exact cameras without fit, projection, camera or named views.')
  if (args.captions && (!args.cameras || args.cameras.length !== args.captions.length))
    invalid('Replay captions need one label per exact camera.')
  if (args.stage && (boxOf(args.stage).isEmpty() || !boxOf(args.stage).getSize(new Vector3()).length()))
    invalid('Use ordered stage bounds of nonzero extent.')
  if (args.camera?.projection && args.projection && args.camera.projection !== args.projection)
    invalid('Use one projection.')
  const times = args.times ?? [args.time ?? timeline.time]
  const explode = args.explode === undefined ? timeline.explode : (args.explode ?? undefined)
  const angles = args.cameras?.map(() => undefined) ?? args.views ?? [args.view]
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
  const fit = args.fit ?? (!!angles[0] || (!args.cameras && !args.camera && !!args.inspection?.ids))
  const target = !still || args.inspection ? inspected(d, args.inspection ?? {}, measure) : undefined
  const fixed = args.fixedFrame ?? !!args.inspection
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
  const common = new Box3(),
    stage = new Box3()
  const posesByTime = times.map((time) => {
    const frame = evaluate(d, time, explode)
    requireMechanicalPose(frame, time)
    const matrices = worldMatrices(d, frame)
    if ((args.inline || still) && !args.estimate)
      poses.set(time, new Map(Array.from(matrices, ([id, m]) => [id, m.elements])))
    const world =
      fit || args.inspection
        ? assemblyBounds(d, matrices, measureAt(d, time, matrices, measure), true)
        : undefined
    let subject: Box3 | undefined
    if (args.inspection && target && world) {
      subject = new Box3()
      for (const id of target.lit) {
        const b = world.solids.get(id)
        if (b) subject.union(b)
      }
      if (!subject.isEmpty()) stage.union(subject)
    }
    const box = fit ? (Array.isArray(fit) ? world!.combined(fit) : (subject ?? world!.scene)) : undefined
    if (box?.isEmpty()) invalid('No visible solids to frame. Show the parts or omit fit.')
    if (box) common.union(box)
    return { time, base: frame.camera, box, subject }
  })
  for (const sample of posesByTime) {
    const { time, subject } = sample
    const box = sample.box && fixed ? common : sample.box
    for (const [index, angle] of angles.entries()) {
      const liveCamera = !timed && live && !live.following
      let camera: Camera = {
        ...(liveCamera ? live.camera : fixed ? posesByTime[0].base : sample.base),
        ...args.camera,
        ...args.cameras?.[index],
      }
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
        view:
          args.captions?.[index] ??
          angle ??
          (args.cameras ? 'lens ' + (index + 1) : args.camera ? 'custom' : 'camera'),
        camera,
        cameraSource:
          angle || args.camera || args.cameras || fit || args.projection || (fixed && times.length > 1)
            ? 'override'
            : liveCamera
              ? 'live'
              : tracked
                ? 'track'
                : 'authored',
        x: (cells.length % columns) * cellWidth,
        y: Math.floor(cells.length / columns) * cellHeight,
        framing: dimensions(box),
        targetBounds: dimensions(subject),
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
    fixedFrame: fixed,
    explode: explode ?? null,
    drawing: args.inspection ? target?.drawing : undefined,
    inspection: args.inspection ? target?.summary : undefined,
    lighting: args.lighting ?? d.lighting,
    stage:
      args.stage ??
      (!stage.isEmpty() && target?.drawing.context === 'hide'
        ? { min: stage.min.toArray(), max: stage.max.toArray() }
        : args.inspection
          ? live?.stage?.(d, explode)
          : undefined),
    workload: target
      ? captureWork(d, target, width, height, count, cellWidth * cellHeight, still)
      : undefined,
  }
}
