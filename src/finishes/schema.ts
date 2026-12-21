import { z } from 'zod'

// Keep these serializable definitions independent of scene and rendering modules.
// The tile size is a projection recommendation in mm per repeat. Altering it
// never needs a new set of pixels.
export const finishKinds = [
  'brushedSteel',
  'brushedAluminium',
  'anodized',
  'paintedSteel',
  'powderCoat',
  'knurled',
  'machined',
  'rubber',
  'moldedPolymer',
  'stippledPolymer',
  'woven',
  'technicalFabric',
  'ripstop',
  'canvas',
  'floor',
  'concrete',
  'dust',
  'oxidation',
  'scratchedPaint',
  'camouflage',
  'plain',
] as const
export type FinishKind = (typeof finishKinds)[number]
export type FinishFamily = 'Metal' | 'Coating' | 'Polymer' | 'Textile' | 'Industrial' | 'Weathering' | 'Base'
export type FinishSpec = {
  name: string
  family: FinishFamily
  color: string
  roughness: number
  metalness: number
  tileMm: number
  normalScale: number
}

const finish = (
  name: string,
  family: FinishFamily,
  color: string,
  roughness: number,
  metalness: number,
  tileMm: number,
  normalScale = 1,
): FinishSpec => ({ name, family, color, roughness, metalness, tileMm, normalScale })

export const finishes: Record<FinishKind, FinishSpec> = {
  brushedSteel: finish('Brushed steel', 'Metal', '#bac5cd', 0.34, 0.97, 44, 0.68),
  brushedAluminium: finish('Brushed aluminium', 'Metal', '#d9dbda', 0.43, 0.95, 30, 0.56),
  anodized: finish('Anodized metal', 'Metal', '#236184', 0.32, 0.82, 40, 0.64),
  paintedSteel: finish('Painted industrial steel', 'Coating', '#d89131', 0.39, 0.06, 110, 0.75),
  powderCoat: finish('Powder-coated metal', 'Coating', '#236a6c', 0.59, 0.04, 52, 0.85),
  knurled: finish('Knurled metal', 'Metal', '#9aabb7', 0.38, 0.96, 14, 0.91),
  machined: finish('Machined metal', 'Metal', '#bec7cf', 0.29, 0.97, 56, 0.82),
  rubber: finish('Rubber', 'Polymer', '#272a2e', 0.78, 0, 42, 0.86),
  moldedPolymer: finish('Molded polymer', 'Polymer', '#5c6570', 0.48, 0, 52, 0.74),
  stippledPolymer: finish('Stippled polymer', 'Polymer', '#333940', 0.69, 0, 27, 0.88),
  woven: finish('Woven textile', 'Textile', '#8da6b6', 0.81, 0, 18, 0.85),
  technicalFabric: finish('Heavy technical fabric', 'Textile', '#40584f', 0.78, 0, 36, 0.94),
  ripstop: finish('Ripstop fabric', 'Textile', '#ca6734', 0.66, 0, 28, 0.76),
  canvas: finish('Canvas', 'Textile', '#baa587', 0.9, 0, 34, 0.97),
  floor: finish('Industrial tread plate', 'Industrial', '#778086', 0.56, 0.86, 240, 1),
  concrete: finish('Cast concrete', 'Industrial', '#9b9891', 0.88, 0, 640, 1),
  dust: finish('Mineral dust', 'Weathering', '#b59c7d', 0.94, 0, 220, 0.94),
  oxidation: finish('Oxidized steel', 'Weathering', '#7a442e', 0.78, 0.09, 170, 1),
  scratchedPaint: finish('Scratched paint', 'Weathering', '#b34c33', 0.53, 0.06, 145, 0.96),
  camouflage: finish('Camouflage', 'Coating', '#6f7855', 0.61, 0.03, 490, 0.78),
  plain: finish('Original surface', 'Base', '#b5bdcc', 0.32, 0.55, 100, 1),
}

const unit = z.number().min(0).max(1)
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a six-digit hex color.')
export const weatherStyles = ['factory', 'service', 'abandoned'] as const
export const weatherSchema = z.strictObject({
  style: z.enum(weatherStyles).optional(),
  age: unit.optional(),
  scale: z.number().min(0.25).max(4).optional(),
  color: color.optional(),
  distribution: unit.optional(),
  direction: z.number().min(-360).max(360).optional(),
  interaction: unit.optional(),
  dust: unit.optional(),
  grime: unit.optional(),
  edgeWear: unit.optional(),
  chips: unit.optional(),
  scratches: unit.optional(),
  oxidation: unit.optional(),
  fade: unit.optional(),
  oil: unit.optional(),
  deposits: unit.optional(),
})
export type Weather = z.infer<typeof weatherSchema>
export const weatherPresets: Record<(typeof weatherStyles)[number], Required<Weather>> = {
  factory: {
    style: 'factory',
    age: 1,
    scale: 1,
    color: '#b9a284',
    distribution: 0.5,
    direction: 90,
    interaction: 1,
    dust: 0,
    grime: 0,
    edgeWear: 0,
    chips: 0,
    scratches: 0,
    oxidation: 0,
    fade: 0,
    oil: 0,
    deposits: 0,
  },
  service: {
    style: 'service',
    age: 0.76,
    scale: 1,
    color: '#b4a58c',
    distribution: 0.46,
    direction: 90,
    interaction: 0.92,
    dust: 0.27,
    grime: 0.38,
    edgeWear: 0.53,
    chips: 0.33,
    scratches: 0.46,
    oxidation: 0.16,
    fade: 0.16,
    oil: 0.34,
    deposits: 0.22,
  },
  abandoned: {
    style: 'abandoned',
    age: 1,
    scale: 1,
    color: '#bc9370',
    distribution: 0.594,
    direction: 78,
    interaction: 0.91,
    dust: 0.68,
    grime: 0.69,
    edgeWear: 0.79,
    chips: 0.8,
    scratches: 0.62,
    oxidation: 0.86,
    fade: 0.76,
    oil: 0.17,
    deposits: 0.82,
  },
}
export function resolveWeather(options?: Weather): Required<Weather> {
  const resolved = { ...weatherPresets[options?.style ?? 'factory'] }
  if (options)
    for (const key of Object.keys(resolved) as (keyof Weather)[]) {
      if (options[key] !== undefined) Object.assign(resolved, { [key]: options[key] })
    }
  return resolved
}
export const proceduralSchema = z.strictObject({
  kind: z.enum(finishKinds),
  seed: z.int().min(0).max(0xffffffff).optional(),
  resolution: z.union([z.literal(128), z.literal(256), z.literal(512), z.literal(1024)]).optional(),
  color: color.optional(),
  detail: z.number().min(0).max(2).optional(),
  relief: z.number().min(0).max(2).optional(),
  weather: weatherSchema.optional(),
})
export type Procedural = z.infer<typeof proceduralSchema>
