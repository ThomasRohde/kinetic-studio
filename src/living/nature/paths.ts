import { GroundField, moorLane } from './ground'
import { DEG, TAU, clamp, hash, mix, smooth, vec } from './mesh'
import {
  animalSchema,
  herdSchema,
  type Animal,
  type AnimalInput,
  type Herd,
  type HerdInput,
  type V2,
  type V3,
} from './schema'

export const feet = ['front.left', 'front.right', 'hind.left', 'hind.right'] as const
const journey = [
  [0, 0],
  [0.105, 0],
  [0.17, 0.73],
  [0.3, 0.77],
  [0.45, 1.31],
  [0.59, 1.48],
  [0.75, 0.91],
  [0.89, 0],
  [1, 0],
]
const walk = [
  [0, 0],
  [0.09, 1],
  [0.91, 1],
  [1, 0],
]
const fly = [
  [0, 0],
  [0.075, 1],
  [1, 1],
]

// Integral of a piecewise-smooth velocity curve. Travel and speed share
// one time base. Gait changes are tied to the travelled route, not a timer.
function schedule(points: number[][]) {
  let total = 0,
    prefix = 0
  const intervals = points.slice(1).map(([b, y], i) => {
    const [a, x] = points[i]
    const row = { a, b, x, dx: y - x, prefix }
    prefix += (b - a) * (x + (y - x) * 0.5)
    total += (b - a) * (x + y) * 0.5
    return row
  })
  return (time: number) => {
    const u = clamp(time)
    for (const { a, b, x, dx, prefix: completed } of intervals) {
      if (u > b) continue
      const s = (u - a) / (b - a)
      return (completed + (b - a) * (x * s + dx * (s ** 3 - 0.5 * s ** 4))) / total
    }
    return prefix / total
  }
}
const journeyAt = schedule(journey),
  walkAt = schedule(walk),
  flyAt = schedule(fly)
function coordinate(points: V2[], t: number, axis: number) {
  const position = t * (points.length - 1)
  const i = Math.floor(position),
    u = position - i
  const get = (k: number) => points[clamp(i + k, 0, points.length - 1)][axis]
  const a = get(-1),
    b = get(0),
    c = get(1),
    d = get(2)
  return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * b - 3 * c + d - a)))
}

export type WildlifeOptions = Herd | Animal
export type Member = {
  index: number
  id: string
  species: Animal['species']
  scale: number
  leader: boolean
  lateral: number
  trail: number
  delay: number
  phase: number
  variation: number
  antlers: boolean
  columns: number
}
function member(o: WildlifeOptions, i: number): Member {
  const herd = 'count' in o
  const edit = herd ? o.overrides.find((row) => row.index === i) : undefined
  const locked = herd && o.synchronized
  const random = (c: number) => hash(o.seed, locked ? 0 : i, c)
  const species = edit?.species ?? o.species
  const leader = !herd || i === Math.min(o.count - 1, o.hero)
  const columns = !herd ? 1 : 2 * Math.max(1, Math.floor(Math.sqrt(o.count) * 0.51)) + 1
  const row = Math.floor(i / columns),
    column = i % columns
  const side = Math.ceil(column / 2) * (column % 2 === 1 ? 1 : -1)
  const spread = herd ? o.spread : 1
  const lateral = edit?.offset?.[0] ?? (herd && i > 0 ? spread * (side * 2250 + (random(1) - 0.5) * 375) : 0)
  const trail =
    edit?.offset?.[1] ??
    (herd && i > 0 ? spread * (-row * 3360 - 790 * Math.abs(side) + (random(2) - 0.5) * 1050) : 0)
  const variation = random(3)
  const phase = edit?.phase ?? random(4)
  const scale = edit?.scale ?? (herd ? (i === 0 || locked ? 1.09 : mix(0.77, 1.01, random(5))) : o.scale)
  // The attention wave travels through the formation. A late start tapers
  // out as the group reaches its destination, preserving the end layout.
  const wave =
    herd && o.responseDistance !== undefined
      ? clamp(Math.hypot(lateral, trail) / o.responseDistance)
      : herd
        ? i / o.count
        : 0
  const delay =
    herd && !locked ? Math.min(o.duration * 0.19, o.response * (0.26 * random(6) + 0.74 * wave)) : 0
  return {
    id: 'member-' + i,
    index: i,
    species,
    scale: scale * (species === 'elk' ? 1.19 : 1),
    leader,
    lateral,
    trail,
    delay,
    phase,
    variation,
    antlers: i === 0 || random(7) > 0.72,
    columns,
  }
}

