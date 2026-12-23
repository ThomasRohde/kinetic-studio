import * as T from 'three'

/** Materialize existing living placements for readers without GPU instancing.
 * Keep the parent as an animation target. Copies reuse mesh buffers and carry
 * occurrence provenance. Restore the actor graph before the normal teardown. */
export function portableInstances(scene: T.Object3D, signal: AbortSignal) {
  const groups: T.InstancedMesh[] = []
  let total = 0,
    nodes = 0
  scene.traverseVisible((node) => {
    nodes++
    if (!(node instanceof T.InstancedMesh)) return
    if (node.instanceColor || node.morphTexture || node.children.length)
      throw Error(
        'This source requires per-instance colors, morphs or child nodes. Keep instancing enabled or use a static source.',
      )
    total += node.count
    groups.push(node)
  })
  if (nodes + total > 100000 || total > 64000)
    throw Error('Portable placements exceed the scene limit. Reduce planting density or enable instancing.')
  const placed: { parent: T.Object3D; node: T.InstancedMesh; group: T.Group }[] = []
  const restore = () => {
    for (const { parent, node, group } of placed) {
      parent.remove(group)
      parent.add(node)
    }
  }
  try {
    const m = new T.Matrix4(),
      check = new T.Matrix4()
    for (const node of groups) {
      const parent = node.parent!
      const group = new T.Group().copy(node, false)
      group.uuid = node.uuid
      const { planting, sourceRanges, kineticShadows, canopy } = node.userData
      delete group.userData.sourceRanges
      delete group.userData.planting
      for (let i = 0; i < node.count; i++) {
        signal.throwIfAborted()
        const mesh = new T.Mesh(node.geometry, node.material)
        node.getMatrixAt(i, m)
        m.decompose(mesh.position, mesh.quaternion, mesh.scale)
        check.compose(mesh.position, mesh.quaternion, mesh.scale)
        if (!m.elements.every((x, j) => Math.abs(x - check.elements[j]) <= 1e-5 * Math.max(1, Math.abs(x))))
          throw Error('Cannot represent a sheared or singular planting. Check the source scale.')
        mesh.name = node.name + ' ' + (i + 1)
        mesh.userData = {
          sourceRanges,
          kineticShadows,
          canopy,
          planting: planting ? [planting[i]] : undefined,
        }
        mesh.castShadow = node.castShadow
        mesh.receiveShadow = node.receiveShadow
        group.add(mesh)
      }
      placed.push({ parent, node, group })
      parent.remove(node)
      parent.add(group)
    }
    return restore
  } catch (e) {
    restore()
    throw e
  }
}
