import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { applyBake } from '../physics/playback'
import { solveMechanics, type Reading } from '../mechanics/solve'
import { shotAt, shotPose } from '../production/shots'
import { trackSubject } from '../production/tracking'
import { invalid } from './errors'
import { plan } from './graph'
import { applyKeys, axisIndex } from './keys'
export { sampleKeys } from './keys'
import {
  CAMERA_ID,
  type Camera,
  type CameraShot,
  type Motion,
  type SceneDocument,
  type SceneNode,
  type Transform,
  type Vec3,
} from './schema'

export interface Frame {
  transforms: Map<string, Transform>
  camera: Camera
  mechanics?: Reading[]
}

const deg = Math.PI / 180
const smooth = (t: number) => t * t * (3 - 2 * t)

function orbit(pos: Vec3, pivot: Vec3, axis: number, angle: number) {
  const i = (axis + 1) % 3,
    j = (axis + 2) % 3
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const x = pos[i] - pivot[i],
    y = pos[j] - pivot[j]
  pos[i] = pivot[i] + x * c - y * s
  pos[j] = pivot[j] + x * s + y * c
}

function explodeWeight(m: Extract<Motion, { kind: 'explode' }>, time: number, override?: number) {
  if (override !== undefined) return Math.max(0, Math.min(1, override))
  if (m.start === undefined || m.end === undefined) return 0
  return smooth(Math.min(1, Math.max(0, (time - m.start) / (m.end - m.start))))
}

function lens(doc: SceneDocument, time: number, tracks: Motion[] | undefined) {
  const camera: Camera = { ...doc.camera, position: [...doc.camera.position], target: [...doc.camera.target] }
  for (const m of tracks ?? []) {
    if (m.enabled && m.kind === 'keys') {
      const property = m.property === 'cameraPosition' ? 'position' : 'target'
      applyKeys(camera[property], m, time)
    }
  }
  return camera
}

/** Changing these lanes resumes camera following. Use the same decision at
 * the transaction boundary and in the viewport, including undo and redo. */
export function cameraTracksChanged(before: SceneDocument | undefined, after: SceneDocument) {
  if (!before) return true
  if (before.shots !== after.shots && JSON.stringify(before.shots) !== JSON.stringify(after.shots))
    return true
  if (before.constraints !== after.constraints || before.attachments !== after.attachments) {
    const camera = (d: SceneDocument) => d.constraints?.find((c) => c.targetId === CAMERA_ID && c.enabled)
    const old = camera(before),
      current = camera(after)
    if (JSON.stringify(old) !== JSON.stringify(current)) return true
    if (current?.kind === 'aim' && 'attachmentId' in current.aimAt) {
      const { attachmentId } = current.aimAt
      const socket = (d: SceneDocument) => d.attachments?.find((a) => a.id === attachmentId)
      if (JSON.stringify(socket(before)) !== JSON.stringify(socket(after))) return true
    }
  }
  if (before.motions === after.motions) return false
  const tracks = (d: SceneDocument) => d.motions.filter((m) => m.targetId === CAMERA_ID)
  const a = tracks(before),
    b = tracks(after)
  return a.length !== b.length || a.some((m, i) => m !== b[i] && JSON.stringify(m) !== JSON.stringify(b[i]))
}

/** Sample camera tracks alone when no assembly transforms need to change. */
export function cameraAt(doc: SceneDocument, time: number) {
  if (!Number.isFinite(time)) invalid('Time must be finite.')
  const shot = shotAt(doc, time)
  if (shot) return frameShot(doc, shot, time)
  if (doc.constraints?.some((c) => c.enabled && c.targetId === CAMERA_ID)) return evaluate(doc, time).camera
  return lens(doc, time, plan(doc).byTarget.get(CAMERA_ID))
}

/** Also evaluates a held out point even when the next cut owns this time. */
export function frameShot(
  doc: SceneDocument,
  shot: CameraShot,
  time: number,
  transforms?: Frame['transforms'],
): Camera {
  const base = shotPose(shot, time)
  if (!shot.follow) return base
  const { nodes } = plan(doc)
  if (
    !transforms &&
    (doc.motions.some((m) => m.enabled && m.targetId !== CAMERA_ID) ||
      doc.constraints?.some((c) => c.enabled) ||
      doc.physics?.bake)
  )
    transforms = evaluate(doc, time).transforms
  const known = new Map<string, Matrix4>()
  function world(id: string): Matrix4 {
    const cached = known.get(id)
    if (cached) return cached
    const m = new Matrix4()
    for (let n = nodes.get(id); n; n = n.parentId ? nodes.get(n.parentId) : undefined)
      m.premultiply(localMatrix(transforms?.get(n.id) ?? n))
    known.set(id, m)
    return m
  }
  return trackSubject(shot.follow, base, time, nodes, world)
}

