import * as T from 'three'
import { invalid } from '../../core/errors'
import { GroundField } from '../nature/ground'
import type { ModelOptions } from './schema'

type Pad = { mesh: T.SkinnedMesh; indices: number[] }
type Traverse = NonNullable<ModelOptions['traverse']>
const steps = 72
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const point = new T.Vector3(),
  normal = new T.Vector3(),
  local = new T.Matrix4()

// Use the deformed sole itself, including blended skin weights. The centre
// provides a stable fore/aft witness even when stance rolls over the toe.
function witness(pads: Pad[], inverse: T.Matrix4, field?: GroundField) {
  let count = 0,
    gap = Infinity,
    ground = 0
  const centre = new T.Vector3(),
    sole = new T.Vector3(),
    up = new T.Vector3(0, 0, 1)
  for (const { mesh, indices } of pads) {
    local.multiplyMatrices(inverse, mesh.matrixWorld)
    for (const i of indices) {
      mesh.getVertexPosition(i, point).applyMatrix4(local)
      count++
      centre.add(point)
      const z = field?.sample(point.x, point.y, normal) ?? 0
      if (point.z - z < gap) {
        gap = point.z - z
        ground = z
        sole.copy(point)
        if (field) up.copy(normal)
      }
    }
  }
  return { centre: centre.divideScalar(count), sole, ground, gap, up }
}

function supports(meshes: T.SkinnedMesh[]) {
  const feet = []
  for (const side of ['L', 'R'])
    for (const pair of ['Front', 'Back']) {
      const joint = 'IK' + pair + 'Leg.' + side,
        toe = (pair === 'Front' ? 'FF.' : 'FFB.') + side
      const pads: Pad[] = []
      let control: T.Bone | undefined, lower: T.Bone | undefined
      for (const mesh of meshes) {
        const bones = mesh.skeleton.bones
        const leg = bones.findIndex((b) => b.userData.sourceName === joint)
        const foot = bones.findIndex((b) => b.userData.sourceName === toe)
        if (leg < 0 || foot < 0) continue
        if (bones[foot].parent !== bones[leg] || (control && control !== bones[leg]))
          invalid('Ambiguous foot control on ' + joint + '.')
        control = bones[leg]
        lower = bones.find((b) => b.userData.sourceName === pair + 'LowerLeg.' + side)
        const { skinIndex: index, skinWeight: weight } = mesh.geometry.attributes
        const indices = []
        for (let i = 0; i < index.count; i++) {
          let best = 0
          for (let lane = 1; lane < 4; lane++)
            if (weight.getComponent(i, lane) > weight.getComponent(i, best)) best = lane
          const id = index.getComponent(i, best)
          if (id === leg || id === foot) indices.push(i)
        }
        if (indices.length) pads.push({ mesh, indices })
      }
      const count = pads.reduce((n, p) => n + p.indices.length, 0)
      if (!control || !pads.length || count > 2048 || !lower || !(lower.parent instanceof T.Bone))
        invalid('Terrain walk requires four compatible foot controls and sole weights. Check ' + joint + '.')
      const upper = lower.parent
      feet.push({
        pads,
        joint,
        control,
        count,
        rest: control.position.clone(),
        samples: [] as ReturnType<typeof witness>[],
        datum: 0,
        upper,
        lower,
        a: upper.quaternion.clone(),
        b: lower.quaternion.clone(),
      })
    }
  return feet
}

// Foot controls on this armature are siblings of the body. Rotating both
// leg segments to follow the ankle avoids stretching the shank through
// the sole when correcting a long stance. Preserve the authored bend pole.
function alignLeg(upper: T.Bone, lower: T.Bone, control: T.Bone, delta: T.Vector3, inverse: T.Matrix4) {
  if (delta.lengthSq() < 1e-10) return 0
  const pose = (bone: T.Object3D) => {
    const p = new T.Vector3(),
      q = new T.Quaternion()
    local.multiplyMatrices(inverse, bone.matrixWorld).decompose(p, q, new T.Vector3())
    return { p, q }
  }
  const a = pose(upper),
    b = pose(lower),
    c = pose(control),
    goal = c.p.clone().add(delta)
  const l1 = a.p.distanceTo(b.p),
    l2 = b.p.distanceTo(c.p)
  const axis = goal.clone().sub(a.p)
  const reach = axis.length(),
    distance = T.MathUtils.clamp(reach, Math.abs(l1 - l2) + 0.001, l1 + l2 - 0.001)
  axis.normalize()
  const bend = b.p.clone().sub(a.p).projectOnPlane(axis).normalize()
  const along = (l1 * l1 - l2 * l2 + distance * distance) / (2 * distance)
  const height = Math.sqrt(Math.max(0, l1 * l1 - along * along))
  const knee = a.p.clone().addScaledVector(axis, along).addScaledVector(bend, height)
  const turn = (from: T.Vector3, to: T.Vector3) =>
    new T.Quaternion().setFromUnitVectors(from.normalize(), to.normalize())
  a.q.premultiply(turn(b.p.clone().sub(a.p), knee.clone().sub(a.p)))
  b.q.premultiply(turn(c.p.clone().sub(b.p), goal.sub(knee)))
  upper.quaternion.copy(pose(upper.parent!).q.invert().multiply(a.q))
  lower.quaternion.copy(a.q.invert().multiply(b.q))
  return Math.abs(reach - distance)
}

