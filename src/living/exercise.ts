import type { Command, SceneNode } from '../core'
import type { LivingInput } from './schema'

export const servicePlatform: LivingInput = { kind: 'mechanism', options: { kind: 'valve' } }

export function operatorAt(recipe: LivingInput, id: string): LivingInput {
  if (recipe.kind !== 'person') throw Error('Choose an engineer to operate the platform.')
  return { ...recipe, mechanismId: id, options: { ...recipe.options, action: 'operator' } }
}

/** Optional one-step lesson on an empty stage. Ordinary operations make
 * the two objects separately editable, with a single undo for the lesson. */
export function valveExercise(
  person: string,
  platform: string,
  name: string,
  recipe: LivingInput,
  duration: number,
): Command[] {
  return [
    { op: 'create', node: { id: platform, name: 'Service platform', living: servicePlatform } },
    { op: 'create', node: { id: person, name, living: operatorAt(recipe, platform) } },
    { op: 'sound', ids: [person], patch: { preset: 'steel', gain: -3, bindings: [] } },
    { op: 'sound', ids: [platform], patch: { preset: 'castIron', gain: -4, bindings: [] } },
    { op: 'timeline', patch: { duration: Math.max(duration, 32) } },
    {
      op: 'camera',
      patch: { position: [4900, -1750, 1650], target: [0, -416, 1170], projection: 'perspective', fov: 33 },
    },
    { op: 'select', ids: [person] },
  ]
}

/** In a populated document match the chosen machine's local rest frame.
 * Subsequent operation is governed by the explicit contact relationship. */
export function restOf(n: SceneNode) {
  const { position, rotation, pivot, parentId, scale } = n
  return { position, rotation, pivot, parentId, scale }
}
