import * as T from 'three'
import { it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { makeHerd } from './wildlife'
import { makeTerrain } from './woodland'
import { generateTerrain } from './terrainData'
import { herdPopulation, herdLandscape, industrialWoodland, terrainSchema, type V3 } from './schema'

// Camera midpoints from the 36 s crossing. Keep this workload independent
// of proprietary scenes, external model downloads and rendering hardware.
const crossing: [number, V3, V3, number][] = [
  [1.25, [3365, -17550, 1730], [-1290, -20590, 1690], 28],
  [3.875, [1930, -18525, 2145], [-1125, -19825, 2475], 36],
  [6.125, [8265, -12850, 2345], [-1980, -19850, 1950], 32],
  [8, [2015, -16705, 1260], [-835, -16755, 1037], 26],
  [10.5, [6145, -13365, 1610], [-125, -13595, 1495], 31],
  [14, [14950, -7945, 7410], [975, -10265, 1455], 35.5],
  [18.5, [12600, -8420, 23000], [2320, -3150, 500], 45.5],
  [22.5, [12015, 11005, 1200], [6310, 8560, 370], 33.5],
  [26, [13455, 17035, 4155], [5140, 11790, -222.5], 33.5],
  [29.75, [7615, 22030, -435], [1745, 19935, -770], 32],
  [33.75, [14400, 29950, 10240], [470, 18255, -420], 39.5],
]
const industrial: typeof crossing = [
  [0, [18500, -24700, 370], [23100, -22500, 800], 36],
  [12, [18200, -18100, 800], [18500, -15700, 800], 36],
  [19, [-47500, 19000, 5200], [-50200, 34500, 4650], 34],
  [41, [68000, -30000, 9500], [86400, -5800, 14433], 39],
  [72, [165000, -206000, 68500], [17000, 0, 35700], 36],
]
const full = process.env.KINETIC_LIVING_COSTS === '1'
function summary(rows: number[]) {
  const a = rows.slice().sort((x, y) => x - y)
  const median = a[Math.floor(a.length * 0.5)]
  const mean = a.reduce((s, n) => s + n, 0) / a.length
  const std = Math.sqrt(a.reduce((s, n) => s + (n - mean) ** 2, 0) / a.length)
  return { count: a.length, median, p95: a[Math.ceil(0.95 * a.length) - 1], max: a[a.length - 1], mean, std }
}

it('keeps animated joint matrices deterministic across repeated playbacks', () => {
  for (const count of full ? [24, 100] : [4]) {
    const herd = makeHerd({ ...herdPopulation, quality: 'hero', count })
    const skins = herd.root.children.map((frame) => frame.children[0] as T.SkinnedMesh)
    const stamps: number[] = [],
      frames = full ? 240 : 12
    const hashes = new Set<string>()
    function run(preheat: boolean) {
      const hash = createHash('sha256')
      for (let f = 0; f < frames; f++) {
        const t = (f * 36) / frames
        const camera = crossing[Math.floor((f * crossing.length) / frames)][1]
        const start = performance.now()
        herd.seek(t, 4, camera)
        herd.root.updateMatrixWorld(true)
        for (const m of skins) m.skeleton.update()
        if (!preheat) stamps.push(performance.now() - start)
        if (f % 8 === 0) for (const m of skins) hash.update(new Uint8Array(m.skeleton.boneMatrices!.buffer))
      }
      hashes.add(hash.digest('hex'))
    }
    run(true)
    for (let i = 0; i < (full ? 3 : 1); i++) run(false)
    expect(hashes.size).toBe(1)
    if (full)
      console.info(
        'NATURE ' +
          JSON.stringify({ item: 'seek', data: { count, hash: [...hashes][0], ms: summary(stamps) } }),
      )
    herd.dispose()
  }
}, 45000)

it('keeps every planting present while testing conservative camera culling', () => {
  for (const key of full ? ['meadow', 'industrial'] : ['sample']) {
    const stages = key === 'industrial' ? industrial : crossing
    const cameras = stages.map(([, eye, aim, fov]) => {
      const c = new T.PerspectiveCamera(fov, 16 / 9, 1, 1000000)
      c.up.set(0, 0, 1)
      c.position.set(...eye)
      c.lookAt(...aim)
      c.updateMatrixWorld(true)
      return new T.Frustum().setFromProjectionMatrix(
        new T.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse),
      )
    })
    const options =
      key === 'sample'
        ? { trees: 8, rocks: 2, width: 15000, depth: 16000, groundCover: 100 }
        : key === 'industrial'
          ? industrialWoodland
          : herdLandscape
    const building: number[] = [],
      seek: number[] = []
    let samples: { t: number; instances: number; draws: number; triangles: number; total: number }[] = []
    for (let iteration = 0; iteration < (full ? 4 : 1); iteration++) {
      const then = performance.now()
      const terrain = makeTerrain(options)
      if (iteration) building.push(performance.now() - then)
      terrain.root.updateMatrixWorld(true)
      const all = terrain.inspect(0).instances
      for (let pass = 0; pass < (full ? 5 : 1); pass++) {
        samples = []
        for (const [i, [t, eye]] of stages.entries()) {
          const start = performance.now()
          terrain.seek(t, 4, eye, 225)
          const view = cameras[i]
          let instances = 0,
            draws = 0,
            triangles = 0,
            seen = 0,
            total = 0
          const bySpecies: Record<string, number> = {}
          for (const o of terrain.root.children) {
            if (!(o instanceof T.Mesh)) continue
            const n = o instanceof T.InstancedMesh ? o.count : 0
            seen += n
            const tc = ((n || 1) * o.geometry.index!.count) / 3
            total += tc
            if (view.intersectsObject(o)) {
              instances += n
              draws++
              triangles += tc
              const kind = n ? o.name.split(' ')[2] : 'land'
              bySpecies[kind] = (bySpecies[kind] ?? 0) + tc
            }
          }
          if (iteration && pass) seek.push(performance.now() - start)
          expect(seen).toBe(all)
          samples.push({ t, instances, draws, triangles, total, ...{ bySpecies } })
        }
      }
      terrain.dispose()
    }
    if (full)
      console.info(
        'NATURE ' +
          JSON.stringify({
            item: key,
            data: {
              buildMs: summary(building),
              seekMs: summary(seek),
              samples,
              triangles: summary(samples.map((p) => p.triangles)),
              draws: summary(samples.map((p) => p.draws)),
            },
          }),
      )
  }
}, 45000)

