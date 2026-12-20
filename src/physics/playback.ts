import { Euler, Quaternion } from 'three'
import type { Transform, Vec3 } from '../core/schema'
import type { PhysicsBake } from './schema'

export type RecordedPose = Pick<Transform, 'position' | 'rotation'>

/** Reconstruct the authored local pose, including any pivot compensation
 * already applied during recording. Never interpolate wrapped Euler angles. */
function visitSamples(bake: PhysicsBake, time: number, visit: (id: string, pose: RecordedPose) => void) {
  if (!Number.isFinite(time)) throw Error('A simulation sample needs a finite time.')
  const tick = Math.max(0, Math.min(time * bake.hz, bake.steps))
  const i = Math.floor(tick),
    j = Math.min(i + 1, bake.steps),
    blend = tick - i
  const first = new Quaternion(),
    next = new Quaternion(),
    xyz = new Euler()
  for (const { targetId, values } of bake.tracks) {
    const position: Vec3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) {
      const a = values[7 * i + k],
        b = values[7 * j + k]
      position[k] = a + (b - a) * blend
    }
    first.fromArray(values, 7 * i + 3).normalize()
    if (blend) first.slerp(next.fromArray(values, 7 * j + 3).normalize(), blend)
    xyz.setFromQuaternion(first, 'XYZ')
    const degrees = 180 / Math.PI
    visit(targetId, { position, rotation: [xyz.x * degrees, xyz.y * degrees, xyz.z * degrees] })
  }
}

export function sampleBake(bake: PhysicsBake, time: number): Map<string, RecordedPose> {
  const out = new Map<string, RecordedPose>()
  visitSamples(bake, time, (id, pose) => out.set(id, pose))
  return out
}

export function applyBake(
  bake: PhysicsBake | undefined,
  time: number,
  transforms: Map<string, Transform>,
): void {
  if (!bake) return
  visitSamples(bake, time, (id, pose) => {
    const base = transforms.get(id)
    if (base) transforms.set(id, { ...base, ...pose })
  })
}
