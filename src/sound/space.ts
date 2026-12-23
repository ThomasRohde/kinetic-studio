import { sampleIndex } from './sdt'
import { baseRate as R, type Space } from './schema'

/** A real room gives a dense tail that starts quiet, spreads to both sides
 * and loses its treble first. A few fixed echoes cannot do that. This is a
 * feedback delay network: sixteen delay lines that feed each other through a
 * lossless mix, with early reflections and a treble loss on each pass. */
interface Room {
  /** Seconds for the tail to fall by 60 dB. */
  tail: number
  /** Part of that time which remains at high frequencies. */
  treble: number
  /** Corner of the treble loss in Hz. */
  corner: number
  /** Shortest and longest path through the room in seconds. */
  paths: [number, number]
  /** Seconds before the first reflection. */
  delay: number
  /** Level of the first reflections against the tail. */
  early: number
  /** Total energy of the answer to one sample, measured once. */
  energy: number
}
const rooms: Record<Space, Room> = {
  // The inside of a wooden case or clock.
  cabinet: {
    tail: 0.16,
    treble: 0.35,
    corner: 2600,
    paths: [0.0017, 0.0091],
    delay: 0.0006,
    early: 0.8,
    energy: 2.596,
  },
  // A furnished room.
  room: {
    tail: 0.42,
    treble: 0.42,
    corner: 4200,
    paths: [0.0073, 0.0291],
    delay: 0.0031,
    early: 0.62,
    energy: 1.796,
  },
  // Hard walls, tools and a wooden floor.
  workshop: {
    tail: 0.85,
    treble: 0.5,
    corner: 4800,
    paths: [0.0131, 0.0523],
    delay: 0.0064,
    early: 0.5,
    energy: 1.784,
  },
  // Stone, height and distance.
  hall: {
    tail: 2.3,
    treble: 0.4,
    corner: 3600,
    paths: [0.0237, 0.0911],
    delay: 0.0172,
    early: 0.34,
    energy: 1.797,
  },
}
const lines = 16
const prime = (n: number) => {
  for (let k = Math.max(3, n | 1); ; k += 2) {
    let d = 3
    while (d * d <= k && k % d) d += 2
    if (d * d > k) return k
  }
}

/** One series all-pass. Four of them turn a click into a short cloud. */
function diffuser(length: number, g: number) {
  const store = new Float32Array(length)
  let i = 0
  return (x: number) => {
    const d = store[i],
      v = x - g * d
    store[i] = v
    if (++i === length) i = 0
    return d + g * v
  }
}

export type SpaceStage = (
  left: Float32Array,
  right: Float32Array,
  wetL: Float32Array,
  wetR: Float32Array,
) => void

/** Adds the room's answer to `wet` into the dry pair. */
export function spaceStage(kind: Space, amount: number): SpaceStage {
  const room = rooms[kind]
  const level = (2.2 * amount) / Math.sqrt(room.energy)
  if (!level) return () => {}
  const [near, far] = room.paths
  const size = Array.from({ length: lines }, (_, i) =>
    prime(sampleIndex(near * (far / near) ** ((i + 0.37 * Math.sin(i * 2.4)) / (lines - 1)))),
  )
  const delays = size.map((n) => new Float32Array(n))
  const at = new Int32Array(lines),
    low = new Float64Array(lines),
    out = new Float64Array(lines)
  // Loss for each pass: the whole band by `tail`, and more above the corner.
  const loss = size.map((n) => 10 ** ((-3 * n) / (R * room.tail)))
  const top = size.map((n) => 10 ** ((-3 * n) / (R * room.tail * room.treble)))
  const k = 1 - Math.exp((-2 * Math.PI * room.corner) / R)
  const [diffuseL, diffuseR] = [
    [0.0021, 0.0033, 0.0052, 0.0079],
    [0.0023, 0.0031, 0.0055, 0.0074],
  ].map((times) => {
    const scale = Math.min(1.4, 0.35 + far * 14)
    const chain = times.map((t, i) => diffuser(prime(sampleIndex(t * scale)), i < 2 ? 0.68 : 0.58))
    return (x: number) => chain.reduce((v, stage) => stage(v), x)
  })
  // Reflections of the nearest surfaces, each from its own side.
  const taps = Array.from({ length: 9 }, (_, i) => {
    const u = (i + 0.5 + 0.31 * Math.sin(i * 3.7)) / 9
    return {
      lag: sampleIndex(room.delay + far * 1.15 * u),
      left: Math.cos(i * 2.17 + 0.4) * (1 - 0.72 * u),
      right: Math.sin(i * 1.83 + 0.9) * (1 - 0.72 * u),
    }
  })
  const history = Math.max(...taps.map((t) => t.lag)) + 1
  const past = [new Float32Array(history), new Float32Array(history)]
  let now = 0
  const wait = sampleIndex(room.delay)
  return (left, right, wetL, wetR) => {
    for (let n = 0; n < left.length; n++) {
      past[0][now] = wetL[n]
      past[1][now] = wetR[n]
      let l = 0,
        r = 0
      for (const tap of taps) {
        const i = now >= tap.lag ? now - tap.lag : now - tap.lag + history
        l += past[0][i] * tap.left + past[1][i] * tap.right * 0.5
        r += past[1][i] * tap.right + past[0][i] * tap.left * 0.5
      }
      const i = now >= wait ? now - wait : now - wait + history
      const a = diffuseL(past[0][i]),
        b = diffuseR(past[1][i])
      if (++now === history) now = 0
      let sum = 0,
        tailL = 0,
        tailR = 0
      for (let j = 0; j < lines; j++) {
        const v = delays[j][at[j]]
        low[j] += k * (v - low[j])
        const y = low[j] * loss[j] + (v - low[j]) * top[j]
        out[j] = y
        sum += y
        if (j & 1) tailR += j & 2 ? -y : y
        else tailL += j & 2 ? -y : y
      }
      // Householder reflection. It keeps the energy and joins every line.
      sum *= 2 / lines
      for (let j = 0; j < lines; j++) {
        delays[j][at[j]] = out[j] - sum + (j & 1 ? b : a) * (j & 4 ? -0.35 : 0.35)
        if (++at[j] === size[j]) at[j] = 0
      }
      left[n] += level * (tailL + room.early * l)
      right[n] += level * (tailR + room.early * r)
    }
  }
}
