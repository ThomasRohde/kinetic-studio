import { it, expect } from 'vitest'
import { summarize, csv } from '../runtime/metrics'
it('reports submitted work and timing separately and keeps every stall in the exported samples', () => {
  const samples = Array.from({ length: 20 }, (_, i) => ({
    seconds: i / 60,
    interval: i === 19 ? 70 : i === 18 ? 50 : 16,
    cpu: 1 + i / 10,
    calls: 120 + i,
    triangles: 700100,
  }))
  expect(summarize(samples)).toEqual({
    fps: 20000 / (16 * 18 + 50 + 70),
    stalls: 1,
    frame: { median: 16, p95: 50, peak: 70 },
    cpu: { median: 1.9, p95: 2.8, peak: 2.9 },
    draws: { median: 129, p95: 138, peak: 139 },
    triangles: { median: 700100, p95: 700100, peak: 700100 },
  })
  const rows = csv(samples).trimEnd().split('\r\n')
  expect(rows).toHaveLength(21)
  expect(rows.at(-1)).toBe('0.316667,70.0000,2.9000,139,700100')
  expect(() => summarize([])).toThrow('measurement')
})
