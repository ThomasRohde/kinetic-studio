import { z } from 'zod'
import { groundSchema } from '../nature/schema'

// The production clock, all distances and all angles agree with Studio's scene
// convention. Use degrees here and convert exactly once at the solver boundary.
const mm = z.number().min(-10_000_000).max(10_000_000)
const degree = z.number().min(-360).max(360)
const vector = z.tuple([mm, mm, mm])
const rotation = z.tuple([degree, degree, degree])
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a six-digit RGB colour.')
const ratio = z.number().min(0.85).max(1.15).default(1)
const mix = z.number().min(0).max(1)
const second = z.number().min(0).max(3600)
const on = z.boolean().default(true)
export const action = z.enum([
  'idle',
  'walk',
  'reach',
  'operator',
  'carry',
  'hoist',
  'receive',
  'crouch',
  'speak',
  'seated',
  'rest',
])

export const jointNames = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftLowerArm',
  'LeftHand',
  'RightShoulder',
  'RightUpperArm',
  'RightLowerArm',
  'RightHand',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'LeftFoot',
  'LeftToe',
  'RightUpperLeg',
  'RightLowerLeg',
  'RightFoot',
  'RightToe',
] as const
export type JointName = (typeof jointNames)[number]
const assignment = z.strictObject({ semantic: z.enum(jointNames), node: z.int().min(-1).max(4095) })
const socketMm = z.number().min(-400).max(400)
export const socketSchema = z.strictObject({
  // Right palm marker in the neutral, straightened wrist frame in mm.
  // The left palm reflects its X coordinate. The ankle marker is measured
  // from the grounded rest pose unless an explicit height is supplied.
  palm: z.tuple([socketMm, socketMm, socketMm]).default([-38, 0, -95]),
  ankle: z.number().min(0).max(400).optional(),
  stance: z.number().min(-1500).max(1500).default(0),
})
export const retargetSchema = z.strictObject({
  sockets: socketSchema.optional(),
  action: action.default('walk'),
  height: z.number().min(1500).max(2080).default(1780),
  weight: mix.default(1),
  inPlace: z.boolean().default(true),
  speed: z.number().min(-4).max(4).default(1),
  offset: z.number().min(-3600).max(3600).default(0),
  heading: degree.default(0),
  map: z
    .array(assignment)
    .max(jointNames.length)
    .refine(
      (rows) =>
        new Set(rows.map((r) => r.semantic)).size === rows.length &&
        new Set(rows.filter((r) => r.node >= 0).map((r) => r.node)).size ===
          rows.filter((r) => r.node >= 0).length,
      'Assign each joint and source bone once.',
    )
    .optional(),
})
export type Retarget = z.output<typeof retargetSchema>

/** Pose layers are offsets in joint-local coordinates. A pin is an absolute
 * actor-local target and owns that limb through its interval of influence. */
const poseSchema = z.strictObject({
  bone: z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,62}$/),
  rotation,
})
const cue = z.strictObject({
  time: second,
  expression: mix.optional(),
  gaze: vector.optional(),
  mouth: mix.optional(),
  blink: mix.optional(),
  leftGrip: vector.optional(),
  rightGrip: vector.optional(),
  leftCurl: mix.optional(),
  rightCurl: mix.optional(),
  weight: mix.optional(),
})
const pathPoint = z.strictObject({ time: second, position: vector, yaw: degree.optional() })
const supportPoint = z.strictObject({ time: second, position: vector, rotation })
const ordered = (values: { time: number }[]) => values.every((p, i) => i === 0 || p.time > values[i - 1].time)

