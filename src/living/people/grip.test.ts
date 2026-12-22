import * as T from 'three'
import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parseDocument } from '../../core'
import {
  makeMechanism,
  makePerson,
  operatorMechanism,
  operatorPerson,
  mechanismSchema,
  personSchema,
} from './index'
import { windAt } from '../schema'
import { cameraAt } from '../../core/motion'
import { scaleBodies } from './scale'
import { vec } from './math'
const source = process.env.KINETIC_GRIP_PROJECT
const destination = process.env.KINETIC_GRIP_LOG
function fixture(height = 1780) {
  const doc = source && height === 1780 ? parseDocument(JSON.parse(readFileSync(source, 'utf8'))) : undefined
  const man = doc?.nodes.find((o) => o.living?.kind === 'person')
  const valve = doc?.nodes.find((o) => o.living?.kind === 'mechanism')
  if (doc && (!man || !valve || doc.motions.length > 0)) throw Error('Use an unmodified operator project')
  for (const entry of [man, valve])
    if (
      entry &&
      (entry.parentId ||
        entry.position.some((x) => x !== 0) ||
        entry.rotation.some((x) => x !== 0) ||
        entry.scale.some((x) => x !== 1))
    )
      throw Error('Shared-origin setup required')
  const person = personSchema.parse(
    man?.living?.options ?? scaleBodies.find((p) => p.height === height) ?? operatorPerson,
  )
  const mechanism = mechanismSchema.parse(valve?.living?.options ?? operatorMechanism)
  const body = makePerson(person),
    plant = makeMechanism(mechanism)
  const link = { mechanism, matrix: new T.Matrix4() }
  const wheel = plant.root.getObjectByName('V-17 • service wheel')!
  const rail = plant.root.getObjectByName('Rail grip')!
  const inverse = new T.Matrix4()
  const weather = doc?.climate
    ? { direction: doc.climate.direction, key: 'reference', sample: (t: number) => windAt(doc.climate!, t) }
    : undefined
  function pose(t: number) {
    body.seek(t, 0, link, weather)
    plant.seek(t, 0, undefined, 225, undefined, weather)
    body.root.updateMatrixWorld(true)
    plant.root.updateMatrixWorld(true)
    inverse.copy(wheel.matrixWorld).invert()
  }
  return { doc, person, mechanism, body, plant, wheel, rail, inverse, pose }
}

