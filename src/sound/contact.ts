import { jitter, sampleIndex, type MonoReader } from './sdt'
import type { Strike } from './events'
import type { Instrument } from './materials'
import { baseRate as R, type ContactKind } from './schema'

/** Small metal contacts. A recorded pawl or gear tooth is not one clean
 * impulse into a few clear modes, which sounds like a tuned bar. Rough
 * faces meet at many points within one to three milliseconds, and the thin
 * parts around them answer with dozens of short, uneven modes. This voice
 * builds both: a burst of micro impacts, and a dense bank of resonances. */
export interface Contact {
  kind: ContactKind
  /** Lowest strong mode of the part in Hz. Size and material set it. */
  hz: number
  level: number
  /** 0 felt to 1 hardened steel. */
  hard: number
  bright: number
  rough: number
  /** Seconds for the part itself to fall by 20 dB, 0.004 to 0.4. */
  ring: number
  /** 0 slack to 1 fully wound. A tight spring lands harder and brighter. */
  tension: number
  /** The part. Its modes stay the same for every hit. */
  body: number
  /** The tooth. It returns with the same small differences each turn. */
  tooth: number
  /** This hit. */
  seed: number
  /** Seconds available for the slide,
   * for a hit close to the start of the take. */
  lead?: number
}
/** One group of micro impacts: seconds, strength, spread and count. */
type Burst = [at: number, amount: number, spread: number, grains: number]
interface Recipe {
  /** Seconds of quiet sliding before the first impact. */
  slide: number
  bursts: Burst[]
  modes: number
  /** Lowest and highest mode as a ratio of hz. */
  span: [number, number]
  /** Share of the low answer of the frame that holds the part. */
  frame: number
  grit: number
  /** Share of the longer answer of everything around the part. */
  body: number
  /** Stick and slip events after the first: count, seconds and strength. */
  train?: [count: number, seconds: number, amount: number]
  /** Moved air: seconds and strength. */
  air?: [seconds: number, amount: number]
}
const recipes: Record<ContactKind, Recipe> = {
  // The pawl climbs a tooth, drops, and bounces before the spring seats it.
  ratchet: {
    slide: 0.012,
    bursts: [
      [0, 1, 0.0031, 40],
      [0.0039, 0.5, 0.002, 18],
      [0.0088, 0.22, 0.0014, 9],
    ],
    modes: 72,
    span: [0.8, 13],
    frame: 0.13,
    grit: 0.62,
    body: 0.62,
  },
  // Involute teeth roll into contact. There is little free fall.
  gear: {
    slide: 0.0035,
    bursts: [
      [0, 0.8, 0.0026, 24],
      [0.0031, 0.36, 0.002, 12],
    ],
    modes: 48,
    span: [0.9, 9],
    frame: 0.32,
    grit: 0.4,
    body: 0.7,
  },
  // Unlock, impulse and drop of a clock pallet are three separate sounds.
  escapement: {
    slide: 0.002,
    bursts: [
      [0, 0.34, 0.0016, 12],
      [0.0052, 0.5, 0.0022, 16],
      [0.0127, 1, 0.0036, 34],
    ],
    modes: 56,
    span: [0.7, 9],
    frame: 0.36,
    grit: 0.42,
    body: 1.3,
  },
  latch: {
    slide: 0.016,
    bursts: [
      [0, 0.52, 0.0026, 26],
      [0.021, 1, 0.0038, 44],
      [0.0267, 0.35, 0.0014, 12],
      [0.041, 0.1, 0.001, 6],
    ],
    modes: 64,
    span: [0.55, 11],
    frame: 0.52,
    grit: 0.5,
    body: 0.75,
  },
  tap: {
    slide: 0,
    bursts: [
      [0, 1, 0.0016, 16],
      [0.0046, 0.14, 0.0006, 4],
    ],
    modes: 44,
    span: [1, 9],
    frame: 0.42,
    grit: 0.28,
    body: 0.75,
  },
  // Coils of a mainspring stick to each other and let go in small jumps.
  spring: {
    slide: 0.004,
    bursts: [[0, 0.7, 0.0012, 7]],
    modes: 40,
    span: [0.45, 7],
    frame: 0.5,
    grit: 0.24,
    body: 0.7,
    train: [11, 0.17, 0.75],
  },
  // Thin metal feathers rattle against each other in the air that they move.
  wing: {
    slide: 0.03,
    bursts: [[0, 0.4, 0.004, 12]],
    modes: 60,
    span: [1, 9],
    frame: 0.14,
    grit: 0.34,
    body: 0.12,
    train: [16, 0.11, 0.5],
    air: [0.19, 0.3],
  },
}
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
const mixSeed = (a: number, b: number) => Math.imul(a ^ Math.imul(b + 0x9e37, 0x85ebca6b), 0xc2b2ae35) | 0
/** An even value from 0 to 1. The plain generator starts close to its seed. */
function uniform(seed: number) {
  const next = jitter(seed)
  next()
  next()
  return () => 0.5 + 0.5 * next()
}
const bell = (u: () => number) => u() + u() + u() - 1.5

