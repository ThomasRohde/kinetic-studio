import * as T from 'three'
import { deg, directions, down, frame, measure, rot, sideName, twoBones, vec, zrot } from './math'
import { evaluate } from './pose'
import { jointNames, personSchema, retargetSchema, type JointName, type Retarget } from './schema'

export type ForeignJoint = { name: string; node: number; parent?: number }
type Assignment = { semantic: JointName; node: number; name: string; confidence: number }
const central: Record<string, string> = {
  pelvis: 'Hips',
  hips: 'Hips',
  hip: 'Hips',
  torso1: 'Hips',
  root: 'Hips',
  body: 'Hips',
  abdomen: 'Spine',
  spine: 'Spine',
  spine01: 'Spine',
  torso2: 'Spine',
  spine1: 'Spine',
  torso: 'Chest',
  chest: 'Chest',
  torso3: 'Chest',
  spine2: 'Chest',
  spine02: 'Chest',
  upperchest: 'Chest',
  spine3: 'Chest',
  spine03: 'Chest',
  neck: 'Neck',
  neck1: 'Neck',
  neck01: 'Neck',
  neck2: 'Head',
  head: 'Head',
  head1: 'Head',
}
const limbs: Record<string, string> = {
  shoulder: 'Shoulder',
  clavicle: 'Shoulder',
  collar: 'Shoulder',
  arm: 'UpperArm',
  uparm: 'UpperArm',
  upperarm: 'UpperArm',
  humerus: 'UpperArm',
  forearm: 'LowerArm',
  lowerarm: 'LowerArm',
  elbow: 'LowerArm',
  hand: 'Hand',
  wrist: 'Hand',
  palm: 'Hand',
  palm2: 'Hand',
  thigh: 'UpperLeg',
  upleg: 'UpperLeg',
  upperleg: 'UpperLeg',
  femur: 'UpperLeg',
  knee: 'LowerLeg',
  lowerleg: 'LowerLeg',
  calf: 'LowerLeg',
  shin: 'LowerLeg',
  leg: 'LowerLeg',
  foot: 'Foot',
  ankle: 'Foot',
  toe: 'Toe',
  toebase: 'Toe',
  ball: 'Toe',
}

function split(name: string) {
  const n = name
    .toLowerCase()
    .replace(/^.*:/, '')
    .replace(/^(mixamorig|skeleton|armature|bip\d*|def)[_.-]*/, '')
  const compact = n.replace(/[^a-z0-9]/g, '').replace('joint', '')
  const limb = n.match(/^(arm|leg)_joint_([lr])(_+\d+_*)?$/)
  if (limb) return { side: limb[2] === 'l' ? 'Left' : 'Right', key: limb[1], chain: true }
  const prefix = compact.match(/^(left|right)(.+)$/)
  const suffix = compact.match(/^(.+?)(left|right|l|r)$/)
  const short = compact.match(/^([lr])(.+)$/)
  if (prefix) return { side: prefix[1] === 'left' ? 'Left' : 'Right', key: prefix[2] }
  if (central[compact]) return { side: '', key: compact }
  if (suffix && limbs[suffix[1]]) return { side: suffix[2][0] === 'l' ? 'Left' : 'Right', key: suffix[1] }
  if (short && limbs[short[2]]) return { side: short[1] === 'l' ? 'Left' : 'Right', key: short[2] }
  return { side: '', key: compact }
}

/** Source names are never identifiers. In particular, Cesium's left arm
 * suffixes count backwards. Match numbered chains by ancestry instead. */
export function suggestMapping(joints: ForeignJoint[], manual: Retarget['map'] = []): Assignment[] {
  const byIndex = new Map(joints.map((j) => [j.node, j]))
  const chosen = new Map<JointName, Assignment>()
  const used = new Set(manual.map((m) => m.node))
  const locked = new Set(manual.map((m) => m.semantic))
  for (const entry of manual) {
    const j = byIndex.get(entry.node)
    if (j) chosen.set(entry.semantic, { ...entry, name: j.name, confidence: 1 })
  }
  for (const j of joints) {
    if (used.has(j.node)) continue
    const { side, key, chain } = split(j.name)
    let match: string | undefined
    let confidence = 0.92
    if (chain) {
      let depth = 0,
        par = j.parent
      while (par !== undefined && depth < 5) {
        const next = byIndex.get(par)
        if (!next) break
        const part = split(next.name)
        if (!part.chain || part.side !== side || part.key !== key) break
        depth++
        par = next.parent
      }
      const parts = key === 'arm' ? ['UpperArm', 'LowerArm', 'Hand'] : ['UpperLeg', 'LowerLeg', 'Foot', 'Toe']
      if (parts[depth]) match = side + parts[depth]
      confidence = 0.86
    } else if (!side) {
      match = central[key]
      if (key === 'body' || key === 'root') confidence = 0.42
      if (key === 'spine02' || key === 'spine2' || key === 'upperchest') confidence = 0.74
    } else if (limbs[key]) {
      match = side + limbs[key]
      if (key === 'palm2') confidence = 0.71
    }
    const semantic = jointNames.find((id) => id === match)
    if (!semantic || locked.has(semantic)) continue
    if (j.name === semantic) confidence = 0.99
    const prev = chosen.get(semantic)
    if (prev && prev.confidence >= confidence) {
      if (prev.confidence === confidence) prev.confidence *= 0.75
      continue
    }
    chosen.set(semantic, { semantic, node: j.node, name: j.name, confidence })
  }
  return jointNames.flatMap((id) => (chosen.has(id) ? [chosen.get(id)!] : []))
}

