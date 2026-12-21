import { expect, it } from 'vitest'
import { applyCommands, createDocument } from '../../src/core'
import { energy, reviewBindings } from '../../src/sound/metering'

it('measures exact delivery windows, channel balance and quiet ranges, including the final partial window', () => {
  const left = new Float32Array(48000),
    right = new Float32Array(48000)
  left.fill(0.25, 0, 24000)
  right.fill(0.5, 0, 24000)
  const e = energy({ left, right, rate: 48000 })
  expect(e.stereoRms[0]).toBeCloseTo(0.25 / Math.SQRT2, 5)
  expect(e.stereoRms[1]).toBeCloseTo(0.5 / Math.SQRT2, 5)
  expect(e.peak.slice(0, 12)).toEqual(Array(12).fill(0.5))
  expect(e.rms[0]).toBeCloseTo(Math.sqrt(0.3125 / 2), 5)
  expect(e.quiet).toEqual([[0.5, 1]])
  const silent = new Float32Array(44101)
  expect(energy({ left: silent, right: silent, rate: 44100 }).quiet[0][1]).toBeCloseTo(44101 / 44100, 6)
})
it('flags unlikely labels without rejecting a cross-component drive or guessing from arbitrary letters', () => {
  const doc = applyCommands(createDocument(), [
    { op: 'create', node: { id: 'wheel_L', name: 'Left' } },
    { op: 'motion', motion: { id: 'spin', targetId: 'wheel_L', speed: 360, kind: 'spin' } },
  ])
  const issues = (targetId: string) =>
    reviewBindings(doc, { targetId, bindings: [{ kind: 'motor', driveId: 'wheel_L' }] })
  expect(issues('hingeRight')).toHaveLength(1)
  expect(issues('steering-column')).toEqual([])
  expect(issues('central')).toEqual([])
  expect(issues('left_brake')).toEqual([])
  expect(
    reviewBindings(doc, { targetId: 'bolt', bindings: [{ kind: 'travel', axis: 'x' }] })[0].reason,
  ).toContain('local track')
})
