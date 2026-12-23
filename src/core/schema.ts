import { livingSchema, climateSchema } from '../living/schema'
import { mediaSourcesSchema, modelAssetSchema } from '../living/assets/schema'
import { z } from 'zod'
import { soundSchema, soundCommands } from '../sound/schema'
import { geometrySchema } from '../geometry/schema'
import { renderingSchema } from '../render/lighting/settings'
import { mechanicalFields, mechanicalCommands } from '../mechanics/schema'
import { semanticSchema, gameActionSchema } from '../interchange/schema'
import { finishes, proceduralSchema } from '../finishes/schema'
import { bakeSchema, bodySchema, jointSchema, physicsSchema, worldPatchSchema } from '../physics/schema'
export type {
  PhysicsScene,
  PhysicsBody,
  PhysicsBodyInput,
  PhysicsWorld,
  Collider,
  ColliderInput,
  PhysicsJoint,
  PhysicsJointInput,
  PhysicsBake,
} from '../physics/schema'

export const MAX_COMMANDS = 1000
export const MAX_NODES = 12_000
export const MAX_MOTIONS = 8000
export const MAX_SELECTION_SETS = 128
export const MAX_PINS = 256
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
export const imageAssetSchema = z.strictObject({
  id: idSchema,
  name,
  sources: mediaSourcesSchema.optional(),
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  width: z.int().positive(),
  height: z.int().positive(),
  size: z.int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
})
export const audioAssetSchema = z.strictObject({
  id: idSchema,
  name,
  sources: mediaSourcesSchema.optional(),
  mime: z.enum(['audio/wav', 'audio/mpeg']),
  duration: z.number().positive().max(120),
  channels: z.int().min(1).max(2),
  sampleRate: z.int().min(8000).max(192000),
  size: z.int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
})
const projectAssetSchema = z.union([imageAssetSchema, audioAssetSchema, modelAssetSchema])
export const isAudio = (a: ProjectAsset): a is AudioAsset => 'duration' in a
export const isImage = (a: ProjectAsset): a is ImageAsset => 'width' in a
export type ModelAsset = z.infer<typeof modelAssetSchema>
export const isModel = (a: ProjectAsset): a is ModelAsset => 'model' in a
export const mapChannels = [
  'baseColor',
  'normal',
  'roughness',
  'metalness',
  'ao',
  'emissive',
  'opacity',
] as const
export const mapSchema = z.partialRecord(z.enum(mapChannels), idSchema)
const tile = value.min(0.001)
export const mappingSchema = z.strictObject({
  mode: z.enum(['box', 'planar', 'cylindrical', 'uv']),
  reliefMask: z.boolean().optional(),
  mirror: z.boolean().optional(),
  axis: axisSchema.optional(),
  size: z.tuple([tile, tile]).optional(),
  rotation: value.optional(),
  offset: z.tuple([value, value]).optional(),
})
export const materialSchema = z.strictObject({
  color: colorSchema,
  metalness: unit,
  roughness: unit,
  shared: idSchema.optional(),
  maps: mapSchema.optional(),
  mapping: mappingSchema.optional(),
  emissive: colorSchema.optional(),
  emissiveIntensity: z.number().min(0).max(16).optional(),
  normalScale: z.number().min(0).max(4).optional(),
  aoIntensity: unit.optional(),
  opacity: unit.optional(),
  mapIntensity: unit.optional(),
  clearcoat: unit.optional(),
  clearcoatRoughness: unit.optional(),
  procedural: proceduralSchema.optional(),
  transmission: unit.optional(),
  ior: z.number().min(1).max(2.333).optional(),
})
const draftMaterial = materialSchema.partial({ color: true, metalness: true, roughness: true })
function defaults(m: z.output<typeof draftMaterial>) {
  const spec = finishes[m.procedural?.kind ?? 'plain']
  return {
    ...m,
    color: m.color ?? m.procedural?.color ?? spec.color,
    metalness: m.metalness ?? spec.metalness,
    roughness: m.roughness ?? spec.roughness,
  }
}
const materialInput = draftMaterial.transform(defaults)
const namedMaterial = materialSchema.extend({ shared: idSchema })
export const regionName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z_0-9]{0,255}$/, 'Use the exact Sculta part name.')
  .refine((k) => k !== '__proto__', 'Choose another region name.')
export const regionAssignments = z
  .record(regionName, idSchema)
  .refine((o) => Object.keys(o).length <= 1024, 'Use up to 1,024 regions per solid.')
