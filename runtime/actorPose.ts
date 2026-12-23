import * as T from 'three'
import type { Rig } from './kinetic'

type Provenance = { assets?: { assetId: string; hash: string }[] }

/** Bind only identical imported skeletons. Different project fingerprints,
 * root placement, clip selection and display labels are allowed. */
function actor(rig: Rig, id: string) {
  const keys = new Map<string, T.Object3D>()
  const frame = rig.anchors.get(id)
  let asset: string | undefined
  frame?.traverse((node) => {
    const key: unknown = node.userData.kineticControl
    if (typeof key !== 'string' || !key.startsWith(id + '/')) return
    const suffix = key.slice(id.length + 1)
    if (keys.has(suffix)) throw Error('BINDING · Duplicate rig control on ' + id)
    if (node.userData.modelAsset) asset = node.userData.modelAsset
    keys.set(suffix, node)
  })
  const info: Provenance | undefined = rig.asset.scene.userData.kineticLiving?.provenance
  const hash = info?.assets?.find((a) => a.assetId === asset)?.hash
  if (!asset || !hash || !/^[a-f0-9]{64}$/.test(hash) || !keys.size)
    throw Error(
      'BINDING · Missing imported rig identity for ' + id + '. Export the original model and its credits.',
    )
  return { keys, hash }
}

/** Link one level of two imported actors before sampling. The target's
 * placement is independent. Reset the target before each new pair of samples
 * so that curves present on only one side blend against the original pose. */
export function pairActor(target: Rig, source: Rig, id: string, sourceId = id) {
  const a = actor(target, id),
    b = actor(source, sourceId)
  const incompatible = () =>
    Error(
      'BINDING · Incompatible imported rigs for ' +
        id +
        ' and ' +
        sourceId +
        '. Use the same model and joint hierarchy.',
    )
  if (a.hash !== b.hash || a.keys.size !== b.keys.size || target === source) throw incompatible()
  const byNode = new Map([...a.keys].map(([key, node]) => [node, key]))
  const pairs = [...a.keys].map(([key, dst]) => {
    const src = b.keys.get(key)
    const parent = dst.parent && byNode.get(dst.parent)
    if (
      !src ||
      (parent && src.parent !== b.keys.get(parent)) ||
      src instanceof T.Bone !== dst instanceof T.Bone
    )
      throw incompatible()
    const weights = (dst as T.Mesh).morphTargetInfluences
    const other = (src as T.Mesh).morphTargetInfluences
    if (weights?.length !== other?.length) throw incompatible()
    return {
      dst,
      src,
      p: dst.position.clone(),
      q: dst.quaternion.clone(),
      s: dst.scale.clone(),
      weights,
      other,
      w: weights?.slice(),
    }
  })
  return {
    reset() {
      for (const { dst, p, q, s, weights, w } of pairs) {
        dst.position.copy(p)
        dst.quaternion.copy(q)
        dst.scale.copy(s)
        if (weights && w) for (let i = 0; i < weights.length; i++) weights[i] = w[i]
      }
    },
    mix(weight: number) {
      if (!Number.isFinite(weight) || weight < 0 || weight > 1)
        throw Error('WEIGHT · Use an actor weight between zero and one.')
      if (weight === 0) return
      for (const { dst, src, weights, other } of pairs) {
        dst.position.lerp(src.position, weight)
        dst.quaternion.slerp(src.quaternion, weight)
        dst.scale.lerp(src.scale, weight)
        if (weights && other)
          for (let i = 0; i < weights.length; i++) weights[i] += weight * (other[i] - weights[i])
      }
    },
  }
}
