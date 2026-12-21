import { applyCommands, createDocument } from '../core'
import { planetary } from './planetary'
import { orrery } from './orrery'
import { wave } from './wave'
import { rigger } from './rigger'
import { foundry } from './foundry'

export const examples = [
  { id: 'atlas', name: 'Atlas', description: 'Planetary drive · 4:1 reduction', build: planetary },
  { id: 'meridian', name: 'Meridian', description: 'Astronomical orrery', build: orrery },
  { id: 'tidal', name: 'Tidal', description: 'Kinetic wave sculpture', build: wave },
  { id: 'rigger', name: 'RIGGER', description: 'Valve service · IK, hoist and torque', build: rigger },
  {
    id: 'foundry',
    name: 'FOUNDRY',
    description: 'PX–8 optical pyrometer · Surface laboratory',
    build: foundry,
  },
]
export const packaged = [
  {
    id: 'metamorphosis',
    name: 'Metamorphosis',
    description: 'Kestrel · Transforming rover',
    file: 'metamorphosis.kinetic',
    framingAspect: 1,
    filmSeconds: 22,
  },
  {
    id: 'aria',
    name: 'Aria',
    description: 'Music box · 15 tuned bars',
    file: 'aria.kinetic',
    framingAspect: 1.43,
    filmSeconds: 24,
  },
  {
    id: 'cascade',
    name: 'Cascade',
    description: 'Marble lift · Rigid bodies',
    file: 'cascade.kinetic',
    framingAspect: 1.32,
    filmSeconds: 15,
  },
]
export const gallery = [...packaged, ...examples]

export function example(id: string) {
  const recipe = examples.find((e) => e.id === id) ?? examples[0]
  return recipe
    .build()
    .reduce((doc, batch) => applyCommands(doc, batch.commands), createDocument(recipe.name))
}
