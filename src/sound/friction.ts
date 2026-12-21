import type { FrictionMaterial } from './schema'
import { baseRate as R } from './schema'
import type { Stream } from './events'
import { controls, cursor } from './curves'
import { jitter, sampleIndex, type MonoReader } from './sdt'
import { clamp } from './materials'

// Three broad contact bands (Hz, Q, weight) model the body, the rubbing
// patch and the fine surface texture. Density is asperities / s at reference
// speed. Spread controls how periodic the weave, strands or ribs are.
type Band = [number, number, number]
type Contact = {
  body: Band
  rub: Band
  grain: Band
  density: number
  spread: number
  releaseMs: number
  stick: number
  air: number
}
const textures: Record<FrictionMaterial, Contact> = {
  fabric: {
    body: [315, 0.9, 0.57],
    rub: [920, 0.8, 0.72],
    grain: [2510, 0.98, 0.21],
    density: 89,
    spread: 0.82,
    releaseMs: 6.4,
    stick: 0.1,
    air: 0.85,
  },
  nylon: {
    body: [970, 1, 0.29],
    rub: [3290, 1.3, 0.68],
    grain: [6830, 1.4, 0.51],
    density: 245,
    spread: 0.92,
    releaseMs: 1.55,
    stick: 0.48,
    air: 0.72,
  },
  leather: {
    body: [177, 2.4, 0.83],
    rub: [454, 3.8, 0.74],
    grain: [1280, 2.6, 0.33],
    density: 92,
    spread: 0.34,
    releaseMs: 5.7,
    stick: 1.05,
    air: 0.3,
  },
  rubber: {
    body: [213, 1.2, 0.46],
    rub: [728, 13, 0.92],
    grain: [1490, 5, 0.4],
    density: 405,
    spread: 0.058,
    releaseMs: 2.55,
    stick: 0.84,
    air: 0.19,
  },
  slidingMetal: {
    body: [545, 3.7, 0.44],
    rub: [2440, 10.5, 0.57],
    grain: [5750, 6, 0.61],
    density: 478,
    spread: 0.73,
    releaseMs: 1.34,
    stick: 0.55,
    air: 0.61,
  },
  cable: {
    body: [315, 2.2, 0.64],
    rub: [1140, 3.9, 0.56],
    grain: [3990, 2.8, 0.41],
    density: 76,
    spread: 0.087,
    releaseMs: 3.45,
    stick: 0.96,
    air: 0.43,
  },
  scrape: {
    body: [268, 1.6, 0.78],
    rub: [971, 2.4, 0.84],
    grain: [3550, 2.1, 0.4],
    density: 98,
    spread: 0.88,
    releaseMs: 4.03,
    stick: 1.36,
    air: 0.34,
  },
  belt: {
    body: [123, 1.3, 0.82],
    rub: [510, 1.5, 0.51],
    grain: [2090, 1, 0.32],
    density: 123,
    spread: 0.062,
    releaseMs: 1.8,
    stick: 0.95,
    air: 0.51,
  },
}

function resonator([hz, q, weight]: Band) {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0,
    b0 = 0,
    a1 = 0,
    a2 = 0,
    level = 0
  return {
    tune(pitch: number) {
      const w = (2 * Math.PI * clamp(hz * pitch, 60, 13000)) / R
      const alpha = Math.sin(w) / (2 * q)
      b0 = alpha / (1 + alpha)
      a1 = (-2 * Math.cos(w)) / (1 + alpha)
      a2 = (1 - alpha) / (1 + alpha)
      // White-noise power gain of this bandpass is b0.
      level = weight / Math.sqrt(b0)
    },
    process(x: number) {
      const y = b0 * (x - x2) - a1 * y1 - a2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = Math.abs(y) < 1e-95 ? 0 : y
      return level * y
    },
  }
}

/** Synthetic stick-slip contact. Motion drives both the excitation envelope
 * and the distance between asperities. The filter memories, advancing random
 * field and distance accumulator belong to the voice, never to an output block. */
