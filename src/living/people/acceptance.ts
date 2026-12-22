import * as T from 'three'
import { bakeFabric, fabric } from './fabric'
import { makeMechanism, makePerson } from './index'
import { deg, vec } from './math'
import type { Weather } from './particles'
import { evaluate } from './pose'
import { supportAt } from './steps'
import {
  operatorMechanism,
  operatorPerson,
  stationMechanism,
  stationPeople,
  type Mechanism,
  type Person,
} from './schema'
import { hoist, type Support } from './targets'
import { dockingSweep } from './docking'

const climate: Weather = {
  key: 'acceptance-wind-v1',
  direction: 225,
  sample: (t) =>
    2.4 + 0.68 * Math.sin(0.89 * t) + 0.21 * Math.sin(2.51 * t) + 4 * Math.exp(-(((t - 12) / 2.3) ** 2)),
}
const clock = 60
const expectedSocket: Record<string, string> = {
  'Hand rail': 'Rail grip',
  'Valve rim': 'Rim grip',
  'Winch command': 'Winch command',
  Latch: 'Latch',
}

function anchors(root: T.Group) {
  const found = new Map<string, T.Object3D>()
  root.traverse((o) => {
    if (o.userData.socket) found.set(o.userData.socket, o)
  })
  return found
}

function dispose(root: T.Group) {
  const rigs = new Set<T.Skeleton>()
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.geometry.dispose()
      for (const m of [o.material].flat()) {
        if (m instanceof T.MeshStandardMaterial) m.map?.dispose()
        m.dispose()
      }
    }
    if (o instanceof T.SkinnedMesh) rigs.add(o.skeleton)
  })
  for (const rig of rigs) rig.dispose()
}

function tread(y: number) {
  // The concrete floor and the three actual tread heights. Crest of the
  // 3 mm anti-slip pads is 1.5 mm above the nominal walking plane.
  if (y < -1190) return 0
  if (y >= -590) return 540
  const i = y >= -890 ? 1 : 0
  const z = (i + 1) * 180,
    cy = -1040 + i * 300
  const j = Math.round((124 - y + cy) / 33)
  return z + (j >= 0 && j < 7 && Math.abs(y - cy - 124 + j * 33) <= 10 ? 1.5 : 0)
}

/** The mesh probe uses the independently posed Three skeleton. Neither the
 * announced gap nor the analytic target coordinate feeds a measured error. */
