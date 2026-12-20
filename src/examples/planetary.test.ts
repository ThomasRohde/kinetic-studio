import { loadSculta } from 'sculta-3d'
import { Mesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { applyCommands, createDocument, effectiveGeometry, evaluate, worldMatrices } from '../core'
import { compileGeometry } from '../geometry/compile'
import { planetary } from './planetary'

type Edge = [number, number, number, number]
type Point = [number, number]

// Slice the actual triangulated GLB perpendicular to the shafts. The profiles
// include the kernel's faceting and Boolean cuts, not theoretical pitch circles.
async function section(glb: ArrayBuffer) {
  const { scene } = await new GLTFLoader().parseAsync(glb, '')
  scene.updateMatrixWorld()
  const edges: Edge[] = []
  scene.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return
    const { index, attributes } = mesh.geometry
    const p = attributes.position
    const vertices = Array.from({ length: p.count }, (_, i) =>
      new Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).multiplyScalar(1000),
    )
    const get = (i: number) => vertices[index ? index.getX(i) : i]
    for (let i = 0; i < (index?.count ?? p.count); i += 3) {
      const cross: Point[] = []
      for (let j = 0; j < 3; j++) {
        const a = get(i + j),
          b = get(i + ((j + 1) % 3))
        if (a.y < 0 === b.y < 0) continue
        const t = -a.y / (b.y - a.y)
        cross.push([a.x + t * (b.x - a.x), -a.z - t * (b.z - a.z)])
      }
      if (cross.length === 2) {
        const [a, b] = cross
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-8) edges.push([...a, ...b])
      }
    }
  })
  expect(edges.length).toBeGreaterThan(100)
  return edges
}

// Transform into the line-of-centres frame. Keep the two engagement zones.
function zone(profile: Edge[], angle: number, offset: number, lo: number, hi: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const result: Edge[] = []
  for (const [x, y, u, v] of profile) {
    const a = offset + c * x - s * y,
      b = s * x + c * y,
      d = offset + c * u - s * v,
      e = s * u + c * v
    if (Math.max(a, d) >= lo && Math.min(a, d) <= hi) result.push([a, b, d, e])
  }
  return result
}

function distanceSq(x: number, y: number, a: number, b: number, c: number, d: number) {
  const dx = c - a,
    dy = d - b
  const projected = ((x - a) * dx + (y - b) * dy) / (dx * dx + dy * dy)
  const t = Math.max(0, Math.min(1, projected))
  return (a + dx * t - x) ** 2 + (b + dy * t - y) ** 2
}

function gap(left: Edge[], right: Edge[]) {
  let best = 1
  for (const [x, y, u, v] of left) {
    for (const [a, b, c, d] of right) {
      if (
        Math.max(x, u) + 1 < Math.min(a, c) ||
        Math.max(a, c) + 1 < Math.min(x, u) ||
        Math.max(y, v) + 1 < Math.min(b, d) ||
        Math.max(b, d) + 1 < Math.min(y, v)
      )
        continue
      const ax = u - x,
        ay = v - y,
        bx = c - a,
        by = d - b
      const det = ax * by - ay * bx
      if (det !== 0) {
        const s = ((a - x) * by - (b - y) * bx) / det
        const t = ((a - x) * ay - (b - y) * ax) / det
        if (s >= 0 && s <= 1 && t >= 0 && t <= 1) return 0
      }
      best = Math.min(
        best,
        distanceSq(x, y, a, b, c, d),
        distanceSq(u, v, a, b, c, d),
        distanceSq(a, b, x, y, u, v),
        distanceSq(c, d, x, y, u, v),
      )
    }
  }
  return Math.sqrt(best)
}

it('meshes the Atlas planetary train without tooth crossings through one full pitch', async () => {
  const doc = applyCommands(
    createDocument(),
    planetary().flatMap((b) => b.commands),
  )
  const engine = await loadSculta()
  const get = async (id: string) => {
    const node = doc.nodes.find((n) => n.id === id)!
    const result = compileGeometry(engine, effectiveGeometry(doc, node)!)
    return section(result.glb)
  }
  const [sun, planet, ring] = await Promise.all(['sun', 'planet-1', 'ring'].map(get))
  const minimum = [1, 1]
  const collisions = [0, 0]
  const maxRadius = (profile: Edge[]) =>
    Math.max(...profile.map(([x, y, u, v]) => Math.max(Math.hypot(x, y), Math.hypot(u, v))))
  const radii = [maxRadius(sun), maxRadius(planet), maxRadius(ring)]
  // Outside the x bands the disks cannot touch: sun and planets have at
  // most 26 mm radius. An edge of the internal ring lies beyond 70 mm.
  expect(radii[0]).toBeLessThan(26.01)
  expect(radii[1]).toBeLessThan(26.01)
  expect(ring.every(([x, y, u, v]) => distanceSq(0, 0, x, y, u, v) > 70 * 70)).toBe(true)
  // 120°/s at the sun and 30°/s at the carrier. At 1/6 s, the
  // 24T wheel has moved 15° in the carrier frame and the 72T ring 5°.
  for (let i = 0; i <= 120; i++) {
    const frame = evaluate(doc, i / 720)
    const input = frame.transforms.get('sun')!.rotation[2]
    const carrier = frame.transforms.get('carrier')!.rotation[2]
    expect(input).toBeCloseTo(i / 6, 8)
    expect(carrier).toBeCloseTo(input / 4, 8)
    expect(frame.transforms.get('ring')!.rotation[2]).toBeCloseTo(0, 8)
    const world = worldMatrices(doc, frame)
    const angle = (id: string) => Math.atan2(world.get(id)!.elements[1], world.get(id)!.elements[0])
    for (const id of ['planet-1', 'planet-2', 'planet-3']) {
      expect(frame.transforms.get(id)!.rotation[2]).toBeCloseTo(7.5 + carrier - input, 8)
      const [x, y] = world.get(id)!.elements.slice(12, 14)
      const bearing = Math.atan2(y, x),
        r = Math.hypot(x, y)
      expect(r).toBeCloseTo(48, 6)
      const wheel = angle(id) - bearing
      const near = gap(zone(sun, angle('sun') - bearing, 0, 20, 28), zone(planet, wheel, r, 20, 28))
      const far = gap(zone(ring, angle('ring') - bearing, 0, 67, 76), zone(planet, wheel, r, 67, 76))
      for (const [pair, d] of [near, far].entries()) {
        minimum[pair] = Math.min(minimum[pair], d)
        if (!d) collisions[pair]++
      }
    }
  }
  expect(collisions).toEqual([0, 0])
  // Bound relative motion from the nearest sample by the sum of the two
  // maximum angular speeds times their radii in the carrier frame.
  const halfStep = Math.PI / 180 / 1440
  const swept = [(90 * radii[0] + 90 * radii[1]) * halfStep, (90 * radii[1] + 30 * radii[2]) * halfStep]
  for (const [pair, distance] of minimum.entries()) {
    expect(distance).toBeGreaterThan(swept[pair])
    expect(distance).toBeLessThan(1)
  }
}, 20000)
