import * as T from 'three'
import { rigLayers, weightLayer } from './rig'
import type { Cast } from '../../living/runtime'
import { accents, swatch, type Drawing, type Plane } from './group'
import type { restoreSnapshot } from '../snapshot'
import type { Lighting } from '../../core/schema'

type Model = ReturnType<typeof restoreSnapshot>
const planeOf = (p: Plane) => new T.Plane(new T.Vector3(...p.normal).normalize(), -p.offsetMm)
export function inspectionLighting(settings: Drawing | undefined, lighting: Lighting) {
  if (!settings) return lighting
  const flat = ['wireframe', 'materials', 'normals', 'weights'].includes(settings.mode)
  if (flat) return { ...lighting, shadows: false, bloom: undefined, rendering: undefined }
  if (settings.mode === 'shaded' || settings.mode === 'shadedWire') return lighting
  return { ...lighting, bloom: undefined }
}

/** Install transient passes only on the private, cached photo model. Undo
 * every mutation before the next request, including an aborted sheet. */
export function drawInspection(renderer: T.WebGLRenderer, model: Model, plan: Drawing, cast?: Cast) {
  const layers = rigLayers(cast, plan)
  const before = renderer.clippingPlanes
  const owned = new Map<string, T.Material>()
  const undo: (() => void)[] = []
  const touched = new Set<T.Material>()
  const section = plan.section ? planeOf(plan.section) : undefined
  const datum = plan.datum ? planeOf(plan.datum) : undefined
  const overlays = new T.Group()
  const relevant: T.Mesh[] = []
  const keep = (name: string, make: () => T.Material) => {
    if (!owned.has(name)) owned.set(name, make())
    return owned.get(name)!
  }
  const shade = (key: string, color: string) =>
    keep(key, () => new T.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.04 }))
  const neutral = (name: string, color: string) =>
    keep(name, () => new T.MeshBasicMaterial({ color, toneMapped: false }))
  const { mode, context, ghostOpacity, primary, secondary } = plan
  function select(m: T.Material, role: number) {
    if (mode === 'materials') {
      const id = m.name || 'Default'
      return neutral('id/' + id, swatch(id))
    }
    if (mode === 'normals') return keep('normal', () => new T.MeshNormalMaterial())
    if (mode === 'wireframe')
      return keep(
        'wire',
        () => new T.MeshBasicMaterial({ wireframe: true, color: '#b6e4f6', toneMapped: false }),
      )
    if (mode === 'clay') return shade('clay', accents.neutral)
    if (mode === 'highlight' || mode === 'clearance')
      return role === 2 ? shade('peer', accents.peer) : shade('focus', accents.focus)
    return m
  }
  function decorate(m: T.Material, wire: boolean) {
    if (touched.has(m)) return
    touched.add(m)
    const { side, polygonOffset, polygonOffsetFactor, polygonOffsetUnits } = m
    if (wire) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
    if (section) {
      m.side = T.DoubleSide
      m.needsUpdate = true
    }
    undo.push(() => {
      Object.assign(m, { side, polygonOffset, polygonOffsetFactor, polygonOffsetUnits })
      if (section) m.needsUpdate = true
    })
  }
  function clearOverlays() {
    for (const child of overlays.children) {
      if (child instanceof T.LineSegments || child instanceof T.Points) {
        child.geometry.dispose()
        for (const m of [child.material].flat()) m.dispose()
      }
    }
    overlays.clear()
  }
  function restore() {
    clearOverlays()
    overlays.removeFromParent()
    renderer.clippingPlanes = before
    for (const reset of undo) reset()
    for (const m of owned.values()) m.dispose()
    renderer.shadowMap.needsUpdate = true
  }
  try {
    if (section) renderer.clippingPlanes = [section]
    model.root.add(overlays)
    for (const row of [...model.meshes, ...layers.rows]) {
      const mesh = row.mesh as T.Mesh
      const { material, castShadow, receiveShadow, visible, renderOrder } = mesh
      const role = primary.has(row.owner) ? 1 : secondary.has(row.owner) ? 2 : 0
      if (!role && context === 'show') continue
      undo.push(() => Object.assign(mesh, { material, castShadow, receiveShadow, visible, renderOrder }))
      if (!role) {
        if (context === 'hide') {
          mesh.visible = false
          continue
        }
        mesh.material = keep(
          'ghost',
          () =>
            new T.MeshBasicMaterial({
              color: '#a1b6c8',
              transparent: true,
              opacity: ghostOpacity,
              depthWrite: false,
              toneMapped: false,
              side: T.FrontSide,
            }),
        )
        mesh.castShadow = mesh.receiveShadow = false
        mesh.renderOrder = -5
        continue
      }
      relevant.push(mesh)
      const wire = mode === 'shadedWire'
      const index = mesh instanceof T.SkinnedMesh ? layers.weights.get(mesh) : undefined
      mesh.material =
        index !== undefined
          ? keep('joint/' + index, () => weightLayer(index))
          : mode === 'weights'
            ? neutral('nonSkin', '#202735')
            : Array.isArray(material)
              ? material.map((m) => select(m, role))
              : select(material, role)
      if (section || wire) for (const m of [mesh.material].flat()) decorate(m, wire)
      if (wire) {
        const overlay =
          mesh instanceof T.SkinnedMesh || mesh instanceof T.InstancedMesh
            ? mesh.clone(false)
            : new T.Mesh(mesh.geometry)
        overlay.material = keep(
          'over',
          () =>
            new T.MeshBasicMaterial({
              color: '#0a1622',
              transparent: true,
              opacity: 0.46,
              wireframe: true,
              depthWrite: false,
              toneMapped: false,
            }),
        )
        overlay.position.set(0, 0, 0)
        overlay.quaternion.identity()
        overlay.scale.setScalar(1)
        overlay.matrix.identity()
        overlay.castShadow = overlay.receiveShadow = false
        overlay.morphTargetInfluences = mesh.morphTargetInfluences
        overlay.frustumCulled = false
        overlay.renderOrder = 10
        mesh.add(overlay)
        undo.push(() => {
          overlay.removeFromParent()
          if (overlay instanceof T.InstancedMesh) overlay.dispose()
        })
      }
    }
  } catch (e) {
    restore()
    throw e
  }
  return {
    restore,
    pose: () => {
      if (!section && !datum && !plan.witness && mode !== 'skeleton') return
      clearOverlays()
      layers.pose(overlays)
      const bounds = new T.Box3()
      for (const mesh of relevant) bounds.expandByObject(mesh)
      const length = Math.max(1, bounds.getSize(new T.Vector3()).length())
      if (plan.witness) {
        // Use constant screen-space dots and a hairline for the two witness
        // points. They mark a sample, not the physical extent of an overlap.
        const pair = plan.witness.map((pos) => new T.Vector3(...pos))
        const g = new T.BufferGeometry().setFromPoints(pair)
        const link = new T.LineSegments(
          g,
          new T.LineBasicMaterial({
            color: '#fff6dc',
            toneMapped: false,
            depthTest: false,
            depthWrite: false,
            transparent: true,
          }),
        )
        link.renderOrder = 48
        overlays.add(link)
        for (const [color, size] of [
          ['#21252e', 15],
          ['#fffad4', 11],
          [accents.cut, 7],
        ] as const) {
          const points = new T.Points(
            new T.BufferGeometry().setFromPoints(pair),
            new T.PointsMaterial({
              color,
              size,
              sizeAttenuation: false,
              toneMapped: false,
              depthTest: false,
              depthWrite: false,
              transparent: true,
            }),
          )
          points.renderOrder = 70 - size
          overlays.add(points)
        }
      }
      if (datum) {
        const grid = new T.GridHelper(length * 1.6, 20, accents.datum, accents.datum)
        grid.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), datum.normal)
        datum.projectPoint(bounds.getCenter(new T.Vector3()), grid.position)
        grid.material.transparent = true
        grid.material.opacity = 0.55
        grid.material.depthWrite = false
        grid.material.toneMapped = false
        overlays.add(grid)
      }
      if (section) {
        const edges = sectionEdges(relevant, section)
        if (edges.length) {
          const g = new T.BufferGeometry()
          g.setAttribute('position', new T.Float32BufferAttribute(edges, 3))
          const contour = new T.LineSegments(
            g,
            new T.LineBasicMaterial({ color: accents.cut, toneMapped: false }),
          )
          contour.position.copy(section.normal).multiplyScalar(length * 1e-6)
          contour.renderOrder = 30
          overlays.add(contour)
        }
      }
      overlays.updateMatrixWorld(true)
    },
  }
}

