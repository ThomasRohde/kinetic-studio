import * as T from 'three'
import type { Deformation, MotionProperty } from '../../runtime/format'
import type { SceneDocument, SceneNode } from '../core/schema'

/** Equality of costumes, skin proportions, topology and hierarchy is required
 * to transfer a take. Actions, expression, routes and target poses can differ.
 * Imported rigs use the actual asset digest, never just a user-supplied ID. */
export function shapeOf(doc: SceneDocument, r: SceneNode['living']) {
  if (!r) return null
  const p = r.options
  let fields: string[]
  switch (r.kind) {
    case 'model':
      return [
        r.kind,
        doc.assets?.find((a) => a.id === r.options.assetId)?.hash,
        r.options.scene ?? null,
        r.options.ground ?? null,
        r.options.scale ?? 1,
      ]
    case 'person':
      fields = [
        'height',
        'build',
        'shoulders',
        'torso',
        'arms',
        'legs',
        'head',
        'face',
        'jaw',
        'nose',
        'cheeks',
        'hairstyle',
        'gripShape',
        'fit',
        'jacket',
        'gloves',
        'boots',
        'helmet',
        'tool',
        'handProp',
        'rig',
        'cloth',
      ]
      break
    case 'mechanism':
      fields = ['kind', 'valveOffset', 'railHeight', 'cloth']
      break
    case 'animal':
      fields = ['species', 'quality', 'seed', 'scale']
      break
    case 'herd':
      return [
        r.kind,
        r.options.species,
        r.options.count,
        r.options.seed,
        r.options.hero,
        r.options.quality,
        r.options.overrides.map((m) => [m.index, m.species, m.scale, m.removed]),
      ]
    default:
      return r
  }
  return [r.kind, ...fields.map((k) => Reflect.get(p, k))]
}

function pack(values: Float32Array) {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
  // 3-byte aligned blocks avoid quadratic concatenation and argument limits.
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  return chunks.join('')
}

export function deformation(
  nodes: T.Object3D[],
  tracks: T.KeyframeTrack[],
  times: Float32Array,
): Deformation {
  const owner = new Map(nodes.map((n) => [n.uuid, n]))
  const curves: Deformation['curves'] = []
  const bytes = tracks.reduce((n, t) => n + t.values.byteLength, times.byteLength)
  if (nodes.length > 24000 || bytes > 88 * 1024 ** 2)
    throw Error('Animation exceeds the motion-file budget. Select a shorter interval or fewer actors.')
  for (const t of tracks) {
    const [uuid, path] = t.name.split('.')
    const o = owner.get(uuid)
    if (!o?.userData.kineticControl)
      throw Error('A rig channel lost its owner. Re-export the source with the clip.')
    curves.push({
      key: o.userData.kineticControl,
      property: path as MotionProperty,
      values: pack(t.values as Float32Array),
    })
  }
  // Constant bones matter when changing from e.g. a held pose to a walk.
  // Emit the initial local state so switching clips never leaks the previous pose.
  const pose = nodes.map((n) => ({
    key: n.userData.kineticControl as string,
    trs: [
      ...n.position.toArray(),
      ...n.quaternion.toArray(),
      ...n.scale.toArray(),
      ...(n instanceof T.Mesh ? (n.morphTargetInfluences ?? []) : []),
    ],
  }))
  return { encoding: 'base64-f32le', times: pack(times), pose, curves }
}
