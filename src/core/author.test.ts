import { expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate } from '.'
import { dragPose } from './author'
it('changes a keyed pose without baking orbital motion or adding the spin twice', () => {
  const d = applyCommands(createDocument(), [
    { op: 'create', node: { id: 'wheel', name: 'Wheel', position: [20, 0, 0] } },
    {
      op: 'motion',
      motion: {
        id: 'rotation',
        kind: 'keys',
        targetId: 'wheel',
        property: 'rotation',
        axis: 'z',
        keys: [{ time: 0, value: 15 }],
      },
    },
    { op: 'motion', motion: { id: 'spin', kind: 'spin', targetId: 'wheel', speed: 360 } },
    { op: 'motion', motion: { id: 'orbit', kind: 'orbit', targetId: 'wheel', speed: 90, pivot: [0, 0, 0] } },
  ])
  const n = d.nodes[0]
  const moved = applyCommands(d, [
    ...dragPose(d, n, 'rotation', 1, [0, 0, 375], [0, 0, 40]),
    ...dragPose(d, n, 'position', 1, [0, 20, 0], [0, 25, 0]),
  ])
  const pose = evaluate(moved, 1).transforms.get(n.id)!
  expect(pose.position[1]).toBeCloseTo(25)
  expect(pose.rotation[2]).toBeCloseTo(400)
  expect(moved.nodes[0].position[0]).toBeCloseTo(25)
  expect(moved.nodes[0].rotation[2]).toBe(0)
})
