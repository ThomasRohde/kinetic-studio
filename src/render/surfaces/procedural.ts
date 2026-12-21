import * as T from 'three'
import type { Material } from '../../core/schema'
import { generateFinish, finishChannels, finishes, type FinishInput } from '../../finishes'
import { localMeshes } from '../snapshot'
import { atlasBounds } from './projection'
import { joinCharts } from './join'
import { generatedChannels, usesAtlas } from '../../finishes/types'
import { pixelsTexture } from './images'
import type { FinishMaps } from './material'

/** One shared square chart in the component's millimetre basis. A depth
 * projection is intentionally opt-in. Regular tiled finishes remain
 * independent of geometry, transform, output resolution and scene time. */
function reliefChart(
  model: T.Group,
  mapping: NonNullable<Material['mapping']>,
  size: number,
): FinishInput['projection'] {
  const tileMm = mapping.size![0],
    offset = mapping.offset ?? [0, 0]
  const rows: { g: T.BufferGeometry; matrix: T.Matrix4 }[] = []
  let vertices = 0,
    count = 0
  localMeshes(model, (mesh, matrix) => {
    const g = mesh.geometry as T.BufferGeometry
    vertices += g.attributes.position.count
    count += g.index?.count ?? g.attributes.position.count
    if (count > 262144 * 3 || vertices > 1048576)
      throw Error(
        'Project weathering on a smaller component or use tiled weathering. Maximum 262,144 triangles per depth chart.',
      )
    rows.push({ g, matrix })
  })
  const positions = new Float32Array(vertices * 3),
    indices = new Uint32Array(count)
  const p = new T.Vector3()
  const center = mapping.mode === 'box' ? atlasBounds(model, tileMm).center : new T.Vector3()
  let i = 0,
    j = 0
  for (const { g, matrix } of rows) {
    const a = g.attributes.position
    for (let k = 0; k < a.count; k++)
      p.fromBufferAttribute(a, k)
        .applyMatrix4(matrix)
        .sub(center)
        .toArray(positions, (i + k) * 3)
    const n = g.index?.count ?? a.count
    for (let k = 0; k < n; k++) indices[j++] = i + (g.index?.getX(k) ?? k)
    i += a.count
  }
  return {
    mesh: { positions, indices },
    options: { tileMm, size, axis: mapping.axis, center: [-offset[0] * tileMm, -offset[1] * tileMm] },
  }
}
export function normalizedSurface(recipe: Material) {
  const p = recipe.procedural
  if (!p) return recipe
  const spec = finishes[p.kind]
  const width = recipe.mapping?.mode === 'uv' ? 1 : spec.tileMm
  const size: [number, number] = [width, width]
  return {
    ...recipe,
    mapping: { mode: 'box' as const, size, ...recipe.mapping },
    normalScale: recipe.normalScale ?? spec.normalScale,
  }
}
export function substrateKey(m: Material, maps: FinishMaps, model?: T.Group) {
  const mask = m.mapping?.reliefMask && model
  return JSON.stringify([
    m.procedural,
    m.color,
    m.metalness,
    m.roughness,
    m.mapIntensity,
    generatedChannels(m).map((k) => maps[k]?.source.uuid),
    mask ? [mask.uuid, m.mapping] : null,
  ])
}
/** Downsample the original image only into the generated copy. Initial
 * factors are baked in, including normal detail and channel packing. */
function raster(map: T.Texture, size: number, mix: number) {
  const { data, width, height } = map.image as { data: Uint8Array; width: number; height: number }
  if (width === size && height === size && mix === 1) return data
  const out = new Uint8ClampedArray(4 * size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) * width) / size - 0.5,
        v = ((y + 0.5) * height) / size - 0.5
      const i = Math.floor(u),
        j = Math.floor(v),
        fx = u - i,
        fy = v - j
      const x0 = Math.max(0, i) * 4,
        x1 = Math.min(i + 1, width - 1) * 4
      const y0 = Math.max(0, j) * width * 4,
        y1 = Math.min(j + 1, height - 1) * width * 4
      for (let c = 0; c < 4; c++) {
        const a = data[y0 + x0 + c] * (1 - fx) + data[y0 + x1 + c] * fx
        const b = data[y1 + x0 + c] * (1 - fx) + data[y1 + x1 + c] * fx
        const value = a + (b - a) * fy
        out[(y * size + x) * 4 + c] =
          c === 3 || mix === 1 ? value : 255 * Math.pow(1 - mix + mix * Math.pow(value / 255, 2.2), 1 / 2.2)
      }
    }
  return out
}
export async function makeTextures(m: Material, maps: FinishMaps, signal: AbortSignal, model?: T.Group) {
  const recipe = m.procedural!,
    size = recipe.resolution ?? 256
  const input: FinishInput = { color: m.color, roughness: m.roughness, metalness: m.metalness }
  for (const channel of finishChannels) {
    const orig = maps[channel]
    if (orig) {
      input.maps ??= {}
      input.maps[channel] = raster(orig, size, channel === 'baseColor' ? (m.mapIntensity ?? 1) : 1)
    }
  }
  if (m.mapping?.reliefMask && model) input.projection = reliefChart(model, m.mapping, size)
  if (usesAtlas(m) && input.projection) {
    const projection = input.projection
    const channels = generatedChannels(m)
    const width = size * 3,
      height = size * 2
    const bytes = channels.map(() => new Uint8Array(width * height * 4))
    const depths: Float32Array[] = []
    const extra = {
      emissive: maps.emissive && raster(maps.emissive, size, 1),
      opacity: maps.opacity && raster(maps.opacity, size, 1),
    }
    // Generate one depth chart at a time. The ordering is the dominant
    // face index of the mesh projector, shared by every material channel.
    for (let i = 0; i < 6; i++) {
      const axis = (['z', 'x', 'y'] as const)[Math.floor(i / 2)]
      input.projection = {
        mesh: projection.mesh,
        options: { ...projection.options, axis, side: i % 2 ? -1 : 1, allowEmpty: true, retainDepth: true },
      }
      const face = await generateFinish(recipe, signal, input)
      depths.push(face.depthMm!)
      signal.throwIfAborted()
      channels.forEach((k, index) => {
        const data = k === 'emissive' || k === 'opacity' ? extra[k]! : face.maps[k]
        for (let y = 0; y < size; y++) {
          const to = ((Math.floor(i / 3) * size + y) * width + (i % 3) * size) * 4
          bytes[index].set(data.subarray(y * size * 4, (y + 1) * size * 4), to)
        }
      })
    }
    await joinCharts(
      depths,
      bytes.filter((_, i) => channels[i] !== 'normal'),
      size,
      projection.options.tileMm,
      signal,
    )
    return channels.map((k, i) =>
      pixelsTexture(
        { data: bytes[i], width, height, alpha: k === 'baseColor' && !!maps.baseColor?.userData.alpha },
        k === 'baseColor' || k === 'emissive',
      ),
    )
  }
  const generated = await generateFinish(recipe, signal, input)
  signal.throwIfAborted()
  return finishChannels.map((k) =>
    pixelsTexture(
      {
        data: new Uint8Array(generated.maps[k].buffer),
        width: size,
        height: size,
        alpha: k === 'baseColor' && !!maps.baseColor?.userData.alpha,
      },
      k === 'baseColor',
    ),
  )
}
export function factors(recipe: Material) {
  return recipe.procedural
    ? {
        ...recipe,
        color: '#ffffff',
        metalness: 1,
        roughness: 1,
        mapIntensity: 1,
        clearcoatRoughness: recipe.clearcoatRoughness ?? recipe.roughness * 0.5,
      }
    : recipe
}
