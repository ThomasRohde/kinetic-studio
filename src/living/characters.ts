import type { Command, SceneDocument, SceneNode } from '../core/schema'
import { invalid } from '../core/errors'
import type { Person } from './people/schema'
import type { Living } from './schema'

export type Character = Extract<Living, { kind: 'person' }>
/** Anatomy and appearance are shared. Rig choice, wardrobe, props, animation,
 * contacts and secondary motion are independent on every occurrence. */
export const identityFields = [
  'height',
  'build',
  'shoulders',
  'torso',
  'arms',
  'legs',
  'head',
  'face',
  'jaw',
  'nose',
  'cheeks',
  'skin',
  'eyes',
  'hair',
  'hairstyle',
] as const satisfies readonly (keyof Person)[]

function same(a: Person, b: Person) {
  return identityFields.every((k) => a[k] === b[k])
}
function inherit(local: Character, source: Character): Character {
  const shared = Object.fromEntries(identityFields.map((k) => [k, source.options[k]]))
  return { ...local, options: { ...local.options, ...shared } }
}

/** A named definition belongs to all its members. Each stores the resolved
 * values so a single occurrence works in isolation in a worker or export.
 * Joining a group adopts its definition. Editing while linked changes it.
 * No external library or primary node to lose on deletion. */
export function assignCharacter(rows: Map<string, SceneNode>, next: SceneNode, previous?: SceneNode) {
  const recipe = next.living
  if (recipe?.kind === 'person' && recipe.definition && recipe !== previous?.living) {
    const edit =
      previous?.living?.kind === 'person' && previous.living.definition === recipe.definition
        ? previous.living
        : undefined
    if (!edit || !same(edit.options, recipe.options)) {
      for (const n of rows.values()) {
        if (n.id === next.id) continue
        const other = n.living
        if (other?.kind !== 'person' || other.definition !== recipe.definition) continue
        if (!edit) {
          next = { ...next, living: inherit(recipe, other) }
          break
        }
        if (!same(recipe.options, other.options)) rows.set(n.id, { ...n, living: inherit(other, recipe) })
      }
    }
  }
  rows.set(next.id, next)
}

export function checkCharacter(people: Map<string, Character>, recipe: Character) {
  const name = recipe.definition
  if (!name) return
  const ref = people.get(name)
  if (ref && !same(ref.options, recipe.options))
    invalid(
      'Inconsistent proportions or appearance in “' +
        name +
        '”. Restore the linked definition or detach that occurrence.',
    )
  people.set(name, recipe)
}

export function definitions(d: SceneDocument) {
  const names = new Map<string, SceneNode[]>()
  for (const n of d.nodes) {
    const r = n.living
    if (r?.kind !== 'person' || !r.definition) continue
    const group = names.get(r.definition) ?? []
    group.push(n)
    names.set(r.definition, group)
  }
  return names
}

export function characterVariant(doc: SceneDocument, n: SceneNode, id: string): Command[] {
  const recipe = n.living
  if (recipe?.kind !== 'person') invalid('Choose a person.')
  const names = definitions(doc)
  const stem = n.name.slice(0, 55).trim()
  let definition = recipe.definition ?? stem
  if (!recipe.definition) for (let i = 2; names.has(definition); i++) definition = stem + ' ' + i
  const o = recipe.options
  const changes: Command[] = []
  if (!recipe.definition)
    changes.push({ op: 'update', id: n.id, patch: { living: { ...recipe, definition } } })
  // A fresh actor should not reach back across the scene for the first one's
  // equipment, retain its cached fabric, start playing its strips or emit sound.
  const occupied = new Set(
    doc.nodes
      .filter((p) => p.parentId === n.parentId && p.living?.kind === 'person')
      .map((p) => Math.round((p.position[0] - n.position[0]) / 950)),
  )
  let offset = 1
  while (occupied.has(offset)) offset++
  changes.push(
    {
      op: 'create',
      node: {
        id,
        name: n.name.slice(0, 117) + ' variant',
        parentId: n.parentId,
        position: [n.position[0] + 950 * offset, n.position[1], n.position[2]],
        rotation: n.rotation,
        pivot: n.pivot,
        scale: n.scale,
        living: {
          kind: 'person',
          definition,
          options: {
            action: 'rest',
            rig: o.rig,
            suit: o.suit,
            textile: o.textile,
            tape: o.tape,
            fit: o.fit,
            jacket: o.jacket,
            gloves: o.gloves,
            boots: o.boots,
            helmet: o.helmet,
            tool: o.tool,
            helmetColor: o.helmetColor,
            bootColor: o.bootColor,
            gloveColor: o.gloveColor,
            trousers: o.trousers,
            cloth: o.cloth,
          },
        },
      },
    },
    { op: 'select', ids: [id] },
  )
  return changes
}