type RoutePoint = { x: number; y: number; heading: number }
type Foot = {
  name: (typeof feet)[number]
  position: V3
  normal: V3
  heading: number
  phase: number
  planted: boolean
  lift: number
  clearance: number
  supported: boolean
}
export type WildlifePose = {
  id: string
  index: number
  position: V3
  heading: number
  scale: number
  species: Animal['species']
  speed: number
  gait: string
  phase: number
  feet: Foot[]
  graze: number
  alert: number
  trot: number
  bob: number
  pitch: number
  turn: number
  variation: number
  stride: number
  air: number
  time: number
  travel: number
  supported: boolean
}

export class Route {
  readonly actor: Member
  readonly length: number
  readonly stride: number
  readonly field?: GroundField
  private samples: number[] = []
  private readonly mode: Animal['motion']
  private readonly bird: boolean
  constructor(
    readonly options: WildlifeOptions,
    index: number,
    ground?: GroundField,
  ) {
    this.actor = member(options, index)
    this.field = ground ?? (options.terrain ? new GroundField(options.terrain) : undefined)
    this.bird = options.species === 'raven'
    this.mode = 'count' in options ? 'journey' : options.motion
    this.stride = (this.mode === 'run' ? 1500 : 1150) * this.actor.scale
    // Arc-length table keeps the outside of a turn from getting longer
    // strides, even when the path is defined by non-uniform control points.
    let [x, y] = this.path(0),
      distance = 0
    this.samples.push(0)
    const n = options.path ? Math.max(192, options.path.length * 16) : 128
    for (let i = 1; i <= n; i++) {
      const [a, b] = this.path(i / n)
      distance += Math.hypot(a - x, b - y)
      this.samples.push(distance)
      x = a
      y = b
    }
    this.length = distance
    // Equal normalized travel alone drifts out of phase on a bend. In
    // the comparison take only, match the leader's total stride count.
    if ('count' in options && options.synchronized && index !== 0 && distance > 0.1) {
      const first = new Route(options, 0, this.field)
      if (first.length > 0.1) this.stride = (distance * first.stride) / first.length
    }
  }

