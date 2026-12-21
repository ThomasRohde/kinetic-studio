import * as T from 'three'
import { mapChannels, type ImageAsset, type Material, type SceneNode } from '../../core/schema'
import { loadTexture, maxTexturePixels, textureView, type ReadImage } from './images'
import { createFinish, textureSlots, type FinishMaps } from './material'
import { chartKey, project, textureTransform, type Chart, type MappingInfo } from './projection'

export { createFinish }
export type { FinishMaps, MappingInfo, ReadImage }

const maxChartBytes = 160 * 1024 * 1024
export interface SurfaceBinding {
  model: T.Group
  finish?: T.MeshStandardMaterial
  mapping?: MappingInfo
}

function disposeUnused<T extends { dispose: () => void }>(pool: Map<string, T>, keep?: Map<string, T>) {
  // A later commit may have reassigned a sampler to a different UV matrix.
  const retained = keep && new Set(keep.values())
  for (const item of pool.values()) if (!retained?.has(item)) item.dispose()
  pool.clear()
}

/** One set of resources for one document revision. A speculative revision
 * can reference immutable resources in the active set. Releasing either set
 * disposes only its exclusive resources, including cancelled preparations. */
export class SurfacePool {
  private charts = new Map<string, Chart>()
  private images = new Map<string, T.DataTexture>()
  private textures = new Map<string, T.Texture>()
  private finishes = new Map<string, T.MeshStandardMaterial>()
  private uploads = new Set<string>()
  private manifest: Map<string, ImageAsset>
  private chartBytes = 0
  private pixels = 0

  constructor(
    assets: readonly ImageAsset[] = [],
    private read?: ReadImage,
  ) {
    this.manifest = new Map(assets.map((a) => [a.id, a]))
  }
  stats() {
    return {
      images: this.images.size,
      textures: this.textures.size,
      uploads: this.uploads.size,
      texturePixels: this.pixels,
      charts: this.charts.size,
      chartBytes: this.chartBytes,
      finishes: this.finishes.size,
    }
  }

  private requests(recipe: Material) {
    const mirror = recipe.mapping?.mirror ?? false
    return mapChannels.flatMap((channel) => {
      const id = recipe.maps?.[channel]
      if (!id) return []
      const asset = this.manifest.get(id)
      if (!asset) throw Error('Missing image “' + id + '”. Import its project package or choose another map.')
      const color = channel === 'baseColor' || channel === 'emissive'
      const imageKey = asset.hash + (color ? '/color' : '/data')
      const uploadKey = imageKey + (mirror ? '/mirror' : '/repeat')
      if (!this.uploads.has(uploadKey)) {
        this.pixels += asset.width * asset.height
        if (this.pixels > maxTexturePixels)
          throw Error(
            'Texture memory exceeds 50,331,648 pixels. Reduce image dimensions or reuse the same wrapping and color space.',
          )
        this.uploads.add(uploadKey)
      }
      return [{ asset, color, imageKey, uploadKey, channel, mirror }]
    })
  }

  /** Check the full candidate before allocating a chart or decoding a large
   * image. A single asset can require distinct color, data and wrap variants. */
  preflight(nodes: readonly SceneNode[]) {
    for (const node of nodes) {
      if ((node.geometry || node.sourceId) && node.material?.maps) this.requests(node.material)
    }
  }

  private async maps(recipe: Material, matrix: T.Matrix3, signal: AbortSignal, live?: SurfacePool) {
    const maps: FinishMaps = {}
    for (const { asset, color, imageKey, uploadKey, channel, mirror } of this.requests(recipe)) {
      const textureKey = uploadKey + '/' + matrix.elements.join(',')
      let image = this.images.get(imageKey) ?? live?.images.get(imageKey)
      if (!image) image = await loadTexture(asset, color, this.read, signal)
      this.images.set(imageKey, image)
      if (image.image.width !== asset.width || image.image.height !== asset.height)
        throw Error('Image dimensions do not match “' + asset.name + '”.')
      signal.throwIfAborted()
      let view = this.textures.get(textureKey) ?? live?.textures.get(textureKey)
      if (!view) {
        // Three shares the source's WebGL texture across sampler views with
        // identical parameters. Only the UV matrix is instance-specific.
        view = textureView(image)
        view.matrix.copy(matrix)
        view.wrapS = view.wrapT = mirror ? T.MirroredRepeatWrapping : T.RepeatWrapping
      }
      this.textures.set(textureKey, view)
      maps[channel] = view
    }
    return maps
  }

