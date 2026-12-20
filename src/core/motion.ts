import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { applyBake } from '../physics/playback'
import { invalid } from './errors'
import { plan } from './graph'
import {
  CAMERA_ID,
  type Camera,
  type Keyframe,
  type Motion,
  type SceneDocument,
  type Transform,
  type Vec3,
} from './schema'

export interface Frame {
  transforms: Map<string, Transform>
  camera: Camera
}

const axisIndex = { x: 0, y: 1, z: 2 } as const
const deg = Math.PI / 180
const smooth = (t: number) => t * t * (3 - 2 * t)

/** Interpolation belongs to the key at the left of the interval. */
export function sampleKeys(keys: readonly Keyframe[], time: number) {
  if (!keys.length) invalid('A keyframe track needs at least one key.')
  let low = 0,
    high = keys.length - 1
  if (time <= keys[low].time) return keys[low].value
  if (time >= keys[high].time) return keys[high].value
  while (high - low > 1) {
    const mid = (low + high) >>> 1
    if (keys[mid].time <= time) low = mid
    else high = mid
  }
  const a = keys[low],
    b = keys[high]
  if (a.interpolation === 'step') return a.value
  const u = (time - a.time) / (b.time - a.time)
  return a.value + (b.value - a.value) * (a.interpolation === 'smooth' ? smooth(u) : u)
}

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

/** Pure seek. No accumulated angle, frame counter, or playback state. */
export function evaluate(doc: SceneDocument, time: number, explode?: number): Frame {
  if (!Number.isFinite(time) || (explode !== undefined && !Number.isFinite(explode)))
    invalid('Time and explode amount must be finite.')
  const { driversFirst, byTarget, carrierFrames } = plan(doc)
  const camera: Camera = { ...doc.camera, position: [...doc.camera.position], target: [...doc.camera.target] }
  const transforms = new Map<string, Transform>()
  for (const m of byTarget.get(CAMERA_ID) ?? []) {
    if (m.enabled && m.kind === 'keys') {
      const property = m.property === 'cameraPosition' ? 'position' : 'target'
      camera[property][axisIndex[m.axis]] = sampleKeys(m.keys, time)
    }
  }
  for (const n of driversFirst) {
    const pose: Transform = {
      position: [...n.position],
      rotation: [...n.rotation],
      scale: [...n.scale],
      pivot: [...n.pivot],
    }
    transforms.set(n.id, pose)
    const tracks = byTarget.get(n.id)
    if (!tracks) continue
    for (const m of tracks) {
      if (
        m.enabled &&
        m.kind === 'keys' &&
        m.property !== 'cameraPosition' &&
        m.property !== 'cameraTarget'
      ) {
        pose[m.property][axisIndex[m.axis]] = sampleKeys(m.keys, time)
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
          pose.position[i] +=
            r * Math.cos(theta) + Math.sqrt(Math.max(0, l * l - (r * Math.sin(theta)) ** 2)) - l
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
  if (doc.physics?.enabled && doc.physics.bake) applyBake(doc.physics.bake, time, transforms)
  return { transforms, camera }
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