  private path(t: number): V2 {
    const o = this.options,
      a = this.actor
    const herd = 'count' in o
    if (o.path) return [coordinate(o.path, t, 0) + a.lateral, coordinate(o.path, t, 1) + a.trail]
    if (this.bird) {
      const arc = Math.sin(t * Math.PI) * Math.min(15000, o.distance * 0.19)
      return [arc, o.distance * t]
    }
    if (!herd) return [0, o.distance * t]
    const y = o.distance * (t - 0.5) + a.trail
    const obstacle = o.terrain?.obstacle
    const lane = moorLane(y, obstacle)
    // Keep the formation on one side of the boulder. The wider stress
    // population opens a correspondingly wider channel.
    const extra = obstacle
      ? Math.max(0, Math.floor(a.columns / 2) * 2250 * o.spread - 4500) *
        Math.exp(-((y - obstacle[1]) ** 2) / 152_000_000)
      : 0
    const weave = 380 * Math.sin(y * 0.00029 + TAU * a.variation) * Math.sin(t * Math.PI)
    return [lane + a.lateral + extra + weave, y]
  }
  private locate(s: number): V2 {
    const dist = clamp(s, 0, this.length)
    let low = 0,
      high = this.samples.length - 1
    while (low + 1 < high) {
      const mid = (low + high) >>> 1
      if (this.samples[mid] > dist) high = mid
      else low = mid
    }
    const u = (dist - this.samples[low]) / Math.max(1e-8, this.samples[high] - this.samples[low])
    return this.path((low + u) / (this.samples.length - 1))
  }
  at(s: number): RoutePoint {
    const [x, y] = this.locate(s),
      [a, b] = this.locate(s - 75),
      [c, d] = this.locate(s + 75)
    return { x, y, heading: Math.atan2(a - c, d - b) }
  }
  distanceAt(t: number) {
    const o = this.options
    if (this.mode === 'idle' || this.mode === 'graze') return 0
    if (this.bird && 'takeoff' in o && this.mode === 'fly')
      return flyAt((t - o.takeoff) / Math.max(0.001, o.duration - o.takeoff)) * this.length
    const u = clamp((t - this.actor.delay) / (o.duration - this.actor.delay))
    return (this.mode === 'journey' ? journeyAt : walkAt)(u) * this.length
  }
  private gaitAt(s: number) {
    if (this.mode === 'run') return 1
    if (this.mode !== 'journey') return 0
    const f = s / Math.max(1, this.length)
    return smooth(0.24, 0.39, f) * (1 - smooth(0.65, 0.82, f))
  }
  private center(k: number, i: number) {
    const nominal = (k - this.actor.phase) * this.stride
    const trot = this.gaitAt(nominal)
    return nominal + this.stride * mix([0, 0.5, 0.74, 0.24][i], [0, 0.5, 0.5, 0][i], trot)
  }
  // Reuse only the immediately adjacent contact pair for each foot. A seek
  // outside that pair computes the same analytic anchors in either direction.
  private stamps: ({ step: number; from: RoutePoint; to: RoutePoint } | undefined)[] = []
  private contact(s: number, i: number) {
    const p = this.at(s)
    const dx = (i % 2 === 0 ? -137 : 137) * this.actor.scale
    const dy = (i < 2 ? 491 : -472) * this.actor.scale
    return {
      x: p.x + dx * Math.cos(p.heading) - dy * Math.sin(p.heading),
      y: p.y + dx * Math.sin(p.heading) + dy * Math.cos(p.heading),
      heading: p.heading,
    }
  }
  private footprint(s: number, i: number): Foot {
    const still = this.mode === 'idle' || this.mode === 'graze'
    const k = Math.floor(s / this.stride + this.actor.phase)
    const last = this.center(k, i) <= s ? k : k - 1
    const a = this.center(last, i),
      b = this.center(last + 1, i)
    const duty = 0.302 - 0.081 * this.gaitAt(a)
    const phase = clamp((s - a) / Math.max(0.1, b - a))
    const swing = smooth(duty, 1 - duty, phase)
    let pair = this.stamps[i]
    if (pair?.step !== last) {
      pair = this.stamps[i] = {
        step: last,
        from: pair?.step === last - 1 ? pair.to : this.contact(still ? 0 : a, i),
        to: pair?.step === last + 1 ? pair.from : this.contact(still ? 0 : b, i),
      }
    }
    const { from, to } = pair
    const x = mix(from.x, to.x, swing),
      y = mix(from.y, to.y, swing)
    const normal = vec(0, 0, 1)
    const ground = this.field?.sample(x, y, normal) ?? 0
    // A hoof in the air rotates between the two stance frames. Using the
    // instantaneous triangle normal while airborne causes a discontinuous
    // kick at every terrain diagonal and ruins between-key interpolation.
    if (this.field && swing > 0 && swing < 1) {
      const other = vec()
      this.field.sample(from.x, from.y, normal)
      this.field.sample(to.x, to.y, other)
      normal.lerp(other, swing).normalize()
    }
    const edge = smooth(0, 180, s) * (1 - smooth(this.length - 180, this.length, s))
    const lift = (111 + 72 * this.gaitAt(s)) * this.actor.scale * Math.sin(swing * Math.PI) * edge
    const heading =
      from.heading +
      Math.atan2(Math.sin(to.heading - from.heading), Math.cos(to.heading - from.heading)) * swing
    const clearance = lift + this.options.hoofOffset
    return {
      name: feet[i],
      position: [x, y, ground + clearance],
      normal: normal.toArray(),
      heading: heading / DEG,
      planted: lift < 0.0001,
      phase,
      lift,
      clearance,
      supported: this.field?.inside(x, y) ?? true,
    }
  }
  *landings(i: number): Generator<HoofEvent> {
    if (this.bird || this.mode === 'idle' || this.mode === 'graze' || this.options.hoofOffset > 5) return
    const cap = Math.ceil(this.length / this.stride) + 2
    for (let k = -2; k < cap; k++) {
      const a = this.center(k, i),
        b = this.center(k + 1, i)
      const s = mix(a, b, 1 - (0.302 - 0.081 * this.gaitAt(a)))
      if (s <= 0 || s >= this.length) continue
      let low = 0,
        high = this.options.duration
      for (let j = 0; j < 30; j++) {
        const mid = (low + high) * 0.5
        if (this.distanceAt(mid) < s) low = mid
        else high = mid
      }
      const time = high
      const { position, clearance, supported } = this.footprint(s, i)
      if (!supported || clearance > 5) continue
      const speed = (this.distanceAt(time + 0.004) - this.distanceAt(time - 0.004)) / 0.008
      yield {
        id: this.actor.id,
        time,
        position,
        foot: feet[i],
        speed,
        intensity: clamp(this.actor.scale * (0.34 + 0.55 * smooth(0, 3200, speed)) * (i < 2 ? 1 : 0.86)),
      }
    }
  }
  pose(t: number): WildlifePose {
    const o = this.options,
      a = this.actor
    const s = this.distanceAt(t)
    const speed = (this.distanceAt(t + 0.004) - this.distanceAt(t - 0.004)) / 0.008
    const phase = s / this.stride + a.phase
    const trot = this.gaitAt(s),
      movement = smooth(0, 900, speed)
    const p = this.at(s)
    const f = o.duration > 0 ? (t - a.delay) / (o.duration - a.delay) : 0
    const active = this.mode === 'journey'
    const alert = active ? smooth(0.045, 0.103, f) * (1 - smooth(0.165, 0.214, f)) : 0
    const graze = active
      ? (1 - smooth(0.032, 0.1, f)) * (a.index === 0 ? 0.95 : a.variation > 0.22 ? 1 : 0.1) +
        smooth(0.91, 0.985, f) * (a.index === 0 ? 0 : a.variation > 0.38 ? 1 : 0)
      : this.mode === 'graze'
        ? 0.97
        : 0
    const air =
      this.bird && 'takeoff' in o && this.mode === 'fly' ? smooth(o.takeoff, o.takeoff + 0.77, t) : 0
    const turn = (0.076 + 0.032 * movement) * Math.sin(1.13 * t + TAU * a.variation) + alert * 0.46
    const bob =
      (movement * (22 + 19 * trot) * Math.cos(TAU * 2 * phase - 0.3) +
        3.6 * Math.sin(t * 2.35 + TAU * a.variation)) *
      a.scale
    let z = this.field?.sample(p.x, p.y) ?? 0
    if (this.bird && 'climb' in o && this.mode === 'fly') {
      const travelled = s / Math.max(1, this.length)
      const climb = o.climb * smooth(0, 0.63, travelled)
      z += climb + air * (Math.min(1400, o.distance * 0.032) + 95 * Math.cos((t - o.takeoff) * 5.8))
    }
    const supports = this.bird ? [] : [0, 1, 2, 3].map((i) => this.footprint(s, i))
    let pitch = 0
    if (!this.bird && this.field) {
      const h = (y: number) =>
        this.field!.sample(p.x - Math.sin(p.heading) * y, p.y + Math.cos(p.heading) * y)
      const r = 480 * a.scale
      const nose = h(r),
        rump = h(-r)
      pitch = clamp(Math.atan2(nose - rump, 2 * r), -0.5, 0.5)
      z = mix(z, (nose + rump) * 0.5, 0.75)
    }
    return {
      id: a.id,
      index: a.index,
      species: a.species,
      position: [p.x, p.y, z],
      heading: p.heading / DEG,
      scale: a.scale,
      speed,
      phase: phase % 1,
      feet: supports,
      graze,
      alert,
      trot,
      bob,
      pitch,
      turn,
      air,
      stride: this.stride,
      variation: a.variation,
      time: t,
      travel: s,
      supported: this.field?.inside(p.x, p.y) ?? true,
      gait:
        air > 0
          ? 'flight'
          : graze > 0.6
            ? 'graze'
            : alert > 0.5
              ? 'attention'
              : speed < 1
                ? 'idle'
                : trot > 0.5
                  ? 'trot'
                  : 'walk',
    }
  }
}
export function herdRoutes(o: Herd) {
  const field = o.terrain ? new GroundField(o.terrain) : undefined
  return Array.from({ length: o.count }, (_, i) => i)
    .filter((i) => !o.overrides.find((r) => r.index === i)?.removed)
    .map((i) => new Route(o, i, field))
}
export function herdView(input: HerdInput, time: number, index?: number) {
  const o = herdSchema.parse(input)
  const i = index ?? Math.min(o.hero, o.count - 1)
  if (i < 0 || i >= o.count || !Number.isInteger(i) || o.overrides.find((r) => r.index === i)?.removed)
    throw Error('Choose a visible herd member by index.')
  return new Route(o, i).pose(time)
}
export function animalView(input: AnimalInput, time: number) {
  return new Route(animalSchema.parse(input), 0).pose(time)
}