export function friction(stream: Stream, seed: number): MonoReader {
  const name = stream.material!
  const m = textures[name]
  if (!m) throw Error('Choose a friction material.')
  const body = resonator(m.body),
    rub = resonator(m.rub),
    grain = resonator(m.grain)
  // A local deformation mode responds to asperity releases. Steel has
  // a narrow galling band. Elastomer squeal changes strongly with load.
  const drag =
    name === 'slidingMetal'
      ? resonator([1740, 22, 0.86])
      : name === 'rubber'
        ? resonator([487, 17, 1.25])
        : name === 'belt'
          ? resonator([331, 3.1, 0.83])
          : undefined
  const path = cursor(controls(stream))
  let id = seed ^ (stream.bindingIndex ?? 0)
  for (const c of stream.sourceId) id = Math.imul(id ^ c.charCodeAt(0), 16777619)
  const rand = jitter(id)
  const length = sampleIndex(stream.end - stream.time)
  const rough = stream.rough
  const decay = Math.exp(-1000 / (R * m.releaseMs))
  const slip = m.stick * (0.7 + rough)
  const tight = name === 'rubber' || name === 'leather'
  let i = 0,
    speed = 0,
    contact = 0,
    moving = false,
    direction = 0,
    distance = 0,
    step = 1,
    crackle = 0,
    pulse = 0,
    coarse = 0,
    edge = 0,
    flutter = 0,
    force = 0,
    spacing = 0,
    previous = 0
  return {
    length,
    read(out) {
      for (let k = 0; k < out.length; k++, i++) {
        const { a, b, u } = path.seek(stream.time + i / R)
        const velocity = a.speed * (a.direction ?? 1) * (1 - u) + b.speed * (b.direction ?? 1) * u
        const z = Math.abs(velocity)
        const pressure = a.load + u * (b.load - a.load)
        speed += (z - speed) * (z > speed ? 0.006 : 0.00165)
        if (speed < 1e-30) speed = 0
        const next = moving ? z > 0.002 : z > 0.01
        if (moving !== next || (next && Math.sign(velocity) !== direction)) {
          // Fresh contact, reversal under load or release of the final fold.
          edge = Math.max(edge, next ? (moving ? 1.5 : 1) : 0.56)
          direction = Math.sign(velocity)
          moving = next
          if (next) distance = step
        }
        const x = rand(),
          y = rand()
        coarse += 0.00069 * (x - coarse)
        flutter += 0.0047 * (y - flutter)
        if (!(i % 32)) {
          const slide = Math.sqrt(Math.min(3, speed))
          const warp = clamp(1 + 0.82 * coarse + 0.18 * flutter, 0.84, 1.18)
          const pitch = (0.78 + 0.22 * slide) * warp
          body.tune(0.91 + 0.09 * pitch)
          rub.tune(pitch * (tight ? clamp(1.09 - 0.09 * pressure, 0.75, 1.1) : 1))
          grain.tune(pitch * (0.9 + 0.3 * rough))
          drag?.tune(clamp((0.69 + 0.38 * slide) * warp * (1.17 - 0.16 * pressure), 0.47, 1.7))
          spacing = (m.density * (tight ? Math.sqrt(speed) : speed) * warp) / R
          force = Math.sqrt(pressure) * (0.72 + 0.4 * rough)
        }
        distance += spacing
        if (distance >= step) {
          distance -= step
          step = Math.max(0.08, 1 + rand() * m.spread)
          // Each strand excites a short burst and a sharper, damped slip.
          crackle = clamp(0.65 + 0.54 * rand(), 0.08, 1.3)
          const chip = name === 'scrape' || name === 'nylon'
          const size = chip ? 0.19 + 1.78 * crackle ** 2 : 1 + 0.36 * rand()
          pulse = slip * size * (tight || name === 'belt' ? 1 : Math.sign(rand()))
        }
        const scrape = clamp(1 + 7 * coarse + 1.4 * flutter, 0.3, 1.7)
        const texture = scrape * (m.air * 0.66 + crackle * (0.41 + rough * 0.52))
        const strike = 2.8 * (pulse - previous)
        const excitation = (x * texture + strike) * (1 + 0.4 * edge)
        const filtered =
          body.process(excitation) +
          rub.process(excitation * 0.72 + y * texture * 0.68) +
          grain.process(y * texture + strike * 0.66) +
          (drag?.process(pulse * 1.6 + x * crackle * 0.4) ?? 0)
        previous = pulse
        crackle *= decay
        pulse *= 0.69
        edge *= 0.99848
        contact += (Math.sqrt(Math.min(2, speed)) * (1 + 0.27 * edge) - contact) * 0.008
        // A stopped contact is silent. Flush denormals on long stationary spans.
        if (contact < 1e-30) contact = 0
        if (edge < 1e-30) edge = 0
        if (pulse < 1e-30 && pulse > -1e-30) pulse = 0
        if (crackle < 1e-30) crackle = 0
        out[k] =
          0.064 * stream.gain * filtered * contact * force * Math.min(1, i / 245, (length - 1 - i) / 390)
      }
    },
  }
}
