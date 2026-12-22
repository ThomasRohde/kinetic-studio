import { z } from 'zod'
import { modelSchema } from './assets/schema'
import { personSchema, mechanismSchema } from './people/schema'
import { treeSchema, terrainSchema, herdSchema, animalSchema } from './nature/schema'

const link = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/)
export const recipes = {
  person: personSchema,
  mechanism: mechanismSchema,
  model: modelSchema,
  tree: treeSchema,
  terrain: terrainSchema,
  herd: herdSchema,
  animal: animalSchema,
}
export const livingSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('person'),
    options: personSchema,
    mechanismId: link.optional(),
    definition: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^\x00-\x1f\x7f]+$/)
      .optional(),
  }),
  z.strictObject({ kind: z.literal('mechanism'), options: mechanismSchema }),
  z.strictObject({ kind: z.literal('model'), options: modelSchema, mechanismId: link.optional() }),
  z.strictObject({ kind: z.literal('tree'), options: treeSchema }),
  z.strictObject({ kind: z.literal('terrain'), options: terrainSchema }),
  z.strictObject({ kind: z.literal('herd'), options: herdSchema }),
  z.strictObject({ kind: z.literal('animal'), options: animalSchema }),
])
const speed = z.number().min(0).max(35)
export const climateSchema = z.strictObject({
  speed: speed.default(2.4),
  direction: z.number().min(0).max(360).default(225),
  gust: z.number().min(0).max(1).default(0.28),
  sky: z.enum(['studio', 'sky', 'uplands']).optional(),
  clouds: z.number().min(0).max(1).optional(),
  mist: z.number().min(0).max(1).default(0),
  keys: z
    .array(z.strictObject({ time: z.number().min(0).max(86400), speed }))
    .max(256)
    .default([]),
})
export type Living = z.output<typeof livingSchema>
export type LivingInput = z.input<typeof livingSchema>
export type Climate = z.output<typeof climateSchema>
export function windAt(c: Climate, t: number) {
  let value = c.speed,
    prev = 0
  for (const key of c.keys) {
    if (t < key.time) {
      const u = Math.max(0, (t - prev) / (key.time - prev))
      value += (key.speed - value) * u * u * (3 - 2 * u)
      break
    }
    value = key.speed
    prev = key.time
  }
  return Math.min(35, value * (1 + c.gust * (0.65 * Math.sin(t * 0.89) + 0.35 * Math.sin(2.51 * t))))
}