function capture(root: T.Group) {
  const local = new Map<T.Object3D, T.Matrix4>()
  const joints: ForeignJoint[] = []
  const nodes = new Map<number, T.Object3D>()
  root.traverse((o) => {
    if (o.matrixAutoUpdate) o.updateMatrix()
    local.set(o, o.matrix.clone())
    if (!(o instanceof T.Bone) || !Number.isInteger(o.userData.sourceIndex)) return
    const node = o.userData.sourceIndex as number
    if (nodes.has(node)) throw Error('Ambiguous joint index ' + node + '. Choose a single skeleton.')
    let ancestor = o.parent
    while (ancestor && !(ancestor instanceof T.Bone)) ancestor = ancestor.parent
    joints.push({ node, name: o.userData.sourceName ?? o.name, parent: ancestor?.userData.sourceIndex })
    nodes.set(node, o)
  })
  return { local, nodes, joints }
}

function parts(matrix: T.Matrix4) {
  const scale = vec(),
    p = vec(),
    q = rot()
  matrix.decompose(p, q, scale)
  return { point: p, turn: q.normalize(), scale }
}

type Segment = {
  name: string
  root: T.Object3D
  middle: T.Object3D
  end: T.Object3D
  upper: number
  lower: number
  first: T.Quaternion
  second: T.Quaternion
  detached: boolean
}

function ancestor(node: T.Object3D, parent: T.Object3D) {
  for (let n = node.parent; n; n = n.parent) if (n === parent) return true
  return false
}

/** Solve against measured source pivots in Studio's local Z-up frame.
 * The travel scale comes from the thighs and shins. Local rest rolls and
 * intermediary twist bones survive because the required world swing is
 * converted through each actual parent. A detached foot control receives
 * the solved ankle's translation. No imported bone is stretched. */