/** Intersect the actual posed triangles. A point on the clipping plane
 * belongs to its kept half so coplanar faces do not fill with diagonals. */
export function sectionEdges(meshes: T.Mesh[], plane: T.Plane) {
  const edges: number[] = []
  const points = [new T.Vector3(), new T.Vector3(), new T.Vector3()]
  const distances = [0, 0, 0]
  const local = new T.Plane(),
    inverse = new T.Matrix4(),
    point = new T.Vector3()
  for (const mesh of meshes) {
    const g = mesh.geometry as T.BufferGeometry
    if (!g.boundingBox) g.computeBoundingBox()
    const world = new T.Matrix4(),
      instance = new T.Matrix4()
    const n = mesh instanceof T.InstancedMesh ? mesh.count : 1
    for (let s = 0; s < n; s++) {
      world.copy(mesh.matrixWorld)
      if (mesh instanceof T.InstancedMesh) {
        mesh.getMatrixAt(s, instance)
        world.multiply(instance)
      }
      local.copy(plane).applyMatrix4(inverse.copy(world).invert())
      if (
        !(mesh instanceof T.SkinnedMesh) &&
        !mesh.morphTargetInfluences &&
        !local.intersectsBox(g.boundingBox!)
      )
        continue
      const a = g.attributes.position
      const index = g.index,
        count = index?.count ?? a.count
      for (let i = 0; i < count; i += 3) {
        for (let j = 0; j < 3; j++) {
          mesh.getVertexPosition(index?.getX(i + j) ?? i + j, points[j])
          distances[j] = local.distanceToPoint(points[j])
        }
        if (distances[0] >= 0 === distances[1] >= 0 && distances[1] >= 0 === distances[2] >= 0) continue
        for (let j = 0; j < 3; j++) {
          const next = (j + 1) % 3
          if (distances[j] < 0 === distances[next] < 0) continue
          point
            .lerpVectors(points[j], points[next], distances[j] / (distances[j] - distances[next]))
            .applyMatrix4(world)
          edges.push(point.x, point.y, point.z)
        }
        if (edges.length > 6 * 120000)
          throw Error('The cut exceeds 120,000 edge segments. Isolate fewer parts or move the plane.')
      }
    }
  }
  return edges
}
