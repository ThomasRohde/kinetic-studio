import { it, expect } from 'vitest'
import * as T from 'three'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { loadGameAsset, loadGameClip, studioPoint } from '../runtime/game'
import { evaluate, worldMatrices, parseDocument } from '../src/core'

const directory = process.env.GAME_READY_SLICE
it.skipIf(!directory)(
  'matches a private crane delivery against separately sampled authoring data',
  async () => {
    const get = (name: string) => readFile(path.join(directory!, name))
    const doc = parseDocument((await get('plant.kinetic.json')).toString())
    const bytes = await get('plant.zip')
    const source = await loadGameAsset(bytes)
    const asset = source.instantiate()
    const position = (id: string) => new T.Vector3().setFromMatrixPosition(asset.matrix(id))
    const xyz = (id: string, t: number) => {
      const m = worldMatrices(doc, evaluate(doc, t)).get(id)!
      return studioPoint(new T.Vector3().setFromMatrixPosition(m).toArray())
    }
    try {
      expect(source.report.verified).toBe(true)
      expect(asset.actions.list).toHaveLength(6)
      const start = xyz('load', 0)
      let max = 0,
        seed = 125
      const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
      const phases = [0, 0.25, 0.5, 0.75, 1, 1, 0.75, 0.5, 0.25, 0, ...Array.from({ length: 100 }, rand)]
      const hook = new T.Object3D()
      asset.attach('load', hook)
      for (const [i, t] of phases.entries()) {
        const u = phases[phases.length - 1 - i]
        asset.actions.sample('crane.travel', t)
        asset.actions.sample('crane.lift', u)
        asset.actions.sample('gate.open', t)
        asset.setDetail((['full', 'medium', 'distant', 'collision'] as const)[i % 4])
        asset.update(0)
        const expected = xyz('load', 4 * t)
        expected.y = start.y + 1.369 * u
        max = Math.max(
          max,
          position('load').distanceTo(expected),
          position('gate0').distanceTo(xyz('gate0', 4 * t)),
          position('gate2').distanceTo(xyz('gate2', 4 * t)),
          hook.getWorldPosition(new T.Vector3()).distanceTo(expected),
        )
        expect(asset.colliders('power_box')).toHaveLength(1)
      }
      expect(max).toBeLessThan(0.001)
      asset.setDetail('full')
      const box = asset.colliders('power_box')[0]
      expect(box.halfExtents!.toArray()).toEqual([0.79, 0.925, 0.22])
      expect(box.worldSize.distanceTo(new T.Vector3(1.58, 1.85, 0.44))).toBeLessThan(0.001)
      const owner = worldMatrices(doc, evaluate(doc, 0)).get('power_box')!
      for (const x of [-790, 790])
        for (const y of [-220, 220])
          for (const z of [-925, 925]) {
            const expected = studioPoint(new T.Vector3(x, y, z).applyMatrix4(owner).toArray())
            expect(Math.min(...box.corners.map((c) => c.distanceTo(expected)))).toBeLessThan(0.001)
          }
      asset.actions.play('generator.spin')
      for (let i = 0; i < 100; i++) asset.update(4)
      const bounds = asset.bounds('loadCase')
      const center = bounds.getCenter(new T.Vector3())
      const ray = new T.Raycaster(center.clone().add(new T.Vector3(0, 0, 10)), new T.Vector3(0, 0, -1))
      expect(
        ray
          .intersectObject(asset.rig.asset.scene)
          .some((hit) => asset.resolveHit(hit)?.part.id === 'loadCase'),
      ).toBe(true)
      if (process.env.GAME_READY_CLIP) {
        const file = await loadGameClip(await readFile(process.env.GAME_READY_CLIP))
        asset.actions.add(file, 'test.lift')
        asset.actions.sample('test.lift', 0.5, { policy: 'replace' })
        expect(position('load').y - start.y).toBeCloseTo(0.6845, 4)
      }
      console.log({ maxMm: max * 1000, levels: asset.levels, halfExtents: box.halfExtents!.toArray() })
    } finally {
      asset.dispose()
      source.dispose()
    }
  },
  90000,
)
