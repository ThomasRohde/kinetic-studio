import * as T from 'three'
import { it, expect } from 'vitest'
import { viewportInventory } from './inventory'
import { makeHerd } from './wildlife'
import { makeTerrain } from './woodland'
import { herdLandscape, herdPopulation } from './schema'

it('separates attached, draw-eligible and per-instance bounds without changing the pose', () => {
  const root = new T.Group()
  const land = makeTerrain({ ...herdLandscape, trees: 20, groundCover: 780, rocks: 18 })
  const herd = makeHerd({ ...herdPopulation, count: 7 })
  root.add(land.root, herd.root)
  const camera = new T.PerspectiveCamera(33, 16 / 9, 1, 1000000)
  camera.up.set(0, 0, 1)
  camera.position.set(14000, -5500, 8900)
  camera.lookAt(0, -3600, 1100)
  camera.updateMatrixWorld(true)
  land.seek(16, 6, camera.position)
  herd.seek(16, 6, camera.position)
  root.updateMatrixWorld(true)
  const before = herd.inspect(16)
  const counts = viewportInventory(root, camera, new Map(), 16)
  expect(counts.invalid).toBe(0)
  expect(counts.total.animals).toBe(7)
  expect(counts.bones).toBe(7 * 25)
  expect(counts.jointChains).toBe(7 * 4)
  expect(counts.total.plantLevels.slice(0, 3)).toEqual(land.inspect(16).levels)
  expect(counts.total.animalLevels.slice(0, 3)).toEqual(before.levels)
  expect(counts.total.plants).toBeGreaterThanOrEqual(counts.submitted.plants)
  expect(counts.submitted.plants).toBeGreaterThan(counts.perInstance.plants)
  expect(counts.perInstance.plants).toBeGreaterThan(0)
  expect(herd.inspect(16)).toEqual(before)
  land.dispose()
  herd.dispose()
})
