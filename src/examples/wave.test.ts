import { loadSculta } from 'sculta-3d'
import { Mesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { expect, it } from 'vitest'
import { applyCommands, createDocument, effectiveGeometry, evaluate, worldMatrices } from '../core'
import { compileGeometry } from '../geometry/compile'
import { geometryKey } from '../geometry/source'
import { wave } from './wave'

const doc = wave().reduce((d, batch) => applyCommands(d, batch.commands), createDocument())
const vanes = doc.nodes.filter((n) => n.parentId === 'ribbon')

it('phases forty-five linked vanes around the keyed spindle and returns to the first pose', () => {
  expect(vanes).toHaveLength(45)
  expect(vanes.slice(1).every((v) => v.sourceId === vanes[0].id)).toBe(true)
  expect(new Set(vanes.map((v) => v.material?.color)).size).toBe(45)
  expect(doc.timeline).toMatchObject({ duration: 8, loop: true })
  const start = worldMatrices(doc),
    end = worldMatrices(doc, evaluate(doc, doc.timeline.duration))
  for (const [id, matrix] of start) {
    const final = end.get(id)!.elements
    expect(
      matrix.elements.every((x, i) => Math.abs(x - final[i]) < 1e-8),
      id,
    ).toBe(true)
  }
  for (const t of [0, 2, 4.75, 7.99]) {
    const frame = evaluate(doc, t)
    const phase = frame.transforms.get('drive')!.rotation[0]
    expect(phase).toBeCloseTo(t * 45, 8)
    for (const [i, v] of vanes.entries()) {
      const pose = frame.transforms.get(v.id)!
      expect(pose.rotation[0]).toBeCloseTo(72 * Math.sin(((phase + 138 - (i * 570) / 44) * Math.PI) / 180), 7)
      expect(pose.rotation.slice(1)).toEqual([0, 0])
      expect(pose.position).toEqual(v.position)
    }
  }
})

it('machines clean solids with axial separation and room for the full rotor sweep', async () => {
  const engine = await loadSculta()
  const solids = new Map<string, ReturnType<typeof compileGeometry>>()
  const parts = new Map<string, ReturnType<typeof compileGeometry>>()
  for (const n of doc.nodes) {
    const geometry = effectiveGeometry(doc, n)
    if (!geometry) continue
    const key = geometryKey(geometry)
    const result = solids.get(key) ?? compileGeometry(engine, geometry)
    expect(result.diagnostics.watertight, n.id).toBe(true)
    expect(result.diagnostics.warnings, n.id).toEqual([])
    solids.set(key, result)
    parts.set(n.id, result)
  }
  expect(solids.size).toBeLessThan(20)

  // Each vane and its hardware move only around X. Their X intervals stay
  // disjoint for all angles, including when two neighbours pass upright.
  const extent = (id: string) => parts.get(id)!.diagnostics.size[0] / 2
  const half = Math.max(...['vane-01', 'rivet-01', 'collar-01'].map(extent))
  for (let i = 1; i < vanes.length; i++) {
    expect(vanes[i].position[0] - vanes[i - 1].position[0] - 2 * half).toBeCloseTo(0.125, 5)
  }
  const world = worldMatrices(doc)
  const east = world.get('east')!.elements[12]
  const end = vanes.at(-1)!.position[0] + half
  // The thrust faces are asymmetric. Their inboard faces touch the last
  // collar and the outboard faces touch the knurled dial.
  const bush = parts.get('east-bush')!.diagnostics
  expect(east + bush.min[0]).toBeCloseTo(end, 5)
  expect(east + bush.max[0]).toBeCloseTo(world.get('head')!.elements[12] - extent('head'), 5)
  expect(world.get('head-cap')!.elements[12] - extent('head-cap')).toBeCloseTo(extent('drive'), 5)

  // Measure the farthest point on the actual triangulated swept bodies.
  // glTF is Y-up in metres. The shaft remains parallel to X.
  const shaftZ = world.get('drive')!.elements[14]
  const railTop = world.get('rails')!.elements[14] + parts.get('rails')!.diagnostics.max[2]
  const stripeTop = world.get('piping')!.elements[14] + parts.get('piping')!.diagnostics.max[2]
  const loader = new GLTFLoader()
  let radius = 0
  for (const id of ['vane-01', 'rivet-01', 'collar-01']) {
    const { scene } = await loader.parseAsync(parts.get(id)!.glb, '')
    scene.updateMatrixWorld()
    scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return
      const p = mesh.geometry.attributes.position
      for (let i = 0; i < p.count; i++) {
        const point = new Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld)
        radius = Math.max(radius, 1000 * Math.hypot(point.y, point.z))
      }
    })
  }
  // Each pair of adjacent collars seats on opposite faces of a thrust washer.
  const shims = doc.nodes.filter((n) => n.parentId === 'washers')
  expect(shims).toHaveLength(vanes.length - 1)
  for (let i = 1; i < vanes.length; i++) {
    const shim = shims[i - 1]
    const x = world.get(shim.id)!.elements[12]
    expect(x - extent(shim.id)).toBeCloseTo(vanes[i - 1].position[0] + half, 5)
    expect(x + extent(shim.id)).toBeCloseTo(vanes[i].position[0] - half, 5)
  }
  expect(radius).toBeGreaterThan(49)
  // Rails centred at ±29 mm, at most 8 mm wide.
  const safeRadius = Math.hypot(25, shaftZ - Math.max(railTop, stripeTop))
  expect(safeRadius - radius).toBeGreaterThan(5)
}, 15_000)
