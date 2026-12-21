import * as T from 'three'
import { machined } from '../finish'
import type { Material } from '../../core'

export type FinishMaps = Partial<Record<keyof NonNullable<Material['maps']>, T.Texture>>

export const textureSlots = [
  'map',
  'alphaMap',
  'normalMap',
  'metalnessMap',
  'roughnessMap',
  'aoMap',
  'emissiveMap',
] as const

/** Build one immutable finish from an authored recipe. Texture ownership is
 * separate, as the same image may supply many independent materials. */
export function createFinish(recipe: Material, maps: FinishMaps = {}): T.MeshStandardMaterial {
  const physical = Boolean(recipe.transmission || recipe.clearcoat || recipe.ior)
  const m = physical ? new T.MeshPhysicalMaterial() : new T.MeshStandardMaterial()
  if (m instanceof T.MeshPhysicalMaterial) {
    m.transmission = recipe.transmission ?? 0
    m.clearcoat = recipe.clearcoat ?? 0
    m.clearcoatRoughness = recipe.clearcoatRoughness ?? recipe.roughness * 0.5
    m.ior = recipe.ior ?? 1.5
  }
  m.color.set(recipe.color)
  m.name = recipe.shared ?? recipe.color
  m.metalness = recipe.metalness
  m.roughness = recipe.roughness
  m.map = maps.baseColor ?? null
  m.roughnessMap = maps.roughness ?? null
  m.metalnessMap = maps.metalness ?? null
  m.aoMap = maps.ao ?? null
  m.aoMapIntensity = recipe.aoIntensity ?? 1
  m.normalMap = maps.normal ?? null
  // Our UV charts use glTF's top-left image origin. Three's derivative
  // tangent frame needs the same green-axis correction as GLTFLoader.
  const scale = recipe.normalScale ?? 1
  m.normalScale.set(scale, -scale)
  m.emissive.set(recipe.emissive ?? (maps.emissive ? '#ffffff' : '#000000'))
  m.emissiveIntensity = recipe.emissiveIntensity ?? 1
  m.emissiveMap = maps.emissive ?? null
  m.opacity = recipe.opacity ?? 1
  m.alphaMap = maps.opacity ?? null
  m.transparent = Boolean(m.opacity < 1 || m.alphaMap || m.map?.userData.alpha)
  m.depthWrite = !m.transparent
  if (m.transparent) m.alphaTest = 0.001
  if (m.map && recipe.mapIntensity !== undefined && recipe.mapIntensity !== 1)
    m.userData.mapIntensity = recipe.mapIntensity
  return machined(m)
}
