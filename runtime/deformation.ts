import * as T from 'three'
import type { Deformation, MotionProperty } from './format'

function decode(text: string) {
  if (typeof text !== 'string' || text.length % 4 !== 0 || text.length > 128 * 1024 * 1024)
    throw Error('Invalid pose buffer.')
  let bytes: string
  try {
    bytes = atob(text)
  } catch {
    throw Error('Invalid base64 motion samples.')
  }
  if (!bytes.length || bytes.length % 4 !== 0) throw Error('Incomplete float32 motion samples.')
  const out = new Float32Array(bytes.length / 4),
    dst = new Uint8Array(out.buffer)
  for (let i = 0; i < bytes.length; i++) dst[i] = bytes.charCodeAt(i)
  if (!out.every(Number.isFinite)) throw Error('Nonfinite joint or shape key.')
  return out
}
function unit(data: ArrayLike<number>, offset: number) {
  return (
    Math.abs(Math.hypot(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]) - 1) < 0.00015
  )
}
export function actorTracks(scene: T.Object3D, d: Deformation, end: number) {
  if (
    !d ||
    d.encoding !== 'base64-f32le' ||
    !Array.isArray(d.pose) ||
    d.pose.length > 24000 ||
    !Array.isArray(d.curves) ||
    d.curves.length > 72000
  )
    throw Error('Unsupported or oversized articulated motion.')
  const times = decode(d.times)
  if (
    times.length < 2 ||
    times.length > 36001 ||
    times[0] !== 0 ||
    times[times.length - 1] !== end ||
    !times.every((t, i) => !i || t > times[i - 1])
  )
    throw Error('Invalid rig sample times.')
  const nodes = new Map<string, T.Object3D>()
  scene.traverse((o) => {
    const key = o.userData.kineticControl
    if (key === undefined) return
    if (typeof key !== 'string' || !key || nodes.has(key)) throw Error('Ambiguous joint or pose control.')
    nodes.set(key, o)
  })
  const widths = new Map<string, number>(),
    seen = new Set<string>()
  const rows: T.KeyframeTrack[] = []
  const target = (key: string) => {
    const node = nodes.get(key)
    if (!node) throw Error('Missing pose control ' + key + '. Use the same GLB rig and wardrobe.')
    return node
  }
  for (const p of d.pose) {
    if (
      !p ||
      typeof p.key !== 'string' ||
      widths.has(p.key) ||
      !Array.isArray(p.trs) ||
      !p.trs.every(Number.isFinite) ||
      !unit(p.trs, 3)
    )
      throw Error('Invalid or duplicate constant pose.')
    const o = target(p.key),
      width = o instanceof T.Mesh ? (o.morphTargetInfluences?.length ?? 0) : 0
    if (width + 10 !== p.trs.length) throw Error('The model has different facial or shape controls.')
    widths.set(p.key, width)
  }
  if (widths.size !== nodes.size)
    throw Error('Rig and animation controls differ. Re-export the matching model.')
  function add(key: string, p: MotionProperty, values: Float32Array | number[], constant = false) {
    if (!widths.has(key) || !['quaternion', 'position', 'scale', 'morphTargetInfluences'].includes(p))
      throw Error('Unsupported animation control.')
    const path = target(key).uuid + '.' + p
    if (seen.has(path)) {
      if (constant) return
      throw Error('Duplicate deformation channel.')
    }
    const width = p === 'quaternion' ? 4 : p === 'morphTargetInfluences' ? widths.get(key)! : 3
    if (!width || values.length !== width * (constant ? 1 : times.length))
      throw Error('Incorrect number of rig samples.')
    if (p === 'quaternion')
      for (let j = 0; j < values.length; j += 4) if (!unit(values, j)) throw Error('Invalid joint rotation.')
    const Type =
      p === 'quaternion'
        ? T.QuaternionKeyframeTrack
        : p === 'morphTargetInfluences'
          ? T.NumberKeyframeTrack
          : T.VectorKeyframeTrack
    const keys = constant ? [0, end] : times
    const data = constant ? [...values, ...values] : values
    rows.push(new Type(path, keys, data))
    seen.add(path)
  }
  let bytes = times.byteLength
  for (const c of d.curves) {
    const data = decode(c?.values)
    if ((bytes += data.byteLength) > 88 * 1024 ** 2)
      throw Error('Deformation buffer exceeds the player budget.')
    add(c.key, c.property, data)
  }
  for (const p of d.pose) {
    add(p.key, 'position', p.trs.slice(0, 3), true)
    add(p.key, 'quaternion', p.trs.slice(3, 7), true)
    add(p.key, 'scale', p.trs.slice(7, 10), true)
    if (p.trs.length > 10) add(p.key, 'morphTargetInfluences', p.trs.slice(10), true)
  }
  return rows
}
