import type { RigidBody, Rotation, Vector } from '@dimforge/rapier3d-compat'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { SceneNode, Vec3 } from '../core/schema'
import type { BodyState } from './protocol'

export const rad = Math.PI / 180
export function rotation([x, y, z]: Vec3) {
  return new Quaternion().setFromEuler(new Euler(x * rad, y * rad, z * rad, 'XYZ'))
}
export const xyz = ({ x, y, z }: Vector, scale = 1): Vec3 => [x * scale, y * scale, z * scale]
const quaternion = ({ x, y, z, w }: Rotation) => new Quaternion(x, y, z, w).normalize()

export function bodyState(targetId: string, body: RigidBody): BodyState {
  const { x, y, z } = new Euler().setFromQuaternion(quaternion(body.rotation()), 'XYZ')
  const position = xyz(body.translation())
  const linearVelocity = xyz(body.linvel())
  const angularVelocity = xyz(body.angvel(), 1 / rad)
  if (![...position, ...linearVelocity, ...angularVelocity, x, y, z].every(Number.isFinite))
    throw Error(
      `The simulation became unstable at "${targetId}". Check initial overlaps, speed, mass and scale.`,
    )
  return {
    targetId,
    position,
    rotation: [x / rad, y / rad, z / rad],
    linearVelocity,
    angularVelocity,
    sleeping: body.isSleeping(),
  }
}

/** Snapshot exactly the original authoring pose at t=0. Rapier reports the
 * world origin of local geometry, while Studio stores a parent-space position
 * before T(pivot) R S T(-pivot). Undo that offset on every recorded frame. */
export function recorder(node: SceneNode, parent: Matrix4, body: RigidBody, steps: number, hz: number) {
  const inv = parent.clone().invert()
  const inverseOrientation = new Quaternion()
  parent.decompose(new Vector3(), inverseOrientation, new Vector3())
  inverseOrientation.invert()
  const pivot = new Vector3(...node.pivot)
  const scaledPivot = pivot.clone().multiply(new Vector3(...node.scale))
  const point = new Vector3(),
    v = new Vector3()
  const values = new Array<number>(7 * (steps + 1))
  new Vector3(...node.position).toArray(values, 0)
  rotation(node.rotation).toArray(values, 3)
  // A shortest-arc recording cannot disambiguate more than half a turn
  // between adjacent ticks. Catch both authored spin and impact-induced spin.
  const limitSquared = (Math.PI * hz) ** 2
  function exceedsRate() {
    const { x, y, z } = body.angvel()
    return x * x + y * y + z * z >= limitSquared
  }
  let fast = exceedsRate()
  return {
    track: { targetId: node.id, values },
    get fastRotation() {
      return fast
    },
    record(tick: number) {
      fast ||= exceedsRate()
      const q = quaternion(body.rotation()).premultiply(inverseOrientation).normalize()
      point.copy(body.translation()).applyMatrix4(inv).sub(pivot).add(v.copy(scaledPivot).applyQuaternion(q))
      if (
        !Number.isFinite(point.lengthSq() + q.lengthSq()) ||
        Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1e8
      )
        throw Error(
          `Body "${node.id}" left simulation range at step ${tick}. Check collider size, gravity and initial speed.`,
        )
      const start = tick * 7
      point.toArray(values, start)
      q.toArray(values, start + 3)
      // Retain 10 nm translation and about 0.00001° angular resolution.
      for (let k = 0; k < 7; k++) {
        const precision = k < 3 ? 1e5 : 1e7
        values[start + k] = Math.round(values[start + k] * precision) / precision
      }
    },
  }
}
