import { applyCommands, createDocument } from '../core'
import { planetary } from './planetary'
import { orrery } from './orrery'
import { wave } from './wave'

export const examples = [
  { id: 'atlas', name: 'Atlas', description: 'Planetary drive · 4:1 reduction', build: planetary },
  { id: 'meridian', name: 'Meridian', description: 'Astronomical orrery', build: orrery },
  { id: 'tidal', name: 'Tidal', description: 'Kinetic wave sculpture', build: wave },
]
export const packaged = [
  { id: 'cascade', name: 'Cascade', description: 'Marble lift · Rigid bodies', file: 'cascade.kinetic' },
]
export const gallery = [...packaged, ...examples]

export function example(id: string) {
  const recipe = examples.find((e) => e.id === id) ?? examples[0]
  return recipe
    .build()
    .reduce((doc, batch) => applyCommands(doc, batch.commands), createDocument(recipe.name))
}