export function nearestPair(poses: WildlifePose[]) {
  let nearest = Infinity,
    first = '',
    second = ''
  for (let i = 0; i < poses.length; i++)
    for (let j = i + 1; j < poses.length; j++) {
      const a = poses[i],
        b = poses[j]
      const d = Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1])
      if (d < nearest) {
        nearest = d
        first = a.id
        second = b.id
      }
    }
  return Number.isFinite(nearest) ? { first, second, centers: nearest } : null
}

export type HoofEvent = {
  time: number
  position: V3
  id: string
  foot: string
  speed: number
  intensity: number
}
/** Merge independent periodic contact streams lazily, so long films retain
 * bounded memory and always receive the earliest requested onsets first. */
export function hoofEvents(options: HerdInput | AnimalInput, limit = 4096): HoofEvent[] {
  const routes =
    'count' in options || 'hero' in options || 'spread' in options
      ? herdRoutes(herdSchema.parse(options))
      : [new Route(animalSchema.parse(options), 0)]
  // A path may span 64 points at the coordinate limits. Cap work even
  // when every landing is outside the support and no events are yielded.
  const steps = routes.reduce((sum, r) => sum + Math.ceil(r.length / r.stride), 0)
  if (steps > 200000)
    throw Error('The path is too long to score. Shorten it or split this herd into smaller groups.')
  const streams = routes
    .flatMap((route) => feet.map((_, i) => route.landings(i)))
    .map((g) => ({ g, next: g.next() }))
    .filter((entry) => !entry.next.done)
  const rows: HoofEvent[] = []
  while (streams.length && rows.length < Math.min(16384, limit)) {
    let pick = 0
    for (let k = 1; k < streams.length; k++)
      if (streams[k].next.value.time < streams[pick].next.value.time) pick = k
    const stream = streams[pick]
    rows.push(stream.next.value)
    stream.next = stream.g.next()
    if (stream.next.done) streams.splice(pick, 1)
  }
  return rows
}
