import type { Material, ImageAsset } from '../core'
import type { AssetPool } from '../assets'
import { invalid } from '../core/errors'

export type Pattern = 'walnut' | 'oak' | 'brush' | 'patina' | 'leather' | 'carbon'
export type Channel = keyof NonNullable<Material['maps']>
export const channels: Record<Channel, string> = {
  baseColor: 'Base color',
  normal: 'Normal',
  roughness: 'Roughness',
  metalness: 'Metalness',
  ao: 'Occlusion',
  emissive: 'Emissive',
  opacity: 'Opacity',
}
export type Recipe = {
  id: string
  name: string
  family: 'Metal' | 'Natural' | 'Coating' | 'Optical'
  material: Material
  pattern?: Pattern
  /** Only for a recipe that adds a packaged image to the project. */
  license?: string
}
const tile = (size: number, mirror = false): Material['mapping'] => ({
  mode: 'box',
  size: [size, size],
  mirror,
})
const metal = (color: string, roughness: number, metalness = 0.94): Material => ({
  color,
  roughness,
  metalness,
})
const solid = (color: string, roughness: number, clearcoat = 0): Material => ({
  color,
  roughness,
  metalness: 0,
  clearcoat,
})
export const recipes: Recipe[] = [
  { id: 'brass', name: 'Polished brass', family: 'Metal', material: metal('#efb253', 0.17) },
  {
    id: 'satin',
    name: 'Brushed brass',
    family: 'Metal',
    material: { ...metal('#f0b660', 0.52), normalScale: 0.36, mapping: tile(38) },
    pattern: 'brush',
  },
  { id: 'copper', name: 'Polished copper', family: 'Metal', material: metal('#d47c51', 0.16, 0.93) },
  {
    id: 'verdigris',
    name: 'Aged copper',
    family: 'Metal',
    material: { ...metal('#ffffff', 0.94), normalScale: 0.6, mapping: tile(68) },
    pattern: 'patina',
  },
  { id: 'steel', name: 'Stainless steel', family: 'Metal', material: metal('#c9d6e1', 0.19, 0.96) },
  {
    id: 'titanium',
    name: 'Titanium',
    family: 'Metal',
    material: { ...metal('#6a7485', 0.61, 0.86), normalScale: 0.22, mapping: tile(28) },
    pattern: 'brush',
  },
  {
    id: 'walnut',
    name: 'Black walnut',
    family: 'Natural',
    material: { ...solid('#ffffff', 0.43, 0.2), mapping: tile(240, true) },
    pattern: 'walnut',
    license: 'GPL-3.0-or-later',
  },
  {
    id: 'oak',
    name: 'White oak',
    family: 'Natural',
    material: { ...solid('#ffffff', 0.5, 0.1), normalScale: 0.32, mapping: tile(122) },
    pattern: 'oak',
  },
  {
    id: 'leather',
    name: 'Saddle leather',
    family: 'Natural',
    material: { ...solid('#ffffff', 0.76), normalScale: 0.7, mapping: tile(36) },
    pattern: 'leather',
  },
  { id: 'ceramic', name: 'Ivory ceramic', family: 'Coating', material: solid('#f4ebdc', 0.26, 0.4) },
  {
    id: 'enamel',
    name: 'Petrol enamel',
    family: 'Coating',
    material: { ...solid('#007873', 0.24, 0.75), metalness: 0.27 },
  },
  {
    id: 'paint',
    name: 'Vermilion paint',
    family: 'Coating',
    material: { ...solid('#cf422b', 0.36, 0.3), metalness: 0.17 },
  },
  { id: 'rubber', name: 'Soft rubber', family: 'Coating', material: solid('#222932', 0.81) },
  {
    id: 'carbon',
    name: 'Carbon fiber',
    family: 'Coating',
    material: { ...metal('#ffffff', 0.37, 0.68), clearcoat: 0.6, mapping: tile(26), normalScale: 0.6 },
    pattern: 'carbon',
  },
  {
    id: 'glass',
    name: 'Crown glass',
    family: 'Optical',
    material: { ...solid('#e0f6ff', 0.065, 0.6), transmission: 0.94, ior: 1.52 },
  },
  {
    id: 'acrylic',
    name: 'Amber acrylic',
    family: 'Optical',
    material: { ...solid('#ff9c23', 0.12, 0.6), transmission: 0.64, ior: 1.49 },
  },
  {
    id: 'ruby',
    name: 'Ruby lacquer',
    family: 'Coating',
    material: { ...metal('#b51a36', 0.23, 0.47), clearcoat: 1 },
  },
  {
    id: 'cobalt',
    name: 'Cobalt enamel',
    family: 'Coating',
    material: { ...metal('#2658bb', 0.23, 0.46), clearcoat: 0.86 },
  },
]
export const walnutHash = '080b6dcee6b1571bcc7cf4bae40eb40f0a22556af2077367331ef9865dd8b820'
export async function walnut(signal: AbortSignal) {
  const res = await fetch(import.meta.env.BASE_URL + 'textures/walnut.png', {
    signal,
    mode: 'same-origin',
    redirect: 'error',
  })
  if (!res.ok) throw Error('Walnut sample unavailable. Import a local image or try again when online.')
  return res.blob()
}
export async function resolveRecipe(
  recipe: Recipe,
  pool: AssetPool,
  manifest: ImageAsset[],
  signal: AbortSignal,
) {
  if (!recipe.pattern) return { material: recipe.material, added: [] as ImageAsset[] }
  const known = manifest.find((a) => a.hash === walnutHash)
  const added: ImageAsset[] = []
  const maps: NonNullable<Material['maps']> = {}
  if (recipe.pattern === 'walnut' && known) maps.baseColor = known.id
  else {
    const generated: Partial<Record<Channel, Blob>> =
      recipe.pattern === 'walnut'
        ? { baseColor: await walnut(signal) }
        : await (await import('./patterns')).pattern(recipe.pattern, signal)
    for (const [key, blob] of Object.entries(generated)) {
      const channel = key as Channel
      const record = await pool.register(blob, recipe.name + ' · ' + channels[channel], { signal })
      if (recipe.pattern === 'walnut' && record.hash !== walnutHash)
        invalid('Unexpected walnut sample. Reopen the current release.')
      const duplicate = [...manifest, ...added].find((a) => a.hash === record.hash)
      maps[channel] = duplicate?.id ?? record.id
      if (!duplicate) added.push(record)
    }
  }
  return { material: { ...recipe.material, maps }, added }
}
