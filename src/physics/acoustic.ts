import type { Vec3 } from '../core/schema'
import { ACOUSTIC_STRIDE, type AcousticPair, type PhysicsBake } from './schema'

/** One loaded collider pair for the tick ending at tick/hz. Body a is
 * dynamic. The world-space unit normal points from a towards b. */
export interface AcousticFrame extends AcousticPair {
  tick: number
  point: Vec3
  normal: Vec3
  /** Closing speed before contact, in mm/s. */
  approach: number
  /** Normal impulse in kg·mm/s. Divide by duration for mean load in mN. */
  impulse: number
  /** Rolling and sliding speeds at the contact patch in mm/s. */
  roll: number
  slip: number
  /** Seconds of support. No contact is implied across gaps in the stream. */
  duration: number
}

export function acousticFrameCount(bake: PhysicsBake) {
  return (bake.acoustic?.values.length ?? 0) / ACOUSTIC_STRIDE
}

/** Read the sparse stream directly. Legacy recordings contain no evidence
 * of contact forces, so their playback never invents synthetic impacts. */
export function* acousticFrames(bake: PhysicsBake): Generator<AcousticFrame> {
  if (!bake.acoustic) return
  const { pairs, values: v } = bake.acoustic
  const duration = 1 / bake.hz
  for (let i = 0; i < v.length; i += ACOUSTIC_STRIDE) {
    const x = v[i + 5],
      y = v[i + 6],
      z = v[i + 7]
    const length = Math.hypot(x, y, z)
    yield {
      ...pairs[v[i + 1]],
      tick: v[i],
      point: [v[i + 2] / 100, v[i + 3] / 100, v[i + 4] / 100],
      normal: [x / length, y / length, z / length],
      approach: v[i + 8] / 10,
      impulse: v[i + 9] / 1e5,
      roll: v[i + 10] / 10,
      slip: v[i + 11] / 10,
      duration,
    }
  }
}
