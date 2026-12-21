import { applyCommands, createDocument } from '../core'
import { planetary } from './planetary'
import { orrery } from './orrery'
import { wave } from './wave'
import { rigger } from './rigger'
import { foundry } from './foundry'

const studies = [
  { id: 'atlas', name: 'Atlas', description: 'Planetary drive · 4:1 reduction', build: planetary },
  { id: 'meridian', name: 'Meridian', description: 'Astronomical orrery', build: orrery },
  { id: 'tidal', name: 'Tidal', description: 'Kinetic wave sculpture', build: wave },
]
const machines = [
  { id: 'rigger', name: 'RIGGER', description: 'Valve service · IK, hoist and torque', build: rigger },
  {
    id: 'foundry',
    name: 'FOUNDRY',
    description: 'PX–8 optical pyrometer · Surface laboratory',
    build: foundry,
  },
]
const fieldUnit = {
  id: 'field-unit',
  name: 'FIELD UNIT',
  description: 'Sounding ice · Articulated survey robot',
  file: 'field-unit.kinetic',
  framingAspect: 1,
}
export const films = [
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
export const examples = [...studies, ...machines]
export const packaged = [...films, fieldUnit]
export const gallery = [fieldUnit, ...machines, ...films, ...studies]

export function example(id: string) {
  const recipe = examples.find((e) => e.id === id) ?? examples[0]
  return recipe
    .build()
    .reduce((doc, batch) => applyCommands(doc, batch.commands), createDocument(recipe.name))
}
