import { OrthographicCamera, PerspectiveCamera, Vector3, type Box3 } from 'three'
import type { Camera, Vec3 } from '../core/schema'

export const presets = {
  Front: [0, -1, 0],
  Right: [1, 0, 0],
  Back: [0, 1, 0],
  Left: [-1, 0, 0],
  Top: [0, -0.00001, 1],
  Bottom: [0, -0.00001, -1],
  Isometric: [1, -1, 1],
} as const

/** Keep field of view on the shorter dimension, including portrait layouts. */
export function writeLens(cam: PerspectiveCamera | OrthographicCamera, c: Camera, aspect: number) {
  cam.position.fromArray(c.position)
  cam.up.set(0, 0, 1)
  cam.zoom = 1
  const target = new Vector3(...c.target)
  const distance = Math.max(0.001, cam.position.distanceTo(target))
  cam.near = distance / 5000
  cam.far = Math.max(distance * 250, 500)
  const tangent = Math.tan((c.fov * Math.PI) / 360) / Math.min(aspect, 1)
  if (cam instanceof PerspectiveCamera) {
    cam.fov = (Math.atan(tangent) * 360) / Math.PI
    cam.aspect = aspect
  } else {
    cam.top = distance * tangent
    cam.bottom = -cam.top
    cam.left = -cam.top * aspect
    cam.right = -cam.left
  }
  cam.updateProjectionMatrix()
  // Keep the horizon deterministic for an exact vertical view.
  if (cam.position.x === target.x && cam.position.y === target.y)
    cam.up.set(0, cam.position.z > target.z ? 1 : -1, 0)
  cam.lookAt(target)
}

/** Account for depth as well as silhouette. Each corner has to fit on both
 * axes in its own perspective plane, including for a thin part viewed end-on. */
export function fitCamera(camera: Camera, aspect: number, box: Box3, direction?: readonly number[]): Camera {
  const target = box.getCenter(new Vector3())
  const ray = (
    direction
      ? new Vector3().fromArray(direction)
      : new Vector3(...camera.position).sub(new Vector3(...camera.target))
  ).normalize()
  const right = new Vector3(0, 0, 1).cross(ray)
  if (!right.lengthSq()) right.set(1, 0, 0)
  right.normalize()
  const up = ray.clone().cross(right)
  const tangent = Math.tan((camera.fov * Math.PI) / 360) / Math.min(aspect, 1)
  const corner = new Vector3()
  let distance = 0.05
  for (let i = 0; i < 8; i++) {
    corner
      .set((i & 1 ? box.max : box.min).x, (i & 2 ? box.max : box.min).y, (i & 4 ? box.max : box.min).z)
      .sub(target)
    const depth = corner.dot(ray)
    const extent = Math.max(Math.abs(corner.dot(right)) / aspect, Math.abs(corner.dot(up)))
    distance = Math.max(
      distance,
      depth * 1.01,
      (extent * 1.12) / tangent + (camera.projection === 'perspective' ? depth : 0),
    )
  }
  return {
    ...camera,
    position: ray.multiplyScalar(distance).add(target).toArray() as Vec3,
    target: target.toArray(),
  }
}