export function contactSweep(
  person: Person = operatorPerson,
  mechanism: Mechanism = operatorMechanism,
  duration = 32,
  fullFootProbe = true,
) {
  // Cloth does not influence the primary skeleton. It has a separate
  // 30-second sequential, random-access and portable-bake test below.
  const body = makePerson({ ...person, cloth: 'off' }),
    rig = makeMechanism({ ...mechanism, cloth: 'off' })
  const identity = new T.Matrix4(),
    link = { mechanism, matrix: identity }
  const human = anchors(body.root)
  const soles = body.root.getObjectByName('Work leather and reinforcements') as T.SkinnedMesh
  const { skinIndex, position } = soles.geometry.attributes
  const footprint: number[] = []
  for (let i = 0; i < position.count; i++) {
    const bone = soles.skeleton.bones[skinIndex.getX(i)]
    if (bone.userData.semantic.endsWith('Foot') && position.getZ(i) < 4) footprint.push(i)
  }
  const contacts: Record<
    string,
    { count: number; peakGap: number; peakAngle: number; time: number; first?: number }
  > = {}
  const hold = new Map<string, { point: T.Vector3; turn: T.Quaternion }>()
  let maxDrift = 0,
    penetration = 0,
    when = 0,
    samples = 0
  const point = vec()
  for (let tick = 0; tick <= Math.ceil(duration * clock); tick++) {
    const t = Math.min(tick / clock, duration)
    body.seek(t, 0, link)
    rig.seek(t)
    body.root.updateMatrixWorld(true)
    rig.root.updateMatrixWorld(true)
    const phase = evaluate(person, t, link)
    const support = supportAt(person, t * person.speed + person.offset)
    const inverse = support.turn.clone().invert()
    for (const entry of phase.contacts) {
      if (!entry.active) {
        hold.delete(entry.joint)
        continue
      }
      const isFoot = entry.joint.endsWith('Foot')
      const socket = entry.joint.replace('Hand', 'Grip').replace('Foot', 'Sole')
      const match = human.get(socket)!
      const actual = match.getWorldPosition(vec())
      const label = entry.joint + ' / ' + entry.target
      const result = (contacts[label] ??= { count: 0, peakGap: 0, peakAngle: 0, time: 0 })
      result.count++
      if (isFoot) {
        actual.sub(support.point).applyQuaternion(inverse)
        const turn = match.getWorldQuaternion(new T.Quaternion()).premultiply(inverse)
        const reference = hold.get(entry.joint)
        if (reference) {
          const drift = actual.distanceTo(reference.point)
          maxDrift = Math.max(maxDrift, drift)
          if (drift > result.peakGap) {
            result.time = t
            result.peakGap = drift
          }
          result.peakAngle = Math.max(result.peakAngle, turn.angleTo(reference.turn) / deg)
          if (drift > 10) result.first ??= t
        } else hold.set(entry.joint, { point: actual, turn })
        continue
      }
      const name =
        expectedSocket[entry.target] ?? entry.joint.replace('Hand', '') + ' ' + entry.target.toLowerCase()
      const socketNode = rig.root.getObjectByName(name)
      if (!socketNode) throw Error('Missing socket ' + name)
      const target = socketNode.getWorldPosition(vec())
      const angle =
        socketNode
          .getWorldQuaternion(new T.Quaternion())
          .angleTo(match.getWorldQuaternion(new T.Quaternion())) / deg
      const gap = actual.distanceTo(target)
      if (gap > result.peakGap) {
        result.time = t
        result.peakGap = gap
      }
      result.peakAngle = Math.max(result.peakAngle, angle)
      if (angle > 5 || gap > 5) result.first ??= t
    }
    if (fullFootProbe)
      for (const i of footprint) {
        soles
          .getVertexPosition(i, point)
          .applyMatrix4(soles.matrixWorld)
          .sub(support.point)
          .applyQuaternion(inverse)
        const surface = mechanism.kind === 'valve' ? tread(point.y) : 0
        if (surface - point.z > penetration) {
          penetration = surface - point.z
          when = t
        }
      }
    samples++
  }
  dispose(body.root)
  dispose(rig.root)
  return {
    samples,
    contacts,
    maxDrift,
    penetration,
    when,
    verticesPerSample: fullFootProbe ? footprint.length : 0,
  }
}

export function handoffSweep(options = stationMechanism) {
  return (
    [
      [11, 'carrier', 'receiver'],
      [14, 'receiver', 'hoist'],
      [17 + options.hoistTime, 'hoist', 'base'],
    ] as const
  ).map(([time, from, to]) => {
    const at = (s: number, driver: Support) => hoist(s, options, driver).load
    const a = at(time, from),
      b = at(time, to)
    const before = at(time - 1 / clock, from),
      after = at(time + 1 / clock, to)
    return {
      time,
      from,
      to,
      jump: a.point.distanceTo(b.point),
      angle: a.turn.angleTo(b.turn) / deg,
      speedIn: before.point.distanceTo(a.point) * clock,
      speedOut: b.point.distanceTo(after.point) * clock,
    }
  })
}

/** Independent clean-state passes and 20 nonsequential time requests.
 * Values are local to the moving support. Report only simulated sample
 * bytes for the checkpoint array, excluding JS object overhead. */
