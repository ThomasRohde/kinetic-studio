import { applyCommands, createDocument } from '../core'
import { planetary } from './planetary'
import { orrery } from './orrery'
import { wave } from './wave'
import { rigger } from './rigger'
import { foundry } from './foundry'
import { gantry } from './gantry'

const studies = [
  { id: 'atlas', name: 'Atlas', description: 'Planetary drive · 4:1 reduction', build: planetary },
  { id: 'meridian', name: 'Meridian', description: 'Astronomical orrery', build: orrery },
  { id: 'tidal', name: 'Tidal', description: 'Kinetic wave sculpture', build: wave },
]
const machines = [
  { id: 'rigger', name: 'RIGGER', description: 'IK arm, hoist & winch', build: rigger },
  {
    id: 'foundry',
    name: 'FOUNDRY',
    description: 'PX–8 optical pyrometer',
    build: foundry,
  },
]
const fieldUnit = {
  id: 'field-unit',
  name: 'FIELD UNIT',
  description: 'Articulated ice surveyor',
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
export const examples = [
  ...studies,
  ...machines,
  { id: 'gantry', name: 'Gantry', description: 'Game Ready · independent drives', build: gantry },
]
export const worlds = [
  {
    id: 'operator',
    name: 'The Operator',
    description: 'Climb the platform and open the valve.',
    seconds: 32,
    shots: 8,
    cue: 'At 14 s, select Lin to inspect the grip.',
  },
  {
    id: 'herd',
    name: 'The Herd',
    description: 'Follow 24 red deer over the ridge.',
    seconds: 36,
    shots: 11,
    cue: 'Select Hart and company to trace individual hoof contacts.',
  },
  {
    id: 'field',
    name: 'Field Station',
    description: 'Guide a three-person hoist operation.',
    seconds: 42,
    shots: 13,
    cue: 'Scrub across 11 s to see the handoff. Change the hoist time to retime the lift.',
  },
  {
    id: 'highline',
    name: 'Reclamation',
    description: 'Explore an abandoned forest cableway.',
    seconds: 78,
    shots: 15,
    cue: 'Select the woodland to thin a clearing or change the season.',
  },
].map((item) => ({ ...item, file: item.id + '.kinetic.json', framingAspect: 16 / 9 }))
export const packaged = [...films, fieldUnit, ...worlds]
export const gallery = [fieldUnit, ...machines, ...films, ...studies]

export function example(id: string) {
  const recipe = examples.find((e) => e.id === id) ?? examples[0]
  return recipe
    .build()
    .reduce((doc, batch) => applyCommands(doc, batch.commands), createDocument(recipe.name))
}
