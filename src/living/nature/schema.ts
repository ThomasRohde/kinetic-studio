import { z } from 'zod'

// The validator and migration path must work without the renderer.
const unit = z.number().min(0).max(1)
const distance = z.number().min(0).max(2_000_000)
const coordinate = z.number().min(-2_000_000).max(2_000_000)
const seedValue = z.int().min(0).max(0x7fffffff)
const seed = seedValue.default(1789)
const quality = z.enum(['draft', 'standard', 'hero']).default('standard')
const season = z.enum(['spring', 'summer', 'autumn', 'winter']).default('summer')
const plant = z.enum(['birch', 'pine', 'oak', 'shrub', 'grass', 'rock'])
const windResponse = z.number().min(0).max(2).default(1)
const angle = z.number().min(-360).max(360)
const point = z.tuple([coordinate, coordinate])
const tint = z.string().regex(/^#[0-9a-f]{6}$/i)
const branchEdit = z.strictObject({
  index: z.int().min(0).max(47),
  azimuth: angle.optional(),
  elevation: z.number().min(-75).max(85).optional(),
  length: z.number().min(0).max(2).optional(),
})
const height = z.number().min(20).max(60000)
const diameter = z.number().min(1).max(4500)
const taper = z.number().min(0.25).max(2.5)
const branches = z.int().min(1).max(48)
const crown = z.number().min(0.15).max(2)
const lean = z.number().min(-30).max(30)
const density = z.number().min(0).max(2)
const leafShape = z.enum(['natural', 'round', 'lance'])
const edits = z.array(branchEdit).max(48)
export const treeSchema = z.strictObject({
  species: plant.default('birch'),
  seed,
  age: z.number().min(0.05).max(1).default(1),
  height: height.default(11400),
  diameter: diameter.default(350),
  taper: taper.default(0.97),
  branches: branches.default(24),
  crown: crown.default(1),
  lean: lean.default(1),
  density: density.default(1),
  leafShape: leafShape.default('natural'),
  bark: tint.optional(),
  foliage: tint.optional(),
  tone: z.tuple([unit, unit, unit]).optional(),
  season,
  windResponse,
  quality,
  branchEdits: edits.default([]),
  // User paths are local millimetres. Radius 0 is a collapsed tip.
  stem: z
    .array(z.tuple([coordinate, coordinate, coordinate, distance]))
    .min(2)
    .max(64)
    .optional(),
})
// A family changes the shared mesh, never the positions, instance colour
// or placement stream. Omitted values keep each family's own defaults.
export const speciesStyleSchema = z.strictObject({
  seed: seedValue.optional(),
  height: height.optional(),
  diameter: diameter.optional(),
  taper: taper.optional(),
  branches: branches.optional(),
  crown: crown.optional(),
  lean: lean.optional(),
  density: density.optional(),
  leafShape: leafShape.optional(),
  bark: tint.optional(),
  foliage: tint.optional(),
  branchEdits: edits.optional(),
})
const styles = z.strictObject({
  birch: speciesStyleSchema.optional(),
  oak: speciesStyleSchema.optional(),
  pine: speciesStyleSchema.optional(),
})
const layer = z.enum(['all', 'tree', 'cover', 'rock'])
export const maxDensitySegments = 64
const densityMask = z.strictObject({
  path: z
    .array(point)
    .min(1)
    .max(maxDensitySegments + 1),
  radius: z.number().min(1).max(2_000_000),
  layer,
  retain: unit,
  falloff: unit,
})
export type DensityMask = z.output<typeof densityMask>
export type SpeciesStyle = z.output<typeof speciesStyleSchema>
export type TreeFamily = keyof z.output<typeof styles>
export function segmentCount(masks: DensityMask[] = []) {
  return masks.reduce((sum, m) => sum + Math.max(1, m.path.length - 1), 0)
}
const exclusion = z.strictObject({
  center: point,
  radius: distance,
  layer: layer.default('all'),
  // A second endpoint turns the circle into a swept corridor.
  to: point.optional(),
})
const override = z.strictObject({
  id: z.string().regex(/^(tree|cover|rock)-\d{1,6}$/),
  position: point.optional(),
  rotation: angle.optional(),
  scale: z.number().min(0.01).max(16).optional(),
  species: plant.optional(),
  variant: z.int().min(0).max(3).optional(),
  removed: z.boolean().default(false),
  locked: z.boolean().default(false),
})
const hill = z.strictObject({
  center: point,
  radius: z.number().min(10).max(1_000_000),
  delta: coordinate,
})
const shape = {
  preset: z.enum(['meadow', 'woodland', 'industrial']).default('woodland'),
  seed,
  width: z.number().min(1000).max(2_000_000).default(120000),
  depth: z.number().min(1000).max(2_000_000).default(100000),
  relief: distance.default(2800),
  slope: z.number().min(-30).max(30).default(0),
  smoothing: unit.default(0.55),
  hills: z.array(hill).max(32).default([]),
  levelWidth: distance.default(0),
  levelDepth: distance.default(0),
  obstacle: z.tuple([coordinate, coordinate, distance]).optional(),
}
export const groundSchema = z.strictObject(shape)
export const terrainSchema = z.strictObject({
  ...shape,
  season,
  quality,
  windResponse,
  trees: z.int().min(0).max(3000).default(235),
  groundCover: z.int().min(0).max(100000).default(14000),
  rocks: z.int().min(0).max(3000).default(140),
  spacing: distance.default(2350),
  pathWidth: distance.default(0),
  speciesWeights: z
    .tuple([unit, unit, unit])
    .refine((w) => w.some((v) => v > 0), 'Give at least one tree species a positive weight.')
    .default([0.51, 0.41, 0.08]),
  scaleRange: z.tuple([z.number().min(0.05).max(3), z.number().min(0.05).max(3)]).default([0.45, 1.3]),
  rotationRange: z.tuple([angle, angle]).default([0, 360]),
  exclusions: z.array(exclusion).max(64).default([]),
  overrides: z.array(override).max(512).default([]),
  speciesStyles: styles.optional(),
  densityMasks: z
    .array(densityMask)
    .max(maxDensitySegments)
    .refine(
      (m) => segmentCount(m) <= maxDensitySegments,
      'A landscape can contain at most 64 thinning circles or segments.',
    )
    .optional(),
})
const duration = z.number().min(0.25).max(86400).default(36)
const species = z.enum(['redDeer', 'elk'])
const strides = {
  hoofOffset: z.number().min(-150).max(150).default(0),
  showContacts: z.boolean().default(false),
  showTrails: z.boolean().default(false),
  path: z.array(point).min(2).max(64).optional(),
}
const member = z.strictObject({
  index: z.int().min(0).max(127),
  species: species.optional(),
  offset: point.optional(),
  phase: unit.optional(),
  scale: z.number().min(0.55).max(1.5).optional(),
  removed: z.boolean().default(false),
})
export const herdSchema = z.strictObject({
  ...strides,
  species: species.default('redDeer'),
  seed,
  count: z.int().min(1).max(128).default(24),
  duration,
  distance: distance.default(42000),
  spread: z.number().min(0.6).max(3).default(1),
  response: z.number().min(0).max(6).default(1.9),
  responseDistance: z.number().min(100).max(2_000_000).optional(),
  hero: z.int().min(0).max(127).default(0),
  synchronized: z.boolean().default(false),
  quality,
  terrain: groundSchema.optional(),
  overrides: z.array(member).max(128).default([]),
})
export const animalSchema = z
  .strictObject({
    ...strides,
    species: z.enum(['redDeer', 'elk', 'raven']).default('redDeer'),
    seed,
    motion: z.enum(['idle', 'graze', 'walk', 'run', 'fly', 'journey']).default('idle'),
    duration: z.number().min(0.25).max(86400).default(6),
    distance: distance.default(8000),
    takeoff: z.number().min(0).max(86400).default(1.4),
    climb: coordinate.default(3600),
    scale: z.number().min(0.2).max(3).default(1),
    quality,
    terrain: groundSchema.optional(),
  })
  .refine((o) => (o.species === 'raven' ? o.motion === 'idle' || o.motion === 'fly' : o.motion !== 'fly'), {
    path: ['motion'],
    message: 'A raven can perch (idle) or fly. Choose a ground motion for a deer or elk.',
  })
export type Tree = z.output<typeof treeSchema>
export type Terrain = z.output<typeof terrainSchema>
export type Ground = z.output<typeof groundSchema>
export type Herd = z.output<typeof herdSchema>
export type Animal = z.output<typeof animalSchema>
export type TreeInput = z.input<typeof treeSchema>
export type TerrainInput = z.input<typeof terrainSchema>
export type HerdInput = z.input<typeof herdSchema>
export type AnimalInput = z.input<typeof animalSchema>
export type Species = Tree['species']
export type Quality = Tree['quality']
export type V3 = [number, number, number]
export type V2 = [number, number]

/** Copy the support geometry alone, with fresh arrays and no planting metadata. */
export function groundRecipe(input: TerrainInput): Ground {
  const o = terrainSchema.parse(input)
  return groundSchema.parse(Object.fromEntries(Object.keys(shape).map((k) => [k, o[k as keyof Ground]])))
}

// A shared surface recipe keeps the population and visible terrain in register.
const moor = {
  preset: 'meadow',
  seed: 607,
  width: 134000,
  depth: 118000,
  relief: 2400,
  slope: -3.6,
  smoothing: 0.76,
  obstacle: [-1200, 0, 3200],
  hills: [
    { center: [26000, -9100], radius: 27100, delta: 5100 },
    { center: [-25200, 12800], radius: 21500, delta: 5800 },
  ],
} satisfies z.input<typeof groundSchema>
export const herdLandscape: TerrainInput = {
  ...moor,
  trees: 320,
  groundCover: 39000,
  rocks: 240,
  season: 'autumn',
  speciesWeights: [0.43, 0.5, 0.07],
  spacing: 2750,
}
export const herdPopulation: HerdInput = {
  seed: 742,
  species: 'redDeer',
  terrain: moor,
  count: 24,
  duration: 36,
  distance: 42000,
}
export const industrialWoodland: TerrainInput = {
  preset: 'industrial',
  seed: 516,
  trees: 1050,
  groundCover: 53600,
  rocks: 670,
  width: 450000,
  depth: 330000,
  levelWidth: 210000,
  levelDepth: 53000,
  relief: 11000,
  smoothing: 0.45,
  spacing: 4200,
  speciesWeights: [0.58, 0.42, 0],
}
export const flight: AnimalInput = {
  species: 'raven',
  seed: 37,
  motion: 'fly',
  duration: 78,
  takeoff: 44,
  distance: 146000,
  climb: 21000,
}
