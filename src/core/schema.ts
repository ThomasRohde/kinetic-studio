import { z } from 'zod'
import { geometrySchema } from '../geometry/schema'

export const MAX_COMMANDS = 1000
export const MAX_NODES = 4000
export const MAX_MOTIONS = 8000
export const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024
export const MAX_TIME = 86400
export const CAMERA_ID = '$camera'

const name = z.string().trim().min(1).max(128)
export const idSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/,
    'Use 1–96 letters, digits, dot, colon, underscore or hyphen, starting with a letter or digit',
  )
const value = z.number().min(-1e8).max(1e8)
const scale = z.number().min(0.00001).max(10000)
const time = z.number().min(0).max(MAX_TIME)
const unit = z.number().min(0).max(1)
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex color such as #e8ab57')
export const vec3Schema = z.tuple([value, value, value])
export const axisSchema = z.enum(['x', 'y', 'z'])
export const transformSchema = z.strictObject({
  position: vec3Schema,
  rotation: vec3Schema,
  scale: z.tuple([scale, scale, scale]),
  pivot: vec3Schema,
})
export const materialSchema = z.strictObject({
  color: colorSchema,
  metalness: unit,
  roughness: unit,
})
const materialInput = z.strictObject({
  color: colorSchema.default('#b5bdcc'),
  metalness: unit.default(0.55),
  roughness: unit.default(0.32),
})
export const cameraSchema = z.strictObject({
  position: vec3Schema,
  target: vec3Schema,
  projection: z.enum(['perspective', 'orthographic']),
  fov: z.number().min(5).max(150),
})
export const lightingSchema = z.strictObject({
  intensity: z.number().min(0).max(20),
  azimuth: value,
  background: colorSchema,
  shadows: z.boolean(),
})
export const timelineSchema = z.strictObject({
  duration: z.number().min(0.01).max(MAX_TIME),
  fps: z.number().int().min(1).max(240),
  loop: z.boolean(),
})
export const nodeSchema = z.strictObject({
  id: idSchema,
  name,
  parentId: idSchema.nullable(),
  visible: z.boolean(),
  ...transformSchema.shape,
  geometry: geometrySchema.nullable(),
  sourceId: idSchema.nullable().optional(),
  material: materialSchema.nullable(),
})
export const createNodeSchema = z.strictObject({
  id: idSchema,
  name,
  parentId: idSchema.nullable().default(null),
  visible: z.boolean().default(true),
  position: vec3Schema.default([0, 0, 0]),
  rotation: vec3Schema.default([0, 0, 0]),
  scale: transformSchema.shape.scale.default([1, 1, 1]),
  pivot: vec3Schema.default([0, 0, 0]),
  geometry: geometrySchema.nullable().default(null),
  sourceId: idSchema.nullable().optional(),
  material: materialInput.nullable().default(null),
})
export const patchNodeSchema = nodeSchema.omit({ id: true }).partial().extend({
  material: materialSchema.partial().nullable().optional(),
})

export const keySchema = z.strictObject({
  time,
  value,
  interpolation: z.enum(['linear', 'smooth', 'step']).default('linear'),
})
const base = { id: idSchema, targetId: idSchema, enabled: z.boolean().default(true) }
const angular = { ...base, axis: axisSchema.default('z'), phase: value.default(0) }
const driven = { ...angular, sourceId: idSchema, sourceAxis: axisSchema.optional() }
const toothCount = z.number().int().min(1).max(100000)
export const motionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('keys'),
    targetId: z.union([idSchema, z.literal(CAMERA_ID)]),
    axis: axisSchema,
    property: z.enum(['position', 'rotation', 'scale', 'cameraPosition', 'cameraTarget']),
    keys: z.array(keySchema).min(1).max(4096),
  }),
  z.strictObject({ ...angular, kind: z.literal('spin'), speed: value }),
  z.strictObject({
    ...angular,
    kind: z.literal('oscillate'),
    property: z.enum(['position', 'rotation']).default('rotation'),
    amplitude: value,
    frequency: z.number().min(0).max(10000),
  }),
  z.strictObject({ ...driven, kind: z.literal('link'), ratio: value }),
  z.strictObject({
    ...driven,
    kind: z.literal('gear'),
    sourceTeeth: toothCount,
    teeth: toothCount,
    internal: z.boolean().default(false),
    carrierId: idSchema.optional(),
  }),
  z.strictObject({
    ...driven,
    kind: z.literal('crank'),
    radius: value.positive(),
    rodLength: value.positive(),
  }),
  z.strictObject({ ...angular, kind: z.literal('orbit'), pivot: vec3Schema, speed: value }),
  z.strictObject({
    ...base,
    kind: z.literal('explode'),
    offset: vec3Schema,
    start: time.optional(),
    end: time.optional(),
  }),
])

export const documentSchema = z.strictObject({
  format: z.literal('kinetic'),
  version: z.literal(1),
  units: z.literal('mm'),
  id: idSchema,
  name,
  revision: z.number().int().nonnegative(),
  nodes: z.array(nodeSchema).max(MAX_NODES),
  motions: z.array(motionSchema).max(MAX_MOTIONS),
  camera: cameraSchema,
  lighting: lightingSchema,
  timeline: timelineSchema,
  selection: z.array(idSchema).max(MAX_NODES),
})
export const commandSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), node: createNodeSchema }),
  z.strictObject({ op: z.literal('update'), id: idSchema, patch: patchNodeSchema }),
  z.strictObject({ op: z.literal('remove'), id: idSchema }),
  z.strictObject({ op: z.literal('motion'), motion: motionSchema }),
  z.strictObject({ op: z.literal('removeMotion'), id: idSchema }),
  z.strictObject({ op: z.literal('select'), ids: z.array(idSchema).max(MAX_NODES) }),
  z.strictObject({ op: z.literal('camera'), patch: cameraSchema.partial() }),
  z.strictObject({ op: z.literal('lighting'), patch: lightingSchema.partial() }),
  z.strictObject({ op: z.literal('timeline'), patch: timelineSchema.partial() }),
  z.strictObject({ op: z.literal('rename'), name }),
])
export const commandsSchema = z.array(commandSchema).min(1).max(MAX_COMMANDS)

export type Vec3 = z.infer<typeof vec3Schema>
export type Axis = z.infer<typeof axisSchema>
export type Transform = z.infer<typeof transformSchema>
export type Camera = z.infer<typeof cameraSchema>
export type Lighting = z.infer<typeof lightingSchema>
export type Material = z.infer<typeof materialSchema>
export type Timeline = z.infer<typeof timelineSchema>
export type SceneNode = z.infer<typeof nodeSchema>
export type NodeInput = z.input<typeof createNodeSchema>
export type NodePatch = z.input<typeof patchNodeSchema>
export type Keyframe = z.infer<typeof keySchema>
export type Motion = z.infer<typeof motionSchema>
export type MotionInput = z.input<typeof motionSchema>
export type Command = z.input<typeof commandSchema>
export type ParsedCommand = z.output<typeof commandSchema>
export type SceneDocument = z.infer<typeof documentSchema>
