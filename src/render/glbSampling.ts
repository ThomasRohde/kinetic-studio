import type { SceneDocument, Vec3 } from '../core'
import { axisIndex, keyTimes, returnTime, rotationTravel } from '../core/keys'
import { plan } from '../core/graph'

const MAX_SAMPLES = 36_001
const MAX_NODE_SAMPLES = 2_000_000

// Follow the same graph as evaluate(). Sum absolute angular travel before
// projecting to quaternions. A carrier, a pinion and a local spin can add
// up to several turns even when no individual input is fast.
function rotationBudget(doc: SceneDocument) {
  const { driversFirst, byTarget, carrierFrames } = plan(doc)
  const travel = new Map<string, Vec3>()
  const operations: ((a: number, b: number) => boolean)[] = []
  for (const n of driversFirst) {
    const channels = byTarget.get(n.id)
    if (!channels) continue
    const out: Vec3 = [0, 0, 0],
      rate: Vec3 = [0, 0, 0]
    travel.set(n.id, out)
    const keys = channels.filter((m) => m.enabled && m.kind === 'keys' && m.property === 'rotation')
    const inputs: { axis: number; upstream: Vec3; index: number; factor: number }[] = []
    function input(axis: number, id: string, index: number, factor: number) {
      const upstream = travel.get(id)
      if (upstream && factor) inputs.push({ axis, upstream, index, factor: Math.abs(factor) })
    }
    let orbit = 0
    for (const m of channels) {
      if (!m.enabled || m.kind === 'keys' || m.kind === 'explode') continue
      const axis = axisIndex[m.axis]
      if (m.kind === 'orbit') orbit += Math.abs(m.speed)
      if (m.kind === 'spin') rate[axis] += Math.abs(m.speed)
      if (m.kind === 'oscillate' && m.property === 'rotation')
        rate[axis] += Math.abs(m.amplitude) * 2 * Math.PI * m.frequency
      if (m.kind !== 'gear' && m.kind !== 'link') continue
      const ratio = m.kind === 'link' ? m.ratio : ((m.internal ? 1 : -1) * m.sourceTeeth) / m.teeth
      input(axis, m.sourceId, axisIndex[m.sourceAxis ?? m.axis], ratio)
      if (m.kind === 'gear' && m.carrierId) {
        const inherited = carrierFrames.get(m.id)!
        input(axis, m.carrierId, axis, (inherited.target ? 0 : 1) - (inherited.source ? 0 : ratio))
      }
    }
    if (!keys.length && !inputs.length && !orbit && !rate.some(Boolean)) continue
    operations.push((a, b) => {
      out.fill(0)
      for (const m of keys) if (m.kind === 'keys') rotationTravel(out, m, a, b)
      for (let j = 0; j < 3; j++) out[j] += rate[j] * (b - a)
      for (const d of inputs) out[d.axis] += d.upstream[d.index] * d.factor
      return Math.max(out[0] + out[1] + out[2], orbit * (b - a)) > 90.000001
    })
  }
  return (a: number, b: number) => {
    for (const test of operations) if (test(a, b)) return true
    return false
  }
}

/** Include the authored fps grid and both sides of step jumps. For rapid
 * rotation, refine each monotone interval before glTF interpolates the
 * shortest arc. A single time grid keeps all linked transforms in sync. */
export async function sampleTimes(doc: SceneDocument, signal: AbortSignal) {
  const { duration, fps } = doc.timeline
  let rate = fps
  for (const m of doc.motions)
    if (m.enabled && m.kind === 'oscillate' && m.amplitude) rate = Math.max(rate, m.frequency * 8)
  const samplingFps = fps * Math.ceil(rate / fps)
  const count = Math.ceil(duration * samplingFps) + 1
  const limit = Math.min(MAX_SAMPLES, Math.floor(MAX_NODE_SAMPLES / Math.max(1, doc.nodes.length)))
  function check(total: number) {
    if (total > limit)
      throw Error(
        'GLB animation exceeds 36,001 samples or 2 million node samples. Reduce duration, fps or drive speed, or export the current pose.',
      )
  }
  check(count)
  // Distinct double precision times can collapse in a float32 glTF track.
  const times = new Map<number, number>()
  const add = (t: number) => {
    if (t < 0 || t > duration) return
    times.set(Math.fround(t), t)
    check(times.size)
  }
  for (let i = 0; i < count; i++) add(Math.min(duration, i / samplingFps))
  for (const m of doc.motions)
    if (m.enabled && m.kind === 'keys') {
      for (const t of keyTimes(m)) add(t)
      for (let i = 1; i < m.keys.length; i++) {
        if (m.keys[i - 1].interpolation !== 'step') continue
        const t = m.keys[i].time
        add(t - Math.max(1e-6, t * 2 ** -22))
        if (m.pingPong) {
          const reverse = returnTime(t, m.pingPong)
          add(reverse + Math.max(1e-6, reverse * 2 ** -22))
        }
      }
    }
  add(duration)
  const split = rotationBudget(doc)
  const pending = [...times.values()].sort((a, b) => b - a)
  const result = [pending.pop()!]
  let lastYield = performance.now()
  while (pending.length) {
    if (performance.now() - lastYield > 12) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      lastYield = performance.now()
    }
    const a = result[result.length - 1],
      b = pending[pending.length - 1]
    if (!split(a, b)) {
      result.push(pending.pop()!)
      continue
    }
    const mid = (a + b) / 2
    if (Math.fround(mid) === Math.fround(a) || Math.fround(mid) === Math.fround(b))
      throw Error('Rotation changes too quickly for GLB time precision. Lengthen the interval.')
    pending.push(mid)
    check(result.length + pending.length)
  }
  return result
}
