import type { Procedural } from './schema'

export const finishChannels = ['baseColor', 'normal', 'roughness', 'metalness', 'ao'] as const
export type FinishChannel = (typeof finishChannels)[number]
export type RGBA = Uint8ClampedArray<ArrayBuffer>
export type FinishMaps = Record<FinishChannel, RGBA>
export type ByteField = Uint8Array | Uint8ClampedArray

/** Optional existing maps at the chosen resolution, never mutated or detached.
 * Geometry masks use a single unsigned byte per texel, from zero to 255. */
export interface FinishInput {
  projection?: { mesh: import('./projection').ChartMesh; options: import('./projection').MaskProjection }
  size?: number
  color?: string
  roughness?: number
  metalness?: number
  maps?: Partial<Record<FinishChannel, ByteField>>
  edge?: ByteField
  cavity?: ByteField
  exposure?: ByteField
  up?: ByteField
  coverage?: ByteField
}

export const thumbnailSize = 96
export interface FinishResult {
  size: number
  maps: FinishMaps
  /** Relative relief for tooling. The normal map already includes this relief. */
  height: Uint8Array<ArrayBuffer>
  thumbnail: RGBA
}
export interface FinishRequest {
  recipe: Procedural
  input?: FinishInput
}
export type FinishReply = FinishResult | { error: string }
