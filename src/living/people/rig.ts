import * as T from 'three'
import { hierarchy, restPose, type Poses } from './hierarchy'
import {
  anchor,
  child,
  directions,
  frame,
  rot,
  sideName,
  tween,
  vec,
  type Frame,
  type Measures,
} from './math'
import type { Evaluation } from './pose'
import type { Person } from './schema'
import type { Surface } from './surface'

const fieldNames: Record<string, string> = {
  Hips: 'pelvis',
  Spine: 'spine_01',
  Back: 'spine_02',
  Chest: 'spine_03',
  Neck: 'neck_01',
  Head: 'head',
  Shoulder: 'clavicle',
  UpperArm: 'upperarm',
  LowerArm: 'forearm',
  UpperLeg: 'thigh',
  LowerLeg: 'calf',
  Toe: 'ball',
  ArmRoll: 'upperarm_twist',
  WristRoll: 'forearm_twist',
}

function nameFor(id: string, field: boolean) {
  if (!field) return id
  const side = id.startsWith('Left') ? 'l' : id.startsWith('Right') ? 'r' : ''
  const part = id.replace(/^(Left|Right)/, '')
  return (fieldNames[part] ?? part.toLowerCase()) + (side ? '_' + side : '')
}

function basisFor(id: string, field: boolean) {
  if (!field || /Grip|Sole/.test(id)) return rot()
  // The field rig uses local Y along the bone, with the opposite
  // transverse roll on the two arms. The rest matrix encodes that basis.
  const roll = id.startsWith('Left') ? -24 : id.startsWith('Right') ? 24 : 0
  if (/UpperArm|LowerArm|Hand|UpperLeg|LowerLeg|Roll/.test(id)) return rot(-90, roll)
  return rot(90)
}

export type ExtraJoint = { name: string; parent: string; rest: Frame }

function complete(pose: Poses, m: Measures, field: boolean) {
  if (field) pose.Back = tween(pose.Spine, pose.Chest, 0.53)
  for (const s of directions) {
    const n = sideName(s)
    pose[n + 'Grip'] = child(pose[n + 'Hand'], anchor(m, s))
    pose[n + 'Sole'] = child(pose[n + 'Foot'], vec(0, 0, -m.ankle))
    if (field) {
      pose[n + 'ArmRoll'] = tween(pose[n + 'UpperArm'], pose[n + 'LowerArm'], 0.5)
      pose[n + 'ArmRoll'].turn = pose[n + 'UpperArm'].turn.clone()
      pose[n + 'WristRoll'] = tween(pose[n + 'LowerArm'], pose[n + 'Hand'], 0.66)
      pose[n + 'WristRoll'].turn.slerp(pose[n + 'LowerArm'].turn, 0.55)
    }
  }
  return pose
}

/** One conservative local box per participating joint. A convex blend
 * stays inside the union's bounding box. Include independent morph extrema
 * and keep these bounds current even when the actor was culled last frame. */
function bounds(mesh: T.SkinnedMesh) {
  const regions = new Map<number, T.Box3>()
  const { position, skinWeight, skinIndex } = mesh.geometry.attributes
  const morphs = mesh.geometry.morphAttributes.position ?? []
  const lo = vec(),
    hi = vec(),
    offset = vec(),
    zero = vec()
  for (let i = 0; i < position.count; i++) {
    lo.fromBufferAttribute(position, i)
    hi.copy(lo)
    for (const delta of morphs) {
      lo.add(offset.fromBufferAttribute(delta, i).min(zero))
      hi.add(offset.fromBufferAttribute(delta, i).max(zero))
    }
    for (let k = 0; k < 4; k++) {
      if (skinWeight.getComponent(i, k) === 0) continue
      const index = skinIndex.getComponent(i, k)
      const box = regions.get(index) ?? new T.Box3()
      box.expandByPoint(lo)
      box.expandByPoint(hi)
      regions.set(index, box)
    }
  }
  const b = (mesh.boundingBox = new T.Box3()),
    s = (mesh.boundingSphere = new T.Sphere())
  const scratch = new T.Box3()
  return (deltas: T.Matrix4[]) => {
    b.makeEmpty()
    for (const [bone, box] of regions) b.union(scratch.copy(box).applyMatrix4(deltas[bone]))
    b.getBoundingSphere(s)
  }
}