const label = z.string().trim().min(1).max(64)
export const stripSchema = z
  .strictObject({
    id: z
      .string()
      .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/)
      .refine((v) => v !== 'base', 'Reserved strip identifier.'),
    name: label,
    action,
    start: second.default(0),
    duration: z.number().min(0.05).max(3600),
    trimIn: second.default(0),
    trimOut: second,
    rate: z.number().min(-4).max(4).default(1),
    loop: z.boolean().default(false),
    fadeIn: second.default(0),
    fadeOut: second.default(0),
    mask: z.enum(['body', 'upper', 'lower', 'arms', 'face']).default('body'),
    weight: mix.default(1),
    additive: z.boolean().default(false),
    inPlace: z.boolean().optional(),
    muted: z.boolean().default(false),
    events: z
      .array(z.strictObject({ name: label, time: second }))
      .max(32)
      .optional(),
  })
  .refine(
    (strip) => strip.trimOut - strip.trimIn >= 0.05 - 1e-8,
    'Choose at least 0.05 seconds of source motion.',
  )
  .refine(
    (strip) => !strip.loop || (strip.duration * Math.abs(strip.rate)) / (strip.trimOut - strip.trimIn) <= 256,
    'Choose a longer source range or reduce the rate. One strip may span up to 256 loops.',
  )
export type Strip = z.output<typeof stripSchema>

const quality = z.enum(['full', 'light', 'off']).default('full')
export const simulationSchema = z.strictObject({
  start: second.default(0),
  length: z.number().min(0.1).max(120).default(45),
  settle: z.number().min(0).max(3).default(0.35),
  pause: second.optional(),
  damping: z.number().min(0.015).max(0.45).default(0.095),
  stretch: z.number().min(0.35).max(1).default(0.94),
  bend: mix.default(0.34),
  friction: mix.default(0.5),
  thickness: z.number().min(0.1).max(10).default(3),
  wind: z.number().min(0).max(2).default(1),
})
const bakeSchema = z
  .strictObject({
    format: z.literal('fabric-1'),
    fps: z.literal(60),
    key: z.string().regex(/^[0-9a-f]{16}$/),
    checksum: z.string().regex(/^[0-9a-f]{16}$/),
    count: z.int().min(1).max(96),
    frames: z.int().min(1).max(7201),
    data: z
      .string()
      .min(8)
      .max(5_530_368)
      .regex(/^[a-zA-Z0-9+/]+={0,2}$/),
  })
  .refine((value) => value.data.length === value.count * value.frames * 8, 'Incomplete fabric samples.')
const response = {
  cloth: quality,
  simulation: simulationSchema.optional(),
  bake: bakeSchema.optional(),
}
export type FabricBake = z.output<typeof bakeSchema>
export type Simulation = z.output<typeof simulationSchema>

export const personSchema = z.strictObject({
  height: z.number().min(1500).max(2080).default(1780),
  build: z.number().min(0.75).max(1.35).default(1),
  shoulders: ratio,
  torso: ratio,
  arms: ratio,
  legs: ratio,
  head: ratio,
  face: ratio,
  jaw: ratio,
  nose: ratio,
  cheeks: ratio,
  skin: color.default('#b87754'),
  eyes: color.default('#504332'),
  hair: color.default('#342525'),
  hairstyle: z.enum(['crop', 'bun', 'ponytail', 'shaved']).default('crop'),
  suit: color.default('#ef5c19'),
  helmetColor: color.default('#faf7ed'),
  textile: z.enum(['canvas', 'waxed', 'knit']).default('canvas'),
  tape: color.default('#cfd5c7'),
  trousers: color.optional(),
  gloveColor: color.default('#a56b36'),
  bootColor: color.default('#49362d'),
  gripShape: z.enum(['round', 'point', 'pinch']).default('round'),
  fit: z.number().min(0.96).max(1.12).default(1),
  jacket: on,
  gloves: on,
  boots: on,
  helmet: on,
  tool: z.boolean().default(false),
  handProp: z.boolean().default(false),
  rig: z.enum(['standard', 'field']).default('standard'),
  action: action.default('idle'),
  stance: z.number().min(-1500).max(1500).default(0),
  speed: z.number().min(-4).max(4).default(1),
  offset: z.number().min(-3600).max(3600).default(0),
  stride: z.number().min(90).max(800).default(540),
  inPlace: z.boolean().default(false),
  gaze: vector.optional(),
  expression: mix.default(0.08),
  curl: mix.default(0.18),
  leftGrip: vector.optional(),
  rightGrip: vector.optional(),
  leftFoot: vector.optional(),
  rightFoot: vector.optional(),
  leftAnkle: rotation.optional(),
  rightAnkle: rotation.optional(),
  seat: vector.optional(),
  leftFK: z.boolean().default(false),
  rightFK: z.boolean().default(false),
  leftWrist: rotation.optional(),
  rightWrist: rotation.optional(),
  leftPole: vector.optional(),
  rightPole: vector.optional(),
  ik: mix.default(1),
  pose: z.array(poseSchema).max(96).optional(),
  presets: z
    .array(z.strictObject({ name: label, pose: z.array(poseSchema).max(96) }))
    .max(24)
    .optional(),
  strips: z
    .array(stripSchema)
    .max(16)
    .refine((s) => new Set(s.map((v) => v.id)).size === s.length, 'Assign each strip a distinct identifier.')
    .optional(),
  path: z.array(pathPoint).min(2).max(256).refine(ordered, 'Path times must increase.').optional(),
  ground: groundSchema.optional(),
  support: z.array(supportPoint).min(2).max(128).refine(ordered, 'Support times must increase.').optional(),
  cues: z.array(cue).max(512).refine(ordered, 'Cue times must increase.').optional(),
  mirror: z.boolean().default(false),
  variation: on,
  showRig: z.boolean().default(false),
  ...response,
  seed: z.int().min(0).max(2147483647).default(7),
})

