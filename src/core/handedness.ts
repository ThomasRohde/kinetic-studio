import { invalid } from './errors'
import { motionSchema, type Axis, type Motion, type Occurrence, type Vec3 } from './schema'

export const axes = ['x', 'y', 'z'] as const
function sign(flip: Axis | undefined, axis: Axis, axial = false) {
  return !flip ? 1 : (flip === axis) !== axial ? -1 : 1
}
export function reflect(v: Vec3, flip?: Axis, axial = false): Vec3 {
  return flip ? (v.map((x, i) => (x === 0 ? 0 : x * sign(flip, axes[i], axial))) as Vec3) : v
}
export function solidMirror(existing?: Axis, flip?: Axis) {
  if (existing && flip) {
    if (existing !== flip)
      invalid(
        'A nested solid already reflects another axis. Use the same axis twice to cancel it, or bake the inner reflection in the source.',
      )
    return undefined
  }
  return flip ?? existing
}

/** Positions are polar vectors, XYZ rotations are axial components. A local
 * mirror conjugates every rest and sampled transform by the same reflection.
 * External driver angles stay in their external coordinate system. */
export function instanceMotion(
  m: Motion,
  o: Occurrence,
  id: string,
  resolve: (id: string) => string,
): Motion {
  const flip = o.mirror
  const next = { ...m, id, targetId: resolve(m.targetId) }
  const delta = o.phase ?? 0
  if (next.kind === 'keys') {
    const axial = next.property === 'rotation'
    const axis = next.axis
    if (flip && next.property !== 'scale')
      next.keys = next.keys.map((k) => ({
        ...k,
        value: Array.isArray(k.value)
          ? reflect(k.value, flip, axial)
          : k.value * sign(flip, axis!, axial) || 0,
      }))
  } else if (next.kind === 'explode') next.offset = reflect(next.offset, flip)
  else if (next.kind === 'spin' || next.kind === 'orbit') {
    if (next.kind === 'orbit') next.pivot = reflect(next.pivot, flip)
    const s = sign(flip, next.axis, true)
    next.speed *= s
    next.phase = (next.phase + delta) * s
  } else if (next.kind === 'oscillate') {
    next.amplitude *= sign(flip, next.axis, next.property === 'rotation')
    next.phase += delta
  } else {
    const source = Object.hasOwn(o.drivers ?? {}, m.id) ? o.drivers![m.id] : resolve(next.sourceId)
    const sourceSign =
      source === next.sourceId || source === o.drivers?.[m.id]
        ? 1
        : sign(flip, next.sourceAxis ?? next.axis, true)
    const targetSign = sign(flip, next.axis, true)
    next.sourceId = source
    if (next.kind === 'crank') {
      if (sign(flip, next.axis) < 0) next.reverse = !next.reverse
      next.phase *= sourceSign
    } else {
      next.phase *= targetSign
      if (next.kind === 'link') next.ratio *= targetSign * sourceSign
      else {
        if (next.carrierId) {
          if (targetSign !== sourceSign || (targetSign < 0 && resolve(next.carrierId) === next.carrierId))
            invalid('For a mirrored planetary set keep source, carrier and driven axes in one handed frame.')
          next.carrierId = resolve(next.carrierId)
        }
        if (targetSign !== sourceSign) next.internal = !next.internal
      }
    }
  }
  for (const key of ['speed', 'phase', 'ratio', 'amplitude'])
    if (Object.is(Reflect.get(next, key), -0)) Reflect.set(next, key, 0)
  return motionSchema.parse(next)
}
