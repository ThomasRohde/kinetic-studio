import { it, expect } from 'vitest'
import { PlaybackBudget, stillDimensions } from './preview'

it('reduces playback cost only during sustained slow renders, then restores detail', () => {
  const b = new PlaybackBudget()
  for (let n = 0; n < 3; n++) expect(b.sample(0.1, true, true)).toBe(0)
  expect(b.sample(0.016, true, true)).toBe(0)
  for (let n = 0; n < 12; n++) expect(b.sample(1, true, false)).toBe(0)
  for (let n = 0; n < 4; n++) b.sample(0.08, true, true)
  expect(b.sample(0.035, true, true)).toBe(1)
  for (let n = 0; n < 4; n++) b.sample(0.1, true, true)
  expect(b.sample(0.035, true, true)).toBe(2)
  for (let n = 0; n < 180; n++) b.sample(0.016, true, true)
  expect(b.sample(0.035, true, true)).toBe(1)
  expect(b.sample(0.08, false, true)).toBe(0)
})
it('keeps the aspect of a narrow viewport within the 4096 pixel still limit', () => {
  expect(stillDimensions(1920, 16 / 9)).toEqual({ width: 1920, height: 1080 })
  expect(stillDimensions(4096, 9 / 16)).toEqual({ width: 2304, height: 4096 })
  expect(stillDimensions(1024, 3 / 4)).toEqual({ width: 1024, height: 1365 })
})
