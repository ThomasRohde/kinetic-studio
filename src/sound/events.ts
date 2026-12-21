import { Quaternion } from 'three'
import { acousticFrames, type AcousticFrame } from '../physics/acoustic'
import { resolveVoice } from './author'
import { db, clamp, instruments, pitchOf, type Instrument, type Measures } from './materials'
import { soundDuration, type Binding } from './schema'
import type { SceneDocument, Vec3, Camera } from '../core/schema'
import { evaluate, worldMatrices } from '../core/motion'
import { dependencies } from '../core/graph'
import { keyTimes } from '../core/keys'

export const MAX_STRIKES = 8192,
  MAX_SUSTAINS = 8192,
  MAX_CURVE_POINTS = 160000
export interface Strike {
  sourceId: string
  hz: number
  strength: number
  pitched: boolean
  weight: number
  hardness: number
  decay?: number
}
export interface Hit {
  time: number
  kind: Binding['kind'] | 'impact' | 'audition'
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
}
export interface Stream {
  kind: 'surface' | 'motor' | 'travel' | 'bed'
  sourceId: string
  otherId?: string
  time: number
  end: number
  points: SurfacePoint[]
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
type Track = {
  voice: Instrument
  b: Binding
  last?: { value: number; point: Vec3; delta: number; time: number }
  stream?: Stream
}
function mechanisms(score: Score, doc: SceneDocument, active: Set<string>, explode?: number) {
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
    for (const b of voice.settings.bindings ?? []) {
      if (b.kind === 'collision') continue
      rows.push({ b, voice })
      keep.add(id)
      if (b.otherId) keep.add(b.otherId)
      if (b.driveId) keep.add(b.driveId)
    }
  }
  if (!rows.length && !tracks.has('$camera')) {
    score.cameras.push({ time: 0, view: doc.camera })
    return
  }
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
    nodes: doc.nodes.filter((n) => keep.has(n.id)),
    motions: doc.motions.filter((m) => m.enabled && (m.targetId === '$camera' || keep.has(m.targetId))),
    physics: phys?.bake
      ? { ...phys, bake: { ...phys.bake, tracks: phys.bake.tracks.filter((t) => keep.has(t.targetId)) } }
      : undefined,
  }
  Object.freeze(slim.nodes)
  Object.freeze(slim.motions)
  const spins = new Map<string, ReturnType<typeof rotations>>()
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
  if (samples.size * (keep.size + rows.length) > 4500000)
    throw Error('Too many moving sound drivers. Reduce the number of sources or render a shorter take.')
  const schedule = Array.from(samples).sort((a, b) => a - b)
  let pointCount = 0
  for (let k = 0; k < schedule.length; k++) {
    const t = schedule[k]
    const frame = evaluate(slim, t, explode)
    if (t === score.duration || t === score.cameras.length / 40)
      score.cameras.push({ time: t, view: frame.camera })
    if (!rows.length) continue
    const matrices = worldMatrices(slim, frame)
    for (const row of rows) {
      const { b, voice, last } = row
      const s = voice.settings,
        id = s.targetId,
        drive = b.driveId ?? id
      const point = origin(matrices, id)
      const pose = frame.transforms.get(drive)!
      const property = b.property ?? (['travel', 'cross', 'turn'].includes(b.kind) ? 'position' : 'rotation')
      const axis = 'xyz'.indexOf(b.axis ?? 'z')
      const value =
        b.kind === 'distance'
          ? dist(point, origin(matrices, b.otherId!))
          : b.kind === 'pulse'
            ? t
            : property === 'rotation'
              ? (spins.get(drive)?.(t, axis) ?? pose.rotation[axis])
              : pose.position[axis]
      const delta = last ? value - last.value : 0
      const velocity = last && t > last.time ? Math.abs(delta) / (t - last.time) : 0
      row.last = { time: t, point, value, delta: delta || last?.delta || 0 }
      const amp = db(b.gain)
      if (b.kind === 'motor' || b.kind === 'travel' || b.kind === 'bed') {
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
            gain: amp * db(s.gain),
            rough: voice.body.rough,
            hz: b.note ? pitchOf(voice, b.note) : s.note ? pitchOf(voice) : 76 * 2 ** ((s.pitch ?? 0) / 12),
          }
          score.streams.push(row.stream)
        }
        if (pointCount >= MAX_CURVE_POINTS)
          throw Error(
            'Motion sound curves exceed the point budget. Reduce continuous sources or timeline duration.',
          )
        const driveScale = b.reference ?? (property === 'rotation' ? 360 : 300)
        const speed = b.kind === 'bed' ? 1 : clamp(velocity / driveScale, 0, 6)
        const p = { time: t, point, speed, slip: 0, load: 1 }
        if (k === 1) row.stream.points[0].speed = speed
        row.stream.points.push(p)
        pointCount++
        continue
      }
      const play = (u: number) => {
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
      for (let i = 0; i < room; i++)
        play(clamp((phase + (first + i * Math.sign(delta)) * step - last.value) / delta))
      score.dropped += Math.min(Number.MAX_SAFE_INTEGER - score.dropped, count - room)
    }
  }
}
export function planSound(
  doc: SceneDocument,
  measures: Measures = {},
  options: { until?: number; audition?: string; explode?: number } = {},
): Score {
  const duration = options.audition
    ? Math.min(soundDuration, options.until ?? 3)
    : Math.min(options.until ?? doc.timeline.duration, doc.timeline.duration)
  if (duration > soundDuration)
    throw Error('Render a sound take up to 120 seconds. Shorten the project or choose an earlier range.')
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
    score.hits.push({ kind: 'audition', time: 0.015, point: doc.camera.target, strikes: [eventVoice(v, 1)] })
    return score
  }
  impulses(score, doc, active)
  mechanisms(score, doc, active, options.explode)
  score.hits = score.hits.filter((h) => h.time < duration).sort((a, b) => a.time - b.time)
  score.streams = score.streams.filter((s) => s.points.length > 0 && s.end > s.time)
  if (score.dropped)
    score.warnings.push(
      'Event budget exceeded. ' +
        score.dropped +
        ' events or samples were skipped. Thin the bindings or shorten this take.',
    )
  return score
}
