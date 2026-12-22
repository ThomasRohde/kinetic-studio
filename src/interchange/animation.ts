import * as T from 'three'
import { CAMERA_ID, type Camera, type SceneDocument, type Vec3 } from '../core/schema'
import { evaluate, type Frame } from '../core/motion'
import { plan } from '../core/graph'
import { returnTime } from '../core/keys'
import { mechanicalChannels, mechanicalTurns } from '../mechanics/graph'
import { requireMechanicalPose } from '../mechanics/solve'
import { checkSamples, sampleTimes, type MotionScope } from '../render/glbSampling'
import { defaults, type Settings } from './plan'
import { angleDelta, fit, stride, vectorDelta, type Row, type Track } from './fit'
import type { Timing } from '../../runtime/format'
import type { ExportContext } from './schema'

export type Take = {
  timing: Timing
  channels: Track[]
  samples: number
  probes: number
  near: number
  far: number
}
const radians = Math.PI / 180
function metre([x, y, z]: Vec3, target = new T.Vector3()) {
  return target.set(x, z, -y).multiplyScalar(0.001)
}

function distance(c: Camera) {
  return Math.max(0.000001, metre(c.position).distanceTo(metre(c.target)))
}

function aim(camera: T.Camera, c: Camera) {
  metre(c.position, camera.position)
  const target = metre(c.target)
  if (camera.position.x === target.x && camera.position.z === target.z)
    camera.up.set(0, 0, camera.position.y > target.y ? -1 : 1)
  else camera.up.set(0, 1, 0)
  camera.lookAt(target)
}

export function makeCamera(c: Camera, aspect: number, take?: Take) {
  const d = distance(c)
  const tangent = Math.tan(c.fov * radians * 0.5) / Math.min(aspect, 1)
  const h = d * tangent
  const near = take?.near ?? d / 5000,
    far = take?.far ?? Math.max(d * 250, 0.5)
  const camera =
    c.projection === 'perspective'
      ? new T.PerspectiveCamera((Math.atan(tangent) * 2) / radians, aspect, near, far)
      : new T.OrthographicCamera(-h * aspect, h * aspect, h, -h, near, far)
  camera.name = 'Studio camera'
  camera.userData.kineticCamera = true
  aim(camera, c)
  return camera
}

export function checkPose(frame: Frame, time: number, warnings: Set<string>) {
  requireMechanicalPose(frame, time)
  for (const info of frame.mechanics ?? [])
    if (info.status === 'warning' && warnings.size < 50)
      for (const message of info.messages) warnings.add(info.id + ' · ' + message)
}

function turningNodes(d: SceneDocument) {
  // Unlike wrapped aim and IK angles, a winch can turn by many complete
  // revolutions in one sample. Track its unwrapped driven gears as well.
  const turns = new Set(mechanicalTurns(d).map((w) => w.id))
  if (!turns.size) return []
  const { byTarget, driversFirst } = plan(d)
  for (const n of driversFirst)
    for (const m of byTarget.get(n.id) ?? [])
      if (
        m.enabled &&
        (m.kind === 'gear' || m.kind === 'link') &&
        (turns.has(m.sourceId) || (m.kind === 'gear' && m.carrierId && turns.has(m.carrierId)))
      )
        turns.add(n.id)
  return [...turns]
}

/** On a long boom even a tiny angular error can dominate a millimetre
 * position budget. Tighten local rotation and scale for pivot chains by
 * their authored lever arms. Mesh extents and motion are independently
 * checked after reload, so this estimate is not a world-space guarantee. */
function levers(doc: SceneDocument) {
  const reach = new Map<string, number>()
  const { parentsFirst, nodes } = plan(doc)
  for (let i = parentsFirst.length - 1; i >= 0; i--) {
    const n = parentsFirst[i]
    if (!n.parentId) continue
    const parent = nodes.get(n.parentId)!
    const d = Math.hypot(...n.position.map((x, j) => x + n.pivot[j] - parent.pivot[j]))
    const radius = d + Math.max(...n.scale) * (reach.get(n.id) ?? 0)
    reach.set(n.parentId, Math.max(reach.get(n.parentId) ?? 0, radius))
  }
  return reach
}

const usableMid = (a: number, b: number) => {
  const t = Math.fround((a + b) / 2)
  return t > Math.fround(a) && t < Math.fround(b)
}
const cut = (a: number, b: number) => b - a <= Math.max(1.00001e-6, b * 2 ** -21)

/** A decimal cut (e.g. 0.4) can round to a float32 just after its
 * authored time. A glTF player seeking the exact cut would still see a
 * blend with the outgoing shot. Bias forward cuts one representable time
 * earlier when necessary, and returning steps later. Never merge keys. */