// Count the same shot with every item at close range, then select LOD,
// then test the renderer's actual conservative frustum. The expanded case
// is a sum, avoiding an unbounded allocation of unshared vertex buffers.
it.runIf(full)(
  'counts geometry savings without dropping an actor or a planting',
  () => {
    const size = (g: T.BufferGeometry) =>
      [...Object.values(g.attributes), g.index!].reduce((n, a) => n + a.array.byteLength, 0)
    for (const name of ['meadow', 'industrial', 'herd', 'stress']) {
      const people = name === 'herd' || name === 'stress'
      const [time, eye, target, fov] = name === 'industrial' ? industrial[3] : crossing[6]
      const camera = new T.PerspectiveCamera(fov, 16 / 9, 1, 1e6)
      camera.up.set(0, 0, 1)
      camera.position.set(...eye)
      camera.lookAt(...target)
      camera.updateMatrixWorld(true)
      const frustum = new T.Frustum().setFromProjectionMatrix(
        new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      )
      const land = name === 'industrial' ? industrialWoodland : herdLandscape
      const stage = people
        ? makeHerd({ ...herdPopulation, quality: 'hero', count: name === 'herd' ? 24 : 100 })
        : makeTerrain(land)
      stage.seek(time, 4, eye)
      stage.root.updateMatrixWorld(true)
      const meshes: T.Mesh[] = []
      stage.root.traverse((m) => {
        if (m instanceof T.Mesh) meshes.push(m)
      })
      const points = people
        ? meshes.map((m) => m.parent!.position.toArray())
        : [[0, 0, 0] as V3, ...generateTerrain(terrainSchema.parse(land)).batches.map((b) => b.center)]
      const highest = meshes.map((m, i) => {
        stage.seek(time, 4, points[i])
        if (people || i > 0) expect(m.geometry.name.endsWith('L2')).toBe(true)
        return m.geometry
      })
      stage.seek(time, 4, eye)
      stage.root.updateMatrixWorld(true)
      let instances = 0,
        allNear = 0,
        selected = 0,
        drawn = 0,
        calls = 0,
        duplicateBytes = 0
      const unique = new Set<T.BufferGeometry>()
      for (const [i, m] of meshes.entries()) {
        const n = m instanceof T.InstancedMesh ? m.count : 1
        instances += n
        allNear += (highest[i].index!.count * n) / 3
        const t = (m.geometry.index!.count * n) / 3
        selected += t
        unique.add(m.geometry)
        duplicateBytes += size(m.geometry) * n
        if (!m.frustumCulled || frustum.intersectsObject(m)) {
          calls++
          drawn += t
        }
      }
      const sharedBytes = [...unique].reduce((n, g) => n + size(g), 0)
      expect(drawn).toBeLessThanOrEqual(selected)
      expect(selected).toBeLessThanOrEqual(allNear)
      expect(sharedBytes).toBeLessThan(duplicateBytes)
      expect(calls).toBeLessThanOrEqual(meshes.length)
      console.info(
        'NATURE ' +
          JSON.stringify({
            item: 'budget',
            data: {
              name,
              time,
              instances,
              batches: meshes.length,
              calls,
              allNear,
              selected,
              drawn,
              sharedBytes,
              duplicateBytes,
            },
          }),
      )
      stage.dispose()
    }
  },
  45000,
)