function layer(mesh: T.SkinnedMesh) {
  const { skinIndex: index, skinWeight: weight } = mesh.geometry.attributes
  return [...new Set(mesh.geometry.index!.array)].map((i) => {
    const bone = mesh.skeleton.bones[index.getComponent(i, weight.getX(i) >= weight.getY(i) ? 0 : 1)]
    const key = String(bone.userData.semantic)
    return { i, key, part: key.replace(/\d+$/, '') }
  })
}
// CPU visibility test. Render the actor by itself into the potential
// contact rectangle. Count only the outermost fragments that would be
// covered by the rail or rim, excluding the concealed palm and finger backs.
function visible(f: ReturnType<typeof fixture>, layers: Layer[], time: number, side: string) {
  if (!f.doc) return
  const c = cameraAt(f.doc, time)
  const camera = new T.PerspectiveCamera(c.fov, 16 / 9, 1, 1e6)
  camera.up.set(0, 0, 1)
  camera.position.set(...c.position)
  camera.lookAt(...c.target)
  camera.updateMatrixWorld(true)
  const k = 540 / Math.tan((c.fov * Math.PI) / 360)
  const screen = (p: T.Vector3) => {
    const a = p.clone().applyMatrix4(camera.matrixWorldInverse)
    const inverse = -1 / a.z
    return vec(960 + k * a.x * inverse, 540 - k * a.y * inverse, inverse)
  }
  let xmin = 1920,
    ymin = 1080,
    xmax = 0,
    ymax = 0
  for (const layer of layers)
    for (const { part, i } of layer.hand)
      if (part.startsWith(side)) {
        const v = screen(layer.points[i])
        if (v.z > 0) {
          xmin = Math.min(xmin, v.x)
          xmax = Math.max(xmax, v.x)
          ymin = Math.min(ymin, v.y)
          ymax = Math.max(ymax, v.y)
        }
      }
  xmin = Math.max(0, Math.floor(xmin))
  xmax = Math.min(1919, Math.ceil(xmax))
  ymin = Math.max(0, Math.floor(ymin))
  ymax = Math.min(1079, Math.ceil(ymax))
  if (xmin > xmax || ymin > ymax) return
  const width = xmax - xmin + 1
  const buffer = new Float64Array(width * (ymax - ymin + 1))
  const mask = new Uint8Array(buffer.length)
  for (const layer of layers) {
    const proj = layer.points.map(screen)
    const index = layer.mesh.geometry.index!.array
    const used = new Set(layer.hand.filter((v) => v.part.startsWith(side)).map((v) => v.i))
    for (let j = 0; j < index.length; j += 3) {
      const i = index[j],
        a = proj[i],
        b = proj[index[j + 1]],
        c = proj[index[j + 2]]
      const x0 = Math.max(xmin, Math.floor(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(xmax, Math.ceil(Math.max(a.x, b.x, c.x)))
      if (x0 > x1) continue
      const y0 = Math.max(ymin, Math.floor(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(ymax, Math.ceil(Math.max(a.y, b.y, c.y)))
      if (y0 > y1 || Math.min(a.z, b.z, c.z) <= 0) continue
      const u = b.x - a.x,
        v = b.y - a.y,
        r = c.x - a.x,
        s = c.y - a.y
      const area = u * s - v * r
      if (Math.abs(area) < 1e-8) continue
      const flag = used.has(i) ? 1 : 0
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - a.x,
            dy = y + 0.5 - a.y,
            px = (dx * s - dy * r) / area,
            py = (dy * u - dx * v) / area
          if (px < 0 || py < 0 || px + py > 1) continue
          const m = (y - ymin) * width + x - xmin
          const d = a.z + (b.z - a.z) * px + (c.z - a.z) * py
          if (d > buffer[m]) {
            buffer[m] = d
            mask[m] = flag
          }
        }
    }
  }
  let count = 0,
    touch = 0,
    deep = 0,
    max = 0
  const v = vec()
  for (let j = 0; j < mask.length; j++)
    if (mask[j]) {
      count++
      const x = xmin + (j % width) + 0.5,
        y = ymin + Math.floor(j / width) + 0.5
      v.set((x - 960) / k, (540 - y) / k, -1)
        .multiplyScalar(1 / buffer[j])
        .applyMatrix4(camera.matrixWorld)
      const d = side === 'Right' ? ring(v.applyMatrix4(f.inverse)) : bar(v, f.rail.position)
      if (d > 0) touch++
      if (d > 3) deep++
      max = Math.max(max, d)
    }
  return { count, touch, deep, max }
}
type Witness = { depth: number; time: number; part: string; vertex: number; layer: string }
const point = () => ({ depth: -Infinity, time: 0, part: '', vertex: 0, layer: '' })
function peak(previous: Witness, depth: number, time: number, part: string, vertex: number, layer: string) {
  if (previous.depth < depth) Object.assign(previous, { depth, time, part, vertex, layer })
}

const keys = [
  0, 2.4, 4, 6.15, 7.8, 8, 8.25, 8.4, 8.5, 9, 10.4, 11.3, 12, 12.25, 12.4, 12.55, 12.65, 12.7, 12.8, 12.82,
  13, 14, 16.3, 16.75, 18.3, 19.5, 21, 24.52, 24.65, 24.8, 25, 25.25, 26, 27, 27.25, 27.5, 27.75, 28, 29.6,
  32,
]
const detail = !!source || !!process.env.KINETIC_LIVING_AUDIT
type Layer = ReturnType<typeof layerView>
function layerView(mesh: T.SkinnedMesh) {
  const vertices = layer(mesh)
  const hand = vertices.filter((v) => /Hand|Thumb|Little|Index|Middle|Ring|Cuff/.test(v.part))
  const feet = vertices.filter((v) => /Foot|Toe/.test(v.part))
  const points = Array.from({ length: mesh.geometry.attributes.position.count }, () => vec())
  return { vertices, hand, feet, points, mesh }
}
const ring = (u: T.Vector3) => 17 - Math.hypot(Math.hypot(u.x, u.z) - 170, u.y)
const bar = (u: T.Vector3, at: T.Vector3) =>
  Math.min(19 - Math.hypot(u.x - at.x, u.z - at.z), u.y + 429, 386 - u.y)
const stepDepth = (u: T.Vector3) => {
  let depth = -u.z
  // Signed intrusion into the actual tread and nosing boxes. The larger
  // rectangular extents conservatively include their rounded edges.
  for (let i = 0; i < 3; i++) {
    const y = -1040 + i * 300,
      z = 180 * (i + 1)
    depth = Math.max(
      depth,
      Math.min(z - u.z, u.z - z + (i === 2 ? 80 : 46), i === 2 ? u.y + 590 : 150 - Math.abs(u.y - y)),
      Math.min(z + 1.5 - u.z, u.z - z + 29.5, 9 - Math.abs(u.y - y + 142)),
    )
    if (i < 2) {
      const j = Math.round((124 + y - u.y) / 33)
      if (j >= 0 && j <= 6)
        depth = Math.max(depth, Math.min(10 - Math.abs(u.y - (124 + y - j * 33)), 1.5 - Math.abs(u.z - z)))
    }
  }
  return depth
}
// The conservative reference tubes bound the whole motion. Independently
// locate the actual indexed polygons under every fingertip at full lock.
// This guards against a silent change to either radius or tube resolution.
function polygonDepth(f: ReturnType<typeof fixture>, glove: T.SkinnedMesh, witness: Record<string, Witness>) {
  const triangles = (mesh: T.Mesh, wheel: boolean) => {
    const p = mesh.geometry.attributes.position
    const positions = Array.from({ length: p.count }, (_, i) => vec().fromBufferAttribute(p, i))
    const ix = mesh.geometry.index!.array
    const keep = (v: T.Vector3) =>
      wheel
        ? Math.abs(ring(v)) < 0.001
        : Math.abs(Math.hypot(v.x - f.rail.position.x, v.z - f.rail.position.z) - 19) < 0.002 &&
          v.y > -430 &&
          v.y < 387
    const faces: T.Triangle[] = []
    for (let i = 0; i < ix.length; i += 3) {
      const a = positions[ix[i]],
        b = positions[ix[i + 1]],
        c = positions[ix[i + 2]]
      if (keep(a) && keep(b) && keep(c)) faces.push(new T.Triangle(a, b, c))
    }
    expect(faces.length).toBe(wheel ? 88 * 16 * 2 : 18 * 2)
    return faces
  }
  const rim = triangles(f.wheel.getObjectByName('V-17 • service wheel • Enamel') as T.Mesh, true)
  const rail = triangles(f.plant.root.getObjectByName('Steel access platform • Paint') as T.Mesh, false)
  const a = vec(),
    p = vec(),
    n = vec()
  return Object.fromEntries(
    Object.entries(witness).map(([name, s]) => {
      const right = name.startsWith('Right')
      glove.getVertexPosition(s.vertex, a)
      if (right) a.applyMatrix4(f.inverse)
      let depth = Infinity
      for (const tri of right ? rim : rail) {
        tri.closestPointToPoint(a, p)
        const distance = p.distanceTo(a)
        if (distance < Math.abs(depth)) depth = p.sub(a).dot(tri.getNormal(n)) >= 0 ? distance : -distance
      }
      return [name, depth]
    }),
  )
}

function audit(height = 1780) {
  const f = fixture(height)
  const layers: Layer[] = []
  f.body.root.traverse((n) => {
    if (n instanceof T.SkinnedMesh) layers.push(layerView(n))
  })
  const p = vec(),
    xyz = vec()
  const times = new Set(keys)
  const views = new Set(keys)
  if (detail) {
    for (let i = 0; i <= 1920; i++) times.add(i / 60)
    for (const shot of f.doc?.shots ?? [])
      for (const t of [shot.start, (shot.start + shot.end) / 2, shot.end]) {
        times.add(t)
        views.add(t)
      }
    for (const cue of f.person.cues ?? []) {
      times.add(cue.time)
      views.add(cue.time)
    }
  }
  const wheel = point(),
    rail = point(),
    nonHand = point(),
    hub = point(),
    spoke = point()
  const feet = { Left: point(), Right: point() }
  const grip14: Record<string, Witness> = {}
  const rows = []
  let frameCount = 0
  const axes = Array.from({ length: 5 }, (_, i) => {
    const a = ((i + 0.5) * Math.PI * 2) / 5
    return [Math.cos(a), Math.sin(a)]
  })
  for (const t of [...times].sort((a, b) => a - b)) {
    frameCount++
    f.pose(t)
    const right = point(),
      left = point()
    const full = views.has(t)
    for (const { mesh, vertices, hand, feet: sole, points } of layers) {
      const scan = full ? vertices : hand
      for (const { i, part } of scan) {
        const x = mesh.getVertexPosition(i, points[i])
        if (x.z < 1120 && !/Little|Thumb|Hand|Index|Middle|Ring/.test(part)) continue
        const glove = /Little|Thumb|Hand|Index|Middle|Ring/.test(part)
        const r = bar(x, f.rail.position)
        p.copy(x).applyMatrix4(f.inverse)
        const w = ring(p)
        peak(rail, r, t, part, i, mesh.name)
        peak(wheel, w, t, part, i, mesh.name)
        if (!glove) peak(nonHand, Math.max(r, w), t, part, i, mesh.name)
        if (glove) {
          const isLeft = part.startsWith('Left')
          peak(isLeft ? left : right, isLeft ? r : w, t, part, i, mesh.name)
          if (t === 14) peak((grip14[part] ??= point()), isLeft ? r : w, t, part, i, mesh.name)
        }
        if (Math.abs(p.x) < 235 && Math.abs(p.y) < 218 && Math.abs(p.z) < 235) {
          peak(hub, Math.min(53 - Math.hypot(p.x, p.z), p.y + 22, 50 - p.y), t, part, i, mesh.name)
          for (const [x, z] of axes) {
            const along = p.x * x + p.z * z
            const v = (along - 42) / 127
            peak(
              spoke,
              Math.min(
                18 - 7 * v - Math.hypot(p.x * z - p.z * x, p.y - 14 * (1 - v)),
                along - 42,
                169 - along,
              ),
              t,
              part,
              i,
              mesh.name,
            )
          }
        }
      }
      for (const { i, part } of sole) {
        const x = full ? points[i] : mesh.getVertexPosition(i, xyz)
        peak(feet[part.startsWith('Left') ? 'Left' : 'Right'], stepDepth(x), t, part, i, mesh.name)
      }
    }
    if (full)
      rows.push({
        time: t,
        left,
        right,
        wheelView: visible(f, layers, t, 'Right'),
        railView: visible(f, layers, t, 'Left'),
      })
  }
  f.pose(14)
  const indexed = polygonDepth(
    f,
    f.body.root.getObjectByName('Work leather and reinforcements') as T.SkinnedMesh,
    grip14,
  )
  const rigs = new Set<T.Skeleton>()
  for (const root of [f.body.root, f.plant.root])
    root.traverse((o) => {
      if (o instanceof T.SkinnedMesh) rigs.add(o.skeleton)
      if (o instanceof T.Mesh) {
        o.geometry.dispose()
        for (const material of [o.material].flat()) {
          material.map?.dispose()
          material.dispose()
        }
      }
    })
  for (const rig of rigs) rig.dispose()
  return { frames: frameCount, wheel, rail, nonHand, hub, spoke, feet, grip14, indexed, rows }
}
it('measures glove surface interaction on the physical service wheel and guard rail', () => {
  const report = audit()
  const variants = detail
    ? [1580, 1950].map((height) => {
        const { rows: _, ...data } = audit(height)
        return { height, ...data }
      })
    : []
  if (destination) writeFileSync(destination, JSON.stringify({ ...report, variants }, null, 2))
  for (const row of report.rows)
    for (const view of [row.wheelView, row.railView]) if (view) expect(view.deep).toBe(0)
  for (const item of [report, ...variants]) {
    expect(item.frames).toBeGreaterThan(32)
    expect(Object.keys(item.indexed).filter((part) => !part.endsWith('Hand'))).toHaveLength(10)
    for (const [part, d] of Object.entries(item.indexed))
      if (!part.endsWith('Hand')) {
        expect(d, part).toBeGreaterThan(0)
        expect(d, part).toBeLessThan(1)
      }
    for (const probe of [item.wheel, item.rail]) expect(probe.depth, JSON.stringify(probe)).toBeLessThan(2)
    for (const probe of [item.hub, item.spoke, item.nonHand])
      expect(probe.depth, JSON.stringify(probe)).toBeLessThan(0)
    for (const foot of Object.values(item.feet)) expect(foot.depth, JSON.stringify(foot)).toBeLessThan(2)
  }
}, 90000)
