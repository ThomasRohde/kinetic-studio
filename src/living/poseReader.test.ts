import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { Matrix4 } from 'three'
import { parseDocument, applyCommands } from '../core/document'
import { poseReader } from './poseReader'

const base = parseDocument(readFileSync('public/examples/operator.kinetic.json', 'utf8'))
function probe(child?: string) {
  const doc = applyCommands(base, [
    { op: 'create', node: { id: 'support', name: 'Support' } },
    ...(child ? [{ op: 'reparent' as const, id: child, parentId: 'support' }] : []),
    {
      op: 'motion',
      motion: {
        kind: 'oscillate',
        id: 'bob',
        targetId: 'support',
        axis: 'y',
        property: 'position',
        amplitude: 80,
        frequency: 1,
        phase: 0,
      },
    },
  ])
  const actor = doc.nodes.find((n) => n.id === 'lin')!
  const read = poseReader(doc, {
    source: { id: actor.id, recipe: actor.living! },
    instance: { inspect: (_, link) => link!.matrix },
  })
  return (t: number) => read(t) as Matrix4
}

it('reuses the equipment frame while only an unrelated object moves', () => {
  const read = probe()
  expect(read(0)).toBe(read(0.25))
})
it.each([
  ['wheel', 80],
  ['lin', -80],
] as const)('tracks the moving parent of %s', (child, delta) => {
  const read = probe(child)
  expect(read(0.25).elements[13]! - read(0).elements[13]!).toBeCloseTo(delta)
})
