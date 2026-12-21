import { z } from 'zod'

// Keep this module independent of core/schema. The document and command
// unions compose these fields just as they do sound and physics.
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/, 'Use a valid Studio ID.')
const name = z.string().trim().min(1).max(128)
const value = z.number().min(-1e8).max(1e8)
const length = z.number().min(0.00001).max(1e8)
const vector = z.tuple([value, value, value])
const direction = vector.refine((v) => Math.hypot(...v) > 1e-9, 'Give a non-zero direction.')
const range = z.tuple([z.number().min(0).max(180), z.number().min(0).max(180)])
const sign = z.union([z.literal(-1), z.literal(1)])
const enabled = z.boolean().default(true)
const base = { id, name: name.optional(), enabled }

export const attachmentSchema = z.strictObject({
  id,
  name: name.optional(),
  targetId: id,
  role: z.string().trim().min(1).max(64).optional(),
  position: vector.default([0, 0, 0]),
  rotation: vector.default([0, 0, 0]),
  axis: direction.default([0, 0, 1]),
})

/** Unqualified points are in world mm. A local point uses the driven
 * object's parent frame (the route group itself for a cable). */
export const pointSchema = z.union([
  vector,
  z.strictObject({ local: vector }),
  z.strictObject({ nodeId: id, point: vector.optional() }),
  z.strictObject({ attachmentId: id }),
])

const aim = z.strictObject({
  ...base,
  kind: z.literal('aim'),
  targetId: z.union([id, z.literal('$camera')]),
  aimAt: pointSchema,
  forward: direction.default([1, 0, 0]),
  localUp: direction.default([0, 0, 1]),
  up: direction.default([0, 0, 1]),
  upFrame: z.enum(['world', 'parent', 'target']).default('world'),
  offset: vector.default([0, 0, 0]),
  maxAngle: z.number().min(0).max(180).default(180),
  blend: z.number().min(0).max(1).default(1),
})

const ik = z.strictObject({
  ...base,
  kind: z.literal('ik2bone'),
  targetId: id,
  jointId: id,
  endId: id,
  goal: pointSchema,
  pole: pointSchema.optional(),
  bend: sign.default(1),
  // Elbow flexion in degrees, zero means a straight chain.
  flex: range.default([0, 180]),
  maxSwing: z.number().min(0).max(180).default(180),
  stretch: z.number().min(1).max(4).default(1),
})

const tether = z.strictObject({
  ...base,
  kind: z.literal('tether'),
  targetId: id,
  rodId: id.optional(),
  from: pointSchema,
  to: pointSchema,
  forward: direction.default([1, 0, 0]),
  rodForward: direction.optional(),
  minimum: z.number().min(0).max(1e8).default(0),
  maximum: length.optional(),
  restLength: length.optional(),
})

const pulley = z.strictObject({
  center: pointSchema,
  radius: length,
  // In the frame of the center. Defaults to its attachment axis or +Z.
  axis: direction.optional(),
  wrap: z.enum(['cw', 'ccw']),
  shaft: z
    .strictObject({
      targetId: id,
      axis: z.enum(['x', 'y', 'z']).default('z'),
      // Both references can be copied from a static routing inspection.
      referenceLength: value.default(0),
      referenceAngle: z.number().min(-360).max(360).default(0),
      phase: value.default(0),
    })
    .optional(),
})

const winch = z.strictObject({
  targetId: id,
  axis: z.enum(['x', 'y', 'z']).default('z'),
  radius: length,
  referenceLength: length,
  direction: sign.default(1),
  phase: value.default(0),
})

export const MAX_CABLE_LINKS = 192
const cable = z.strictObject({
  ...base,
  kind: z.literal('cable'),
  targetId: id,
  from: pointSchema,
  via: z
    .array(z.union([pointSchema, pulley]))
    .max(16)
    .default([]),
  to: pointSchema,
  radius: z.number().min(0.01).max(100_000).default(1),
  segments: z.int().min(4).max(64).default(16),
  smooth: z.literal(true).optional(),
  sag: z.number().min(0).max(1e8).default(0),
  slack: z.number().min(0).max(1e8).default(0),
  minBend: length.optional(),
  materialId: id.optional(),
  winch: winch.optional(),
})

export const constraintSchema = z.discriminatedUnion('kind', [aim, ik, tether, cable])

export const mechanicalFields = {
  attachments: z.array(attachmentSchema).max(4096).optional(),
  constraints: z.array(constraintSchema).max(1024).optional(),
}
export const mechanicalCommands = [
  z.strictObject({ op: z.literal('attachment'), attachment: attachmentSchema }),
  z.strictObject({ op: z.literal('removeAttachment'), id }),
  z.strictObject({ op: z.literal('constraint'), constraint: constraintSchema }),
  z.strictObject({ op: z.literal('removeConstraint'), id }),
] as const

export type Attachment = z.infer<typeof attachmentSchema>
export type AttachmentInput = z.input<typeof attachmentSchema>
export type Anchor = z.infer<typeof pointSchema>
export type Constraint = z.infer<typeof constraintSchema>
export type ConstraintInput = z.input<typeof constraintSchema>
export type Cable = z.infer<typeof cable>
export type Pulley = z.infer<typeof pulley>
export type Aim = z.infer<typeof aim>
export type IK = z.infer<typeof ik>
export type Tether = z.infer<typeof tether>
export type MechanicalCommand = z.infer<(typeof mechanicalCommands)[number]>