/** How long the slide lasts. The caller starts the voice this much early, so
 * that the impact, and not the slide, meets the tooth. */
export const contactLead = (kind: ContactKind) => recipes[kind].slide

export function contact(c: Contact): MonoReader {
  const recipe = recipes[c.kind],
    slide = Math.min(recipe.slide, c.lead ?? recipe.slide)
  const hard = clamp(c.hard),
    tension = clamp(c.tension)
  const part = uniform(mixSeed(c.body, 1)),
    tooth = uniform(mixSeed(c.body, c.tooth + 2)),
    hit = uniform(mixSeed(c.seed, c.tooth))
  const ring = clamp(c.ring, 0.004, 0.4) / 2.303
  const bursts = [...recipe.bursts]
  if (recipe.train) {
    const [count, time, amount] = recipe.train
    // A tight spring lets go less often, and each jump is larger.
    const gap = (time / count) * (0.75 + 0.5 * tension)
    let at = 0
    for (let i = 0; i < count; i++) {
      at += gap * (0.25 + 1.5 * hit())
      const fade = Math.sin((Math.PI * (i + 1.5)) / (count + 2))
      bursts.push([at, amount * fade * (0.3 + hit()), 0.0009, 5])
    }
  }
  const tail = Math.max(bursts.at(-1)![0] * 1.25, (recipe.air?.[0] ?? 0) - slide)
  const length = sampleIndex(clamp(slide + tail + 5.5 * ring + 0.03, 0.03, 1.2))

  // Excitation, sparse in time. A hard face gives narrow, bright grains.
  const lead = sampleIndex(slide)
  const drive = new Float32Array(Math.min(length, lead + sampleIndex(bursts.at(-1)![0] * 1.6 + 0.016)))
  const width = Math.max(1, Math.round((1.15 - hard) * 9 * (1.25 - 0.5 * tension)))
  const strike = 1 + 0.16 * bell(hit) + 0.1 * bell(tooth)
  for (const [at, amount, spread, grains] of bursts) {
    const late = at * (1 + 0.24 * bell(hit) + 0.1 * bell(tooth)) * (1.12 - 0.24 * tension)
    const strength = amount * (at ? clamp(1 + 0.55 * bell(hit), 0.2, 2) : 1)
    for (let g = 0; g < grains; g++) {
      // The first point of contact carries the attack. The rest crowd in
      // behind it and thin out.
      const t = g ? spread * hit() ** 1.35 * (0.8 + 0.6 * c.rough) : 0
      const size = (g ? 0.62 * (0.2 + 0.95 * hit()) * Math.exp((-0.9 * t) / spread) : 0.62) * strength
      const start = lead + sampleIndex(late + t),
        sign = g && hit() < 0.5 ? -1 : 1
      for (let k = 0; k < width && start + k < drive.length; k++)
        drive[start + k] += ((sign * size) / Math.sqrt(width)) * Math.sin((Math.PI * (k + 0.5)) / width)
    }
  }
  // Friction while the pawl climbs. It grows until the drop.
  let smooth = 0
  for (let i = 0; i < lead; i++) {
    const u = i / lead,
      n = 2 * hit() - 1
    smooth += 0.45 * (n - smooth)
    drive[i] += (0.012 + 0.03 * c.rough) * u * u * (n - smooth) * (hit() > 0.93 ? 3.2 : 0.7)
  }

  const [low, high] = recipe.span
  const tilt = 0.75 * (c.bright - 0.5) + 0.3 * tension
  const sum = new Float64Array(length)
  // One resonator at a time, and only while it can be heard.
  const mode = (hz: number, tail: number, gain: number) => {
    if (hz > 19500 || hz < 40) return
    const w = (2 * Math.PI * hz) / R,
      r = Math.exp(-1 / (tail * R)),
      a = 2 * r * Math.cos(w),
      b = r * r,
      g = gain * Math.sin(w),
      driven = drive.length,
      stop = Math.min(length, driven + Math.ceil(9 * tail * R))
    let y = 0,
      z = 0
    for (let i = 0; i < stop; i++) {
      const v = a * y - b * z + (i < driven ? g * drive[i] : 0)
      z = y
      y = v
      sum[i] += v
    }
  }
  for (let i = 0; i < recipe.modes; i++) {
    // Even spacing on a log axis with a random offset prevents both a clear
    // pitch and an empty band.
    const place = (i + part()) / recipe.modes
    const hz = c.hz * low * (high / low) ** place * (1 + 0.004 * tension) * (1 + 0.0025 * bell(tooth))
    const tail = ring * (c.hz / hz) ** 0.5 * (0.45 + 1.1 * part() ** 2)
    // Where the tooth sits on the part decides which modes it can reach.
    const reach = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * (part() * 7 + 0.31 * tooth())))
    const gain = reach * (hz / 3500) ** (0.18 + tilt) * (1 + 0.35 * bell(hit))
    mode(hz, tail, gain)
  }
  // The case, the base and the hand that hold the part answer late and long.
  // Without this body a click is only an edge, and no microphone hears that.
  for (let i = 0; i < 26; i++) {
    const hz = c.hz * 0.22 * 24 ** ((i + part()) / 26)
    const late = (0.01 + 0.6 * ring) * (0.6 + 0.9 * part()) * (900 / Math.max(900, hz)) ** 0.25
    mode(hz, late, recipe.body * (0.5 + part()) * (part() < 0.5 ? -1 : 1) * (hz / 2000) ** (0.1 + 0.5 * tilt))
  }
  // The frame is heavier. It gives weight without a second pitch.
  for (const [ratio, amount] of [
    [0.17, 1],
    [0.26, 0.8],
    [0.41, 0.72],
    [0.58, 0.55],
  ])
    mode(
      c.hz * ratio * (0.92 + 0.16 * part()),
      0.004 + 0.35 * ring,
      recipe.frame * amount * 2.2 * (0.8 + 0.4 * hit()),
    )

  const out = new Float32Array(length)
  let grit = 0,
    slow = 0,
    peak = 0
  for (let i = 0; i < length; i++) {
    const x = i < drive.length ? drive[i] : 0
    // Radiated crunch of the faces themselves, shorter than any mode.
    grit = Math.max(grit * 0.9915, Math.abs(x))
    const n = (2 * hit() - 1) * grit
    slow += 0.5 * (n - slow)
    out[i] = sum[i] * 0.16 + recipe.grit * (0.5 + 0.7 * c.rough) * (n - (1 - hard) * slow)
    if (i >= lead) peak = Math.max(peak, Math.abs(out[i]))
  }
  // Air has no attack. It swells before the stroke and dies after it.
  if (recipe.air) {
    const [time, amount] = recipe.air
    const stop = Math.min(length, sampleIndex(time))
    let low = 0,
      band = 0
    for (let i = 0; i < stop; i++) {
      const u = i / stop
      const bend = 0.02 + 0.06 * Math.sin(Math.PI * u) * (0.6 + 0.8 * c.bright)
      low += bend * (2 * hit() - 1 - low)
      band += 0.012 * (low - band)
      out[i] += peak * amount * 5 * (low - band) * Math.sin(Math.PI * u ** 0.7) ** 2
    }
  }
  const level = (c.level * strike * (0.78 + 0.44 * tension)) / Math.max(1e-6, peak)
  for (let i = 0; i < length; i++) out[i] *= level * Math.min(1, i / 24, (length - 1 - i) / 240)
  let cursor = 0
  return {
    length,
    read(block) {
      block.set(out.subarray(cursor, cursor + block.length))
      cursor += block.length
    },
  }
}

/** Turn a planned strike and the finish of its part into a contact. A small
 * part answers far above the pitch of the whole body. */
export function contactOf(v: Strike, { body }: Instrument, seed: number, lead: number): Contact {
  let part = 7
  for (const letter of v.sourceId) part = Math.imul(part, 31) + letter.charCodeAt(0)
  return {
    kind: v.voice!,
    hz: v.pitched ? v.hz : clamp(1500 * (v.hz / 700) ** 0.55, 420, 4200),
    level: 0.5 * v.strength,
    hard: body.hard,
    bright: body.bright,
    rough: body.rough,
    ring: v.decay ?? clamp(0.013 * Math.sqrt(body.decay), 0.004, 0.05),
    tension: v.tension ?? 0.5,
    body: part,
    tooth: v.tooth ?? 0,
    seed,
    lead,
  }
}
