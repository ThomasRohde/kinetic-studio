import * as T from 'three'
import { createHash } from 'node:crypto'
import { it, expect } from 'vitest'
import { makeHerd } from './wildlife'
import { herdPopulation, herdSchema, industrialWoodland, terrainSchema } from './schema'
import { herdRoutes } from './paths'
import { type Specimen, scatter } from './scatter'
import { GroundField } from './ground'
import { makeTerrain } from './woodland'
import { windDisplacement } from './wind'
import { attachLivingWind } from './runtimeWind'
import { vec } from './mesh'

const audit = process.env.KINETIC_LIVING_AUDIT === '1'
function log(item: string, data: unknown) {
  if (audit) console.info('NATURE ' + JSON.stringify({ item, data }))
}
function fingerprint(items: Specimen[]) {
  const sha = createHash('sha256')
  for (const item of items) sha.update(JSON.stringify(item) + '\n')
  return sha.digest('hex')
}
it('measures all generated centres, repeatability and local mask stability under an actual edit', () => {
  const o = terrainSchema.parse(audit ? industrialWoodland : { trees: 35, rocks: 31, groundCover: 760 })
  const original = scatter(o)
  const fresh = scatter(JSON.parse(JSON.stringify(o)))
  const center: [number, number] = audit ? [21000, -23500] : [1200, 0]
  const radius = audit ? 4400 : 13700
  const local = scatter({ ...o, exclusions: [{ layer: 'all', center, radius }] })
  const distance = (s: Specimen) => Math.hypot(s.x - center[0], s.y - center[1])
  const outside = original.items.filter((s) => distance(s) > radius)
  const map = new Map(local.items.map((p) => [p.id, p]))
  let moved = 0,
    violations = 0
  for (const s of outside) {
    const row = map.get(s.id)
    if (!row || JSON.stringify(row) !== JSON.stringify(s)) moved++
  }
  for (const p of local.items) if (distance(p) <= radius) violations++
  const adults = original.items.filter((p) => p.layer === 'tree')
  let min = Infinity,
    checked = 0,
    body = 0
  for (const [i, p] of adults.entries()) {
    if (audit && p.x >= -72500 && p.x <= 104000 && Math.abs(p.y) < 28000) body++
    for (let j = 0; j < i; j++) {
      const q = adults[j]
      min = Math.min(min, Math.hypot(p.x - q.x, p.y - q.y))
      checked++
    }
  }
  const before = fingerprint(original.items),
    repeat = fingerprint(fresh.items)
  const terrain = makeTerrain(o)
  const points = new Map(original.items.map((item) => [item.id, item]))
  const heights = new GroundField(o)
  let inspected = 0,
    maxDelta = 0
  const m = new T.Matrix4(),
    p = vec()
  terrain.root.traverse((mesh) => {
    if (!(mesh instanceof T.InstancedMesh)) return
    const ids = mesh.userData.planting
    for (let i = 0; i < mesh.count; i++) {
      const target = points.get(ids[i])!
      mesh.getMatrixAt(i, m)
      p.setFromMatrixPosition(m)
      maxDelta = Math.max(maxDelta, p.distanceTo(vec(target.x, target.y, heights.sample(target.x, target.y))))
      inspected++
    }
  })
  const info = terrain.inspect(0)
  log('scatter', {
    before,
    repeat,
    total: original.items.length,
    after: local.items.length,
    removed: original.items.length - local.items.length,
    outside: outside.length,
    moved,
    violations,
    body,
    adults: adults.length,
    adultPairs: checked,
    minimumSpacing: min,
    inspected,
    maxPositionError: maxDelta,
    bySpecies: info.bySpecies,
  })
  expect(before).toBe(repeat)
  expect(original.items.length).toBeGreaterThan(local.items.length)
  expect(outside.length).toEqual(local.items.length)
  expect(moved + violations + body).toBe(0)
  expect(checked).toBe((adults.length * (adults.length - 1)) / 2)
  expect(min).toBeGreaterThanOrEqual(o.spacing)
  expect(inspected).toBe(original.items.length)
  expect(maxDelta).toBeLessThan(0.05)
  terrain.dispose()
}, 30000)