export const shadingSchema = z.strictObject({
  mode: z.enum(['flat', 'smooth', 'source']),
  crease: z.number().min(0).max(180).optional(),
})
const surfaceLinks = {
  semantic: semanticSchema.optional(),
  regions: regionAssignments.optional(),
  shading: shadingSchema.optional(),
  materialId: idSchema.optional(),
  inheritMaterial: z.literal(true).optional(),
  mirror: axisSchema.optional(),
}
export const cameraSchema = z.strictObject({
  position: vec3Schema,
  target: vec3Schema,
  projection: z.enum(['perspective', 'orthographic']),
  fov: z.number().min(5).max(150),
})
export const shotSchema = z.strictObject({
  id: idSchema,
  name,
  start: time,
  end: time,
  from: cameraSchema,
  to: cameraSchema.optional(),
  transition: z.enum(['cut', 'linear', 'smooth']).optional(),
  follow: z
    .strictObject({
      ids: z.array(idSchema).min(1).max(8),
      mode: z.enum(['dolly', 'aim', 'group']),
      anchor: z
        .enum(['body', 'Head', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot', 'Hips', 'load', 'origin'])
        .optional(),
      offset: vec3Schema.optional(),
      radius: z.number().min(0).max(10000000).optional(),
    })
    .optional(),
})
export type CameraShot = z.infer<typeof shotSchema>
const bookmarkSchema = z.strictObject({ id: idSchema, name, camera: cameraSchema })
export const selectionSetSchema = z.strictObject({
  id: idSchema,
  name,
  ids: z.array(idSchema).min(1).max(MAX_NODES),
})
export const pinSchema = z.strictObject({
  id: idSchema,
  name,
  targetId: idSchema,
  point: vec3Schema,
  normal: vec3Schema,
  camera: cameraSchema,
  invalidated: z.boolean().optional(),
})
export const MAX_FITS = 256
/** Two parts that touch or overlap by design. Clearance checks still measure
 * them and report an overlap that is larger than permitted. */
export const fitSchema = z.strictObject({
  id: idSchema,
  a: idSchema,
  b: idSchema,
  kind: z.enum(['pin', 'slide', 'press', 'mesh']),
  overlap: z.number().min(0).max(1000).default(0.05),
})
export const lightingSchema = z.strictObject({
  rendering: renderingSchema.optional(),
  environment: z.enum(['studio', 'showroom', 'darkRim', 'warm']).optional(),
  envIntensity: z.number().min(0).max(20).optional(),
  elevation: z.number().min(0).max(89).optional(),
  exposure: z.number().min(0.05).max(5).optional(),
  bloom: z
    .strictObject({
      enabled: z.boolean(),
      strength: z.number().min(0).max(1.5).optional(),
      threshold: z.number().min(0.1).max(16).optional(),
    })
    .optional(),
  intensity: z.number().min(0).max(20),
  azimuth: value,
  background: colorSchema,
  shadows: z.boolean(),
})
export const timelineSchema = z.strictObject({
  actions: z.array(gameActionSchema).max(128).optional(),
  duration: z.number().min(0.01).max(MAX_TIME),
  fps: z.number().int().min(1).max(240),
  loop: z.boolean(),
  loopRange: z.tuple([time, time]).nullable().optional(),
})
export const nodeSchema = z.strictObject({
  id: idSchema,
  name,
  parentId: idSchema.nullable(),
  visible: z.boolean(),
  ...transformSchema.shape,
  living: livingSchema.optional(),
  geometry: geometrySchema.nullable(),
  sourceId: idSchema.nullable().optional(),
  material: materialSchema.nullable(),
  ...surfaceLinks,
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
  living: livingSchema.optional(),
  geometry: geometrySchema.nullable().default(null),
  sourceId: idSchema.nullable().optional(),
  material: materialInput.nullable().optional(),
  ...surfaceLinks,
})
export const patchNodeSchema = nodeSchema.omit({ id: true }).partial().extend({
  semantic: semanticSchema.nullable().optional(),
  regions: regionAssignments.nullable().optional(),
  shading: shadingSchema.nullable().optional(),
  material: materialSchema.partial().nullable().optional(),
  materialId: idSchema.nullable().optional(),
  mirror: axisSchema.nullable().optional(),
})

export const curves = [
  'linear',
  'step',
  'smooth',
  'easeIn',
  'easeOut',
  'easeInOut',
  'backIn',
  'backOut',
  'settle',
  'bezier',
  'spline',
] as const
const control = z.number().min(-2).max(3)
export const keySchema = z
  .strictObject({
    time,
    value: z.union([value, vec3Schema]),
    interpolation: z.enum(curves).optional(),
    bezier: z.tuple([unit, control, unit, control]).optional(),
  })
  .transform((k) => ({
    ...k,
    interpolation: k.interpolation ?? (k.bezier ? ('bezier' as const) : ('linear' as const)),
  }))
export const pingPongSchema = z.strictObject({
  start: time.optional(),
  hold: z.tuple([time, time]),
  returnEnd: time,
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
    axis: axisSchema.optional(),
    pingPong: pingPongSchema.optional(),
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
    reverse: z.boolean().optional(),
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

const definitionSchema = z.strictObject({ id: idSchema, rootId: idSchema })
const occurrenceProperties = {
  definitionId: idSchema,
  mirror: axisSchema.optional(),
  phase: value.optional(),
  materials: z.record(idSchema, idSchema).optional(),
  regions: z.record(idSchema, regionAssignments).optional(),
  parameters: z
    .record(idSchema, z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), value))
    .optional(),
  drivers: z.record(idSchema, idSchema).optional(),
  visibility: z.record(idSchema, z.boolean()).optional(),
}
export const occurrenceSchema = z.strictObject({ id: idSchema, ...occurrenceProperties })
export type Occurrence = z.infer<typeof occurrenceSchema>
const assemblyCommands = [
  definitionSchema.extend({ op: z.literal('defineAssembly') }),
  z.strictObject({ op: z.literal('undefineAssembly'), id: idSchema }),
  occurrenceSchema.extend({
    op: z.literal('instantiate'),
    name: name.optional(),
    parentId: idSchema.nullish(),
    visible: z.boolean().optional(),
    ...transformSchema.partial().shape,
  }),
  z.strictObject({
    op: z.literal('occurrence'),
    id: idSchema,
    patch: z.strictObject(occurrenceProperties).partial().extend({ mirror: axisSchema.nullish() }),
  }),
  z.strictObject({ op: z.literal('detachAssembly'), id: idSchema }),
  z.strictObject({
    op: z.literal('patchSource'),
    id: idSchema,
    definition: z
      .string()
      .regex(/^[a-zA-Z_]\w{0,95}$/)
      .optional(),
    offset: z.int().min(0).max(1_000_000).optional(),
    find: z.string().min(1).max(65_536),
    replaceWith: z.string().max(65_536),
  }),
] as const
export type AssemblyCommand = z.output<(typeof assemblyCommands)[number]>

export const documentSchema = z.strictObject({
  format: z.literal('kinetic'),
  version: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  climate: climateSchema.optional(),
  ...mechanicalFields,
  assemblies: z.array(definitionSchema).max(512).optional(),
  occurrences: z.array(occurrenceSchema).max(2048).optional(),
  shots: z.array(shotSchema).max(256).optional(),
  bookmarks: z.array(bookmarkSchema).max(128).optional(),
  units: z.literal('mm'),
  id: idSchema,
  name,
  revision: z.number().int().nonnegative(),
  nodes: z.array(nodeSchema).max(MAX_NODES),
  materials: z.array(namedMaterial).max(MAX_NODES).optional(),
  motions: z.array(motionSchema).max(MAX_MOTIONS),
  camera: cameraSchema,
  lighting: lightingSchema,
  timeline: timelineSchema,
  selection: z.array(idSchema).max(MAX_NODES),
  selectionSets: z.array(selectionSetSchema).max(MAX_SELECTION_SETS).optional(),
  pins: z.array(pinSchema).max(MAX_PINS).optional(),
  fits: z.array(fitSchema).max(MAX_FITS).optional(),
  assets: z.array(projectAssetSchema).max(64).optional(),
  physics: physicsSchema.optional(),
  sound: soundSchema.optional(),
})
export const commandSchema = z.discriminatedUnion('op', [
  ...assemblyCommands,
  ...mechanicalCommands,
  z.strictObject({ op: z.literal('shot'), shot: shotSchema }),
  z.strictObject({ op: z.literal('removeShot'), id: idSchema }),
  z.strictObject({ op: z.literal('bookmark'), bookmark: bookmarkSchema }),
  z.strictObject({ op: z.literal('removeBookmark'), id: idSchema }),
  ...soundCommands,
  z.strictObject({ op: z.literal('climate'), climate: climateSchema }),
  z.strictObject({ op: z.literal('create'), node: createNodeSchema }),
  z.strictObject({ op: z.literal('update'), id: idSchema, patch: patchNodeSchema }),
  z.strictObject({ op: z.literal('reparent'), id: idSchema, parentId: idSchema.nullable() }),
  z.strictObject({ op: z.literal('remove'), id: idSchema, propagate: z.boolean().optional() }),
  z.strictObject({
    op: z.literal('material'),
    id: idSchema,
    material: draftMaterial.omit({ shared: true }).transform(defaults),
    replace: z.boolean().optional(),
  }),
  z.strictObject({ op: z.literal('removeMaterial'), id: idSchema }),
  z.strictObject({
    op: z.literal('region'),
    id: idSchema,
    part: regionName,
    materialId: idSchema.nullable(),
  }),
  z.strictObject({ op: z.literal('motion'), motion: motionSchema }),
  z.strictObject({ op: z.literal('removeMotion'), id: idSchema }),
  z.strictObject({ op: z.literal('select'), ids: z.array(idSchema).max(MAX_NODES) }),
  z.strictObject({
    op: z.literal('visibility'),
    ids: z.array(idSchema).max(MAX_NODES),
    mode: z.enum(['show', 'hide', 'isolate', 'all']),
  }),
  z.strictObject({ op: z.literal('camera'), patch: cameraSchema.partial() }),
  z.strictObject({
    op: z.literal('lighting'),
    patch: lightingSchema.partial().extend({ rendering: renderingSchema.nullish() }),
  }),
  z.strictObject({ op: z.literal('timeline'), patch: timelineSchema.partial() }),
  z.strictObject({ op: z.literal('rename'), name }),
  z.strictObject({ op: z.literal('selectionSet'), set: selectionSetSchema }),
  z.strictObject({ op: z.literal('removeSet'), id: idSchema }),
  z.strictObject({ op: z.literal('pin'), pin: pinSchema }),
  z.strictObject({ op: z.literal('removePin'), id: idSchema }),
  z.strictObject({ op: z.literal('fit'), fit: fitSchema }),
  z.strictObject({ op: z.literal('removeFit'), id: idSchema }),
  z.strictObject({ op: z.literal('asset'), asset: projectAssetSchema }),
  z.strictObject({ op: z.literal('removeAsset'), id: idSchema }),
  z.strictObject({
    op: z.literal('finish'),
    ids: z.array(idSchema).min(1).max(MAX_NODES),
    material: materialInput.nullable().optional(),
    materialId: idSchema.optional(),
  }),
  z.strictObject({ op: z.literal('physics'), patch: worldPatchSchema }),
  z.strictObject({ op: z.literal('body'), body: bodySchema }),
  z.strictObject({ op: z.literal('removeBody'), targetId: idSchema }),
  z.strictObject({ op: z.literal('joint'), joint: jointSchema }),
  z.strictObject({ op: z.literal('removeJoint'), id: idSchema }),
  z.strictObject({ op: z.literal('bake'), bake: bakeSchema.nullable() }),
])
export const commandsSchema = z.array(commandSchema).min(1).max(MAX_COMMANDS)

export type Vec3 = z.infer<typeof vec3Schema>
export type Axis = z.infer<typeof axisSchema>
export type Transform = z.infer<typeof transformSchema>
export type Camera = z.infer<typeof cameraSchema>
export type Lighting = z.infer<typeof lightingSchema>
export type Material = z.infer<typeof materialSchema>
export type ImageAsset = z.infer<typeof imageAssetSchema>
export type AudioAsset = z.infer<typeof audioAssetSchema>
export type ProjectAsset = z.infer<typeof projectAssetSchema>
export type Mapping = z.infer<typeof mappingSchema>
export type MapChannel = (typeof mapChannels)[number]
export type SelectionSet = z.infer<typeof selectionSetSchema>
export type Pin = z.infer<typeof pinSchema>
export type Timeline = z.infer<typeof timelineSchema>
export type SceneNode = z.infer<typeof nodeSchema>
export type NodeInput = z.input<typeof createNodeSchema>
export type NodePatch = z.input<typeof patchNodeSchema>
export type Keyframe = z.infer<typeof keySchema>
export type PingPong = z.infer<typeof pingPongSchema>
export type KeysTrack = Extract<Motion, { kind: 'keys' }>
export type Motion = z.infer<typeof motionSchema>
export type MotionInput = z.input<typeof motionSchema>
export type Command = z.input<typeof commandSchema>
export type ParsedCommand = z.output<typeof commandSchema>
export type SceneDocument = z.infer<typeof documentSchema>
