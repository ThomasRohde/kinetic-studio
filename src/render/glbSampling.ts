import { includeSubjects } from '../production/tracking'
import { CAMERA_ID, type SceneDocument, type Vec3 } from '../core/schema'
import { axisIndex, keyTimes, returnTime, rotationTravel } from '../core/keys'
import { dependencies, plan } from '../core/graph'
import { includeMechanics, mechanicalTargets } from '../mechanics/graph'

export const MAX_SAMPLES = 36_001
export const MAX_NODE_SAMPLES = 2_000_000
export const MAX_WORK = 24_000_000

/** Separate local writers, inherited movement and evaluation inputs. Keep
 * the complete document for the initial pose, exported hierarchy and meshes.
 * This view is internal to the evaluator and never replaces an editor file. */
export function motionScope(doc: SceneDocument, fps = doc.timeline.fps, explode?: number) {
  const { nodes, byTarget, parentsFirst } = plan(doc)
  const visible = new Set<string>()
  const moving = new Set<string>()
  const targets = mechanicalTargets(doc)
  if (doc.shots?.length) targets.add(CAMERA_ID)
  for (const m of doc.motions) {
    if (!m.enabled) continue
    if (m.kind === 'explode' && (m.start === undefined || explode !== undefined)) continue
    targets.add(m.targetId)
  }
  if (doc.physics?.enabled) for (const t of doc.physics.bake?.tracks ?? []) targets.add(t.targetId)
  for (const n of parentsFirst) {
    if (!n.visible || (n.parentId && !visible.has(n.parentId))) {
      targets.delete(n.id)
      continue
    }
    visible.add(n.id)
    if (targets.has(n.id) || (n.parentId && moving.has(n.parentId))) moving.add(n.id)
  }
  const keep = new Set(targets)
  includeSubjects(doc, keep, nodes)
  const mechanics = includeMechanics(doc, keep)
  // Iterating an expanding Set also visits newly found references. A
  // hidden gear driver is still needed. Unrelated hidden drives are not.
  for (const id of keep) {
    const n = nodes.get(id)
    if (n?.parentId) keep.add(n.parentId)
    if (n?.sourceId) keep.add(n.sourceId)
    for (const m of byTarget.get(id) ?? [])
      if (m.enabled) for (const driver of dependencies(m)) keep.add(driver)
  }
  const physics = doc.physics
  const sparse: SceneDocument = {
    ...doc,
    ...mechanics,
    physics:
      physics?.enabled && physics.bake
        ? {
            ...physics,
            bake: {
              ...physics.bake,
              tracks: physics.bake.tracks.filter((track) => keep.has(track.targetId)),
            },
          }
        : undefined,
    timeline: { ...doc.timeline, fps },
    nodes: doc.nodes.filter((n) => keep.has(n.id)),
    motions: doc.motions.filter((m) => m.enabled && keep.has(m.targetId)),
  }
  Object.freeze(sparse.nodes)
  Object.freeze(sparse.motions)
  Object.freeze(sparse)
  const writers = targets.size - Number(targets.has(CAMERA_ID))
  const workPerFrame = Math.max(1, sparse.nodes.length + sparse.motions.length)
  const limit = Math.min(
    MAX_SAMPLES,
    Math.floor(MAX_NODE_SAMPLES / Math.max(1, targets.size)),
    Math.floor(MAX_WORK / workPerFrame),
  )
  return { sparse, targets, moving, visible, writers, workPerFrame, limit }
}
export type MotionScope = ReturnType<typeof motionScope>

export function checkSamples(scope: MotionScope, total: number) {
  if (total <= scope.limit) return
  const factor = Math.max(1, scope.targets.size)
  throw Error(
    'GLB animation needs at least ' +
      total.toLocaleString('en-US') +
      ' times × ' +
      factor +
      ' local targets. This rig allows ' +
      scope.limit.toLocaleString('en-US') +
      ' times (36,001 times, 2 million target samples or 24 million dependency visits). ' +
      'Shorten the duration, reduce fps or drive speed, or export the current pose.',
  )
}

export function samplingRate(doc: SceneDocument) {
  let rate = doc.timeline.fps
  for (const m of doc.motions)
    if (m.enabled && m.kind === 'oscillate' && m.amplitude) rate = Math.max(rate, m.frequency * 8)
  return doc.timeline.fps * Math.ceil(rate / doc.timeline.fps)
}

const boundary = (t: number) => Math.max(1e-6, t * 2 ** -22)

/** Float32 keys impose a timing precision floor. Bracket hard cuts rather
 * than interpolating across a frame. Knots replace a coincident grid time. */
export function initialGrid(scope: MotionScope, start = 0, end = scope.sparse.timeline.duration) {
  const doc = scope.sparse
  const { duration } = doc.timeline
  const rate = samplingRate(doc)
  const count = Math.ceil((end - start) * rate) + 1
  checkSamples(scope, count)
  const times = new Map<number, number>()
  const add = (t: number) => {
    if (t < start || t > end) return
    times.set(Math.fround(t - start), t)
    checkSamples(scope, times.size)
  }
  for (let i = 0; i < count; i++) add(Math.min(end, start + i / rate))
  for (const t of doc.timeline.loopRange ?? []) add(t)
  if (doc.physics?.enabled && doc.physics.bake?.tracks.length) {
    const { steps, hz } = doc.physics.bake
    for (let i = 0; i <= steps && i / hz <= duration; i++) add(i / hz)
  }
  for (const m of doc.motions) {
    if (m.kind === 'explode' && m.start !== undefined && m.end !== undefined) {
      add(m.start)
      add(m.end)
    }
    if (m.kind !== 'keys') continue
    for (const t of keyTimes(m)) add(t)
    for (let i = 1; i < m.keys.length; i++) {
      if (m.keys[i - 1].interpolation !== 'step') continue
      const t = m.keys[i].time
      add(t - boundary(t))
      if (m.pingPong) {
        const reverse = returnTime(t, m.pingPong)
        add(reverse + boundary(reverse))
      }
    }
  }
  for (const shot of doc.shots ?? []) {
    for (const t of [shot.start, shot.end]) {
      add(t - boundary(t))
      add(t)
      add(t + boundary(t))
    }
  }
  add(start)
  add(end)
  return [...times.values()].sort((a, b) => a - b)
}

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

/** Bound angular travel before quaternion projection. This grid is shared
 * by linked transforms. Curved motion and winches are refined by the sampler. */
export async function sampleTimes(
  doc: SceneDocument,
  signal: AbortSignal,
  scope = motionScope(doc),
  start = 0,
  end = doc.timeline.duration,
) {
  signal.throwIfAborted()
  const split = rotationBudget(scope.sparse)
  const pending = initialGrid(scope, start, end).reverse()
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
    if (
      Math.fround(mid - start) === Math.fround(a - start) ||
      Math.fround(mid - start) === Math.fround(b - start)
    )
      throw Error('Rotation changes too quickly for GLB time precision. Lengthen the interval.')
    pending.push(mid)
    checkSamples(scope, result.length + pending.length)
  }
  return result
}
