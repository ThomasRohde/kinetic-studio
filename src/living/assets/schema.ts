import { z } from 'zod'
import { groundSchema } from '../nature/schema'
import { retargetSchema } from '../people/schema'

// Keep schemas dependency-free apart from Zod. They are also used by workers
// and by legacy projects that should never load a glTF parser or renderer.
export const MODEL_MAX_BYTES = 32 * 1024 ** 2
export const MODEL_MAX_FILES = 32
export const MODEL_MAX_PIXELS = 32 * 1024 ** 2
export const MODEL_MAX_TRIANGLES = 2_000_000
export const MODEL_MAX_VERTICES = 2_000_000
export const MODEL_MAX_BONES = 512
export const MODEL_MAX_NODES = 4096
export const MODEL_MAX_TRACKS = 8192
export const MODEL_MAX_CLIPS = 128
export const MODEL_MAX_TEXTURES = 64
export const MODEL_MAX_MATERIALS = 512
export const MODEL_MAX_MORPHS = 128
export const MODEL_MAX_SCENES = 16
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/)
const label = z.string().trim().min(1).max(128)
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const mm = z.number().min(0).max(1e9)
const time = z.number().min(0).max(86400)
const output = z.enum(['render', 'project', 'model', 'animation', 'game', 'app'])
export type Delivery = z.infer<typeof output>
export const modelSourceSchema = z.strictObject({
  provider: z.enum(['local', 'Khronos', 'Poly Haven', 'Quaternius']),
  creator: z.string().trim().max(512),
  title: label,
  identifier: z.string().max(256),
  url: z.string().max(1024),
  acquired: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  license: z.enum(['original', 'CC0-1.0', 'CC-BY-4.0', 'restricted', 'unknown']),
  evidence: z.string().max(1024),
  attribution: z.string().max(1200),
  allowed: z.array(output).max(6),
  originalHash: hash,
  derivatives: z.array(hash).max(32),
  changes: z.array(z.string().max(256)).max(32),
})
export type ModelSource = z.infer<typeof modelSourceSchema>
// A recording or image can come from an author or a provider outside the
// model catalogue. The rest of its declaration follows the same contract.
export const mediaSourceSchema = modelSourceSchema.extend({
  provider: z.string().trim().min(1).max(128),
  acquired: z.iso.date(),
})
export type MediaSource = z.infer<typeof mediaSourceSchema>
export const mediaSourcesSchema = z.array(mediaSourceSchema).min(1).max(16)
const index = z.int().nonnegative()
const bounds = z.tuple([mm, mm, mm])
export const modelInfoSchema = z.strictObject({
  format: z.enum(['GLB', 'glTF']),
  triangles: index.max(MODEL_MAX_TRIANGLES),
  vertices: index.max(MODEL_MAX_VERTICES),
  nodes: index.max(MODEL_MAX_NODES),
  meshes: index,
  materials: index.max(MODEL_MAX_MATERIALS),
  slots: z.array(label).max(MODEL_MAX_MATERIALS),
  dimensions: bounds,
  scene: index.max(MODEL_MAX_SCENES - 1),
  scenes: z
    .array(z.strictObject({ name: label, dimensions: bounds }))
    .min(1)
    .max(MODEL_MAX_SCENES),
  bones: index.max(MODEL_MAX_BONES),
  joints: z
    .array(z.strictObject({ node: index, name: label, parent: index.optional() }))
    .max(MODEL_MAX_BONES),
  sockets: z
    .array(z.strictObject({ node: index, name: label, parent: index.optional() }))
    .max(MODEL_MAX_NODES)
    .optional(),
  skins: index,
  morphs: index,
  textures: index.max(MODEL_MAX_TEXTURES),
  pixels: index.max(MODEL_MAX_PIXELS),
  resolution: z.tuple([index, index]),
  memory: index,
  clips: z
    .array(
      z.strictObject({
        name: label,
        start: time,
        end: time,
        duration: time,
        tracks: index,
        interpolation: z.array(z.enum(['STEP', 'LINEAR', 'CUBICSPLINE'])).max(3),
      }),
    )
    .max(MODEL_MAX_CLIPS),
  extensions: z.array(label).max(64),
  warnings: z.array(z.string().max(512)).max(64),
  files: z
    .array(z.strictObject({ name: z.string().max(256), size: index, hash }))
    .min(1)
    .max(MODEL_MAX_FILES),
})
export type ModelInfo = z.infer<typeof modelInfoSchema>
export const modelAssetSchema = z.strictObject({
  id,
  name: label,
  mime: z.enum(['model/gltf-binary', 'model/gltf+json', 'application/vnd.kinetic.gltf']),
  size: z.int().positive().max(MODEL_MAX_BYTES),
  hash,
  model: modelInfoSchema,
  sources: z.array(modelSourceSchema).min(1).max(16),
})
export type ModelAsset = z.infer<typeof modelAssetSchema>
const searchTag = z.string().trim().min(1).max(64).optional()
export const catalogFilterFields = {
  category: searchTag,
  rig: searchTag,
  style: searchTag,
  animation: searchTag,
  maxTriangles: z.int().positive().optional(),
  minHeightMm: mm.optional(),
  maxHeightMm: mm.optional(),
  offline: z.boolean().optional(),
}
const coordinate = z.number().min(-1e6).max(1e6)
const point = z.tuple([coordinate, coordinate])
const traverseSchema = z.strictObject({
  from: point,
  to: point,
  duration: time.min(0.25),
  terrain: groundSchema,
  hoofOffset: z.number().min(-150).max(150).optional(),
  showContacts: z.boolean().optional(),
  showTrails: z.boolean().optional(),
  plant: z.boolean().optional(),
})
export const modelSchema = z.strictObject({
  assetId: id,
  scene: index.max(MODEL_MAX_SCENES - 1).optional(),
  clip: z
    .int()
    .min(-1)
    .max(MODEL_MAX_CLIPS - 1)
    .optional(),
  start: time.optional(),
  end: time.optional(),
  offset: z.number().min(-86400).max(86400).optional(),
  speed: z.number().min(-10).max(10).optional(),
  loop: z.boolean().optional(),
  ground: z.boolean().optional(),
  scale: z.number().min(0.00001).max(10000).optional(),
  traverse: traverseSchema.optional(),
  retarget: retargetSchema.optional(),
  materials: z
    .array(
      z.strictObject({
        slot: index.max(MODEL_MAX_MATERIALS - 1),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      }),
    )
    .max(MODEL_MAX_MATERIALS)
    .optional(),
})
export type ModelOptions = z.infer<typeof modelSchema>
export type ModelRecord = Pick<ModelAsset, 'hash' | 'mime' | 'model'> & { blob: Blob }
