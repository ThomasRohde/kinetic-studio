import * as T from 'three'
import { deg, directions, down, frame, measure, rot, sideName, twoBones, vec, zrot } from './math'
import { evaluate } from './pose'
import type { MechanismLink } from './targets'
import { jointNames, motionSource, retargetSchema, type JointName, type Retarget } from './schema'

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
  const source = motionSource(options)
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
  const sockets = options.sockets
  const restHeight = rise - length
  const ankle = sockets?.ankle ?? Math.max(0, restHeight)
  const unheading = new T.Matrix4().makeRotationZ(-options.heading * deg)
  const convert = (joint: string, straight: T.Quaternion) =>
    straight.clone().multiply(reset).multiply(before(joint).turn)
  const unmap = (joint: string, straight: T.Quaternion) => convert(joint, straight).invert()
  const turnFor = (joint: string, q: T.Quaternion, straight = rot()) =>
    heading.clone().multiply(q).multiply(convert(joint, straight))

  function sample(t: number, apply: boolean, link?: MechanismLink) {
    changes.clear()
    // The source action operates in its own heading. Convert a moving socket
    // into that basis, then back to the occurrence frame exactly once.
    const context =
      link && sockets
        ? { mechanism: link.mechanism, matrix: unheading.clone().multiply(link.matrix) }
        : undefined
    const { frames, goals } = evaluate(source, t, context)
    const mount = heading.clone().multiply(frames.Hips.turn).multiply(reset)
    const origin = frames.Hips.point.clone().sub(vec(0, 0, dimensions.hip))
    if (sockets) {
      // Preserve step locations and elevations. Do not scale the deck or
      // the distance between the rungs with the actor's leg length.
      origin.z += ankle + length
    } else origin.multiplyScalar(ratio).add(vec(0, 0, rise))
    origin.applyQuaternion(heading)
    const offset = saved.point.clone().sub(hips).applyQuaternion(mount).add(origin)
    const positionBasis = () => set(basis, mount.clone().multiply(saved.turn), offset)
    positionBasis()
    if (sockets) {
      // Translate the pelvis down just far enough for both fixed-length
      // chains. Cap compensation and expose the residual on unreachable steps.
      let drop = 0
      for (const leg of legs) {
        const { target } = goals.find((g) => g.joint === leg.name.replace('Leg', 'Foot'))!
        const desired = vec(0, 0, ankle)
          .applyQuaternion(target.turn)
          .add(target.point)
          .applyQuaternion(heading)
        const delta = posed(leg.root).point.sub(desired)
        const reach = leg.upper + leg.lower
        const riseLimit = Math.sqrt(Math.max(0, reach ** 2 - delta.x ** 2 - delta.y ** 2))
        drop = Math.max(drop, delta.z - riseLimit)
      }
      if (drop > 0) {
        offset.z -= Math.min(drop, length * 0.12)
        positionBasis()
      }
    }
    for (const id of ['Spine', 'Chest', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder']) {
      const bone = bindings.get(id)
      if (bone) set(bone, turnFor(id, frames[id].turn))
    }
    const targets: {
      joint: string
      node: T.Object3D
      target: T.Vector3
      orientation: T.Quaternion
      name: string
      weight: number
      flexion: number
      local: T.Vector3
      inverse: T.Quaternion
    }[] = []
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
      const goal = goals.find((g) => g.joint === tail)!
      const local = vec()
      const poseTurn = frames[tail].turn.clone()
      if (sockets) {
        if (leg) local.z = -ankle
        else {
          local.fromArray(sockets.palm)
          if (n === 'Left') local.x = -local.x
        }
        // Transition continuously from the source action into the actual
        // socket, including heel roll during swing. Goals are in millimetres.
        const desired = goal.target.point
          .clone()
          .sub(local.clone().applyQuaternion(goal.target.turn))
          .applyQuaternion(heading)
        const influence = leg ? 1 : goal.weight
        target.lerp(desired, influence)
        poseTurn.slerp(goal.target.turn, influence)
      }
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
      set(a, solve.first.turn.clone().multiply(convert(head, first)))
      set(b, solve.second.turn.clone().multiply(convert(mid, second)))
      const straight = leg ? rot() : second
      set(end, turnFor(tail, poseTurn, straight), detached ? solve.end.point : undefined)
      if (!apply)
        targets.push({
          joint: tail,
          node: end,
          target: sockets ? goal.target.point.clone().applyQuaternion(heading) : target,
          orientation: heading.clone().multiply(sockets ? goal.target.turn : poseTurn),
          name: sockets ? goal.name : 'Normalized ' + tail,
          weight: goal.weight,
          flexion: solve.flex,
          local,
          inverse: unmap(tail, straight),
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
      return targets.map(({ joint, node, target, orientation, name, weight, flexion, local, inverse }) => {
        // Use the final hierarchy after FK blending, not the two-link
        // endpoint. A partial blend really can lose a planted contact.
        const actual = posed(node)
        const rotation = actual.turn.multiply(inverse).normalize()
        const point = actual.point.add(local.applyQuaternion(rotation))
        const gap = target.distanceTo(point)
        const angle = rotation.angleTo(orientation) / deg
        const active = weight > 1 - 1e-8
        return {
          joint,
          target: name,
          active,
          weight,
          flexion,
          gap,
          angle,
          requested: target.toArray(),
          achieved: point.toArray(),
          ...(active && (gap > 5 || angle > 5)
            ? {
                remedy:
                  options.weight < 1
                    ? 'Restore full motion weight before checking alignment.'
                    : joint.endsWith('Hand')
                      ? 'Check wrist markers, stance, scale and equipment position.'
                      : 'Check sole height, hip spacing, stride and model scale.',
              }
            : {}),
        }
      })
  }
  function inspect(t: number, link?: MechanismLink) {
    return {
      action: options.action,
      mapped,
      missing,
      skipped,
      scale: ratio,
      detached: segments.filter((s) => s.detached).map((s) => s.name),
      measurements: sample(t, false, link),
      ...(sockets ? { sockets: { ...sockets, ankle }, equipment: link?.mechanism.kind ?? 'local' } : {}),
      method: sockets
        ? 'Calibrated palm and sole markers in the actor frame. Millimetres and degrees. Check the visible surface separately. Fingers and facial animation remain unmapped.'
        : 'Rest-axis conversion and two-link solve. Gaps are measured at normalized wrist and ankle targets in mm. Grip offsets, digits and facial channels require separate rig preparation.',
    }
  }
  return {
    seek: (time: number, link?: MechanismLink) => {
      sample(time, true, link)
    },
    inspect,
  }
}
