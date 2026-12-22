import * as T from 'three'
import { disposeOccurrence, poseCast, restoreCast, type Cast, type Occurrence } from '../living/runtime'
import { windAt } from '../living/schema'
import { windDisplacement } from '../living/nature/wind'
import type { Request, Surface } from './model'

// A worker owns these objects exclusively. Never seek the displayed rig or
// memoize a living surface using just its root matrix. Hands, morphs, loose
// clothing and wind can all move under a stationary root.
type Row = { mesh: T.Mesh; world: T.Matrix4; name: string }
type Counts = { actors: number; meshes: number; triangles: number; vertices: number }
const up = new T.Vector3(0, 1, 0)
function capsules(root: T.Object3D, select: string, rows: Row[]) {
  const p = new T.Vector3(),
    v = new T.Vector3()
  root.traverseVisible((b) => {
    if (!(b instanceof T.Bone) || !(b.parent instanceof T.Bone)) return
    const name = String(b.userData.semantic ?? b.name)
    if (!name.toLowerCase().includes(select) || /(Sole|Grip|eye|twist)/i.test(name)) return
    b.parent.getWorldPosition(p)
    b.getWorldPosition(v).sub(p)
    const length = v.length()
    if (length < 0.1) return
    const radius = /Chest|Spine|Pelvis/i.test(name)
      ? 125
      : /Head/i.test(name)
        ? 90
        : /Arm|Hand|Leg|Knee|Foot|Elbow/i.test(name)
          ? 48
          : Math.min(26, length * 0.2)
    const rule = new T.CapsuleGeometry(radius, length, 3, 8)
    const mesh = new T.Mesh(rule, proxyMaterial)
    const rotation = new T.Quaternion().setFromUnitVectors(up, v.clone().normalize())
    rows.push({
      mesh,
      world: new T.Matrix4().compose(p.clone().addScaledVector(v, 0.5), rotation, new T.Vector3(1, 1, 1)),
      name: 'Bone proxy • ' + name,
    })
  })
}
const proxyMaterial = new T.MeshBasicMaterial()
function component(m: T.Mesh, root: T.Group) {
  const parts: string[] = []
  for (let n: T.Object3D | null = m; n && n !== root.parent; n = n.parent) {
    const tag = n.userData.drive ?? n.name
    if (tag) parts.unshift(String(tag))
  }
  if (m.geometry.name) parts.push(m.geometry.name)
  const mat = Array.isArray(m.material) ? m.material[0] : m.material
  if (mat.name && !parts.includes(mat.name)) parts.push(mat.name)
  return parts.join(' / ').slice(-190) || 'Surface'
}