  async bind(
    id: string,
    model: T.Group,
    recipe: Material | null,
    signal: AbortSignal,
    live: SurfacePool,
  ): Promise<SurfaceBinding> {
    if (!recipe) return { model }
    let mapping: MappingInfo | undefined
    let maps: FinishMaps = {}
    if (recipe.maps && Object.values(recipe.maps).some(Boolean)) {
      const key = chartKey(model, recipe.mapping)
      let chart = this.charts.get(key)
      if (!chart) {
        chart =
          live.charts.get(key) ??
          (await project(model, recipe.mapping, signal, maxChartBytes - this.chartBytes))
        this.charts.set(key, chart)
        this.chartBytes += chart.bytes
        if (this.chartBytes > maxChartBytes)
          throw Error('Projected surfaces exceed 160 MiB. Share a projection or reduce mesh detail.')
      }
      model = chart.model
      const { matrix, info } = textureTransform(chart, recipe.mapping)
      mapping = info
      maps = await this.maps(recipe, matrix, signal, live)
    }
    // A replacement asset can retain its ID. Include the resolved texture
    // identities so a new hash or cylinder circumference refreshes the finish.
    // Keep channel order canonical even if two equivalent shared recipes
    // were authored with different map property orders.
    const key = JSON.stringify([
      // Plain, immutable finishes can share a GPU program and draw even when
      // their document assignments are independent. Keep local UV views distinct.
      recipe.shared || !mapping ? null : id,
      mapping ? { ...recipe, maps: undefined } : recipe,
      mapping ? mapChannels.map((channel) => maps[channel]?.source.uuid) : undefined,
      mapping && Object.values(maps)[0].matrix.elements,
    ])
    const finish = this.finishes.get(key) ?? live.finishes.get(key) ?? createFinish(recipe, maps)
    this.finishes.set(key, finish)
    return { model, finish, mapping }
  }

  /** Called synchronously after a successful transaction. Move a retiring
   * sampler to a new UV matrix when it would otherwise release the last GPU
   * reference just before the next frame needs the identical pixels. */
  adoptSamplers(live: SurfacePool) {
    if (!live.textures.size || !this.textures.size) return
    const identity = (view: T.Texture) => view.source.uuid + '/' + view.wrapS
    const spare = new Map<string, T.Texture[]>()
    for (const [key, view] of live.textures) {
      if (this.textures.has(key)) continue
      const id = identity(view)
      const list = spare.get(id) ?? []
      list.push(view)
      spare.set(id, list)
    }
    const swaps = new Map<T.Texture, T.Texture>()
    for (const [key, view] of this.textures) {
      if (view === live.textures.get(key)) continue
      const existing = spare.get(identity(view))?.pop()
      if (!existing) continue
      existing.matrix.copy(view.matrix)
      this.textures.set(key, existing)
      swaps.set(view, existing)
    }
    if (!swaps.size) return
    for (const material of this.finishes.values())
      for (const slot of textureSlots) {
        const view = material[slot]
        if (view && swaps.has(view)) material[slot] = swaps.get(view)!
      }
    for (const view of swaps.keys()) view.dispose()
  }

  async preview(recipe: Material, signal: AbortSignal) {
    // A standard Three.js swatch has bottom-origin, normalised UVs. Reflect
    // V once for the top-origin data used in the document and its GLB.
    const { matrix } = textureTransform(
      { mode: 'uv', axis: 'z' },
      {
        mode: 'uv',
        rotation: recipe.mapping?.rotation,
        offset: recipe.mapping?.offset,
        mirror: recipe.mapping?.mirror,
      },
    )
    matrix.multiply(new T.Matrix3().set(1, 0, 0, 0, -1, 1, 0, 0, 1))
    const maps = await this.maps(recipe, matrix, signal)
    signal.throwIfAborted()
    const finish = createFinish(recipe, maps)
    this.finishes.set('preview', finish)
    return finish
  }

  dispose(keep?: SurfacePool) {
    disposeUnused(this.finishes, keep?.finishes)
    disposeUnused(this.textures, keep?.textures)
    disposeUnused(this.images, keep?.images)
    disposeUnused(this.charts, keep?.charts)
    this.manifest.clear()
    this.uploads.clear()
    this.chartBytes = this.pixels = 0
  }
}

export async function loadPreviewFinish(
  recipe: Material,
  assets: readonly ImageAsset[],
  read: ReadImage,
  signal: AbortSignal,
) {
  const pool = new SurfacePool(assets, read)
  const dispose = () => pool.dispose()
  try {
    return { material: await pool.preview(recipe, signal), dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