function alignCuts(doc: SceneDocument, rows: Row[], start = 0) {
  const cuts = new Map<number, 1 | -1>()
  for (const m of doc.motions)
    if (m.kind === 'keys')
      for (let i = 1; i < m.keys.length; i++)
        if (m.keys[i - 1].interpolation === 'step') {
          const t = m.keys[i].time
          cuts.set(t, -1)
          if (m.pingPong) cuts.set(returnTime(t, m.pingPong), 1)
        }
  for (const shot of doc.shots ?? []) {
    cuts.set(shot.start, -1)
    cuts.set(shot.end, -1)
  }
  if (!cuts.size) return
  const f = new Float32Array(1),
    bits = new Uint32Array(f.buffer)
  for (let i = 1; i < rows.length - 1; i++) {
    const row = rows[i],
      side = cuts.get(row.t)
    if (!side) continue
    f[0] = row.t - start
    if (side * (f[0] - (row.t - start)) >= 0) continue
    bits[0] += side
    if (f[0] > Math.fround(rows[i - 1].t - start) && f[0] < Math.fround(rows[i + 1].t - start))
      row.keyTime = f[0]
  }
}

export async function sampleTake(
  doc: SceneDocument,
  scope: MotionScope,
  options: Settings,
  context: ExportContext,
  warnings: Set<string>,
  legacy = false,
): Promise<Take> {
  const { signal, progress, explode } = context
  const start = options.start ?? 0,
    end = options.end ?? doc.timeline.duration
  const grid = await sampleTimes(doc, signal, scope, start, end)
  const duration = end - start,
    loop = doc.timeline.loop
  const range = doc.timeline.loopRange
  const ids = [...scope.targets].sort()
  const turns = turningNodes(scope.sparse)
  const camera = new T.PerspectiveCamera()
  const q = new T.Quaternion(),
    e = new T.Euler()
  let probes = 0,
    near = Infinity,
    far = 0
  function evaluateRow(t: number): Row {
    if (++probes > 6 * scope.limit)
      throw Error(
        'Adaptive sampling exceeded the evaluation budget. Shorten the shot or relax the fit tolerances.',
      )
    const frame = evaluate(scope.sparse, t, explode)
    checkPose(frame, t, warnings)
    const data = new Float64Array(stride * ids.length)
    for (let n = 0, k = 0; n < ids.length; n++, k += stride) {
      const id = ids[n]
      if (id === CAMERA_ID) {
        aim(camera, frame.camera)
        camera.position.toArray(data, k)
        camera.quaternion.toArray(data, k + 3)
        data[k + 7] = data[k + 8] = data[k + 9] = 1
      } else {
        const pose = frame.transforms.get(id)!
        const [x, y, z] = pose.rotation
        q.setFromEuler(e.set(x * radians, y * radians, z * radians, 'XYZ')).toArray(data, k + 3)
        for (let i = 0; i < 3; i++) {
          data[k + i] = pose.position[i] + pose.pivot[i]
          data[k + i + 7] = pose.scale[i]
        }
      }
    }
    for (let i = 0; i < data.length; i++)
      if (!Number.isFinite(Math.fround(data[i])))
        throw Error(
          'Invalid transform at ' + t + ' s. Inspect "' + ids[Math.floor(i / stride)] + '" and its drivers.',
        )
    const c = frame.camera,
      d = distance(c)
    near = Math.min(near, d / 5000)
    far = Math.max(far, d * 250, 0.5)
    const unwrapped = new Float64Array(turns.length * 3)
    turns.forEach((id, i) => unwrapped.set(frame.transforms.get(id)!.rotation, i * 3))
    return { t, data, turns: unwrapped, lens: [c.projection, c.fov, d] }
  }

  const position = (options.translationMm || defaults.translationMm) * 0.45
  const reach = levers(doc)
  const lever = ids.map((id) => Math.max(1, reach.get(id) ?? 0))
  const rotation = lever.map((r) =>
    Math.min((options.rotationDeg || defaults.rotationDeg) * 0.45, position / (r * radians)),
  )
  const scale = lever.map((r) => Math.min((options.scaleError || defaults.scaleError) * 0.45, position / r))
  function split(a: Row, b: Row, m: Row) {
    for (let i = 0; i < a.turns.length; i += 3) {
      let travel = 0
      for (let j = i; j < i + 3; j++)
        travel += Math.abs(m.turns[j] - a.turns[j]) + Math.abs(b.turns[j] - m.turns[j])
      if (travel > 90.000001) return true
    }
    const u = (m.t - a.t) / (b.t - a.t)
    for (let i = 0, n = 0; i < m.data.length; i += stride, n++) {
      if (
        vectorDelta(m.data, a.data, b.data, i, u) > (ids[n] === CAMERA_ID ? position * 0.001 : position) ||
        vectorDelta(m.data, a.data, b.data, i + 7, u) > scale[n] ||
        angleDelta(m.data, a.data, b.data, i + 3, u) > rotation[n]
      )
        return true
    }
    const [projection, fov, distance] = m.lens
    const lens = (index: 1 | 2) => a.lens[index] + u * (b.lens[index] - a.lens[index])
    return (
      projection !== a.lens[0] ||
      projection !== b.lens[0] ||
      Math.abs(fov - lens(1)) > (options.rotationDeg || defaults.rotationDeg) * 0.45 ||
      (projection === 'orthographic' && Math.abs(distance - lens(2)) > position * 0.001)
    )
  }

  const rows = [evaluateRow(start)]
  // Cache probes during subdivision. Quarter points catch symmetric cubic
  // easing and reversals that happen to land on the endpoint chord at 1/2.
  function append(a: Row, b: Row, mid?: Row) {
    if (!cut(a.t, b.t) && usableMid(a.t, b.t)) {
      const m = mid ?? evaluateRow((a.t + b.t) / 2)
      const l = evaluateRow((a.t + m.t) / 2)
      const r = evaluateRow((m.t + b.t) / 2)
      if (split(a, b, m) || split(a, b, l) || split(a, b, r)) {
        append(a, m, l)
        append(m, b, r)
        return
      }
    }
    rows.push(b)
    checkSamples(scope, rows.length)
  }
  let last = performance.now()
  for (let i = 1; i < grid.length; i++) {
    append(rows[rows.length - 1], evaluateRow(grid[i]))
    if (performance.now() - last > 16) {
      progress?.(
        0.08 + ((grid[i] - start) / duration) * 0.26,
        'Sampling moving frames · ' + rows.length.toLocaleString('en-US'),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      last = performance.now()
    }
  }
  alignCuts(scope.sparse, rows, start)
  if (start) for (const row of rows) row.t -= start
  const channels: Track[] = []
  // Preserve 2.2's exact grid translations on the traditional GLB path.
  // New constraint outputs can have hundreds of moving links, so use the
  // same bounded fit as the game pipeline for those derived translations.
  const solved = legacy ? mechanicalChannels(scope.sparse) : undefined
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i],
      offset = i * stride
    const fitPosition = !legacy || solved?.get(id)?.has('position')
    const p = fit(
      rows,
      id,
      'position',
      offset,
      fitPosition ? options.translationMm * 0.5 * (id === CAMERA_ID ? 0.001 : 1) : 0,
    )
    const q = fit(rows, id, 'quaternion', offset + 3, options.rotationDeg ? rotation[i] : 0)
    const s = fit(rows, id, 'scale', offset + 7, options.scaleError ? scale[i] : 0)
    if (p) channels.push(p)
    if (q) channels.push(q)
    if (s) channels.push(s)
    if (performance.now() - last > 16) {
      progress?.(0.34 + ((i + 1) / ids.length) * 0.08, 'Fitting channels · ' + channels.length)
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      last = performance.now()
    }
  }
  const [type, fov, d] = rows[0].lens
  const variable = rows.some(
    ({ lens }) =>
      lens[0] !== type || lens[1] !== fov || (type === 'orthographic' && Math.abs(lens[2] - d) > 1e-9),
  )
  if (variable && !channels.length)
    // Core glTF has no lens track. An explicit camera clock preserves the
    // duration for players which also consume our lens companion data.
    channels.push({
      id: CAMERA_ID,
      property: 'scale',
      times: new Float32Array([0, duration]),
      values: new Float32Array([1, 1, 1, 1, 1, 1]),
    })
  const timing: Timing = {
    name: options.clipName,
    duration,
    fps: options.fps,
    loop,
    loopRange: range && range[0] >= start && range[1] <= end ? [range[0] - start, range[1] - start] : null,
    sourceStart: start || undefined,
    aspect: options.aspect,
    lens: (variable ? rows : [rows[0]]).map(({ t, keyTime, lens }) => [keyTime ?? Math.fround(t), ...lens]),
  }
  return { timing, channels, samples: rows.length, probes, near, far }
}

export function bindTake(take: Take, anchors: Map<string, T.Object3D>, camera: T.Camera) {
  const tracks = take.channels.map(({ id, property, times, values }) => {
    const target = id === CAMERA_ID ? camera : anchors.get(id)
    if (!target) throw Error('The animation requires "' + id + '". Restore its motion frame and try again.')
    const name = target.uuid + '.' + property
    return property === 'quaternion'
      ? new T.QuaternionKeyframeTrack(name, times, values)
      : new T.VectorKeyframeTrack(name, times, values)
  })
  return new T.AnimationClip(take.timing.name, take.timing.duration, tracks)
}
