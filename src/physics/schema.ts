import { z } from 'zod'

// Keep this module independent of core/schema. The core file imports these
// schemas for both portable projects and the human/agent command union.
export const MAX_BODIES = 128
export const MAX_COLLIDERS = 512
export const MAX_JOINTS = 64
export const MAX_STEPS = 14_400
export const MAX_POSES = 48_000
export const MAX_MESH_TRIANGLES = 100_000
export const MAX_CONTACTS = 2_048
export const MAX_ACOUSTIC_PAIRS = 8_192
export const MAX_ACOUSTIC_FRAMES = 64_000
export const ACOUSTIC_STRIDE = 12
export const MAX_RUN_MS = 30_000

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/)
const coordinate = z.number().min(-100_000).max(100_000)
const length = z.number().min(0.01).max(100_000)
const vector = z.tuple([coordinate, coordinate, coordinate])
const zero = () => vector.default([0, 0, 0])
const hz = z.literal([60, 120, 240])
export const worldPatchSchema = z.strictObject({ enabled: z.boolean(), gravity: vector, hz }).partial()
export const worldSchema = z.strictObject({
  enabled: z.boolean().default(true),
  gravity: vector.default([0, 0, -9810]),
  hz: hz.default(120),
})

const local = { offset: zero(), rotation: zero() }
export const colliderSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('box'), size: z.tuple([length, length, length]), ...local }),
  z.strictObject({ kind: z.literal('sphere'), radius: length, ...local }),
  z.strictObject({ kind: z.literal('cylinder'), radius: length, height: length, ...local }),
  z.strictObject({ kind: z.literal('mesh') }),
])

export const bodySchema = z.strictObject({
  targetId: id,
  type: z.enum(['fixed', 'dynamic', 'kinematic']),
  colliders: z.array(colliderSchema).min(1).max(MAX_COLLIDERS),
  mass: z.number().min(0.000001).max(10_000).default(0.1),
  friction: z.number().min(0).max(5).default(0.5),
  restitution: z.number().min(0).max(1).default(0.1),
  linearVelocity: zero(),
  angularVelocity: zero(),
  impulse: zero(),
  linearDamping: z.number().min(0).max(100).default(0),
  angularDamping: z.number().min(0).max(100).default(0),
  ccd: z.boolean().default(true),
})

export const jointSchema = z.strictObject({
  id,
  kind: z.enum(['hinge', 'slider']),
  a: id,
  b: id,
  anchorA: zero(),
  anchorB: zero(),
  axis: vector.default([0, 0, 1]),
  limits: z.tuple([coordinate, coordinate]).optional(),
})

const colliderIndex = z
  .int()
  .min(0)
  .max(MAX_COLLIDERS - 1)
export const acousticSchema = z.strictObject({
  version: z.literal(1),
  pairs: z
    .array(z.strictObject({ a: id, b: id, colliderA: colliderIndex, colliderB: colliderIndex }))
    .max(MAX_ACOUSTIC_PAIRS),
  values: z.array(z.int()).max(MAX_ACOUSTIC_FRAMES * ACOUSTIC_STRIDE),
  overflow: z
    .int()
    .min(0)
    .max((MAX_STEPS * MAX_COLLIDERS * (MAX_COLLIDERS - 1)) / 2),
})

// Each track is a dense sequence [local x, y, z, quaternion x, y, z, w].
// The initial sample is included, so N steps always produce N + 1 poses.
const recorded = z.number().min(-1e8).max(1e8)
export const bakeSchema = z.strictObject({
  hz,
  steps: z.int().min(1).max(MAX_STEPS),
  acoustic: acousticSchema.optional(),
  tracks: z
    .array(
      z.strictObject({
        targetId: id,
        values: z
          .array(recorded)
          .min(14)
          .max((MAX_STEPS + 1) * 7),
      }),
    )
    .min(1)
    .max(MAX_BODIES),
})
export const physicsSchema = worldSchema.extend({
  bodies: z.array(bodySchema).max(MAX_BODIES).default([]),
  joints: z.array(jointSchema).max(MAX_JOINTS).default([]),
  bake: bakeSchema.optional(),
})

export type PhysicsWorld = z.output<typeof worldSchema>
export type PhysicsWorldInput = z.input<typeof worldSchema>
export type PhysicsBody = z.output<typeof bodySchema>
export type PhysicsBodyInput = z.input<typeof bodySchema>
export type PhysicsJoint = z.output<typeof jointSchema>
export type PhysicsJointInput = z.input<typeof jointSchema>
export type Collider = z.output<typeof colliderSchema>
export type ColliderInput = z.input<typeof colliderSchema>
export type PhysicsBake = z.output<typeof bakeSchema>
export type AcousticRecording = z.output<typeof acousticSchema>
export type AcousticPair = AcousticRecording['pairs'][number]
export type PhysicsBakeInput = z.input<typeof bakeSchema>
export type PhysicsScene = z.output<typeof physicsSchema>
export type PhysicsSceneInput = z.input<typeof physicsSchema>
