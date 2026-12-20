import { z } from 'zod'

export const MAX_SOURCE_LENGTH = 131_072
const dimension = z.number().positive().max(1_000_000)
const coordinate = z.number().min(-1_000_000).max(1_000_000)
const radius = dimension
const segments = z.int().min(3).max(128).optional()
const position = z.tuple([coordinate, coordinate, coordinate])
const profile = z.array(z.tuple([coordinate, coordinate])).max(4096)

// Build both unions from a single list. Boolean operands are deliberately
// non-recursive, so the JSON schema also works in model-facing tools.
function shapes<T extends z.ZodRawShape>(extra: T) {
  return [
    z.strictObject({
      kind: z.literal('box'),
      width: dimension,
      depth: dimension,
      height: dimension,
      ...extra,
    }),
    z.strictObject({
      kind: z.literal('sphere'),
      radius,
      segments: z.int().min(3).max(96).optional(),
      ...extra,
    }),
    z.strictObject({ kind: z.literal('cylinder'), radius, height: dimension, segments, ...extra }),
    z.strictObject({
      kind: z.literal('cone'),
      radius,
      topRadius: dimension.or(z.literal(0)),
      height: dimension,
      segments,
      ...extra,
    }),
    z.strictObject({
      kind: z.literal('pipe'),
      outerRadius: radius,
      innerRadius: radius,
      height: dimension,
      segments,
      ...extra,
    }),
    z.strictObject({
      kind: z.literal('torus'),
      radius,
      tube: dimension,
      segments: z.int().min(3).max(96).optional(),
      ...extra,
    }),
    z.strictObject({
      kind: z.literal('gear'),
      teeth: z.int().min(4).max(200),
      module: dimension,
      height: dimension,
      bore: dimension.or(z.literal(0)).optional(),
      ...extra,
    }),
    z.strictObject({ kind: z.literal('extrude'), points: profile.min(3), height: dimension, ...extra }),
    z.strictObject({ kind: z.literal('revolve'), points: profile.min(2), segments, ...extra }),
  ] as const
}

const primitiveSchema = z.discriminatedUnion('kind', shapes({}))
export type Primitive = z.infer<typeof primitiveSchema>
const count = z.int().min(2).max(256)
const operationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('bevel'),
    width: dimension,
    edges: z.enum(['all', 'vertical', 'top_rim', 'bottom_rim', 'outer_rim', 'sharp']).optional(),
    segments: z.int().min(1).max(8).optional(),
  }),
  z.strictObject({ kind: z.literal('shell'), thickness: dimension, openTop: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('linear'), count, step: position }),
  z.strictObject({
    kind: z.literal('radial'),
    count,
    radius: dimension.or(z.literal(0)),
    axis: z.enum(['x', 'y', 'z']).optional(),
  }),
  z.strictObject({
    kind: z.enum(['union', 'subtract', 'intersect']),
    shape: primitiveSchema,
    position: position.optional(),
    rotation: position.optional(),
  }),
])

export type GeometryOperation = z.infer<typeof operationSchema>
function invalid(shape: Primitive) {
  switch (shape.kind) {
    case 'pipe':
      if (shape.innerRadius >= shape.outerRadius)
        return 'Pipe inner radius must be smaller than outer radius.'
      break
    case 'torus':
      if (shape.tube >= shape.radius) return 'Torus tube radius must be smaller than the major radius.'
      break
    case 'gear':
      if ((shape.bore ?? 0) >= shape.module * (shape.teeth / 2 - 1.25)) {
        return 'Gear bore radius must fit inside the tooth roots.'
      }
      break
    case 'revolve':
      if (shape.points.some(([r]) => r < 0))
        return 'Revolve points are [radius, z], with non-negative radius.'
      break
  }
}

export const geometrySchema = z
  .discriminatedUnion('kind', [
    ...shapes({ operations: z.array(operationSchema).max(32).optional() }),
    z.strictObject({
      kind: z.literal('source'),
      source: z.string().min(1).max(MAX_SOURCE_LENGTH),
      scene: z.boolean().optional(),
    }),
  ])
  .superRefine((geometry, ctx) => {
    if (geometry.kind === 'source') {
      if (!geometry.source.trim()) ctx.addIssue({ code: 'custom', message: 'Enter a Sculta-Pipe solid.' })
      return
    }
    const problem = invalid(geometry)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
    let copies = 1
    geometry.operations?.forEach((operation, i) => {
      const path = ['operations', i]
      if ('shape' in operation) {
        const problem = invalid(operation.shape)
        if (problem) ctx.addIssue({ code: 'custom', message: problem, path })
      }
      if ('count' in operation) {
        copies *= operation.count
        if (copies > 2048)
          ctx.addIssue({ code: 'custom', message: 'Patterns exceed 2,048 combined copies.', path })
      }
    })
  })

export type Geometry = z.infer<typeof geometrySchema>
export function defaultGeometry(kind: Geometry['kind']): Geometry {
  switch (kind) {
    case 'box':
      return { kind, width: 24, depth: 18, height: 12 }
    case 'sphere':
      return { kind, radius: 11, segments: 48 }
    case 'cylinder':
      return { kind, radius: 10, height: 16, segments: 64 }
    case 'cone':
      return { kind, radius: 12, topRadius: 0, height: 20, segments: 64 }
    case 'pipe':
      return { kind, outerRadius: 12, innerRadius: 9, height: 10, segments: 64 }
    case 'torus':
      return { kind, radius: 10, tube: 3, segments: 64 }
    case 'gear':
      return { kind, teeth: 24, module: 1, height: 5, bore: 3 }
    case 'extrude':
      return {
        kind,
        points: [
          [-11, -8],
          [11, -8],
          [7, 4],
          [0, 10],
          [-7, 4],
        ],
        height: 8,
      }
    case 'revolve':
      return {
        kind,
        points: [
          [8, -9],
          [10, -7],
          [10, 0],
          [6, 6],
          [6, 9],
        ],
        segments: 64,
      }
    case 'source':
      return { kind, source: 'flange = cyl(12, 6, segs=64) | bevel(all, 0.3) | cut(cyl(4, 9))' }
  }
}

export function defaultOperation(kind: GeometryOperation['kind']): GeometryOperation {
  switch (kind) {
    case 'bevel':
      return { kind, width: 0.4, edges: 'all', segments: 1 }
    case 'shell':
      return { kind, thickness: 1.2, openTop: true }
    case 'linear':
      return { kind, count: 3, step: [30, 0, 0] }
    case 'radial':
      return { kind, count: 6, radius: 32, axis: 'z' }
    case 'union':
    case 'subtract':
    case 'intersect':
      return {
        kind,
        shape: { kind: 'cylinder', radius: 4, height: 30, segments: 48 },
        position: [0, 0, 0],
        rotation: [0, 0, 0],
      }
  }
}
