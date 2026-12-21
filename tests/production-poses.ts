import * as T from 'three'
import { parseDocument, evaluate, worldMatrices } from '../src/core'
import { socketMatrix } from '../src/mechanics/solve'
import { partMatrix, socketWorld, type Rig } from '../runtime/kinetic'
import { followCamera, Player } from '../runtime/motion'

const peak = () => ({ value: 0, t: -1, id: '' })
function update(p: ReturnType<typeof peak>, value: number, t: number, id: string) {
  if (!Number.isFinite(value)) throw Error('Nonfinite pose of ' + id + ' at ' + t)
  if (value > p.value) Object.assign(p, { value, t, id })
}
const direction = (a: T.Vector3, b: T.Vector3) => T.MathUtils.radToDeg(a.angleTo(b))

/** Reopen actual browser outputs, including all embedded textures, and seek
 * using the unmodified external player. Source evaluation supplies only
 * reference values. No fitting or animation-export code is used here. */
export function comparePoses(source: string, rig: Rig) {
  const d = parseDocument(source)
  const nodes = new Map(d.nodes.map((n) => [n.id, n]))
  const hidden = new Set(
    d.nodes
      .filter((n) => {
        for (
          let item: typeof n | undefined = n;
          item;
          item = item.parentId ? nodes.get(item.parentId) : undefined
        )
          if (!item.visible) return true
        return false
      })
      .map((n) => n.id),
  )
  for (const id of hidden) if (rig.origins.has(id)) throw Error('Hidden frame present in viewer ' + id)
  // Count every occurrence in the independent loader. Shared GPU buffers may
  // occur more than once. Every visible triangle must have exactly one owner.
  const faces = new Map<string, number>()
  for (const { geometry, ranges } of rig.surfaces) {
    let next = 0
    for (const [id, , , start, count] of ranges) {
      if (start !== next || hidden.has(id)) throw Error('Unexpected face range on ' + id)
      faces.set(id, (faces.get(id) ?? 0) + count)
      next += count
    }
    if (3 * next !== (geometry.index ?? geometry.attributes.position).count)
      throw Error('Incomplete face mapping in loaded file')
  }
  const solids = d.nodes.filter((n) => n.sourceId || n.geometry)
  const missing = solids.filter((n) => !hidden.has(n.id) && !faces.has(n.id))
  if (missing.length) throw Error('Missing solid ' + missing[0].id)
  const triangles = [...faces.values()].reduce((a, b) => a + b, 0)
  // Of the three examples only FIELD UNIT hides a solid, a mirrored
  // instance whose source is visible. Studio validates even hidden parts.
  let hiddenTriangles = 0
  for (const n of solids)
    if (hidden.has(n.id)) {
      const count = n.sourceId && faces.get(n.sourceId)
      if (!count) throw Error('Cannot account for hidden source of ' + n.id)
      hiddenTriangles += count
    }
  const { fps, duration } = d.timeline
  const samples = new Set<number>([duration, 0])
  for (let i = 1; i < fps * duration; i++) samples.add(i / fps)
  for (const motion of d.motions)
    if (motion.kind === 'keys') for (const key of motion.keys) samples.add(key.time)
  for (const shot of d.shots ?? [])
    for (const dt of [-0.00001, 0, 0.00001]) if (shot.start + dt >= 0) samples.add(shot.start + dt)
  let seed = 230
  for (let i = 0; i < 97; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    samples.add((duration * seed) / 4294967296)
  }
  const axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)]
  const basis = new T.Matrix4().makeRotationX(-Math.PI / 2).scale(new T.Vector3().setScalar(0.001))
  const player = new Player(rig)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    expected = new T.Matrix4()
  const ref = new T.PerspectiveCamera(),
    camera = new T.PerspectiveCamera()
  const mm = (m: T.Matrix4, n: T.Matrix4) =>
    1000 * a.setFromMatrixPosition(m).distanceTo(b.setFromMatrixPosition(n))
  const peakMm = peak(),
    peakAxis = peak(),
    peakOffset = peak(),
    socketMm = peak(),
    socketDeg = peak()
  const cameraMm = peak(),
    cameraDeg = peak(),
    lensDeg = peak()
  let parts = 0,
    pins = 0
  const issues: string[] = []
  try {
    for (const t of samples) {
      player.seek(t)
      const frame = evaluate(d, t)
      for (const row of frame.mechanics ?? []) if (row.status !== 'ok') issues.push(row.id + ' at ' + t)
      const world = worldMatrices(d, frame)
      for (const [id, m] of world) {
        if (hidden.has(id)) continue
        expected.multiplyMatrices(basis, m)
        const actual = partMatrix(rig, id)
        update(peakMm, mm(actual, expected), t, id)
        for (const v of axes) {
          update(
            peakAxis,
            direction(a.copy(v).transformDirection(expected), b.copy(v).transformDirection(actual)),
            t,
            id,
          )
          const aa = a.copy(v).multiplyScalar(10).applyMatrix4(expected)
          const bb = b.copy(v).multiplyScalar(10).applyMatrix4(actual)
          update(peakOffset, 1000 * aa.distanceTo(bb), t, id)
        }
        parts++
      }
      for (const pin of d.attachments ?? []) {
        const pos = socketMatrix(pin, world.get(pin.targetId)!).premultiply(basis)
        const mapped = socketWorld(rig, pin.id)
        update(socketMm, a.setFromMatrixPosition(pos).distanceTo(mapped.position) * 1000, t, pin.id)
        update(socketDeg, direction(a.fromArray(pin.axis).transformDirection(pos), mapped.axis), t, pin.id)
        pins++
      }
      ref.position.fromArray(frame.camera.position).applyMatrix4(basis)
      ref.lookAt(a.fromArray(frame.camera.target).applyMatrix4(basis))
      ref.updateMatrixWorld()
      if (!followCamera(camera, rig.camera, rig.model.timing, t))
        throw Error('Expected the authored perspective lens')
      camera.updateMatrixWorld()
      update(cameraMm, mm(ref.matrixWorld, camera.matrixWorld), t, 'camera')
      update(
        cameraDeg,
        T.MathUtils.radToDeg(ref.quaternion.angleTo(camera.quaternion.clone().normalize())),
        t,
        'camera',
      )
      update(lensDeg, Math.abs(camera.fov - frame.camera.fov), t, 'camera')
    }
    const maps = new Set<T.Texture>()
    let normalMapped = 0
    for (const { mesh, geometry } of rig.surfaces)
      for (const m of [mesh.material].flat()) {
        if (m instanceof T.MeshStandardMaterial && m.normalMap) {
          const { normal, tangent, position } = geometry.attributes
          if (!tangent || tangent.count !== position.count || m.normalScale.y < 0)
            throw Error('Incomplete tangent chart')
          normalMapped++
          for (let i = 0; i < tangent.count; i++) {
            a.fromBufferAttribute(normal, i)
            b.fromBufferAttribute(tangent, i)
            if (!(
              Math.abs(a.dot(b)) < 0.00001 &&
              Math.abs(b.length() - 1) < 0.00001 &&
              Math.abs(tangent.getW(i)) === 1
            ))
              throw Error('Invalid tangent frame on ' + mesh.name)
          }
        }
        for (const item of Object.values(m))
          if (item instanceof T.Texture) {
            if (!item.image?.width || !item.image.height) throw Error('Missing texture pixels')
            maps.add(item)
          }
      }
    return {
      name: d.name,
      samples: samples.size,
      nodes: d.nodes.length - hidden.size,
      omittedHidden: [...hidden],
      visibleSolids: faces.size,
      validatedSolids: solids.length,
      triangles,
      hiddenTriangles,
      shots: d.shots?.length,
      parts,
      pins,
      issues,
      maps: maps.size,
      normalMapped,
      peakMm,
      peakAxis,
      peakOffset,
      socketMm,
      socketDeg,
      cameraMm,
      cameraDeg,
      lensDeg,
    }
  } finally {
    player.dispose()
  }
}