function settle(upper: T.Bone, lower: T.Bone, control: T.Bone, delta: T.Vector3, inverse: T.Matrix4) {
  if (delta.lengthSq() < 1e-10) return 0
  const at = (bone: T.Bone) => new T.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(inverse)
  const a = at(upper),
    b = at(lower),
    c = at(control)
  const length = a.distanceTo(b) + b.distanceTo(c)
  const offset = a.sub(c.add(delta))
  const vertical = Math.sqrt(Math.max(0, length * length - offset.x * offset.x - offset.y * offset.y))
  return Math.max(0, offset.z - vertical)
}

function pathFrame(dx: number, dy: number, up: T.Vector3) {
  // These quadrupeds face source +Z, corresponding to Studio -Y.
  const y = new T.Vector3(-dx, -dy, 0).projectOnPlane(up).normalize()
  const x = y.clone().cross(up)
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, up))
}

function diagnostics(route: Traverse, root: T.Group, field: GroundField) {
  const overlays = new T.Group()
  overlays.name = 'Walk diagnostics'
  root.add(overlays)
  const markers = route.showContacts
    ? Array.from({ length: 4 }, () => {
        const marker = new T.Mesh(
          new T.SphereGeometry(28, 12, 8),
          new T.MeshBasicMaterial({ depthTest: false, transparent: true }),
        )
        marker.renderOrder = 10
        marker.userData.guide = true
        overlays.add(marker)
        return marker
      })
    : []
  if (route.showTrails) {
    const path = Array.from({ length: 81 }, (_, i) => {
      const x = T.MathUtils.lerp(route.from[0], route.to[0], i / 80),
        y = T.MathUtils.lerp(route.from[1], route.to[1], i / 80)
      return new T.Vector3(x, y, field.sample(x, y) + 8)
    })
    const line = new T.Line(
      new T.BufferGeometry().setFromPoints(path),
      new T.LineBasicMaterial({ color: 0xb7eecf }),
    )
    line.userData.guide = true
    overlays.add(line)
  }
  return {
    markers,
    dispose() {
      overlays.traverse((o) => {
        if (o instanceof T.Mesh || o instanceof T.Line) {
          o.geometry.dispose()
          o.material.dispose()
        }
      })
      overlays.removeFromParent()
    },
  }
}

