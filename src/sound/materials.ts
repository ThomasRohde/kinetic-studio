import type { Geometry } from '../geometry/schema'
import type { SceneDocument, SceneNode, Vec3 } from '../core/schema'
import type { AcousticSource, Preset } from './schema'
import { frequency } from './author'

type Modes = [ratio: number, weight: number, tail: number][]
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n))
export const db = (d = 0) => Math.pow(10, d / 20)
function material(
  name: string,
  hz: number,
  decay: number,
  hard: number,
  bright: number,
  rough: number,
  density: number,
  modes: Modes,
) {
  return { name, hz, decay, hard, bright, rough, density, modes }
}
// Relative pickup strengths, inharmonic partials and T60 ratios. These are
// designed sounds, not measured responses. Density is nominal in kg/m³.
export const materials: Record<Preset, ReturnType<typeof material>> = {
  steel: material('Steel', 872, 1.42, 0.96, 0.78, 0.26, 7850, [
    [1, 1, 1],
    [1.021, 0.18, 0.72],
    [1.72, 0.41, 0.69],
    [2.67, 0.67, 0.59],
    [3.745, 0.36, 0.33],
    [5.01, 0.31, 0.17],
    [6.36, 0.27, 0.12],
    [8.143, 0.21, 0.057],
    [9.69, 0.13, 0.045],
    [13.2, 0.09, 0.028],
  ]),
  brass: material('Brass', 646, 1.35, 0.86, 0.61, 0.27, 8520, [
    [0.616, 0.29, 0.26],
    [1, 1, 1],
    [1.017, 0.23, 0.7],
    [1.662, 0.62, 0.75],
    [2.051, 0.28, 0.23],
    [2.558, 0.42, 0.4],
    [3.28, 0.28, 0.35],
    [4.26, 0.22, 0.18],
    [5.5, 0.25, 0.135],
    [8.21, 0.17, 0.07],
    [11, 0.07, 0.041],
    [14.12, 0.05, 0.024],
  ]),
  aluminum: material('Aluminum', 1047, 0.68, 0.78, 0.85, 0.39, 2700, [
    [1, 0.84, 1],
    [1.039, 0.26, 0.55],
    [1.37, 0.58, 0.45],
    [2.51, 0.59, 0.65],
    [3.27, 0.34, 0.44],
    [4.06, 0.36, 0.26],
    [5.02, 0.37, 0.11],
    [6.33, 0.23, 0.079],
    [8.13, 0.14, 0.044],
  ]),
  copper: material('Copper', 554, 0.79, 0.7, 0.5, 0.34, 8960, [
    [1, 0.95, 1],
    [1.46, 0.32, 0.6],
    [1.89, 0.34, 0.52],
    [2.311, 0.41, 0.47],
    [3.07, 0.27, 0.31],
    [4.16, 0.22, 0.24],
    [5.78, 0.26, 0.08],
    [7.54, 0.18, 0.056],
  ]),
  castIron: material('Cast iron', 361, 0.42, 0.88, 0.36, 0.68, 7200, [
    [1, 1, 1],
    [1.096, 0.62, 0.66],
    [1.572, 0.44, 0.53],
    [1.97, 0.65, 0.38],
    [3.14, 0.42, 0.21],
    [4.71, 0.39, 0.2],
    [5.18, 0.27, 0.2],
    [8.32, 0.15, 0.13],
    [12.9, 0.12, 0.08],
  ]),
  glass: material('Glass', 1212, 1.57, 0.96, 0.9, 0.09, 2520, [
    [0.55, 0.14, 0.18],
    [1, 0.85, 1],
    [1.012, 0.23, 0.84],
    [1.636, 0.27, 0.43],
    [2.166, 0.46, 0.39],
    [2.91, 0.37, 0.26],
    [3.08, 0.14, 0.16],
    [4.23, 0.33, 0.13],
    [5.63, 0.19, 0.082],
    [7.57, 0.09, 0.044],
  ]),
  ceramic: material('Ceramic', 794, 0.47, 0.86, 0.76, 0.14, 2350, [
    [1, 0.83, 1],
    [1.054, 0.45, 0.69],
    [1.92, 0.37, 0.42],
    [2.313, 0.61, 0.45],
    [3.976, 0.59, 0.27],
    [4.89, 0.3, 0.28],
    [5.87, 0.28, 0.15],
    [6.51, 0.26, 0.14],
    [9.73, 0.19, 0.09],
  ]),
  hardwood: material('Hardwood', 321, 0.235, 0.52, 0.36, 0.59, 740, [
    [0.57, 0.4, 0.6],
    [1, 1, 1],
    [1.37, 0.58, 0.67],
    [1.663, 0.39, 0.22],
    [2.131, 0.56, 0.38],
    [3.12, 0.68, 0.44],
    [4.174, 0.29, 0.21],
    [5.57, 0.46, 0.21],
    [6.95, 0.32, 0.14],
    [9.1, 0.28, 0.11],
    [11.52, 0.19, 0.09],
  ]),
  softwood: material('Softwood', 219, 0.145, 0.32, 0.21, 0.72, 495, [
    [1, 1, 1],
    [1.56, 0.63, 0.81],
    [2.231, 0.61, 0.49],
    [3.62, 0.39, 0.21],
    [4.141, 0.51, 0.28],
    [5.632, 0.29, 0.18],
    [7.47, 0.15, 0.17],
    [8.64, 0.18, 0.12],
  ]),
  rubber: material('Rubber', 134, 0.126, 0.11, 0.08, 0.56, 1150, [
    [1, 1, 1],
    [1.33, 0.52, 0.41],
    [2.09, 0.4, 0.31],
    [3.54, 0.19, 0.21],
    [6.08, 0.1, 0.15],
  ]),
  plastic: material('Plastic', 428, 0.16, 0.51, 0.52, 0.41, 1075, [
    [1, 0.81, 1],
    [1.125, 0.7, 0.67],
    [1.86, 0.8, 0.42],
    [2.63, 0.39, 0.29],
    [3.91, 0.52, 0.31],
    [4.6, 0.38, 0.26],
    [6.452, 0.19, 0.19],
    [8.15, 0.18, 0.11],
  ]),
  stone: material('Stone', 353, 0.29, 0.84, 0.42, 0.91, 2600, [
    [1, 1, 1],
    [1.13, 0.51, 0.85],
    [1.76, 0.66, 0.68],
    [2.872, 0.69, 0.32],
    [3.99, 0.63, 0.26],
    [5.697, 0.32, 0.18],
    [7.41, 0.2, 0.17],
    [11.3, 0.16, 0.095],
  ]),
  felt: material('Felt', 168, 0.07, 0.04, 0.05, 0.97, 380, [
    [0.812, 0.72, 0.7],
    [1, 0.81, 1],
    [1.342, 0.43, 0.634],
    [2, 0.31, 0.56],
    [3.03, 0.15, 0.47],
  ]),
}
const tuned: Modes = [
  [1, 1, 1],
  [1.0036, 0.095, 0.76],
  [2.008, 0.124, 0.43],
  [2.789, 0.34, 0.38],
  [4.035, 0.316, 0.25],
  [5.38, 0.162, 0.13],
  [7.06, 0.12, 0.072],
  [8.92, 0.132, 0.047],
  [11.54, 0.099, 0.034],
  [0.514, 0.173, 0.045],
]
export interface Measure {
  size: Vec3
  volume: number
}
export type Measures = Record<string, Measure>
export function dimensions(g?: Geometry | null): Vec3 {
  if (g?.kind === 'box') return [g.width, g.depth, g.height]
  if (g?.kind === 'sphere') return [2 * g.radius, 2 * g.radius, 2 * g.radius]
  if (g?.kind === 'torus') return [2 * (g.radius + g.tube), 2 * (g.radius + g.tube), 2 * g.tube]
  if (g?.kind === 'gear') return [g.teeth * g.module, g.teeth * g.module, g.height]
  if (g && 'height' in g && ('radius' in g || 'outerRadius' in g)) {
    const r = 'radius' in g ? g.radius : g.outerRadius
    return [2 * r, 2 * r, g.height]
  }
  return [60, 28, 12]
}
export function timbre(
  s: AcousticSource,
  n: SceneNode,
  g?: Geometry | null,
  measured?: Measure,
  mass?: number,
) {
  const m = materials[s.preset ?? 'brass']
  const { size, volume } = measured ?? { size: dimensions(g), volume: 0 }
  const [thick, middle, long] = size.map((v, i) => Math.max(v * n.scale[i], 0.1)).sort((a, b) => a - b)
  const fill = volume > 0 ? clamp(volume / Math.max(0.0001, size[0] * size[1] * size[2]), 0.04, 1) : 1
  const wall = g?.kind === 'pipe' ? Math.max(0.01, 1 - g.innerRadius / g.outerRadius) : 1
  const plate = clamp((2.4 * thick) / long, 0.09, 1)
  // The free-bar trend is thickness / length². Soften its exponents for
  // arbitrary shapes. A separate density estimate only colors the body.
  const shape = (72 / long) ** 0.72 * (0.53 + 0.68 * Math.sqrt(plate)) * wall ** 0.23 * (0.86 + 0.14 * fill)
  const estimate = long * middle * thick * fill * m.density * 1e-9
  const massColor = mass ? clamp((estimate / mass) ** 0.081, 0.73, 1.32) : 1
  const baseHz = clamp(m.hz * shape * massColor * (g?.kind === 'sphere' ? 1.21 : 1), 74, 3700)
  const bodyTail = clamp((long / 85) ** 0.16 * (1.16 - 0.24 * plate) * (1.13 - 0.13 * fill), 0.55, 1.64)
  const decay = clamp((s.decay ?? m.decay * bodyTail) * 2 ** (-3 * (s.damping ?? 0)), 0.014, 7)
  return {
    preset: s.preset ?? 'brass',
    hard: s.hardness ?? m.hard,
    rough: s.roughness ?? m.rough,
    bright: s.brightness ?? m.bright,
    decay,
    baseHz,
    plate,
    fill,
    estimate,
    wall,
    aspect: middle / long,
  }
}
export type Timbre = ReturnType<typeof timbre>
export interface Instrument {
  settings: AcousticSource
  body: Timbre
}
export function instruments(
  doc: SceneDocument,
  rows: AcousticSource[],
  measures: Measures,
): Map<string, Instrument> {
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const bodies = new Map(doc.physics?.bodies.map((b) => [b.targetId, b]))
  const out = new Map<string, Instrument>()
  for (const s of rows) {
    const n = nodes.get(s.targetId)!,
      g = n.sourceId ? nodes.get(n.sourceId)?.geometry : n.geometry,
      b = bodies.get(n.id)
    const measure = Object.hasOwn(measures, n.id) ? measures[n.id] : undefined
    out.set(n.id, { settings: s, body: timbre(s, n, g, measure, b?.type === 'dynamic' ? b.mass : undefined) })
  }
  return out
}
export function pitchOf({ body, settings: s }: Instrument, note = s.note) {
  return clamp((note ? frequency(note) : body.baseHz) * 2 ** ((s.pitch ?? 0) / 12), 24, 9500)
}
export function partials(
  instrument: Instrument,
  hz: number,
  pitched: boolean,
  strike: number,
  mechanical = false,
): Modes {
  const { body, settings: s } = instrument
  const basis =
    mechanical && !pitched ? materials.castIron.modes : pitched ? tuned : materials[body.preset].modes
  const modes: Modes = []
  for (let i = 0; i < basis.length; i++) {
    const [r, a, d] = basis[i]
    const ratio = r + (Math.max(1, Math.round(r)) - r) * (s.harmonicity ?? 0)
    const f = ratio * hz * (pitched ? 1 : 1 + 0.018 * (1 - body.plate) * Math.sin(i * 1.6))
    if (f > 16900 || f < 25) continue
    const response = 0.48 + 0.52 * Math.abs(Math.sin(Math.PI * (i + 1) * strike))
    const color = clamp((f / 1050) ** ((body.bright - 0.54) * 0.98), 0.16, 1.65)
    const amp = a * color * (r === 1 ? 1 : response) * (r > 2 ? 0.76 + 0.24 * body.plate : 1)
    modes.push([
      f,
      clamp(amp, 0.02, 1.6),
      clamp(d * (mechanical && !pitched ? Math.min(0.124, body.decay) : body.decay), 0.006, 7),
    ])
  }
  return modes
}
