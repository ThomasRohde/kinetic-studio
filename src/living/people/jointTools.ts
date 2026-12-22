import * as T from 'three'
import { hierarchy } from './hierarchy'
import { eulerDegrees, vec } from './math'
import { evaluate } from './pose'
import type { Person } from './schema'
import type { MechanismLink } from './targets'

const label = (bone: T.Bone) => bone.userData.semantic ?? bone.userData.sourceName ?? bone.name
function skinSlot(mesh: T.SkinnedMesh, bone: T.Bone) {
  const index = mesh.skeleton.bones.indexOf(bone)
  if (index < 0) return
  const indices = mesh.geometry.attributes.skinIndex,
    weights = mesh.geometry.attributes.skinWeight
  if (!indices || !weights) return
  return { index, indices, weights, mesh }
}
type SkinSlot = NonNullable<ReturnType<typeof skinSlot>>

/** Use identity for membership and the semantic label for presentation.
 * A coincident label in an unrelated branch must never colour another skin. */
export function jointInfo(root: T.Group, selected: string) {
  const matches: T.Bone[] = []
  const meshes: T.SkinnedMesh[] = []
  root.traverse((node) => {
    if (node.userData.diagnostic) return
    if (node instanceof T.Bone && label(node) === selected) matches.push(node)
    if (node instanceof T.SkinnedMesh) meshes.push(node)
  })
  const bone = matches[0]
  if (!bone) return
  const slots = meshes.flatMap((mesh) => {
    const found = skinSlot(mesh, bone)
    return found ? [found] : []
  })
  const first = slots[0]
  let rest: T.Matrix4 | undefined
  if (first) {
    const s = first.mesh.skeleton
    rest = s.boneInverses[first.index]?.clone().invert()
    const parent = bone.parent instanceof T.Bone ? s.bones.indexOf(bone.parent) : -1
    if (parent >= 0) rest?.premultiply(s.boneInverses[parent])
  }
  const position = vec(),
    q = new T.Quaternion(),
    scale = vec()
  rest?.decompose(position, q, scale)
  return { bone, slots, ambiguous: matches.length > 1, rest: rest ? eulerDegrees(q) : undefined }
}

export function axisFor(bone: T.Bone) {
  const scale = bone.getWorldScale(vec())
  const axes = new T.AxesHelper(113)
  for (const material of [axes.material].flat()) {
    material.depthTest = material.depthWrite = material.toneMapped = false
  }
  axes.scale.set(
    ...(scale.toArray().map((v) => 1 / Math.max(0.000001, Math.abs(v))) as [number, number, number]),
  )
  axes.renderOrder = 105
  axes.name = 'Joint axes'
  axes.userData.diagnostic = true
  axes.userData.bone = label(bone)
  bone.add(axes)
  return () => {
    axes.removeFromParent()
    axes.dispose()
  }
}

function overlay(slot: SkinSlot) {
  const { mesh, index, indices, weights } = slot
  const source = mesh.geometry
  const vertex = source.attributes.position
  const colors = new T.Float32BufferAttribute(new Float32Array(vertex.count * 3), 3)
  const color = new T.Color()
  let influenced = 0
  for (let i = 0; i < vertex.count; i++) {
    let weight = 0
    for (let k = 0; k < Math.min(4, indices.itemSize); k++)
      if (indices.getComponent(i, k) === index) weight += weights.getComponent(i, k)
    if (weight > 0) influenced++
    color.setHSL(0.65 * (1 - weight), 0.91, 0.24 + 0.31 * weight)
    colors.setXYZ(i, color.r, color.g, color.b)
  }
  if (!influenced) return
  // Isolated attributes avoid mutating shared material or geometry state.
  // Morph weights and the live skeleton stay attached to their owner.
  const g = new T.BufferGeometry()
  if (source.index) g.setIndex(source.index.clone())
  for (const name of ['position', 'skinIndex', 'skinWeight'])
    g.setAttribute(name, source.attributes[name].clone())
  g.setAttribute('color', colors)
  if (source.morphAttributes.position?.length)
    g.morphAttributes.position = source.morphAttributes.position.map((v) => v.clone())
  g.morphTargetsRelative = source.morphTargetsRelative
  const material = new T.MeshBasicMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  })
  const heat = new T.SkinnedMesh(g, material)
  heat.bindMode = mesh.bindMode
  heat.bind(mesh.skeleton, mesh.bindMatrix)
  heat.morphTargetInfluences = mesh.morphTargetInfluences
  heat.morphTargetDictionary = mesh.morphTargetDictionary
  heat.frustumCulled = false
  heat.renderOrder = 80
  heat.name = 'Joint weight overlay'
  heat.userData.diagnostic = true
  heat.raycast = () => {}
  mesh.add(heat)
  return {
    influenced,
    dispose: () => {
      heat.removeFromParent()
      g.dispose()
      material.dispose()
    },
  }
}

export function heatmap(slots: SkinSlot[]) {
  const overlays = slots.flatMap((slot) => {
    const result = overlay(slot)
    return result ? [result] : []
  })
  return {
    count: overlays.reduce((n, g) => n + g.influenced, 0),
    dispose: () => overlays.forEach((g) => g.dispose()),
  }
}

export function canTrace(selected: string) {
  return Object.hasOwn(hierarchy, selected) || /^(Left|Right)(Grip|Sole)$/.test(selected)
}
export function trajectory(
  root: T.Group,
  p: Person,
  selected: string,
  start: number,
  end: number,
  link?: MechanismLink,
) {
  if (!canTrace(selected)) throw Error('Choose a body joint or contact marker.')
  const count = Math.max(2, Math.min(120, Math.ceil((end - start) * 30)))
  const points: T.Vector3[] = []
  for (let i = 0; i <= count; i++) {
    const pose = evaluate(p, start + ((end - start) * i) / count, link)
    const value = pose.frames[selected]
    if (value) points.push(value.point)
    else {
      const joint = selected.replace('Grip', 'Hand').replace('Sole', 'Foot')
      points.push(vec(...pose.contacts.find((c) => c.joint === joint)!.achieved))
    }
  }
  const g = new T.BufferGeometry().setFromPoints(points)
  const shader = new T.LineBasicMaterial({
    color: '#ffca58',
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  })
  const line = new T.Line(g, shader)
  line.renderOrder = 100
  line.name = 'Joint trajectory'
  line.userData.diagnostic = true
  line.raycast = () => {}
  root.add(line)
  return () => {
    line.removeFromParent()
    g.dispose()
    shader.dispose()
  }
}
