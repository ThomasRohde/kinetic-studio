import type { Cast } from './runtime'

type Clock = { times: number[]; steps: number[] }

/** Add source knots to a regular project clock. Store two identical samples
 * bracketing a nonrepresentable edge so playback at the exact decimal time
 * agrees in both directions. The adjacent float32 neighbours carry the two
 * one-sided values. A linear player sees a sub-frame transition there. */
export function sampleRig(start: number, duration: number, fps: number, clocks: Iterable<Clock>) {
  const count = Math.ceil(duration * fps)
  const rows = new Map<number, number>()
  const max = 36001
  function key(at: number, t: number) {
    if (at >= 0 && at <= Math.fround(duration)) rows.set(at, Math.min(start + duration, Math.max(start, t)))
    if (rows.size > max) throw Error('More than 36,001 rig samples. Shorten this take or lower fps.')
  }
  for (let i = 0; i < count; i++) key(Math.fround(i / fps), start + i / fps)
  const edge = new Set<number>()
  for (const clock of clocks) {
    for (const t of clock.times) if (t >= start && t <= start + duration) key(Math.fround(t - start), t)
    for (const t of clock.steps) if (t >= start && t <= start + duration) edge.add(t)
  }
  const temp = new Float32Array(1),
    bits = new Uint32Array(temp.buffer)
  for (const t of edge) {
    const rel = t - start
    temp[0] = rel
    if (temp[0] > rel) bits[0]--
    const left = temp[0]
    const before = bits[0]
    if (before) {
      bits[0]--
      key(temp[0], start + temp[0])
    }
    bits[0] = before
    key(left, t)
    if (left < rel) {
      bits[0]++
      key(temp[0], t)
    }
    bits[0]++
    key(temp[0], start + temp[0])
  }
  key(0, start)
  key(Math.fround(duration), start + duration)
  const times = Float32Array.from([...rows.keys()].sort((a, b) => a - b))
  const seek = Array.from(times, (t) => rows.get(t)!)
  if (times.length < 2) throw Error('This rig sample interval cannot be represented in glTF.')
  return { times, seek }
}
export function rigGrid(cast: Cast, start: number, duration: number, fps: number) {
  function* clocks() {
    for (const o of cast.values())
      if (o.instance.knots && !o.source.hidden) yield o.instance.knots(start + duration, start)
  }
  return sampleRig(start, duration, fps, clocks())
}