it('measures rendered hoof vertices and the nearest pair of actual torso proxies', () => {
  const opts = herdSchema.parse({ ...herdPopulation, count: audit ? 24 : 4 })
  const herd = makeHerd(opts)
  const field = new GroundField(opts.terrain!)
  const routes = herdRoutes(opts)
  const skins = herd.root.children.map((item) => item.children[0] as T.SkinnedMesh)
  const samples = skins.map((m) => {
    const g = m.geometry
    const sole: number[] = []
    for (let i = 0; i < g.attributes.position.count; i++) {
      const joint = m.skeleton.bones[g.attributes.skinIndex.getX(i)]
      if (joint.userData.joint.endsWith('.hoof') && g.attributes.position.getZ(i) <= 1) sole.push(i)
    }
    return sole
  })
  const hz = audit ? 60 : 2
  let measured = 0,
    penetration = 0,
    excess = 0,
    location: unknown
  let nearest = Infinity,
    pairs = 0,
    overlaps = 0
  const p = vec(),
    q = vec()
  // The proxy is a swept 250 mm radius from the haunch to the shoulder.
  // Compute segment distance in plan view. Check crossing as well as endpoints.
  const spines = skins.map(() => ({ a: vec(), b: vec(), r: 0 }))
  const pointSegment = (p: T.Vector3, a: T.Vector3, b: T.Vector3) => {
    const x = b.x - a.x,
      y = b.y - a.y
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y)))
    return Math.hypot(a.x + x * t - p.x, a.y + y * t - p.y)
  }
  const orient = (a: T.Vector3, b: T.Vector3, c: T.Vector3) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  for (let i = 0; i <= 36 * hz; i++) {
    const t = i / hz
    herd.seek(t)
    herd.root.updateMatrixWorld(true)
    for (const [j, m] of skins.entries()) {
      const s = spines[j]
      s.a.set(0, -523, 970).applyMatrix4(m.matrixWorld)
      s.b.set(0, 450, 970).applyMatrix4(m.matrixWorld)
      s.r = routes[j].actor.scale * 250
      for (const k of samples[j]) {
        m.getVertexPosition(k, p)
        q.copy(p).applyMatrix4(m.matrixWorld)
        const depth = field.sample(q.x, q.y) - q.z
        if (depth > penetration) {
          penetration = depth
          location = { time: t, member: j, vertex: k }
        }
        if (depth > 5) excess++
        measured++
      }
    }
    for (let a = 0; a < skins.length; a++)
      for (let b = 0; b < a; b++) {
        const s = spines[a],
          r = spines[b]
        const cross =
          orient(s.a, s.b, r.a) * orient(s.a, s.b, r.b) < 0 &&
          orient(r.a, r.b, s.a) * orient(r.a, r.b, s.b) < 0
        const d =
          (cross
            ? 0
            : Math.min(
                pointSegment(s.a, r.a, r.b),
                pointSegment(s.b, r.a, r.b),
                pointSegment(r.a, s.a, s.b),
                pointSegment(r.b, s.a, s.b),
              )) -
          s.r -
          r.r
        nearest = Math.min(nearest, d)
        if (d < 0) overlaps++
        pairs++
      }
  }
  log('sole vertices', {
    hz,
    frames: 36 * hz + 1,
    count: skins.length,
    measured,
    penetration,
    excess,
    location,
    torsoProxyChecks: pairs,
    minimumProxyClearance: nearest,
    overlaps,
  })
  expect(measured).toBeGreaterThan(0)
  expect(pairs).toBe(((36 * hz + 1) * skins.length * (skins.length - 1)) / 2)
  expect(overlaps).toBe(0)
  expect(excess).toBe(0)
  expect(penetration).toBeLessThan(5)
  herd.dispose()
}, 60000)

