import {
  Box,
  Circle,
  Cylinder,
  Cone,
  Donut,
  Torus,
  Settings2,
  Spline,
  Rotate3d,
  CodeXml,
  Folder,
  PersonStanding,
  TreePine,
  Trees,
  PawPrint,
  Bird,
  Boxes,
  Link2,
  Orbit,
  Axis3d,
  ChevronsLeftRight,
  GitFork,
  Cog,
  ArrowLeftRight,
  Diamond,
  UnfoldVertical,
} from 'lucide-react'
import type { SceneNode } from '../core'

export const shapes = {
  box: Box,
  sphere: Circle,
  cylinder: Cylinder,
  cone: Cone,
  pipe: Donut,
  torus: Torus,
  gear: Cog,
  extrude: Spline,
  revolve: Rotate3d,
  source: CodeXml,
  group: Folder,
}
export const motions = {
  keys: Diamond,
  spin: Rotate3d,
  oscillate: ChevronsLeftRight,
  gear: Cog,
  link: GitFork,
  orbit: Orbit,
  crank: ArrowLeftRight,
  explode: UnfoldVertical,
}
export const motionNames = {
  keys: 'Keyframes',
  spin: 'Spin',
  oscillate: 'Oscillate',
  gear: 'Gear mesh',
  link: 'Linked rotation',
  orbit: 'Orbit',
  crank: 'Crank slider',
  explode: 'Explode',
}
export function nodeIcon(n: SceneNode) {
  const r = n.living
  if (r) {
    switch (r.kind) {
      case 'person':
        return PersonStanding
      case 'tree':
        return TreePine
      case 'terrain':
        return Trees
      case 'animal':
        return r.options.species === 'raven' ? Bird : PawPrint
      case 'herd':
        return PawPrint
      case 'mechanism':
        return Cog
      case 'model':
        return Boxes
    }
  }
  return n.sourceId ? Link2 : (shapes[n.geometry?.kind ?? 'group'] ?? Axis3d)
}