/** Pure seek. No accumulated angle, frame counter, or playback state. */
export function evaluate(doc: SceneDocument, time: number, explode?: number): Frame {
  if (!Number.isFinite(time) || (explode !== undefined && !Number.isFinite(explode)))
    invalid('Time and explode amount must be finite.')
  const { driversFirst, byTarget, carrierFrames, nodes, mechanics } = plan(doc)
  const camera = lens(doc, time, byTarget.get(CAMERA_ID))
  const transforms = new Map<string, Transform>()
  function sample(n: SceneNode) {
    const pose: Transform = {
      position: [...n.position],
      rotation: [...n.rotation],
      scale: [...n.scale],
      pivot: [...n.pivot],
    }
    transforms.set(n.id, pose)
    const tracks = byTarget.get(n.id)
    if (!tracks) return
    for (const m of tracks) {
      if (
        m.enabled &&
        m.kind === 'keys' &&
        m.property !== 'cameraPosition' &&
        m.property !== 'cameraTarget'
      ) {
        applyKeys(pose[m.property], m, time)
      }
    }
    for (const m of tracks) {
      if (!m.enabled || m.kind === 'keys' || m.kind === 'explode' || m.kind === 'orbit') continue
      const i = axisIndex[m.axis]
      if (m.kind === 'spin') pose.rotation[i] += m.speed * time + m.phase
      else if (m.kind === 'oscillate') {
        pose[m.property][i] += m.amplitude * Math.sin(time * m.frequency * Math.PI * 2 + m.phase * deg)
      } else {
        const angle = transforms.get(m.sourceId)!.rotation[axisIndex[m.sourceAxis ?? m.axis]]
        if (m.kind === 'link') pose.rotation[i] += angle * m.ratio + m.phase
        if (m.kind === 'gear') {
          // Work in the carrier frame. Parent-child transforms already carry
          // that frame's rotation, so only compensate for unparented gears.
          const carrier = m.carrierId ? transforms.get(m.carrierId)!.rotation[i] : 0
          const inherited = carrierFrames.get(m.id)
          const sourceLocal = inherited?.source ? angle : angle - carrier
          const base = inherited?.target ? 0 : carrier
          pose.rotation[i] += base + (sourceLocal * (m.internal ? 1 : -1) * m.sourceTeeth) / m.teeth + m.phase
        }
        if (m.kind === 'crank') {
          const theta = (angle + m.phase) * deg
          const r = m.radius,
            l = m.rodLength
          const travel = r * Math.cos(theta) + Math.sqrt(Math.max(0, l * l - (r * Math.sin(theta)) ** 2)) - l
          pose.position[i] += (m.reverse ? -1 : 1) * travel
        }
      }
    }
    for (const m of tracks)
      if (m.enabled && m.kind === 'orbit') {
        orbit(pose.position, m.pivot, axisIndex[m.axis], (m.speed * time + m.phase) * deg)
      }
    for (const m of tracks)
      if (m.enabled && m.kind === 'explode') {
        const k = explodeWeight(m, time, explode)
        for (let i = 0; i < 3; i++) pose.position[i] += m.offset[i] * k
      }
  }
  for (const n of driversFirst) sample(n)
  if (doc.physics?.enabled && doc.physics.bake) applyBake(doc.physics.bake, time, transforms)
  const readings = mechanics?.operations.length
    ? solveMechanics(mechanics, nodes, transforms, camera, localMatrix, sample)
    : undefined
  const shot = shotAt(doc, time)
  const frame: Frame = { transforms, camera: shot ? frameShot(doc, shot, time, transforms) : camera }
  if (readings) frame.mechanics = readings
  return frame
}

/** T(position) T(pivot) R_XYZ S T(-pivot), in the node's parent coordinates. */
export function localMatrix(t: Transform, target = new Matrix4()): Matrix4 {
  const [x, y, z] = t.rotation
  const q = new Quaternion().setFromEuler(new Euler(x * deg, y * deg, z * deg, 'XYZ'))
  const p = new Vector3(...t.pivot)
  const s = new Vector3(...t.scale)
  const offset = new Vector3(...t.position).add(p).sub(p.multiply(s).applyQuaternion(q))
  return target.compose(offset, q, s)
}

export function worldMatrices(doc: SceneDocument, frame: Frame = evaluate(doc, 0)) {
  const matrices = new Map<string, Matrix4>()
  for (const n of plan(doc).parentsFirst) {
    const matrix = localMatrix(frame.transforms.get(n.id)!)
    if (n.parentId) matrix.premultiply(matrices.get(n.parentId)!)
    matrices.set(n.id, matrix)
  }
  return matrices
}