it('samples all three displacement axes twice and at 20 arbitrary seeks', () => {
  const hz = 60
  const positions: [number, number, number][] = [
    [0, 0, 0],
    [451, 7634, 337],
    [12000, -7730, 6100],
    [96055, 11874, 12033],
  ]
  const amplitudes = [0, 5, 11, 25]
  const frame = (i: number) =>
    positions.flatMap((p, k) => windDisplacement(p, i / hz, 4 + 3 * Math.sin(i / 79), 225, amplitudes[k]))
  const rows = Array.from({ length: 30 * hz + 1 }, (_, i) => frame(i))
  let maximum = 0,
    maxMove = 0
  const check = (i: number) => {
    const v = frame(i)
    for (let j = 0; j < v.length; j++) {
      maximum = Math.max(maximum, Math.abs(rows[i][j] - v[j]))
      maxMove = Math.max(maxMove, Math.abs(v[j]))
    }
  }
  for (let i = 0; i < rows.length; i++) check(i)
  for (let i = 0; i < 20; i++) check((1547 * i + 901) % rows.length)
  // Time the CPU reference only. Reconstruct the same 20 shuffled frames
  // in repeated batches so timer resolution does not dominate each call.
  let timing: unknown
  if (audit) {
    const costs = []
    let checksum = 0
    for (let i = -1; i < 21; i++) {
      const started = performance.now()
      for (let j = 0; j < 100; j++)
        for (let k = 0; k < 20; k++) checksum += frame((1547 * k + 901) % rows.length)[3]
      if (i >= 0) costs.push((performance.now() - started) / 100)
    }
    costs.sort((a, b) => a - b)
    timing = {
      batches: costs.length,
      seriesPerBatch: 100,
      medianMs: costs[10],
      p95Ms: costs[19],
      peakMs: costs[20],
      minimumMs: costs[0],
      checksum,
    }
  }
  log('wind', {
    hz,
    frames: rows.length,
    repeats: 2,
    seeks: 20,
    maxComponentError: maximum,
    maxDisplacement: maxMove,
    cacheBytes: 0,
    timing,
  })
  expect(maximum).toBe(0)
  expect(maxMove).toBeGreaterThan(0)
})
it('mounts a GLB wind adapter without retaining materials or replacing unrelated skin shaders', () => {
  const root = new T.Group()
  const geo = new T.PlaneGeometry()
  geo.setAttribute('_flex', new T.Float32BufferAttribute([0, 2, 1, 1], 1))
  const material = new T.MeshStandardMaterial()
  const mesh = new T.Mesh(geo, material)
  mesh.userData.canopy = true
  root.add(mesh)
  const other = new T.Mesh(geo, material)
  root.add(other)
  const r = attachLivingWind(root, { speed: 1, direction: 225, gust: 0, keys: [{ time: 3, speed: 5 }] })
  expect(r.meshes).toBe(1)
  expect(mesh.material).not.toBe(material)
  expect(other.material).toBe(material)
  r.seek(1.5)
  const shader = {
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <opaque_fragment>',
    uniforms: {},
  }
  mesh.material.onBeforeCompile(
    shader as Parameters<typeof mesh.material.onBeforeCompile>[0],
    {} as T.WebGLRenderer,
  )
  expect(shader.vertexShader).toContain('_flex')
  const wind = (shader.uniforms as { livingWind: { value: T.Vector4 } }).livingWind
  expect(wind.value.z).toBeCloseTo(3)
  expect(wind.value.w).toBe(1.5)
  expect(mesh.customDepthMaterial).toBeTruthy()
  r.dispose()
  expect(mesh.material).toBe(material)
  expect(mesh.customDepthMaterial).toBeUndefined()
  expect(mesh.geometry.boundingSphere).toBeNull()
  material.dispose()
  geo.dispose()
})