export function buildRig(p: Person, m: Measures, extra: ExtraJoint[] = []) {
  const field = p.rig === 'field'
  const rest = complete(restPose(m), m, field)
  const root = new T.Group()
  root.name = field ? 'Field • Y-axis armature' : 'Service • Z-axis armature'
  const index = new Map<string, number>()
  const bones: T.Bone[] = [],
    ids: string[] = [],
    basis: T.Quaternion[] = [],
    parents: number[] = []
  const register = (id: string, parent?: string) => {
    const bone = new T.Bone()
    bone.name = nameFor(id, field)
    bone.userData.semantic = id
    if (/Grip|Sole/.test(id)) bone.userData.socket = id
    const parentIndex = parent === undefined ? -1 : index.get(parent)
    if (parentIndex === undefined) throw new Error('Undefined parent of ' + id)
    const offset = basisFor(id, field)
    ;(parentIndex < 0 ? root : bones[parentIndex]).add(bone)
    index.set(id, bones.length)
    parents.push(parentIndex)
    ids.push(id)
    bones.push(bone)
    basis.push(offset)
  }
  for (const [id, parent] of Object.entries(hierarchy)) {
    if (field && id === 'Chest') register('Back', 'Spine')
    const fieldParent =
      id === 'Chest'
        ? 'Back'
        : id.endsWith('LowerArm')
          ? parent?.replace('UpperArm', 'ArmRoll')
          : id.endsWith('Hand')
            ? parent?.replace('LowerArm', 'WristRoll')
            : parent
    register(id, field ? fieldParent : parent)
    if (field && id.endsWith('UpperArm')) register(id.replace('UpperArm', 'ArmRoll'), id)
    if (field && id.endsWith('LowerArm')) register(id.replace('LowerArm', 'WristRoll'), id)
  }
  for (const s of directions) {
    const n = sideName(s)
    register(n + 'Grip', n + 'Hand')
    register(n + 'Sole', n + 'Foot')
  }
  for (const joint of extra) {
    rest[joint.name] = joint.rest
    register(joint.name, joint.parent)
  }

  const rotations = ids.map(() => rot()),
    inverse = rot()
  function apply(frames: Poses) {
    for (let i = 0; i < ids.length; i++) {
      const bone = bones[i],
        live = frames[ids[i]],
        parent = parents[i]
      rotations[i].copy(live.turn).multiply(basis[i])
      bone.position.copy(live.point)
      bone.quaternion.copy(rotations[i])
      if (parent < 0) continue
      inverse.copy(rotations[parent]).invert()
      bone.position.sub(frames[ids[parent]].point).applyQuaternion(inverse)
      bone.quaternion.premultiply(inverse)
    }
  }
  apply(rest)
  root.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(bones)
  const deltas = ids.map(() => new T.Matrix4())
  const scale = vec(1, 1, 1)
  const updateBounds: ReturnType<typeof bounds>[] = []
  const expressions: T.SkinnedMesh[] = []
  function dress(name: string, surface: Surface, material: T.MeshStandardMaterialParameters) {
    if (!surface.count) return
    const g = surface.geometry()
    const shader = new T.MeshStandardMaterial({ vertexColors: true, ...material })
    shader.name = name
    const mesh = new T.SkinnedMesh(g, shader)
    mesh.bind(skeleton, new T.Matrix4())
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    mesh.userData.wardrobe = name
    if (g.userData.maskedTriangles) mesh.userData.maskedTriangles = g.userData.maskedTriangles
    if (mesh.morphTargetInfluences?.length) expressions.push(mesh)
    updateBounds.push(bounds(mesh))
    root.add(mesh)
    return mesh
  }
  const show = p.showRig ? rigView(root) : undefined
  function pose(state: Evaluation) {
    const values = complete(state.frames, m, field)
    apply(values)
    for (const mesh of expressions) {
      const ids = mesh.morphTargetDictionary!,
        values = mesh.morphTargetInfluences!
      if (ids.blink !== undefined) values[ids.blink] = state.blink
      if (ids.smile !== undefined) values[ids.smile] = state.smile
      if (ids.speech !== undefined) values[ids.speech] = state.mouth
    }
    for (let i = 0; i < ids.length; i++)
      deltas[i].compose(values[ids[i]].point, rotations[i], scale).multiply(skeleton.boneInverses[i])
    for (const calculate of updateBounds) calculate(deltas)
    show?.(state)
  }
  return { root, index, rest, skeleton, ids, dress, pose }
}
export type Rig = ReturnType<typeof buildRig>

function rigView(root: T.Group) {
  const bones = Object.entries(hierarchy).filter(
    ([id, parent]) => !!parent && !/Fold|Cuff|Index|Middle|Ring|Thumb|Little/.test(id),
  )
  const g = new T.BufferGeometry()
  const positions = new T.Float32BufferAttribute(new Float32Array((bones.length + 4) * 6), 3)
  const colors = new T.Float32BufferAttribute(new Float32Array((bones.length + 4) * 6), 3)
  g.setAttribute('position', positions)
  g.setAttribute('color', colors)
  const line = new T.LineSegments(
    g,
    new T.LineBasicMaterial({ depthTest: false, depthWrite: false, vertexColors: true }),
  )
  line.name = 'Bones and contact witnesses'
  line.renderOrder = 90
  line.frustumCulled = false
  line.userData.diagnostic = true
  root.add(line)
  const markers = bones.map(([id]) => {
    const mesh = new T.Mesh(
      new T.SphereGeometry(12, 10, 7),
      new T.MeshBasicMaterial({
        color: '#fff2a1',
        depthTest: false,
        depthWrite: false,
      }),
    )
    mesh.name = id
    mesh.userData.diagnostic = true
    mesh.userData.bone = id
    mesh.renderOrder = 91
    root.add(mesh)
    return mesh
  })
  return ({ frames, contacts }: Evaluation) => {
    let i = 0
    const add = (a: T.Vector3, b: T.Vector3, color: T.Color) => {
      for (const point of [a, b]) {
        positions.setXYZ(i, point.x, point.y, point.z)
        colors.setXYZ(i, color.r, color.g, color.b)
        i++
      }
    }
    bones.forEach(([id, parent], j) => {
      markers[j].position.copy(frames[id].point)
      add(frames[id].point, frames[parent!].point, new T.Color('#45f8ff'))
    })
    for (const contact of contacts) {
      const bad = contact.active && !!contact.remedy
      add(
        vec(...contact.achieved),
        vec(...(contact.active ? contact.requested : contact.achieved)),
        new T.Color(bad ? '#ff3e1a' : '#5cff8e'),
      )
    }
    positions.needsUpdate = colors.needsUpdate = true
  }
}
