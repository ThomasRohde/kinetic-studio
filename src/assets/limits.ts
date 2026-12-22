import { invalid } from '../core/errors'
import type { ProjectAsset } from '../core/schema'
import { MODEL_MAX_BYTES, MODEL_MAX_PIXELS, MODEL_MAX_TRIANGLES } from '../living/assets/schema'

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const MAX_ASSETS = 64
export const MAX_ASSET_BYTES = 8 * 1024 ** 2
export const MAX_ASSET_EDGE = 4096
export const MAX_ASSET_PIXELS = MAX_ASSET_EDGE ** 2
export const MAX_TOTAL_ASSET_BYTES = 48 * 1024 ** 2
export const MAX_TOTAL_ASSET_PIXELS = 2 * MAX_ASSET_PIXELS
export const AUDIO_RATE = 48_000
export const MAX_AUDIO_SECONDS = 120
export const MAX_TOTAL_AUDIO_SECONDS = 180

export function assertAudioSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 1) invalid('Choose a non-empty WAV or MP3 recording.')
  if (size > MAX_ASSET_BYTES) invalid('Recording exceeds 8 MiB. Trim or compress it before importing.')
}

export function assertAudioFormat(channels: number, sampleRate: number, duration: number) {
  if (
    (channels !== 1 && channels !== 2) ||
    !Number.isInteger(sampleRate) ||
    sampleRate < 8000 ||
    sampleRate > 192000
  )
    invalid('Choose mono or stereo audio at 8–192 kHz.')
  if (!Number.isFinite(duration) || duration * AUDIO_RATE < 1 || duration > MAX_AUDIO_SECONDS)
    invalid('Choose a non-empty recording up to 120 seconds long.')
}

export function assertImageSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 1) invalid('Choose a non-empty PNG, JPEG or WebP image.')
  if (size > MAX_ASSET_BYTES) invalid('Image exceeds 8 MiB. Resize or compress it before importing.')
}

export function assertDimensions(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    invalid('The image has invalid dimensions. Choose a valid still image.')
  if (width > MAX_ASSET_EDGE || height > MAX_ASSET_EDGE || width * height > MAX_ASSET_PIXELS)
    invalid('Image exceeds 4,096 pixels on one side. Resize it before importing.')
}

/** Check the whole manifest before reading or decoding any binary payloads. */
export function assertAssetBudget(assets: readonly ProjectAsset[] = []) {
  if (assets.length > MAX_ASSETS)
    invalid('A project can contain up to 64 assets. Remove unused assets first.')
  const ids = new Set<string>()
  const hashes = new Set<string>()
  let bytes = 0,
    pixels = 0,
    frames = 0,
    modelTriangles = 0,
    modelBytes = 0
  for (const asset of assets) {
    if (ids.has(asset.id)) invalid(`Duplicate asset ID “${asset.id}”.`)
    if (hashes.has(asset.hash))
      invalid(
        `Duplicate ${'duration' in asset ? 'recording' : 'model' in asset ? 'model' : 'image'} “${asset.name}”. Reuse its existing asset ID.`,
      )
    ids.add(asset.id)
    hashes.add(asset.hash)
    if ('model' in asset) {
      if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > MODEL_MAX_BYTES)
        invalid('Choose a non-empty model and companions up to 32 MiB combined.')
      if (asset.model.pixels > MODEL_MAX_PIXELS) invalid('Model textures exceed the decoded pixel budget.')
      pixels += asset.model.pixels
      modelTriangles += asset.model.triangles
      modelBytes += asset.model.memory
    } else if ('duration' in asset) {
      assertAudioSize(asset.size)
      assertAudioFormat(asset.channels, asset.sampleRate, asset.duration)
      frames += Math.round(asset.duration * AUDIO_RATE)
    } else {
      assertImageSize(asset.size)
      assertDimensions(asset.width, asset.height)
      pixels += asset.width * asset.height
    }
    bytes += asset.size
  }
  if (bytes > MAX_TOTAL_ASSET_BYTES)
    invalid('Project assets exceed 48 MiB. Compress them or remove unused assets.')
  if (modelTriangles > MODEL_MAX_TRIANGLES || modelBytes > 384 * 1024 ** 2)
    invalid(
      'Model resources exceed 2 million triangles or 384 MiB decoded. Remove an unused model or choose a lighter LOD.',
    )
  if (pixels > MAX_TOTAL_ASSET_PIXELS)
    invalid('Project images exceed 33,554,432 pixels. Reduce their dimensions or remove unused images.')
  if (frames > MAX_TOTAL_AUDIO_SECONDS * AUDIO_RATE)
    invalid('Project recordings exceed 180 seconds. Trim them or remove unused recordings.')
}