export const mechanismSchema = z.strictObject({
  kind: z.enum(['valve', 'hoist']).default('valve'),
  ...response,
  valveOffset: z.number().min(-400).max(1500).default(0),
  railHeight: z.number().min(600).max(1500).default(1100),
  hoistTime: z.number().min(4).max(24).default(14),
  angle: z.number().min(-180).max(180).default(85),
})

export function motionSource(options: Retarget) {
  return personSchema.parse({
    action: options.action,
    height: options.height,
    speed: options.speed,
    offset: options.offset,
    inPlace: options.inPlace,
    stance: options.sockets?.stance ?? 0,
    cloth: 'off',
  })
}

export type Person = z.output<typeof personSchema>
export type PersonInput = z.input<typeof personSchema>
export type Mechanism = z.output<typeof mechanismSchema>
export type MechanismInput = z.input<typeof mechanismSchema>
export type Point = NonNullable<Person['leftGrip']>
export type Action = Person['action']

export const operatorPerson = personSchema.parse({ action: 'operator', tool: true })
export const operatorMechanism = mechanismSchema.parse({})
export const stationPeople = [
  personSchema.parse({
    action: 'carry',
    height: 1840,
    rig: 'field',
    build: 1.08,
    suit: '#30767a',
    jaw: 1.13,
    nose: 1.08,
    cheeks: 0.95,
    skin: '#8b5034',
    hair: '#271f1d',
    eyes: '#433429',
    seed: 39,
    helmetColor: '#f1aa27',
  }),
  personSchema.parse({
    action: 'hoist',
    height: 1640,
    build: 0.9,
    face: 0.91,
    shoulders: 0.94,
    jaw: 0.92,
    nose: 0.92,
    cheeks: 1.12,
    suit: '#df941f',
    hairstyle: 'bun',
    skin: '#de9e79',
    eyes: '#668685',
    hair: '#80482e',
    tool: true,
    seed: 72,
  }),
  personSchema.parse({
    action: 'receive',
    height: 1760,
    build: 1,
    shoulders: 1.02,
    suit: '#c94526',
    face: 1.06,
    jaw: 1.05,
    nose: 1.09,
    skin: '#b6714c',
    hair: '#5e493a',
    eyes: '#495736',
    helmetColor: '#dee6ed',
    seed: 112,
  }),
]
export const stationMechanism = mechanismSchema.parse({ kind: 'hoist' })