function posedRows(o: Occurrence, filter: string, exact: boolean) {
  const rows: Row[] = [],
    extra = new T.Box3()
  const root = o.instance.root
  const proxy = filter === '@bones' || filter.startsWith('@bones:')
  const plant = filter.startsWith('@plant:') ? filter.slice(7) : undefined
  if (proxy) capsules(root, filter.slice(7), rows)
  else
    root.traverseVisible((m) => {
      if (!(m instanceof T.Mesh) || m.userData.diagnostic) return
      const name = component(m, root)
      const land = o.source.recipe.kind === 'terrain' && !(m instanceof T.InstancedMesh)
      if (filter === '@land' && !land) return
      if (filter && filter !== '@land' && plant === undefined && !name.toLowerCase().includes(filter)) return
      if (m instanceof T.InstancedMesh) {
        if (!m.count) return
        const planting = m.userData.planting as string[] | undefined
        if (plant !== undefined && !planting) return
        // In a broad search the authored wind envelope of each entire tile
        // is conservative and does not expand all 50,000 ground plants.
        if (!exact && plant === undefined) {
          if (!m.boundingSphere) m.computeBoundingSphere()
          const sphere = m.boundingSphere!.clone().applyMatrix4(m.matrixWorld)
          extra.union(sphere.getBoundingBox(new T.Box3()))
          return
        }
        const matrix = new T.Matrix4()
        for (let i = 0; i < m.count; i++) {
          if (plant !== undefined && planting![i].toLowerCase() !== plant) continue
          m.getMatrixAt(i, matrix)
          rows.push({
            mesh: m,
            name: name + ' • ' + (planting?.[i] ?? i),
            world: new T.Matrix4().multiplyMatrices(m.matrixWorld, matrix),
          })
          if (rows.length > 20000)
            throw Error(
              'More than 20,000 placements on ' +
                o.source.id +
                '. Use @land or @plant:ID for an exact terrain sample.',
            )
        }
      } else if (plant === undefined) rows.push({ mesh: m, world: m.matrixWorld, name })
    })
  if (!rows.length && extra.isEmpty())
    throw Error(
      'No matching surface on ' + o.source.id + '. Inspect component names or change the surfaces filter.',
    )
  return { rows, extra, proxy }
}
function surface(
  o: Occurrence,
  request: Request,
  t: number,
  plane: T.Vector3 | undefined,
  counts: Counts,
): Surface {
  const { id } = o.source,
    exact = request.scope.meshIds.has(id)
  const { rows, extra, proxy } = posedRows(o, request.spec.surfaces?.[id]?.toLowerCase() ?? '', exact)
  let length = 0,
    faces = 0
  for (const { mesh: m } of rows) {
    const g = m.geometry
    length += g.attributes.position.count
    faces += g.index?.count ?? g.attributes.position.count
  }
  counts.actors++
  counts.vertices += length
  counts.meshes += rows.length
  counts.triangles += faces / 3
  if (counts.triangles > 700000 || counts.vertices > 2100000 || counts.meshes > 20000)
    throw Error(
      'More than 700,000 triangles, 2.1M vertices or 20,000 meshes in a single pose. Filter surfaces by name, @land, @plant:ID or @bones.',
    )
  const points = new Float64Array(exact ? length * 3 : 0),
    index = new Uint32Array(exact ? faces : 0)
  const v = new T.Vector3(),
    offset = new T.Vector3()
  const climate = request.doc.climate!
  const wind = windAt(climate, t)
  const components: NonNullable<Surface['components']> = []
  let cursor = 0,
    k = 0,
    floor = Infinity
  let foot: Surface['foot']
  const box = extra
  const x = new T.Vector3(),
    y = new T.Vector3(),
    z = new T.Vector3()
  for (const { mesh, world, name } of rows) {
    const g = mesh.geometry
    const flex = g.getAttribute('flex')
    const response =
      (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material)?.userData.wind?.response ?? 1
    if (flex) {
      world.extractBasis(x, y, z)
      x.normalize()
      y.normalize()
      z.normalize()
    }
    const n = g.attributes.position.count
    for (let i = 0; i < n; i++) {
      mesh.getVertexPosition(i, v)
      if (flex) {
        const p = v.clone().applyMatrix4(world)
        offset.fromArray(windDisplacement(p.toArray(), t, wind * response, climate.direction, flex.getX(i)))
        v.x += x.dot(offset)
        v.y += y.dot(offset)
        v.z += z.dot(offset)
      }
      v.applyMatrix4(world)
      if (!Number.isFinite(v.x + v.y + v.z))
        throw Error('Non-finite vertex on ' + id + ' / ' + name + ' at ' + t + ' s.')
      if (exact) v.toArray(points, (cursor + i) * 3)
      else box.expandByPoint(v)
    }
    if (exact) {
      const size = g.index?.count ?? n
      for (let j = 0; j < size; j++) {
        const point = cursor + (g.index?.getX(j) ?? j)
        index[k++] = point
        v.fromArray(points, point * 3)
        box.expandByPoint(v)
        if (plane && plane.dot(v) < floor) {
          floor = plane.dot(v)
          foot = { point: v.toArray(), component: name, face: Math.floor(j / 3) }
        }
      }
      components.push({ name, end: k / 3 })
    }
    if (proxy) g.dispose()
    cursor += n
  }
  if (box.isEmpty() || (exact && !faces)) throw Error('No measurable triangles for ' + id + '.')
  return { points, index, floor, box, open: true, components, foot }
}
export class LivingProbe {
  private key = ''
  private cast: Cast = new Map()
  private total = 0
  readonly samples: Counts[] = []
  async prepare(r: Request) {
    this.total = 0
    this.samples.length = 0
    const key = JSON.stringify(r.living?.map((s) => s.id))
    if (key !== this.key) {
      this.dispose()
      this.cast = await restoreCast(r.living, new T.Group())
      this.key = key
    }
    return this
  }
  sample(r: Request, time: number, poses: Map<string, T.Matrix4>, plane?: T.Vector3) {
    const t = r.spec.pose === 'setup' ? 0 : time
    const counts: Counts = { actors: 0, triangles: 0, meshes: 0, vertices: 0 }
    const selected = new Set(r.scope.selected)
    const surfaces = new Map<string, Surface>()
    poseCast(this.cast, t, r.doc.climate!, undefined, poses)
    for (const [id, o] of this.cast) if (selected.has(id)) surfaces.set(id, surface(o, r, t, plane, counts))
    this.total += counts.triangles
    if (this.total > 6000000)
      throw Error('More than six million sampled living triangles. Use a validation study.')
    this.samples.push(counts)
    return surfaces
  }
  dispose() {
    this.cast.forEach(disposeOccurrence)
    this.cast.clear()
    this.key = ''
  }
}