// Deterministic cycle calibration. Stance depends on the authored clip
// before terrain correction. Measuring the final distance to choose active
// contacts would incorrectly hide a hovering or penetrating foot.
export function makeTraversal(
  root: T.Group,
  basis: T.Group,
  meshes: T.SkinnedMesh[],
  route: Traverse,
  span: number,
  speed: number,
  scale: number,
  pose: (fraction: number) => void,
) {
  const field = new GroundField(route.terrain)
  const [x0, y0] = route.from,
    [x1, y1] = route.to,
    dx = x1 - x0,
    dy = y1 - y0
  if (Math.hypot(dx, dy) < 1 || !field.inside(x0, y0) || !field.inside(x1, y1))
    invalid('Choose a nonempty route inside the terrain.')
  const feet = supports(meshes)
  const inverse = new T.Matrix4().copy(root.matrixWorld).invert()
  for (let i = 0; i < steps; i++) {
    pose(i / steps)
    root.updateMatrixWorld(true)
    for (const f of feet) f.samples.push(witness(f.pads, inverse))
  }
  const unit = scale / 0.35
  for (const f of feet) {
    f.datum = f.samples.map((w) => w.gap).sort((a, b) => a - b)[Math.floor(steps * 0.25)]
    if (!Number.isFinite(f.datum)) invalid('Invalid terrain walk calibration on ' + f.joint + '.')
  }
  const walker = new T.Group()
  walker.name = 'Terrain walk'
  walker.add(basis)
  root.add(walker)
  const { markers, dispose } = diagnostics(route, root, field)
  const centreNormal = new T.Vector3()
  const update = () => {
    root.updateMatrixWorld(true)
    inverse.copy(root.matrixWorld).invert()
  }
  function seek(t: number, fraction: number) {
    const progress = clamp(t / route.duration)
    const x = x0 + dx * progress,
      y = y0 + dy * progress
    walker.position.set(x, y, field.sample(x, y, centreNormal))
    walker.quaternion.copy(pathFrame(dx, dy, centreNormal))
    for (const f of feet) {
      f.control.position.copy(f.rest)
      f.upper.quaternion.copy(f.a)
      f.lower.quaternion.copy(f.b)
    }
    pose(fraction)
    for (const f of feet) {
      f.rest.copy(f.control.position)
      f.a.copy(f.upper.quaternion)
      f.b.copy(f.lower.quaternion)
    }
    update()
    const frame = fraction * steps,
      index = Math.round(frame)
    const desired = feet.map((f) => {
      const sample = (k: number) => f.samples[(k + steps * 2) % steps]
      const activeAt = (k: number) =>
        sample(k).gap - f.datum <= 9 * unit && sample(k + 2).centre.y > sample(k - 2).centre.y
      const active = activeAt(index)
      const raw = witness(f.pads, inverse, field)
      // Extend the current stance into swing and fade smoothly to the
      // unmodified source pose. Phase wraps across the clip seam.
      let nearest = index
      for (let d = 1; d <= 6 && !activeAt(nearest); d++) {
        if (activeAt(index + d)) nearest = index + d
        else if (activeAt(index - d)) nearest = index - d
      }
      const influence = activeAt(nearest)
        ? 1 - T.MathUtils.smoothstep(Math.abs(frame - nearest), 0.5, 6.5)
        : 0
      let before = nearest,
        after = nearest
      while (before > index - steps / 2 && activeAt(before - 1)) before--
      while (after < index + steps / 2 && activeAt(after + 1)) after++
      const mid = Math.round((before + after) / 2)
      const elapsed = ((mid - frame) * span) / (speed * steps)
      const p = (t + elapsed) / route.duration
      const anchor = sample(mid).centre.clone().applyQuaternion(walker.quaternion)
      anchor.x += x0 + dx * p
      anchor.y += y0 + dy * p
      const delta = anchor
        .clone()
        .sub(raw.centre)
        .setZ(0)
        .clampLength(0, 230 * unit)
      if (route.plant === false) delta.setScalar(0)
      const targetZ = field.sample(raw.sole.x + delta.x, raw.sole.y + delta.y)
      const vertical = T.MathUtils.clamp(targetZ - raw.sole.z, -60 * unit, 60 * unit)
      delta.z = route.plant === false ? 0 : vertical
      delta.multiplyScalar(influence)
      delta.z += route.hoofOffset ?? 0
      return { raw, anchor, active, delta, drop: settle(f.upper, f.lower, f.control, delta, inverse) }
    })
    // Let the shoulders yield to the furthest ankle. Raising all ankle
    // offsets by the same amount preserves both the stance and swing arcs.
    const drop = Math.min(120 * unit, Math.max(...desired.map((c) => c.drop)))
    walker.position.z -= drop
    const reaches = feet.map((f, i) => {
      const { delta } = desired[i]
      delta.z += drop
      const reachMm = alignLeg(f.upper, f.lower, f.control, delta, inverse)
      // Convert the desired displacement in the actor frame to the
      // control's parent coordinates. The armature can have a nested basis.
      local.copy(f.control.parent!.matrixWorld).invert().multiply(root.matrixWorld)
      f.control.position.add(delta.applyMatrix4(local).sub(point.setFromMatrixPosition(local)))
      return reachMm
    })
    update()
    const contacts = feet.map((f, i) => {
      const actual = witness(f.pads, inverse, field)
      const { raw, anchor, active } = desired[i],
        reachMm = reaches[i]
      const gap = Math.abs(actual.gap),
        angle = T.MathUtils.radToDeg(actual.up.angleTo(centreNormal))
      const marker = markers[i]
      if (marker) {
        marker.position.copy(actual.sole)
        marker.material.color.setHex(!active ? 0x9ca6ba : gap > 5 || angle > 5 ? 0xff634a : 0x58fed4)
        marker.material.opacity = active ? 0.95 : 0.33
      }
      return {
        joint: f.joint,
        active,
        angle,
        gap,
        signedGap: actual.gap,
        rawGap: raw.gap,
        ground: actual.ground,
        position: actual.sole.toArray(),
        inside: field.inside(actual.sole.x, actual.sole.y),
        vertices: f.count,
        reachMm,
        driftMm: active ? Math.hypot(actual.centre.x - anchor.x, actual.centre.y - anchor.y) : null,
      }
    })
    return {
      phase: fraction,
      progress,
      path: walker.position.toArray(),
      bodyDropMm: drop,
      planted: route.plant !== false,
      method:
        'Deformed sole against local terrain triangles. Angle measures body alignment to local ground. Drift measures sole centre from mid-stance.',
      contacts,
    }
  }
  return { seek, dispose }
}
