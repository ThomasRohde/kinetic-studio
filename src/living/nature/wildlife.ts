import * as T from 'three'
import { deerGeometry } from './deer'
import { poseRaven, ravenGeometry } from './raven'
import { bind, ravenRig, ungulateRig } from './skeleton'
import { herdRoutes, nearestPair, Route, type WildlifeOptions, type WildlifePose } from './paths'
import { solve, type HoofReading } from './solve'
import { animalSchema, herdSchema, type HerdInput, type AnimalInput } from './schema'
import { release, vec, xyz, type Eye } from './mesh'

function trails(routes: Route[]) {
  const pos: number[] = [],
    idx: number[] = []
  for (const route of routes) {
    for (let i = 0; i <= 120; i++) {
      const bird =
        route.actor.species === 'raven' ? route.pose((route.options.duration * i) / 120) : undefined
      const p = bird
        ? { x: bird.position[0], y: bird.position[1], heading: (bird.heading * Math.PI) / 180 }
        : route.at((route.length * i) / 120)
      const n = pos.length / 3
      for (const sign of [-1, 1]) {
        const x = p.x + sign * 24 * Math.cos(p.heading),
          y = p.y + sign * 24 * Math.sin(p.heading)
        pos.push(x, y, (bird?.position[2] ?? route.field?.sample(x, y) ?? 0) + 122)
      }
      if (i) idx.push(n - 2, n - 1, n, n - 1, n + 1, n)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const draw = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({ emissive: 0x9b7138, color: 0xffe6aa, side: T.DoubleSide }),
  )
  draw.name = 'Guide • projected trajectories'
  draw.userData.diagnostic = true
  return draw
}
function witnesses(count: number) {
  const base = new T.SphereGeometry(64, 8, 6)
  const draw = new T.InstancedMesh(base, new T.MeshStandardMaterial({ color: 0xffffff }), count * 4)
  draw.userData.diagnostic = true
  draw.name = 'Guide • sole anchors'
  const color = new T.Color(),
    m = new T.Matrix4()
  return {
    draw,
    update(i: number, foot: HoofReading) {
      m.makeTranslation(...foot.position)
      m.scale(vec(1, 1, 0.49))
      draw.setMatrixAt(i, m)
      draw.setColorAt(
        i,
        color.set(
          !foot.support || foot.residual > 2 || foot.gap < -5 || (foot.planted && foot.gap > 5)
            ? 0xff402d
            : foot.planted
              ? 0x4af0a7
              : 0xf8c855,
        ),
      )
    },
    done() {
      draw.instanceMatrix.needsUpdate = true
      if (draw.instanceColor) draw.instanceColor.needsUpdate = true
      draw.boundingBox = null
      draw.boundingSphere = null
    },
  }
}
function build(o: WildlifeOptions, routes: Route[]) {
  if (!routes.length) throw Error('Keep at least one visible herd member, or hide the entire population.')
  const root = new T.Group()
  const herd = 'count' in o
  const bird = o.species === 'raven'
  root.name = herd ? 'Population • ' + o.species : o.species
  const rig = bird ? ravenRig() : ungulateRig()
  const geometries = new Map<string, T.BufferGeometry>()
  const coats = new Map<string, T.MeshStandardMaterial>()
  function shape(variant: string, detail: number, elk: boolean, antlers: boolean) {
    const key = variant + '-' + detail
    let g = geometries.get(key)
    if (!g) {
      g = bird ? ravenGeometry(rig) : deerGeometry(rig, detail, elk, antlers)
      geometries.set(key, g)
    }
    return g
  }
  const actors = routes.map((route) => {
    const a = route.actor
    const elk = a.species === 'elk'
    const variant = a.species + (a.antlers ? '-buck' : '-hind')
    const getShape = (detail: number) => shape(variant, detail, elk, a.antlers)
    const coat = a.index === 0 ? 'leader' : 'tone-' + Math.floor(a.variation * 5)
    let material = coats.get(coat)
    if (!material) {
      // Five stable winter coats from deep umber to golden hazel.
      const shades = [
        [0.57, 0.54, 0.51],
        [0.73, 0.56, 0.45],
        [0.81, 0.77, 0.71],
        [0.96, 0.68, 0.49],
        [0.99, 0.98, 0.85],
      ]
      const color = new T.Color().fromArray(
        a.index === 0 ? [1, 0.94, 0.88] : shades[Math.floor(a.variation * 5)],
      )
      material = new T.MeshStandardMaterial({
        color,
        roughness: bird ? 0.61 : 0.9,
        vertexColors: true,
        side: T.DoubleSide,
      })
      material.name = bird ? 'Midnight flight feathers' : 'Winter coat • ' + coat
      coats.set(coat, material)
    }
    const detail = a.leader && o.quality !== 'draft' ? 2 : o.quality === 'draft' ? 0 : 1
    const skin = bind(rig, getShape(detail), material, a.id, bird)
    skin.frame.userData.species = a.species
    skin.frame.userData.leader = a.leader
    skin.frame.userData.phase = a.phase
    root.add(skin.frame)
    return { skin, route, detail, getShape, last: undefined as WildlifePose | undefined }
  })
  const markers = o.showContacts && !bird ? witnesses(routes.length) : undefined
  if (markers) root.add(markers.draw)
  if (o.showTrails) root.add(trails(routes))

  function detailAt(p: WildlifePose, lead: boolean, eye?: T.Vector3) {
    if (o.quality === 'draft') return lead ? 1 : 0
    if (lead || bird) return 2
    const d = eye?.distanceTo(vec(...p.position)) ?? 15000
    const r = o.quality === 'hero' ? 1.5 : 1
    return d < 5200 * r ? 2 : d < 22000 * r ? 1 : 0
  }
  function seek(t: number, _speed = 0, eye?: Eye) {
    const camera = eye ? xyz(eye) : undefined
    let cursor = 0
    for (const entry of actors) {
      const { skin, route } = entry
      const changed = entry.last?.time !== t
      const pose = changed ? (entry.last = route.pose(t)) : entry.last!
      const detail = detailAt(pose, route.actor.leader, camera)
      if (entry.detail !== detail) {
        skin.body.geometry = entry.getShape(detail)
        entry.detail = detail
      }
      if (!changed) continue
      if (bird) poseRaven(skin, pose, 'takeoff' in o && o.motion === 'fly' ? o.takeoff : Infinity)
      else {
        const readings = solve(rig, pose, skin, !!markers)
        if (markers) for (const foot of readings) markers.update(cursor++, foot)
      }
    }
    if (cursor) markers?.done()
  }

  function inspect(t: number) {
    // Read-only, even for an arbitrary seek in the middle of playback.
    const poses = routes.map((route) => route.pose(t))
    const leader = Math.max(
      0,
      routes.findIndex((r) => r.actor.leader),
    )
    const hero = poses[leader]
    let worst: ({ id: string; time: number; error: number } & HoofReading) | null = null
    let planted = 0,
      unsupported = 0,
      penetration = 0,
      maxReachError = 0
    let heroFeet: HoofReading[] = []
    const contacts = new Map<string, { active: boolean; joint: string; gap: number; angle: number }>()
    if (!bird)
      for (const [i, p] of poses.entries()) {
        const readings = solve(rig, p)
        if (i === leader) heroFeet = readings
        for (const foot of readings) {
          if (foot.planted) planted++
          if (!foot.support) unsupported++
          penetration = Math.max(penetration, -foot.gap)
          maxReachError = Math.max(maxReachError, foot.residual)
          const error = Math.max(foot.residual, foot.planted ? Math.abs(foot.gap) : -foot.gap)
          if (foot.planted) {
            const last = contacts.get(foot.name)
            if (!last || error > last.gap)
              contacts.set(foot.name, {
                active: true,
                joint: p.id + '/' + foot.name,
                gap: error,
                angle: foot.angle,
              })
          }
          if (!worst || error > worst.error) worst = { id: p.id, time: t, error, ...foot }
        }
      }
    const levels = [0, 0, 0]
    let triangles = 0
    for (const a of actors) {
      levels[a.detail]++
      triangles += a.skin.body.geometry.index!.count / 3
    }
    const nearest = nearestPair(poses)
    return {
      time: t,
      units: 'mm, degrees, seconds',
      method: bird
        ? 'avian joint motion'
        : 'forward-composed sole anchors against terrain triangles, centre separation in XY',
      count: poses.length,
      seed: o.seed,
      rig: bird ? 'raven' : 'cervid',
      joints: rig.joints.length,
      bones: rig.joints.length * poses.length,
      levels,
      triangles,
      geometryVariants: geometries.size,
      contacts: [...contacts.values()],
      contactScope: 'greatest planted error per foot across members',
      hero: { ...hero, feet: heroFeet },
      nearest,
      planted,
      unsupported,
      penetration,
      maxReachError,
      worst,
      actions: poses.slice(0, 8).map(({ id, position, heading, gait, phase, speed }) => ({
        id,
        position,
        heading,
        gait,
        phase,
        speed,
      })),
      correction: unsupported
        ? 'Keep the complete route within the terrain boundary.'
        : maxReachError > 2
          ? 'Reduce the slope or move the route clear of steep terrain.'
          : worst && worst.error > 5
            ? 'Set hoofOffset to zero and match the terrain seed and shape.'
            : nearest && nearest.centers < 1250
              ? 'Increase spread or edit a member offset.'
              : undefined,
    }
  }
  function dispose() {
    release(root, [...geometries.values(), ...coats.values(), ...actors.map((a) => a.skin.body.skeleton)])
    geometries.clear()
    coats.clear()
    actors.length = 0
  }
  seek(0)
  return { root, seek, inspect, dispose }
}
export function makeAnimal(input: AnimalInput = {}) {
  const o = animalSchema.parse(input)
  return build(o, [new Route(o, 0)])
}
export function makeHerd(input: HerdInput = {}) {
  const o = herdSchema.parse(input)
  return build(o, herdRoutes(o))
}