export function makeImportedRig(root: T.Group, input: Retarget) {
  const options = retargetSchema.parse(input)
  const { local, nodes, joints } = capture(root)
  const mapped = suggestMapping(joints, options.map)
  const bindings = new Map<string, T.Object3D>()
  for (const { semantic, node } of mapped) {
    const bone = nodes.get(node)!
    bindings.set(semantic, bone)
    bone.userData.semantic = semantic
  }
  for (const item of options.map ?? [])
    if (item.node >= 0 && !nodes.has(item.node))
      throw Error('Missing retarget node ' + item.node + '. Check the source scene.')
  const missing = jointNames.filter((id) => !bindings.has(id))
  const basis = root.children[0]
  if (!basis || !bindings.has('Hips') || !bindings.has('LeftUpperLeg') || !bindings.has('RightUpperLeg'))
    throw Error('Map Hips, LeftUpperLeg and RightUpperLeg before retargeting this model.')
  const changes = new Map<T.Object3D, T.Matrix4>()
  function transform(n: T.Object3D | null): T.Matrix4 {
    if (!n || n === root) return new T.Matrix4()
    return transform(n.parent).multiply(changes.get(n) ?? local.get(n)!)
  }
  const posed = (node: T.Object3D) => parts(transform(node))
  const bind = new Map(mapped.map(({ semantic, node }) => [semantic, posed(nodes.get(node)!)]))
  const before = (id: string) => bind.get(id as JointName)!
  const right = before('RightUpperLeg').point.clone().sub(before('LeftUpperLeg').point)
  if (Math.hypot(right.x, right.y) < 0.01) throw Error('Map two separate hip pivots in a standing rest pose.')
  const hips = before('RightUpperLeg').point.clone().lerp(before('LeftUpperLeg').point, 0.5)
  const reset = zrot(-Math.atan2(right.y, right.x) / deg)
  const heading = zrot(options.heading)
  const source = personSchema.parse({
    action: options.action,
    height: options.height,
    speed: options.speed,
    offset: options.offset,
    inPlace: options.inPlace,
    cloth: 'off',
  })
  const dimensions = measure(source)
  const segments: Segment[] = []
  const skipped: string[] = []
  for (const s of directions)
    for (const kind of ['Leg', 'Arm'] as const) {
      const n = sideName(s)
      const a = bindings.get(n + 'Upper' + kind),
        b = bindings.get(n + 'Lower' + kind)
      const end = bindings.get(n + (kind === 'Leg' ? 'Foot' : 'Hand'))
      if (!a || !b || !end || !ancestor(b, a)) {
        skipped.push(n + kind)
        continue
      }
      const v1 = posed(b).point.sub(posed(a).point).applyQuaternion(reset)
      const v2 = posed(end).point.sub(posed(b).point).applyQuaternion(reset)
      const upper = v1.length(),
        lower = v2.length()
      if (Math.min(upper, lower) < 0.01) {
        skipped.push(n + kind)
        continue
      }
      const first = rot().setFromUnitVectors(v1.normalize(), down)
      const second = rot().setFromUnitVectors(v2.normalize(), down)
      segments.push({
        name: n + kind,
        root: a,
        middle: b,
        end,
        upper,
        lower,
        first,
        second,
        detached: !ancestor(end, b),
      })
    }
  const legs = segments.filter((s) => s.name.endsWith('Leg'))
  if (!legs.length)
    throw Error('Map at least one complete thigh, shin and ankle chain before playing a motion.')
  const length = legs.reduce((s, l) => s + l.upper + l.lower, 0) / legs.length
  const ratio = length / (dimensions.thigh + dimensions.shin)
  const rise = legs.reduce((s, l) => s + posed(l.end).point.z, 0) / legs.length + length
  const saved = parts(local.get(basis)!)
  const set = (node: T.Object3D, desired: T.Quaternion, point?: T.Vector3) => {
    const parent = transform(node.parent)
    const now = parts(local.get(node)!)
    if (point) now.point.copy(point).applyMatrix4(parent.clone().invert())
    const q = parts(parent).turn.invert().multiply(desired).normalize()
    changes.set(node, new T.Matrix4().compose(now.point, q, now.scale))
  }
  const correction = (id: string, q: T.Quaternion, straight = rot()) =>
    heading.clone().multiply(q).multiply(straight).multiply(reset).multiply(before(id).turn)
  function sample(t: number, apply: boolean) {
    changes.clear()
    const { frames, contacts } = evaluate(source, t)
    const mount = heading.clone().multiply(frames.Hips.turn).multiply(reset)
    const origin = frames.Hips.point
      .clone()
      .sub(vec(0, 0, dimensions.hip))
      .multiplyScalar(ratio)
      .applyQuaternion(heading)
      .add(vec(0, 0, rise))
    const offset = saved.point.clone().sub(hips).applyQuaternion(mount).add(origin)
    set(basis, mount.clone().multiply(saved.turn), offset)
    for (const id of ['Spine', 'Chest', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder']) {
      const bone = bindings.get(id)
      if (bone) set(bone, correction(id, frames[id].turn))
    }
    const targets: { joint: string; node: T.Object3D; target: T.Vector3; active: boolean }[] = []
    for (const segment of segments) {
      const { name, root: a, middle: b, end, upper, lower, first, second, detached } = segment
      const leg = name.endsWith('Leg'),
        n = name.replace(/Leg|Arm/, '')
      const head = n + (leg ? 'UpperLeg' : 'UpperArm')
      const mid = n + (leg ? 'LowerLeg' : 'LowerArm')
      const tail = n + (leg ? 'Foot' : 'Hand')
      const pivot = posed(a).point
      const target = frames[tail].point
        .clone()
        .sub(frames[head].point)
        .multiplyScalar(
          (upper + lower) / (leg ? dimensions.thigh + dimensions.shin : dimensions.upper + dimensions.lower),
        )
        .applyQuaternion(heading)
        .add(pivot)
      const pole = frames[mid].point.clone().sub(frames[head].point).applyQuaternion(heading)
      const solve = twoBones(
        pivot,
        frame(target),
        pole,
        upper,
        lower,
        leg ? 145 : 148,
        heading.clone().multiply(frames.Hips.turn),
      )
      set(a, solve.first.turn.clone().multiply(first).multiply(reset).multiply(before(head).turn))
      set(b, solve.second.turn.clone().multiply(second).multiply(reset).multiply(before(mid).turn))
      set(
        end,
        correction(tail, frames[tail].turn, leg ? rot() : second),
        detached ? solve.end.point : undefined,
      )
      targets.push({
        joint: tail,
        node: end,
        target,
        active: contacts.some((c) => c.joint === tail && c.active),
      })
    }
    for (const [node, matrix] of changes) {
      const pose = parts(matrix)
      if (options.weight < 1) {
        const bind = parts(local.get(node)!)
        pose.point.lerp(bind.point, 1 - options.weight)
        pose.turn.slerp(bind.turn, 1 - options.weight)
        matrix.compose(pose.point, pose.turn, pose.scale)
      }
      if (apply) {
        node.position.copy(pose.point)
        node.quaternion.copy(pose.turn)
        node.updateMatrix()
      }
    }
    if (!apply)
      return targets.map(({ joint, node, target, active }) => {
        const actual = posed(node).point
        return {
          joint,
          active,
          gap: target.distanceTo(actual),
          requested: target.toArray(),
          achieved: actual.toArray(),
        }
      })
  }
  function inspect(t: number) {
    return {
      action: options.action,
      mapped,
      missing,
      skipped,
      scale: ratio,
      detached: segments.filter((s) => s.detached).map((s) => s.name),
      measurements: sample(t, false),
      method:
        'Rest-axis conversion and two-link solve. Gaps are measured at normalized wrist and ankle targets in mm. Grip offsets, digits and facial channels require separate rig preparation.',
    }
  }
  return {
    seek: (time: number) => {
      sample(time, true)
    },
    inspect,
  }
}
