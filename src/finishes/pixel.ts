import type { FinishInput, FinishMaps } from './types'
import { finishChannels } from './types'
import type { Procedural } from './schema'
import { finishes } from './schema'
import { saturate } from './fields'

export type Pigment = { r: number; g: number; b: number }
export type Pixel = Pigment & { rough: number; metal: number; ao: number; h: number }
export type Tile = { size: number; maps: FinishMaps; relief: Float32Array }

export function pigment(hex: string): Pigment {
  const c = parseInt(hex.slice(1), 16)
  return { r: c >>> 16, g: (c >>> 8) & 255, b: c & 255 }
}
export function tile(size: number): Tile {
  const maps = {} as FinishMaps
  for (const key of finishChannels) maps[key] = new Uint8ClampedArray(size * size * 4)
  return { size, maps, relief: new Float32Array(size * size) }
}
export function expose(p: Pixel, k: number) {
  p.r *= k
  p.g *= k
  p.b *= k
}
export function tint(p: Pixel, t: number, r: number, g: number, b: number) {
  p.r += (r - p.r) * t
  p.g += (g - p.g) * t
  p.b += (b - p.b) * t
}
export function layer(p: Pixel, t: number, r: number, g: number, b: number, rough: number, metal: number) {
  tint(p, t, r, g, b)
  p.rough += (rough - p.rough) * t
  p.metal += (metal - p.metal) * t
}

function linear(v: number) {
  const c = v / 255
  return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
function srgb(c: number) {
  return 255 * (c < 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
}
function tintRamp(k: number) {
  const f = linear(k)
  return Uint8ClampedArray.from({ length: 256 }, (_, i) => (k === 255 ? i : srgb(linear(i) * f)))
}
export function basePigment(recipe: Procedural, input: FinishInput) {
  const s = finishes[recipe.kind]
  const color = pigment(input.color ?? recipe.color ?? s.color)
  const rough = input.roughness ?? s.roughness
  const metal = input.metalness ?? s.metalness
  const maps = input.maps
  const red = tintRamp(color.r),
    green = tintRamp(color.g),
    blue = tintRamp(color.b)
  return (p: Pixel, k: number) => {
    const tex = maps?.baseColor
    p.r = tex ? red[tex[k]] : color.r
    p.g = tex ? green[tex[k + 1]] : color.g
    p.b = tex ? blue[tex[k + 2]] : color.b
    p.rough = maps?.roughness ? (rough * maps.roughness[k + 1]) / 255 : rough
    p.metal = maps?.metalness ? (metal * maps.metalness[k + 2]) / 255 : metal
    p.ao = maps?.ao ? maps.ao[k] / 255 : 1
    p.h = 0
  }
}
function gray(channel: Uint8ClampedArray, k: number, d: number) {
  channel[k] = channel[k + 1] = channel[k + 2] = saturate(d) * 255
  channel[k + 3] = 255
}
export function store({ maps, relief }: Tile, p: Pixel, i: number, alpha: number) {
  const k = 4 * i
  maps.baseColor[k] = p.r
  maps.baseColor[k + 1] = p.g
  maps.baseColor[k + 2] = p.b
  maps.baseColor[k + 3] = alpha
  gray(maps.roughness, k, p.rough)
  gray(maps.metalness, k, p.metal)
  gray(maps.ao, k, p.ao)
  relief[i] = p.h
}
export function read({ maps, relief }: Tile, p: Pixel, i: number) {
  const k = 4 * i
  p.r = maps.baseColor[k]
  p.g = maps.baseColor[k + 1]
  p.b = maps.baseColor[k + 2]
  p.rough = maps.roughness[k] / 255
  p.metal = maps.metalness[k] / 255
  p.ao = maps.ao[k] / 255
  p.h = relief[i]
}
export const empty = (): Pixel => ({ r: 0, g: 0, b: 0, h: 0, rough: 0, metal: 0, ao: 1 })
