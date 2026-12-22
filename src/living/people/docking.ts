import * as T from 'three'
import { makeMechanism } from './machine'
import { stationMechanism } from './schema'
import { vec } from './math'

// A mesh is batched by finish, but each solid occupies its own connected
// triangle set. Reconstruct the individual bounds from the actual triangles
// so a misplaced pad, eye, keeper or bracket is detectable by this check.
function parts(root: T.Object3D, name: string) {
  const parent = root.getObjectByName(name)!
  const pieces: { body: T.Mesh; rest: T.Box3; world: T.Box3; points: T.Vector3[] }[] = []
  parent.traverse((node) => {
    if (!(node instanceof T.Mesh)) return
    const g = node.geometry as T.BufferGeometry
    const indices = g.index!
    const links = Int32Array.from({ length: g.attributes.position.count }, (_, i) => i)
    const find = (i: number): number => {
      while (i !== links[i]) {
        links[i] = links[links[i]]
        i = links[i]
      }
      return i
    }
    const used = new Set<number>()
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i),
        b = indices.getX(i + 1),
        c = indices.getX(i + 2)
      links[find(b)] = find(a)
      links[find(c)] = find(a)
      used.add(a).add(b).add(c)
    }
    const vertices = new Map<number, T.Vector3[]>()
    for (const i of used) {
      const key = find(i)
      const points = vertices.get(key) ?? []
      points.push(vec().fromBufferAttribute(g.attributes.position, i))
      vertices.set(key, points)
    }
    for (const points of vertices.values()) {
      const rest = new T.Box3().setFromPoints(points)
      pieces.push({ body: node, rest, world: rest.clone(), points })
    }
  })
  if (!pieces.length) throw Error('Missing fixture geometry for ' + name)
  return pieces
}
type Piece = ReturnType<typeof parts>[number]
function clearance(a: T.Box3, b: T.Box3) {
  return Math.max(
    a.min.x - b.max.x,
    b.min.x - a.max.x,
    a.min.y - b.max.y,
    b.min.y - a.max.y,
    a.min.z - b.max.z,
    b.min.z - a.max.z,
  )
}
function minimum() {
  const peak = { mm: Infinity, time: 0, pair: '' }
  return {
    peak,
    add: (x: number, t: number, a: Piece, b: Piece) => {
      if (x < peak.mm) Object.assign(peak, { mm: x, time: t, pair: a.body.name + ' / ' + b.body.name })
    },
  }
}

/** A conservative bound. A positive separating axis proves the two
 * parts clear at that sample. The concave eye uses its measured aperture,
 * because the shaft must pass through the eye's bounding box. */
export function dockingSweep(options = stationMechanism) {
  const { root, seek } = makeMechanism({ ...options, cloth: 'off' })
  const load = parts(root, 'Pump cassette')
  const gantry = parts(root, 'Field gantry')
  const berth = gantry.filter(
    ({ rest: b }) => b.max.z < 1200 && b.min.y < -710 && b.max.y > -1380 && b.min.x > -300 && b.max.x < 300,
  )
  const hook = parts(root, 'Travel hook')
  const shaft = parts(root, 'Captive lifting pin')
  const gear = parts(root, 'Ratchet drive')
  const latch = parts(root, 'Safety latch')
  const plunger = parts(root, 'Locking plunger')
  const pads = berth.filter((o) => o.body.name.endsWith('Rubber'))
  const eye = load.reduce((a, b) => (a.rest.max.z > b.rest.max.z ? a : b))
  const floor = load.reduce((a, b) => (a.rest.min.z < b.rest.min.z ? a : b))
  const boss = load.find((o) => o.rest.min.x > 100 && o.rest.max.x === 144 && o.rest.max.y < -70)!
  const target = eye.rest.getCenter(vec())
  const aperture = Math.min(...eye.points.map((v) => Math.hypot(v.x - target.x, v.z - target.z)))
  const bar = shaft.find((o) => o.body.name.endsWith('Steel'))!
  const tip = plunger.find((o) => o.body.name.endsWith('Enamel'))!
  const radius = bar.rest.getSize(vec()).z * 0.5
  const fixture = [...berth, ...gear, ...latch, ...hook]
  const mobile = [...gear, ...latch, ...hook, ...shaft, ...plunger, ...load]
  if (!boss || !tip || pads.length !== 2) throw Error('Missing mating geometry')
  const nonContact = minimum(),
    pinFree = minimum(),
    pinInside = minimum(),
    pinSpan = minimum(),
    floorGap = minimum(),
    bossGap = minimum()
  let seated = 0,
    clamped = 0,
    engaged = 0,
    landing = 0,
    locked = 0,
    loadGap = 0
  const begin = 17 + options.hoistTime
  const duration = begin + 11,
    samples = Math.round(duration * 60) + 1
  const center = vec(),
    xyz = vec()
  for (let i = 0; i < samples; i++) {
    const t = i / 60
    seek(t)
    root.updateMatrixWorld(true)
    for (const item of mobile) item.world.copy(item.rest).applyMatrix4(item.body.matrixWorld)
    for (const item of load) {
      for (const fixturePart of fixture) {
        const d = clearance(item.world, fixturePart.world)
        if (item === floor && pads.includes(fixturePart)) {
          floorGap.add(d, t, item, fixturePart)
          if (t >= begin) landing = Math.max(landing, Math.abs(d))
        } else nonContact.add(d, t, item, fixturePart)
      }
      for (const keeper of shaft) {
        if (item !== eye) nonContact.add(clearance(item.world, keeper.world), t, item, keeper)
      }
      for (const bolt of plunger) {
        const d = clearance(item.world, bolt.world)
        if (item === boss) {
          bossGap.add(d, t, item, bolt)
        } else nonContact.add(d, t, item, bolt)
      }
    }
    eye.world.getCenter(center)
    bar.world.getCenter(xyz)
    const delta = Math.hypot(center.x - xyz.x, center.z - xyz.z)
    const room = aperture - delta - radius
    // Measure the aperture independently of the engagement decision.
    // A retracted pin clears in Y before either vertical travel starts.
    if (bar.world.min.y <= eye.world.max.y + 12) pinInside.add(room, t, eye, bar)
    else for (const piece of shaft) pinFree.add(clearance(eye.world, piece.world), t, eye, piece)
    if (t >= 14 && t <= begin) {
      engaged++
      loadGap = Math.max(loadGap, Math.abs(room))
      pinSpan.add(Math.min(eye.world.min.y - bar.world.min.y, bar.world.max.y - eye.world.max.y), t, eye, bar)
    }
    if (t >= begin) seated++
    if (t >= begin + 5.3) {
      clamped++
      boss.world.getCenter(center)
      tip.world.getCenter(xyz)
      locked = Math.max(
        locked,
        Math.hypot(boss.world.max.x - tip.world.min.x, center.y - xyz.y, center.z - xyz.z),
      )
    }
  }
  root.traverse((o) => {
    if (o instanceof T.Mesh) {
      o.geometry.dispose()
      for (const m of [o.material].flat()) m.dispose()
    }
  })
  return {
    samples,
    engaged,
    seated,
    clamped,
    pads: pads.length,
    aperture,
    radius,
    loadGap,
    landing,
    locked,
    minGap: nonContact.peak,
    freePin: pinFree.peak,
    passingPin: pinInside.peak,
    throughPin: pinSpan.peak,
    seatGap: floorGap.peak,
    plungerGap: bossGap.peak,
  }
}
