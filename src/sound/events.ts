import { includeSubjects } from '../production/tracking'
import { livingScore, type Cue, type Layer } from './foley'
import { Euler, Quaternion } from 'three'
import { acousticFrames, type AcousticFrame } from '../physics/acoustic'
import { resolveVoice } from './author'
import { db, clamp, instruments, pitchOf, type Instrument, type Measures } from './materials'
import {
  MAX_MOTION_POINTS,
  MAX_STRIKES,
  MAX_SUSTAINS,
  MAX_CURVE_POINTS,
  MAX_DRIVER_STEPS,
  productionDuration,
  soundDuration,
  type Binding,
  type ContactKind,
  type FrictionMaterial,
} from './schema'
import { isContinuous } from './workload'
import { controls, MotionCurve } from './curves'
import { includeMechanics, mechanicalChannels, mechanicalTurns } from '../mechanics/graph'
import { requireMechanicalPose } from '../mechanics/solve'
import type { SceneDocument, Vec3, Camera } from '../core/schema'
import { evaluate, worldMatrices } from '../core/motion'
import { dependencies } from '../core/graph'
import { keyTimes } from '../core/keys'

export { MAX_STRIKES, MAX_SUSTAINS, MAX_CURVE_POINTS } from './schema'
export interface Strike {
  sourceId: string
  hz: number
  strength: number
  pitched: boolean
  weight: number
  hardness: number
  decay?: number
  /** Contact voice, its tension from 0 to 1 and the tooth that meets it. */
  voice?: ContactKind
  tension?: number
  tooth?: number
}
export interface Hit {
  time: number
  kind: Binding['kind'] | 'impact' | 'audition' | Cue
  marker?: string
  point: Vec3
  strikes: Strike[]
  contact?: AcousticFrame
  partner?: string
}
export interface SurfacePoint {
  time: number
  point: Vec3
  speed: number
  slip: number
  load: number
  direction?: number
}
export interface Stream {
  kind: 'surface' | 'motor' | 'travel' | 'bed' | 'friction' | Layer
  sourceId: string
  otherId?: string
  time: number
  end: number
  points: SurfacePoint[]
  /** Production uses packed motion data in place of explicit points.
   * Consumers read both representations through controls(stream). */
  motion?: MotionCurve
  material?: FrictionMaterial
  bindingIndex?: number
  gain: number
  rough: number
  hz: number
}
export interface Score {
  version: 1
  duration: number
  instruments: Map<string, Instrument>
  hits: Hit[]
  streams: Stream[]
  cameras: { time: number; view: Camera }[]
  dropped: number
  warnings: string[]
}
export function eventVoice(
  v: Instrument,
  amount: number,
  note?: number | string,
  other?: Instrument,
): Strike {
  const { settings: s, body: b } = v
  const source = s.note ?? note
  const hard = other ? Math.sqrt(b.hard * other.body.hard) : b.hard
  return {
    sourceId: s.targetId,
    hz: pitchOf(v, note ?? s.note),
    strength: amount * db(s.gain),
    pitched: !!source,
    hardness: hard,
    weight: clamp(b.estimate, 0.002, 0.07),
  }
}
function impulses(score: Score, doc: SceneDocument, active: Set<string>) {
  const bake = doc.physics?.enabled ? doc.physics.bake : undefined
  if (!bake) return
  if (!bake.acoustic) {
    score.warnings.push(
      'This recording predates sound. Run Physics and bake again to hear physical contacts.',
    )
    return
  }
  if (bake.acoustic.overflow)
    score.warnings.push(
      bake.acoustic.overflow + ' pressure samples exceeded the recording limit. Shorten the take.',
    )
  const last = new Map<string, number>(),
    surfaces = new Map<string, Stream>()
  const tick = new Map<string, AcousticFrame>()
  let current = 0,
    points = 0
  const flush = () => {
    for (const [pair, c] of tick) {
      const t = c.tick / bake.hz
      const a = score.instruments.get(c.a),
        b = score.instruments.get(c.b)
      const voices: Strike[] = []
      // One collision can excite two bodies. Preserve a single spatial and
      // temporal event even when both members have a resonant finish.
      if (t - (last.get(pair) ?? -1) >= 0.038 && c.approach >= 3 && c.impulse > 0) {
        for (const source of [a, b]) {
          if (!source) continue
          const { settings: s } = source,
            other = source === a ? b : a
          if (!active.has(s.targetId) || c.approach < (s.threshold ?? 74)) continue
          const accent = s.bindings?.find(
            (v) => v.kind === 'collision' && (!v.otherId || v.otherId === (source === a ? c.b : c.a)),
          )
          const level = accent ? db(accent.gain) : (s.impact ?? 1)
          if (level <= 0) continue
          const energy = clamp(Math.sqrt((c.impulse * c.approach) / 2600), 0.009, 2)
          const velocity = s.velocity ?? 0.84
          const intensity = velocity === 0 ? 1 : energy ** velocity
          voices.push({ ...eventVoice(source, level * intensity, accent?.note, other), decay: accent?.decay })
        }
        if (voices.length) {
          if (voices.length === 2) for (const v of voices) v.strength *= 0.71
          last.set(pair, t)
          if (score.hits.length < MAX_STRIKES)
            score.hits.push({ time: t, kind: 'impact', point: c.point, strikes: voices, contact: c })
          else score.dropped++
        }
      }
      const drives = [a, b].filter(
        (v): v is Instrument =>
          !!v &&
          active.has(v.settings.targetId) &&
          ((c.roll > 9 && (v.settings.roll ?? 0.6) > 0) || (c.slip > 14 && (v.settings.slip ?? 0.5) > 0)),
      )
      if (!drives.length || c.impulse <= 0) continue
      const owner = drives[0],
        sourceId = owner.settings.targetId,
        otherId = sourceId === c.a ? c.b : c.a
      const factor = (key: 'roll' | 'slip') =>
        Math.sqrt(
          drives.reduce(
            (sum, v) => sum + ((v.settings[key] ?? (key === 'roll' ? 0.6 : 0.5)) * db(v.settings.gain)) ** 2,
            0,
          ) / drives.length,
        )
      const rough = b?.body.rough ?? a?.body.rough ?? 0.34
      let strand = surfaces.get(pair)
      if (points >= MAX_CURVE_POINTS) {
        score.dropped++
        continue
      }
      const speed = c.roll > 9 ? c.roll : 0,
        slip = c.slip > 14 ? c.slip : 0
      const move = speed + slip
      const level = (speed * factor('roll') + slip * factor('slip')) / move
      if (!strand || strand.end < t - 0.00001 || strand.sourceId !== sourceId) {
        if (score.streams.length >= MAX_SUSTAINS) {
          score.dropped++
          continue
        }
        strand = { kind: 'surface', sourceId, otherId, time: t, end: t, points: [], gain: 1, rough, hz: 0 }
        score.streams.push(strand)
        surfaces.set(pair, strand)
      }
      strand.end = t + c.duration
      strand.points.push({
        time: t,
        point: c.point,
        speed,
        slip,
        load: level * clamp(Math.sqrt((c.impulse * bake.hz) / 130), 0.04, 2.4),
      })
      points++
    }
    tick.clear()
  }
  for (const c of acousticFrames(bake)) {
    if (c.tick / bake.hz > score.duration) break
    if (!active.has(c.a) && !active.has(c.b)) continue
    if (c.tick !== current) {
      flush()
      current = c.tick
    }
    const pair = c.a + '/' + c.b,
      pri = tick.get(pair)
    // Crossing a seam can load two short collider segments under one ball.
    // Pick the firmer support for this tick, retaining the stronger attack.
    if (!pri) tick.set(pair, c)
    else {
      const stronger = c.impulse > pri.impulse ? c : pri
      stronger.approach = Math.max(pri.approach, c.approach)
      stronger.impulse = pri.impulse + c.impulse
      tick.set(pair, stronger)
    }
  }
  flush()
}
const origin = (w: ReturnType<typeof worldMatrices>, id: string): Vec3 =>
  w.get(id)!.elements.slice(12, 15) as Vec3
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export function lerp(a: Vec3, b: Vec3, u: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]
}
// Baked Euler poses change branch at ±180° and at the Y gimbal. Project
// the shortest relative rotation onto the chosen parent axis at every
// solver step. Authored angles already carry their full turn count.
function rotations(values: number[], hz: number, initial: Vec3) {
  const travel = new Float64Array((values.length / 7) * 3)
  travel.set(initial)
  const previous = new Quaternion(),
    relative = new Quaternion()
  for (let i = 1; i < values.length / 7; i++) {
    previous
      .fromArray(values, (i - 1) * 7 + 3)
      .normalize()
      .invert()
    relative
      .fromArray(values, i * 7 + 3)
      .normalize()
      .multiply(previous)
    const { x, y, z, w } = relative,
      r = Math.hypot(x, y, z)
    const factor = r > 1e-12 ? (Math.atan2(r, Math.abs(w)) * (w < 0 ? -360 : 360)) / (Math.PI * r) : 0
    travel[3 * i] = travel[3 * i - 3] + x * factor
    travel[3 * i + 1] = travel[3 * i - 2] + y * factor
    travel[3 * i + 2] = travel[3 * i - 1] + z * factor
  }
  return (t: number, axis: number) => {
    const tick = Math.min(values.length / 7 - 1, t * hz)
    const a = Math.floor(tick),
      b = Math.ceil(tick),
      start = travel[3 * a + axis]
    return start + (travel[3 * b + axis] - start) * (tick - a)
  }
}
/** A fixed tension, or one that follows the driver from slack to tight. */
function tensionAt({ tension = 0.5 }: Binding, value: number) {
  if (typeof tension === 'number') return tension
  const [slack, tight] = tension
  return clamp((value - slack) / (tight - slack))
}
type Track = {
  voice: Instrument
  b: Binding
  index: number
  last?: { value: number; point: Vec3; delta: number; time: number }
  stream?: Stream
}
/** Constrained transforms are solved into Euler angles on each frame. Keep
 * the shortest relative rotation, except for explicit winch turns. */
