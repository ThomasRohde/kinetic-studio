import { z } from 'zod'

// Independent of the core document to avoid a circular import. Do not store
// game-specific objects or scripts on scene nodes. Custom tags are data.
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/)
const label = z.string().trim().min(1).max(128)
const length = z.number().min(1e-5).max(1e8)
const xyz = z.number().min(-1e8).max(1e8)
const vector = z.tuple([xyz, xyz, xyz])
const local = { position: vector.optional(), rotation: vector.optional() }
const proxy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('box'), size: z.tuple([length, length, length]), ...local }),
  z.strictObject({ kind: z.literal('sphere'), radius: length, ...local }),
  z.strictObject({ kind: z.literal('capsule'), radius: length, length, ...local }),
  z.strictObject({ kind: z.literal('cylinder'), radius: length, height: length, ...local }),
])
export const semanticSchema = z.strictObject({
  role: label.optional(),
  interactionId: id.optional(),
  point: vector.optional(),
  jointAxis: vector.refine((v) => v.some(Boolean), 'Use a nonzero joint axis.').optional(),
  category: id.optional(),
  // Keep the frame independently addressable, even if it is static today.
  independent: z.boolean().optional(),
  lod: z.enum(['preserve', 'near', 'medium']).optional(),
  collision: z.enum(['none', 'box', 'sphere', 'capsule', 'hull', 'compound', 'mesh', 'manual']).optional(),
  proxies: z.array(proxy).min(1).max(32).optional(),
  custom: z
    .array(z.strictObject({ key: id, value: z.union([z.string().max(512), xyz, z.boolean()]) }))
    .max(32)
    .refine((items) => new Set(items.map((i) => i.key)).size === items.length, 'Use each custom key once.')
    .optional(),
})
export type Semantic = z.infer<typeof semanticSchema>

export const profiles = ['articulated', 'runtime', 'static', 'clip', 'collision', 'bundle'] as const
export const detailLevels = ['full', 'medium', 'distant'] as const
export const collisionKinds = ['box', 'sphere', 'capsule', 'hull', 'compound', 'mesh', 'manual'] as const
const scope = z.array(id).max(12000)
export const gameActionSchema = z.strictObject({
  id,
  name: label,
  rangeSeconds: z.tuple([z.number().nonnegative(), z.number().positive()]),
  bindings: z
    .array(
      z.strictObject({
        partId: z.union([id, z.literal('$camera')]),
        property: z.enum(['position', 'quaternion', 'scale', 'deformation']),
      }),
    )
    .min(1)
    .max(12000),
  playback: z.enum(['normalized', 'once', 'loop']).default('once'),
  stop: z.enum(['rest', 'hold']).default('hold'),
  reference: z.literal('export-start').default('export-start'),
})
export type GameAction = z.output<typeof gameActionSchema>
const budget = z.int().min(1).max(Number.MAX_SAFE_INTEGER)
const severity = z.enum(['warn', 'block'])
const levelBudget = z.strictObject({
  modelDraws: budget.optional(),
  triangles: budget.optional(),
  geometryBytes: budget.optional(),
  onExceeded: severity.optional(),
  severity: z
    .strictObject({
      modelDraws: severity.optional(),
      triangles: severity.optional(),
      geometryBytes: severity.optional(),
    })
    .optional(),
})
export const optimizationSchema = z.strictObject({
  policy: z.enum(['balanced', 'low-draw', 'low-memory']).default('balanced'),
  instancing: z.enum(['auto', 'off']).default('auto'),
  budgets: z
    .strictObject({
      full: levelBudget.optional(),
      medium: levelBudget.optional(),
      distant: levelBudget.optional(),
      collision: levelBudget.optional(),
      deliveryBytes: budget.optional(),
      onExceeded: z.enum(['warn', 'block']).default('warn'),
    })
    .optional(),
})
export const gameOptionsSchema = z.strictObject({
  profile: z.enum(profiles).optional(),
  actionIds: z.array(id).min(1).max(128).optional(),
  optimization: optimizationSchema.optional(),
  aspect: z.number().min(0.1).max(10).optional(),
  fps: z.number().int().min(1).max(240).optional(),
  clipName: label.optional(),
  start: z.number().min(0).max(86400).optional(),
  end: z.number().min(0).max(86400).optional(),
  // Tolerances for fitting the *sampled* transform channels. Zero disables
  // simplification on that channel. Output uses glTF float32 precision.
  translationMm: z.number().min(0).max(1000).optional(),
  rotationDeg: z.number().min(0).max(10).optional(),
  scaleError: z.number().min(0).max(0.25).optional(),
  lod: z.enum(detailLevels).optional(),
  ratio: z.number().min(0.01).max(1).optional(),
  maxErrorMm: length.optional(),
  preserveIds: scope.optional(),
  suppressIds: scope.optional(),
  separateIds: scope.optional(),
  collision: z.enum(collisionKinds).optional(),
  collisionIds: scope.optional(),
  batchVertices: z.int().min(256).max(524288).optional(),
})
export type GameOptions = z.infer<typeof gameOptionsSchema>
export type GameProfile = (typeof profiles)[number]
export type DetailLevel = (typeof detailLevels)[number]
export type CollisionKind = (typeof collisionKinds)[number]
export type ExportContext = {
  signal: AbortSignal
  time: number
  explode?: number
  progress?: (value: number, stage: string) => void
}
