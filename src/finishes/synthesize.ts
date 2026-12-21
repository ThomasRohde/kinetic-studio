import type { FinishInput, FinishResult } from './types'
import { finishChannels } from './types'
import { proceduralSchema, type Procedural } from './schema'
import { substrate } from './substrates'
import { residual, weather } from './weather'
import { tile, type Tile } from './pixel'
import { saturate, wrap } from './fields'
import { previewFinish } from './thumbnail'
import { projectMasks } from './projection'

export function validateFinishInput(input: FinishInput, size: number) {
  if (!Number.isInteger(size) || size < 16 || size > 1024)
    throw Error('Use a procedural tile size from 16 to 1024 pixels.')
  if (input.color !== undefined && !/^#[a-f0-9]{6}$/i.test(input.color))
    throw Error('Choose a six-digit hex color for the substrate.')
  for (const key of ['roughness', 'metalness'] as const) {
    const t = input[key]
    if (t !== undefined && (!Number.isFinite(t) || t < 0 || t > 1))
      throw Error('Set the substrate ' + key + ' between zero and one.')
  }
  for (const key of [...finishChannels, 'edge', 'cavity', 'up', 'exposure', 'coverage'] as const) {
    const mask =
      key === 'edge' || key === 'cavity' || key === 'exposure' || key === 'up' || key === 'coverage'
    const bytes = mask ? input[key] : input.maps?.[key]
    if (
      bytes !== undefined &&
      (!(bytes instanceof Uint8Array || bytes instanceof Uint8ClampedArray) ||
        bytes.length !== size * size * (mask ? 1 : 4))
    )
      throw Error(
        'Use a ' +
          size +
          ' × ' +
          size +
          (mask ? ' single-channel mask for ' : ' RGBA image for ') +
          key +
          '.',
      )
  }
}

// Normals use glTF's green axis on top-origin images. Add surface slopes
// to the existing tangent-space normal. A flat generated patch leaves the
// source normal bytes untouched. Derivatives use the physical repeat, so a
// higher sample count adds detail without flattening the low frequencies.
function finishRow(target: Tile, input: FinishInput, height: Uint8Array, amount: number, y: number) {
  const { size: n, maps, relief: h } = target
  const row = y * n,
    above = wrap(y - 1, n) * n,
    below = wrap(y + 1, n) * n
  const u = Math.max(1, Math.round(n / 96))
  const v = Math.max(2, Math.round(n / 32))
  const power = (n / 64) * amount
  const src = input.maps?.normal,
    dst = maps.normal
  for (let x = 0; x < n; x++) {
    const i = row + x,
      k = 4 * i
    const l = h[row + wrap(x - 1, n)],
      r = h[row + wrap(x + 1, n)]
    const a = power * (l - r),
      b = power * (h[below + x] - h[above + x])
    if (src && a === 0 && b === 0) {
      dst[k] = src[k]
      dst[k + 1] = src[k + 1]
      dst[k + 2] = src[k + 2]
      dst[k + 3] = src[k + 3]
    } else {
      const invZ = src ? 1 / Math.max(14, src[k + 2] - 127.5) : 0
      const dx = a + (src ? (src[k] - 127.5) * invZ : 0),
        dy = b + (src ? (src[k + 1] - 127.5) * invZ : 0)
      const gain = 127.5 / Math.sqrt(1 + dx * dx + dy * dy)
      dst[k] = 127.5 + dx * gain
      dst[k + 1] = 127.5 + dy * gain
      dst[k + 2] = 127.5 + gain
      dst[k + 3] = 255
    }
    const cavity = Math.max(0, -residual(h, n, i, x, y, u)) + 0.54 * Math.max(0, -residual(h, n, i, x, y, v))
    const value = maps.ao[k] * Math.max(0.49, 1 - amount * cavity * 1.72)
    maps.ao[k] = maps.ao[k + 1] = maps.ao[k + 2] = value
    height[i] = Math.round(255 * saturate(0.5 + amount * h[i]))
  }
}

/** Yield at short row intervals for hosts without module workers. */
export function* buildFinish(recipe: Procedural, input: FinishInput = {}): Generator<void, FinishResult> {
  const parsed = proceduralSchema.parse(recipe)
  const size = input.size ?? parsed.resolution ?? 256
  let depthMm: Float32Array<ArrayBuffer> | undefined
  if (input.projection) {
    const masks = projectMasks(input.projection.mesh, { ...input.projection.options, size })
    if (!input.projection.options.allowEmpty && !masks.coverage.some(Boolean))
      throw Error('The weathering tile misses the component. Increase its size or adjust the offset.')
    const { edge, cavity, exposure, up, coverage } = masks
    depthMm = masks.depthMm
    input = { ...input, edge, cavity, exposure, up, coverage }
  }
  validateFinishInput(input, size)
  const target = tile(size)
  const height = new Uint8Array(size * size)
  const base = substrate(target, parsed, input)
  for (let y = 0; y < size; y++) {
    base(y)
    if ((y & 15) === 15) yield
  }
  const coat = weather(target, parsed, input)
  if (coat)
    for (let y = 0; y < size; y++) {
      coat(y)
      if ((y & 15) === 15) yield
    }
  for (let y = 0; y < size; y++) {
    finishRow(target, input, height, parsed.relief ?? 1, y)
    if ((y & 31) === 31) yield
  }
  // With neutral factors a clean base preserves supplied packed data maps,
  // including their unused channels. No caller buffer is ever aliased.
  if ((parsed.kind === 'plain' || parsed.detail === 0) && !coat) {
    for (const key of ['roughness', 'metalness', 'ao'] as const) {
      const source = input.maps?.[key]
      if (source && (key === 'ao' || input[key] === 1)) target.maps[key].set(source)
    }
  }
  return {
    size,
    maps: target.maps,
    height,
    thumbnail: previewFinish(target),
    ...(depthMm ? { depthMm } : {}),
  }
}

export function synthesizeFinish(recipe: Procedural, input?: FinishInput): FinishResult {
  const process = buildFinish(recipe, input)
  while (true) {
    const step = process.next()
    if (step.done) return step.value
  }
}