function trackedRotation() {
  const q = new Quaternion(),
    previous = new Quaternion(),
    angles = new Euler()
  let total: Vec3 | undefined
  return ([x, y, z]: Vec3) => {
    const r = Math.PI / 180
    q.setFromEuler(angles.set(x * r, y * r, z * r, 'XYZ'))
    if (!total) total = [x, y, z]
    else {
      previous.invert().premultiply(q)
      const { x: a, y: b, z: c, w } = previous
      const size = Math.hypot(a, b, c)
      if (size > 1e-12) {
        const k = (Math.atan2(size, Math.abs(w)) * (w < 0 ? -360 : 360)) / (Math.PI * size)
        total[0] += a * k
        total[1] += b * k
        total[2] += c * k
      }
    }
    previous.copy(q)
    return total
  }
}
type PlanOptions = {
  until?: number
  audition?: string
  frictionIndex?: number
  explode?: number
  production?: boolean
  progress?: (value: number) => void
}
function mechanisms(score: Score, doc: SceneDocument, active: Set<string>, options: PlanOptions) {
  const rows: Track[] = []
  const keep = new Set<string>()
  const tracks = new Map<string, typeof doc.motions>()
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  for (const m of doc.motions)
    if (m.enabled) {
      const list = tracks.get(m.targetId) ?? []
      list.push(m)
      tracks.set(m.targetId, list)
    }
  for (const id of active) {
    const voice = score.instruments.get(id)!
    for (const [index, b] of (voice.settings.bindings ?? []).entries()) {
      if (b.kind === 'collision') continue
      rows.push({ b, voice, index })
      keep.add(id)
      if (b.otherId) keep.add(b.otherId)
      if (b.driveId) keep.add(b.driveId)
    }
  }
  if (
    !rows.length &&
    !tracks.has('$camera') &&
    !doc.shots?.length &&
    !doc.constraints?.some((c) => c.enabled && c.targetId === '$camera')
  ) {
    score.cameras.push({ time: 0, view: doc.camera })
    return
  }
  includeSubjects(doc, keep, nodes)
  const mechanics = includeMechanics(doc, keep)
  for (const id of keep) {
    const node = nodes.get(id)!
    const parent = node.parentId
    if (parent) keep.add(parent)
    if (node.sourceId) keep.add(node.sourceId)
    for (const m of tracks.get(id) ?? []) for (const dep of dependencies(m)) keep.add(dep)
  }
  const phys = doc.physics
  const slim: SceneDocument = {
    ...doc,
    ...mechanics,
    nodes: doc.nodes.filter((n) => keep.has(n.id)),
    motions: doc.motions.filter((m) => m.enabled && (m.targetId === '$camera' || keep.has(m.targetId))),
    physics: phys?.bake
      ? { ...phys, bake: { ...phys.bake, tracks: phys.bake.tracks.filter((t) => keep.has(t.targetId)) } }
      : undefined,
  }
  Object.freeze(slim.nodes)
  Object.freeze(slim.motions)
  const spins = new Map<string, ReturnType<typeof rotations>>()
  const solved = new Map<string, ReturnType<typeof trackedRotation>>()
  const turns = new Map(mechanicalTurns(slim).map((r) => [r.id, 'xyz'.indexOf(r.axis)]))
  const angle = new Map<string, Vec3>()
  for (const [id, channels] of mechanicalChannels(slim))
    if (channels.has('rotation') && id !== '$camera') solved.set(id, trackedRotation())
  if (phys?.enabled && phys.bake)
    for (const track of slim.physics?.bake?.tracks ?? []) {
      spins.set(track.targetId, rotations(track.values, phys.bake.hz, nodes.get(track.targetId)!.rotation))
    }
  // Include authored extrema that fall between fixed samples. Preserve the
  // regular 40 Hz listener clock independently of the mechanism knot times.
  const rate = rows.length ? 120 : 40
  const samples = new Set<number>([score.duration])
  for (let i = 0; i < Math.ceil(rate * score.duration); i++) samples.add(i / rate)
  for (const m of slim.motions)
    if (m.kind === 'keys' && m.targetId !== '$camera')
      for (const time of keyTimes(m)) if (time > 0 && time < score.duration) samples.add(time)
  if (samples.size * (keep.size + rows.length) > MAX_DRIVER_STEPS)
    throw Error('Too many moving sound drivers. Reduce the number of sources or render a shorter take.')
  const schedule = Array.from(samples).sort((a, b) => a - b)
  const controlsCount = samples.size * rows.filter((r) => isContinuous(r.b.kind)).length
  if (controlsCount > MAX_MOTION_POINTS)
    throw Error('Motion sound curves exceed three million points. Choose an earlier out point.')
  const packed = options.production || controlsCount > MAX_CURVE_POINTS
  for (let k = 0; k < schedule.length; k++) {
    const t = schedule[k]
    if (k % 128 === 0) options.progress?.(k / schedule.length)
    const frame = evaluate(slim, t, options.explode)
    requireMechanicalPose(frame, t)
    if (t === score.duration || t === score.cameras.length / 40)
      score.cameras.push({ time: t, view: frame.camera })
    if (!rows.length) continue
    const matrices = worldMatrices(slim, frame)
    for (const [id, integrate] of solved) angle.set(id, integrate(frame.transforms.get(id)!.rotation))
    for (const row of rows) {
      const { b, voice, last } = row
      const s = voice.settings,
        id = s.targetId,
        drive = b.driveId ?? id
      const point = origin(matrices, id)
      const property =
        b.property ?? (['travel', 'cross', 'turn', 'friction'].includes(b.kind) ? 'position' : 'rotation')
      const axis = 'xyz'.indexOf(b.axis ?? 'z')
      const channel = (key: string) => {
        const pose = frame.transforms.get(key)!
        if (property === 'position') return pose.position[axis]
        if (turns.get(key) === axis) return pose.rotation[axis]
        return angle.get(key)?.[axis] ?? spins.get(key)?.(t, axis) ?? pose.rotation[axis]
      }
      const value =
        b.kind === 'distance'
          ? dist(point, origin(matrices, b.otherId!))
          : b.kind === 'pulse'
            ? t
            : channel(drive) - (b.kind === 'friction' && b.otherId ? channel(b.otherId) : 0)
      const delta = last ? value - last.value : 0
      const velocity = last && t > last.time ? Math.abs(delta) / (t - last.time) : 0
      row.last = { time: t, point, value, delta: delta || last?.delta || 0 }
      const amp = db(b.gain)
      if (b.kind === 'motor' || b.kind === 'travel' || b.kind === 'bed' || b.kind === 'friction') {
        const friction = b.kind === 'friction'
        const load = friction ? (b.pressure ?? 1) : 1
        if (!row.stream) {
          if (score.streams.length >= MAX_SUSTAINS) {
            score.dropped++
            continue
          }
          row.stream = {
            kind: b.kind,
            sourceId: id,
            time: 0,
            end: score.duration,
            points: [],
            ...(packed ? { motion: new MotionCurve(schedule, load) } : {}),
            ...(friction ? { otherId: b.otherId, material: b.material, bindingIndex: row.index } : {}),
            gain: amp * db(s.gain),
            rough: voice.body.rough,
            hz: b.note ? pitchOf(voice, b.note) : s.note ? pitchOf(voice) : 76 * 2 ** ((s.pitch ?? 0) / 12),
          }
          score.streams.push(row.stream)
        }
        const driveScale = b.reference ?? (property === 'rotation' ? 360 : 300)
        const filtered =
          friction &&
          (load === 0 || (b.direction === 'down' && delta > 0) || (b.direction === 'up' && delta < 0))
        const speed = b.kind === 'bed' ? 1 : filtered ? 0 : clamp(velocity / driveScale, 0, 6)
        const direction = friction ? Math.sign(delta) : 1
        if (row.stream.motion) row.stream.motion.set(k, point, speed * direction)
        else {
          if (k === 1) {
            row.stream.points[0].speed = speed
            if (friction) row.stream.points[0].direction = direction
          }
          row.stream.points.push({ time: t, point, speed, slip: 0, load, ...(friction ? { direction } : {}) })
        }
        continue
      }
      const play = (u: number, tooth = 0) => {
        if (score.hits.length >= MAX_STRIKES) {
          score.dropped++
          return
        }
        const teeth = b.kind === 'gear'
        const ratio = clamp(
          Math.sqrt(velocity / (b.reference ?? (property === 'rotation' ? 180 : 160))),
          0.28,
          1.25,
        )
        const strength = amp * (b.kind === 'pulse' || b.kind === 'turn' ? 1 : ratio) * (teeth ? 0.39 : 1)
        const strike = eventVoice(voice, strength, b.note)
        strike.decay = b.decay
        if (b.voice) {
          strike.voice = b.voice
          strike.tooth = tooth
          strike.tension = tensionAt(b, last ? last.value + u * (value - last.value) : value)
        }
        score.hits.push({
          kind: b.kind,
          time: last ? last.time + u * (t - last.time) : t,
          point: last ? lerp(last.point, point, u) : point,
          partner: b.otherId,
          strikes: [strike],
        })
      }
      if (!last) {
        if (b.kind === 'pulse' && (b.phase ?? 0) === 0) play(0)
        continue
      }
      if (!delta) continue
      if (b.kind === 'turn') {
        if (
          last.delta * delta < 0 &&
          (b.direction === 'up' ? last.delta > 0 : b.direction === 'down' ? last.delta < 0 : true)
        )
          play(0)
        continue
      }
      if ((b.direction === 'up' && delta < 0) || (b.direction === 'down' && delta > 0)) continue
      const phase = b.phase ?? 0
      if (b.kind === 'cross' || b.kind === 'distance') {
        if ((last.value < phase && value >= phase) || (last.value > phase && value <= phase))
          play((phase - last.value) / delta)
        continue
      }
      const driver = nodes.get(drive)!
      const geom = driver.sourceId ? nodes.get(driver.sourceId)?.geometry : driver.geometry
      const step =
        b.kind === 'gear'
          ? 360 / (b.teeth ?? (geom?.kind === 'gear' ? geom.teeth : 24))
          : (b.interval ?? (b.kind === 'pulse' ? 1 : 90))
      const start = (last.value - phase) / step,
        end = (value - phase) / step
      const first = delta > 0 ? Math.floor(start) + 1 : Math.ceil(start) - 1
      const count = Math.max(0, delta > 0 ? Math.floor(end) - first + 1 : first - Math.ceil(end) + 1)
      const room = Math.min(count, 24, MAX_STRIKES - score.hits.length)
      // The same tooth comes back once each turn, with its own small faults.
      const around = property === 'rotation' && b.kind !== 'pulse' ? Math.max(1, Math.round(360 / step)) : 12
      for (let i = 0; i < room; i++) {
        const n = first + i * Math.sign(delta)
        play(clamp((phase + n * step - last.value) / delta), ((n % around) + around) % around)
      }
      score.dropped += Math.min(Number.MAX_SAFE_INTEGER - score.dropped, count - room)
    }
  }
}
export function planSound(doc: SceneDocument, measures: Measures = {}, options: PlanOptions = {}): Score {
  const duration = options.audition
    ? Math.min(soundDuration, options.until ?? 3)
    : Math.min(options.until ?? doc.timeline.duration, doc.timeline.duration)
  const limit = options.production ? productionDuration : soundDuration
  if (duration > limit + 1e-5)
    throw Error(
      'Render a sound take up to ' + limit + ' seconds. Shorten the project or choose an earlier range.',
    )
  const rows = (doc.sound?.sources ?? []).map((s) => resolveVoice(doc.sound, s))
  const voices = instruments(doc, rows, measures)
  const score: Score = {
    version: 1,
    duration,
    instruments: voices,
    hits: [],
    streams: [],
    cameras: [],
    dropped: 0,
    warnings: [],
  }
  const solo = rows.some((s) => s.solo)
  const active = new Set(rows.filter((s) => !s.mute && (!solo || s.solo)).map((s) => s.targetId))
  if (options.audition) {
    const v = voices.get(options.audition)
    if (!v) throw Error('Choose a sound source to audition.')
    score.cameras = [{ time: 0, view: doc.camera }]
    if (options.frictionIndex !== undefined) {
      const b = v.settings.bindings?.[options.frictionIndex]
      if (!b || b.kind !== 'friction') throw Error('Choose a friction binding to audition.')
      const point = doc.camera.target
      const points = [
        [0, 0],
        [0.04, 0],
        [0.21, 0.32],
        [0.55, 0.65],
        [0.72, 0],
        [0.91, 0],
        [1.14, 1.3],
        [1.48, 0.65],
        [1.52, -0.7],
        [1.98, -1.2],
        [2.25, -0.28],
        [2.6, 0],
        [3, 0],
      ].map(([time, v]) => ({
        time,
        point,
        speed: Math.abs(v),
        direction: Math.sign(v),
        slip: 0,
        load: b.pressure ?? 1,
      }))
      score.streams.push({
        kind: 'friction',
        material: b.material,
        bindingIndex: options.frictionIndex,
        sourceId: options.audition,
        time: 0,
        end: duration,
        points,
        gain: db(b.gain) * db(v.settings.gain),
        rough: v.body.rough,
        hz: 0,
      })
      return score
    }
    score.hits.push({ kind: 'audition', time: 0.015, point: doc.camera.target, strikes: [eventVoice(v, 1)] })
    return score
  }
  impulses(score, doc, active)
  mechanisms(score, doc, active, options)
  livingScore(score, doc, active)
  score.hits = score.hits.filter((h) => h.time < duration).sort((a, b) => a.time - b.time)
  score.streams = score.streams.filter((s) => controls(s).length > 0 && s.end > s.time)
  if (score.dropped)
    score.warnings.push(
      'Event budget exceeded. ' +
        score.dropped +
        ' events or samples were skipped. Thin the bindings or shorten this take.',
    )
  return score
}
