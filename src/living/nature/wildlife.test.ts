import * as T from 'three'
import { describe, it, expect } from 'vitest'
import { animalView, herdView, hoofEvents, nearestPair, herdRoutes, Route } from './paths'
import { makeAnimal, makeHerd } from './wildlife'
import { animalSchema, flight, herdPopulation, herdSchema } from './schema'
import { solve } from './solve'
import { ungulateRig } from './skeleton'
import { vec } from './mesh'

const audit = process.env.KINETIC_LIVING_AUDIT === '1'
describe('animal motion', () => {
  it('prepares two independent cervids and a raven with different skeletons and a real wing stroke', () => {
    const deer = makeAnimal({ species: 'redDeer', motion: 'walk' })
    const elk = makeAnimal({ species: 'elk', motion: 'run' })
    const bird = makeAnimal(flight)
    expect(deer.inspect(3).hero.gait).toBe('walk')
    expect(elk.inspect(3).hero.gait).toBe('trot')
    expect(elk.inspect(3).hero.scale).toBeGreaterThan(deer.inspect(3).hero.scale)
    expect(bird.inspect(3).hero.gait).toBe('idle')
    expect(bird.inspect(48).hero.gait).toBe('flight')
    const skin = bird.root.children[0].children[0] as T.SkinnedMesh
    const wrist = skin.skeleton.bones.find((b) => b.userData.joint === 'wrist.left')!
    const before = wrist.quaternion.clone()
    bird.seek(45.74, 2)
    expect(wrist.quaternion.angleTo(before)).toBeGreaterThan(0.1)
    expect(animalView(flight, 52).position[2]).toBeGreaterThan(1000)
    expect(bird.inspect(44).joints).not.toBe(deer.inspect(44).joints)
    for (const obj of [bird, deer, elk]) {
      obj.root.traverse((m) => {
        if (!(m instanceof T.SkinnedMesh)) return
        for (const a of Object.values(m.geometry.attributes) as T.BufferAttribute[])
          expect(a.array.every(Number.isFinite)).toBeTruthy()
        const weights = m.geometry.attributes.skinWeight
        let delta = 0
        for (let i = 0; i < weights.count; i++)
          delta = Math.max(delta, Math.abs(weights.getX(i) + weights.getY(i) - 1))
        expect(delta).toBeLessThan(1e-6)
      })
      obj.dispose()
    }
  })
  it('keeps folded wings finite and rejects incompatible motion', () => {
    const perched = makeAnimal({ species: 'raven' })
    for (const t of [0, 5.25, 9, 0]) {
      perched.seek(t)
      perched.root.updateMatrixWorld(true)
      perched.root.traverse((node) => expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true))
    }
    expect(animalSchema.safeParse({ species: 'redDeer', motion: 'fly' }).success).toBe(false)
    expect(animalSchema.safeParse({ species: 'raven', motion: 'walk' }).success).toBe(false)
    perched.dispose()
  })
  it('aligns the comparison take across bends while preserving independent timing in the film', () => {
    const synced = herdRoutes(herdSchema.parse({ ...herdPopulation, synchronized: true }))
    const normal = herdRoutes(herdSchema.parse(herdPopulation))
    for (const t of [0, 6.12, 12, 17.1, 21.5, 26.8, 31, 36]) {
      const first = synced[0].pose(t)
      for (const m of synced.slice(1)) expect(m.pose(t).phase).toBeCloseTo(first.phase, 7)
    }
    expect(new Set(normal.map((m) => m.pose(18).phase.toFixed(3))).size).toBeGreaterThan(20)
  })
  it('retains authored path endpoints, local offsets and spatial response delays', () => {
    const o = herdSchema.parse({
      count: 3,
      path: [
        [0, 0],
        [8200, 11200],
        [1100, 30000],
      ],
      responseDistance: 16000,
      overrides: [
        { index: 2, offset: [0, -15800] },
        { index: 1, offset: [1650, -3400] },
      ],
    })
    const routes = herdRoutes(o)
    expect(routes[2].actor.delay).toBeGreaterThan(routes[1].actor.delay)
    expect(routes[2].pose(0).position).toEqual([0, -15800, 0])
    expect(routes[2].pose(36).position).toEqual([1100, 14200, 0])
    const bird = makeAnimal({ ...flight, showTrails: true })
    expect(bird.root.children.some((m) => m.userData.diagnostic)).toBe(true)
    bird.dispose()
  })
  it('leaves scene state unchanged during inspection, including occurrence-local anchors', () => {
    const item = makeHerd({ ...herdPopulation, count: 2 })
    item.seek(15.333, 0)
    item.root.updateMatrixWorld(true)
    const snapshot = () => {
      const matrices: number[][] = []
      item.root.traverse((o) => matrices.push(o.matrixWorld.toArray()))
      return matrices
    }
    const before = snapshot()
    item.inspect(18)
    item.root.updateMatrixWorld(true)
    expect(snapshot()).toEqual(before)
    item.seek(7, 3)
    item.seek(15.333, 0)
    item.root.updateMatrixWorld(true)
    expect(snapshot()).toEqual(before)
    item.dispose()
  })
  it('independently transforms every real sole on 121 poses via its live skeleton', () => {
    const item = makeHerd({ ...herdPopulation, count: 1 })
    const skin = item.root.children[0].children[0] as T.SkinnedMesh
    const route = new Route(herdSchema.parse({ ...herdPopulation, count: 1 }), 0)
    let residual = 0
    for (let i = 0; i < 121; i++) {
      const t = ((i * 17) % 121) * 0.3
      item.seek(t)
      item.root.updateMatrixWorld(true)
      const pose = route.pose(t)
      for (const foot of pose.feet) {
        const joint = skin.skeleton.bones.find((b) => b.userData.joint === foot.name + '.hoof')!
        const rendered = vec(0, 37, -87).applyMatrix4(joint.matrixWorld)
        residual = Math.max(residual, rendered.distanceTo(vec(...foot.position)))
      }
    }
    if (audit)
      console.info('NATURE ' + JSON.stringify({ item: 'rendered soles', data: { poses: 121, residual } }))
    expect(residual).toBeLessThan(0.001)
    item.dispose()
  })
  it('keeps the herd in bounds through departure, the rock turn and settling', () => {
    const o = herdSchema.parse(herdPopulation)
    const routes = herdRoutes(o),
      rig = ungulateRig()
    const previous = new Map<string, T.Vector3>()
    let min = Infinity,
      obstacle = Infinity,
      error = 0,
      slide = 0,
      unsupported = 0
    let offender: unknown, close: unknown, skate: unknown
    const hz = audit ? 60 : 6
    for (let i = 0; i <= 36 * hz; i++) {
      const poses = routes.map((r) => r.pose(i / hz))
      const [x, y, r] = o.terrain!.obstacle!
      const pair = nearestPair(poses)!
      if (pair.centers < min)
        close = {
          time: i / hz,
          pair,
          positions: poses.filter((p) => p.id === pair.first || p.id === pair.second).map((p) => p.position),
        }
      min = Math.min(min, pair.centers)
      for (const p of poses) {
        obstacle = Math.min(obstacle, Math.hypot(p.position[0] - x, p.position[1] - y) - r)
        for (const f of solve(rig, p)) {
          if (f.residual > error)
            offender = {
              time: i / hz,
              id: p.id,
              position: p.position,
              phase: p.phase,
              pitch: p.pitch,
              scale: p.scale,
              f,
            }
          error = Math.max(error, f.residual)
          if (!f.support) unsupported++
          const key = p.id + '/' + f.name
          if (!f.planted) {
            previous.delete(key)
            continue
          }
          const old = previous.get(key)
          if (old && old.distanceTo(vec(...f.position)) > slide) skate = { time: i / hz, id: p.id, f }
          if (old) slide = Math.max(slide, old.distanceTo(vec(...f.position)))
          else previous.set(key, vec(...f.position))
        }
      }
    }
    if (audit)
      console.info(
        'NATURE ' +
          JSON.stringify({
            item: 'hoof anchors',
            data: { hz, min, obstacle, error, slide, unsupported, offender, close, skate },
          }),
      )
    expect(unsupported).toBe(0)
    expect(min).toBeGreaterThan(1200)
    expect(obstacle).toBeGreaterThan(900)
    expect(error).toBeLessThan(0.01)
    expect(slide).toBeLessThan(2)
  }, 30000)
  it('exposes and corrects an actual planted offset', () => {
    const source = { ...herdPopulation, hoofOffset: -42 }
    const broken = makeHerd(source),
      fixed = makeHerd({ ...source, hoofOffset: 0 })
    expect(broken.inspect(9).penetration).toBeCloseTo(42)
    expect(fixed.inspect(9).penetration).toBeLessThan(0.001)
    broken.dispose()
    fixed.dispose()
  })
  it('retains the identity and pose of a promoted hero and supports the stress variant', () => {
    const o = herdSchema.parse({ ...herdPopulation, count: 100 })
    const stress = makeHerd(o)
    stress.seek(13, 2, [0, -1800, 1200])
    const r = stress.inspect(13)
    expect(r.count).toBe(100)
    expect(r.levels.reduce((a, b) => a + b)).toBe(100)
    expect(r.bones).toBe(2500)
    expect(r.geometryVariants).toBeLessThanOrEqual(6)
    if (audit)
      console.info(
        'NATURE ' +
          JSON.stringify({
            item: 'stress',
            data: {
              count: r.count,
              bones: r.bones,
              nearest: r.nearest,
              levels: r.levels,
              triangles: r.triangles,
            },
          }),
      )
    expect(herdView(o, 13, 35).position).toEqual(herdView({ ...o, hero: 35 }, 13).position)
    stress.dispose()
  })
  it('reports the contact that drives each audible onset in chronological order', () => {
    const o = animalSchema.parse({ motion: 'walk', duration: 8, distance: 12000 })
    const events = hoofEvents(o)
    expect(events.length).toBeGreaterThan(25)
    for (const [i, event] of events.entries()) {
      if (i) expect(event.time).toBeGreaterThanOrEqual(events[i - 1].time)
      const sample = animalView(o, event.time)
      const foot = sample.feet.find((f) => f.name === event.foot)!
      expect(foot.planted).toBe(true)
      expect(vec(...event.position).distanceTo(vec(...foot.position))).toBeLessThan(0.001)
    }
    expect(hoofEvents({ ...o, hoofOffset: 27 })).toHaveLength(0)
    expect(hoofEvents(herdPopulation, 12)).toHaveLength(12)
    if (audit)
      console.info(
        'NATURE ' +
          JSON.stringify({ item: 'hoof cues', data: { count: hoofEvents(herdPopulation, 16000).length } }),
      )
  })
})
