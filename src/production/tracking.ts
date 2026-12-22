import { Matrix4, Vector3 } from 'three'
import type { Camera, CameraShot, SceneNode, SceneDocument } from '../core/schema'
import { evaluate as posture } from '../living/people/pose'
import { hoist, valve } from '../living/people/targets'
import { Route } from '../living/nature/paths'

type Follow = NonNullable<CameraShot['follow']>
/** Camera-only evaluation still needs the target, its carriers and any
 * coupled mechanism. Include them before pruning sound and export graphs. */
export function includeSubjects(
  doc: SceneDocument,
  keep: Set<string>,
  nodes: ReadonlyMap<string, SceneNode>,
) {
  for (const s of doc.shots ?? [])
    for (const id of s.follow?.ids ?? []) {
      keep.add(id)
      const a = nodes.get(id)?.living
      if (a?.kind === 'person' && a.mechanismId) keep.add(a.mechanismId)
    }
}
const routes = new WeakMap<object, Route>()

/** Follow world-space subjects without retaining an editor, renderer, or a
 * prior pose. The path table depends on the immutable recipe, never time. */
export function trackSubject(
  follow: Follow,
  base: Camera,
  time: number,
  nodes: ReadonlyMap<string, SceneNode>,
  world: (id: string) => Matrix4,
): Camera {
  const { anchor = 'body', mode } = follow
  const subjects = follow.ids.map((id) => {
    const node = nodes.get(id)!
    const r = node.living,
      m = world(id)
    let p = new Vector3(...node.pivot)
    let radius = 300
    if (anchor === 'origin') p.set(0, 0, 0)
    else if (r?.kind === 'person') {
      const linked = r.mechanismId ? nodes.get(r.mechanismId)?.living : undefined
      const link =
        r.mechanismId && linked?.kind === 'mechanism'
          ? { mechanism: linked.options, matrix: m.clone().invert().multiply(world(r.mechanismId)) }
          : undefined
      const part = anchor === 'body' || anchor === 'load' ? (mode === 'group' ? 'Hips' : 'Chest') : anchor
      p = posture(r.options, time, link).frames[part].point.clone()
      radius = anchor === 'body' ? r.options.height * 0.635 : 200
    } else if (r?.kind === 'mechanism') {
      p = (
        r.options.kind === 'valve' ? valve(time, r.options).wheel : hoist(time, r.options).load
      ).point.clone()
      radius = 475
    } else if (r?.kind === 'animal' || r?.kind === 'herd') {
      let route = routes.get(r.options)
      if (!route) {
        route = new Route(r.options, r.kind === 'herd' ? r.options.hero : 0)
        routes.set(r.options, route)
      }
      p.fromArray(route.pose(time).position)
      const flying = r.options.species === 'raven'
      p.z += (flying ? 210 : 940) * route.actor.scale
      radius = (flying ? 800 : 1600) * route.actor.scale
    }
    return { p: p.applyMatrix4(m), r: follow.radius ?? radius * m.getMaxScaleOnAxis() }
  })
  const focus = subjects.reduce((sum, o) => sum.add(o.p), new Vector3()).divideScalar(subjects.length)
  if (follow.offset) focus.add(new Vector3(...follow.offset))
  const eye = new Vector3(...base.position)
  const arm = eye.clone().sub(new Vector3(...base.target))
  if (mode === 'group') {
    // writeLens holds FOV on the shorter axis. A sphere around the group's
    // furthest subject remains inside portrait and landscape gates alike.
    const reach = Math.max(...subjects.map((s) => s.p.distanceTo(focus) + s.r))
    const half = (base.fov * Math.PI) / 360
    const lens = base.projection === 'perspective' ? Math.sin(half) : Math.tan(half)
    arm.setLength(Math.max(arm.length(), (1.08 * reach) / lens))
  }
  if (mode !== 'aim' || eye.distanceToSquared(focus) < 1e-8) eye.copy(focus).add(arm)
  return { ...base, position: eye.toArray(), target: focus.toArray() }
}
