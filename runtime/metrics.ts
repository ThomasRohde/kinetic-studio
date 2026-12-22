/** The animation-frame clock includes waits for presentation. CPU measures
 * the callback through draw submission, including any WebGL back-pressure. */
export interface Reading {
  seconds: number
  interval: number
  cpu: number
  calls: number
  triangles: number
}
export function summarize(readings: Reading[]) {
  if (!readings.length) throw Error('Complete a playback measurement first.')
  function stats(field: keyof Reading) {
    const values = readings.map((s) => s[field]).sort((a, b) => a - b)
    const percentile = (p: number) => values[Math.ceil(p * values.length) - 1]
    return { median: percentile(0.5), p95: percentile(0.95), peak: values.at(-1)! }
  }
  return {
    fps: (1000 * readings.length) / readings.reduce((n, r) => n + r.interval, 0),
    stalls: readings.filter((r) => r.interval > 50).length,
    frame: stats('interval'),
    cpu: stats('cpu'),
    draws: stats('calls'),
    triangles: stats('triangles'),
  }
}
export function csv(samples: Reading[]) {
  return [
    'clip_seconds,interval_ms,cpu_submit_ms,draw_calls,submitted_triangles',
    ...samples.map((r) =>
      [r.seconds.toFixed(6), r.interval.toFixed(4), r.cpu.toFixed(4), r.calls, r.triangles].join(','),
    ),
    '',
  ].join('\r\n')
}