export async function fabricSweep(p: Person | Mechanism, seconds = 30) {
  const first = fabric(p),
    second = fabric(p)
  const record = (engine: ReturnType<typeof fabric>, t: number) =>
    engine.sample(t, climate).flatMap(({ positions }) => positions.flatMap((v) => v.toArray()))
  const frames = Math.round(seconds * clock)
  const reference = new Float64Array((frames + 1) * first.count * 3)
  let maxStretch = 0,
    maxDepth = 0,
    area = 0,
    contact = 0,
    peakOverlap = 0,
    when = 0
  const started = performance.now()
  for (let i = 0; i <= frames; i++) {
    const t = i / clock
    reference.set(record(first, t), i * first.count * 3)
    const status = first.status()
    for (const layer of status.layers) {
      if (layer.stretch > maxStretch) {
        maxStretch = layer.stretch
        when = t
      }
      maxDepth = Math.max(maxDepth, layer.depth)
      peakOverlap = Math.max(peakOverlap, layer.overlap)
      area += layer.area
      contact += layer.contact
    }
  }
  const liveMs = performance.now() - started
  let replay = 0,
    random = 0,
    bakeDelta = 0
  const delta = (i: number, values: number[]) => {
    let d = 0
    for (let k = 0; k < values.length; k += 3)
      d = Math.max(
        d,
        Math.hypot(
          ...values.slice(k, k + 3).map((value, j) => value - reference[i * first.count * 3 + k + j]),
        ),
      )
    return d
  }
  for (let i = 0; i <= frames; i++) replay = Math.max(replay, delta(i, record(second, i / clock)))
  const cache = second.status()
  const seek = performance.now()
  let maxSeekMs = 0
  for (let j = 0; j < 20; j++) {
    const i = (j * 709 + 89) % frames
    const start = performance.now()
    random = Math.max(random, delta(i, record(second, i / clock)))
    maxSeekMs = Math.max(maxSeekMs, performance.now() - start)
  }
  const seekMs = performance.now() - seek
  const bake = await bakeFabric(p, undefined, climate, seconds)
  const portable = fabric({ ...p, bake })
  for (let i = 0; i <= frames; i++) bakeDelta = Math.max(bakeDelta, delta(i, record(portable, i / clock)))
  return {
    frames: frames + 1,
    particles: first.count,
    liveMs,
    maxStretch,
    when,
    maxDepth,
    peakOverlap,
    affectedAreaPercent: (100 * contact) / area,
    replay,
    random,
    maxSeekMs,
    seekMs,
    bakeDelta,
    cacheBytes: cache.cacheBytes,
    checkpoints: cache.checkpoints,
    bytes: bake.data.length,
  }
}
export async function benchmark() {
  const short = { ...operatorPerson, height: 1660 },
    far = { ...operatorMechanism, valveOffset: 80 }
  return {
    operator: contactSweep(),
    perturbed: contactSweep(short, far),
    repaired: contactSweep({ ...short, stance: 115 }, far),
    smaller: contactSweep({ ...operatorPerson, height: 1580 }),
    taller: contactSweep({ ...operatorPerson, height: 1950 }),
    moving: contactSweep(
      {
        ...operatorPerson,
        action: 'walk',
        support: [
          { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
          { time: 4, position: [300, -930, 190], rotation: [3, 2, 34] },
        ],
      },
      stationMechanism,
      4,
    ),
    handoff: handoffSweep(),
    retimed: handoffSweep({ ...stationMechanism, hoistTime: 10 }),
    docking: dockingSweep(),
    retimedDocking: dockingSweep({ ...stationMechanism, hoistTime: 10 }),
    crew: stationPeople.map((p) => contactSweep(p, stationMechanism, 42)),
    fabrics: {
      hair: await fabricSweep({ ...operatorPerson, hairstyle: 'ponytail', helmet: false, jacket: false }),
      worker: await fabricSweep(operatorPerson),
      flag: await fabricSweep(stationMechanism),
      guard: await fabricSweep(operatorMechanism),
      light: await fabricSweep({ ...operatorPerson, cloth: 'light' }),
    },
  }
}
