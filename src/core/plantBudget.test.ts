import { expect, it } from 'vitest'
import { applyCommands, createDocument } from './index'

it('reserves the industrial islands and pins that survive a reduction exactly once', () => {
  const reserve = (extra: Record<string, unknown>) =>
    applyCommands(
      createDocument(),
      ['land', 'copse'].map((id, i) => ({
        op: 'create',
        node: {
          id,
          name: id,
          living: {
            kind: 'terrain',
            options: { groundCover: 100000, rocks: 0, trees: 0, ...(i ? extra : {}) },
          },
        },
      })),
    )
  const pin = { locked: true, position: [0, 0], species: 'birch', variant: 1, scale: 1, rotation: 0 }
  expect(() => reserve({ overrides: [{ id: 'cover-4', ...pin }] })).not.toThrow()
  expect(() => reserve({ overrides: [{ id: 'tree-12', ...pin }] })).toThrow('200k plants')
  expect(() => reserve({ preset: 'industrial' })).toThrow('200k plants')
  const industrial = {
    preset: 'industrial',
    groundCover: 99479,
    trees: 1,
    overrides: [{ id: 'cover-201511', ...pin }],
  }
  expect(() => reserve(industrial)).not.toThrow()
  expect(() => reserve({ ...industrial, obstacle: [0, 0, 3200] })).toThrow('200k plants')
})
