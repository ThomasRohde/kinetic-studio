import * as T from 'three'
import { loadGameAsset, partMatrix, socketWorld, type Rig, type GameInstance } from '../../runtime/game'
import { shapes, proxyWorld } from '../../runtime/spatial'
import { invalid } from '../core/errors'
import type { ProductionRequest } from '../production/contract'
import type { Job } from '../production/jobs'
import { digest } from '../production/transfer'
import { loadGameClip } from '../../runtime/game'

export const units = {
  source: 'owner-local Z-up mm · XYZ degrees',
  world: 'Y-up metres · column-major matrices',
  dimensions: 'full local shape size in Y-up metres, before owner scale',
  halfExtents: 'half local shape size in Y-up metres',
  bounds: 'world AABB in metres',
  capsule: 'length between spherical cap centers',
}
export function ownerInfo(rig: Rig, id: string) {
  const part = rig.parts.get(id)
  if (!part) invalid('Unknown exported owner ' + id)
  const m = partMatrix(rig, id)
  const s = part.semantic
  const point = new T.Vector3(...(s?.point ?? [0, 0, 0])).applyMatrix4(m)
  const axis = s?.jointAxis ? new T.Vector3(...s.jointAxis).transformDirection(m) : undefined
  const bindings = rig.model.actions?.filter((a) => a.bindings.some((b) => b.partId === id)).map((a) => a.id)
  const sockets = rig.model.sockets
    .filter((a) => a.targetId === id)
    .map((a) => {
      const w = socketWorld(rig, a.id)
      return { id: a.id, role: a.role, position: w.position.toArray(), direction: w.axis.toArray() }
    })
  return {
    id,
    parentId: part.parentId,
    sourceId: part.sourceId,
    name: part.name,
    role: s?.role,
    interactionId: s?.interactionId,
    matrix: m.toArray(),
    origin: new T.Vector3().setFromMatrixPosition(m).toArray(),
    pivot: part.rest.pivot,
    point: point.toArray(),
    axis: axis?.toArray(),
    sockets: sockets.slice(0, 12),
    socketCount: sockets.length,
    bindings,
    membership: rig.model.groups
      ?.filter((g) => g.ids.includes(id))
      .map((g) => g.id)
      .slice(0, 12),
    retained: rig.anchors.has(id),
  }
}
export function shapeRows(rig: Rig, id?: string) {
  return shapes(rig)
    .filter((p) => !id || p.id === id)
    .map((p) => {
      const c = proxyWorld(rig, p)
      return {
        ...p,
        matrix: c.matrix.toArray(),
        center: c.center.toArray(),
        dimensions: c.dimensions?.toArray(),
        halfExtents: c.halfExtents?.toArray(),
        bounds: [c.bounds.min.toArray(), c.bounds.max.toArray()],
        straightLength: c.straightLength,
        corners: c.corners.map((v) => v.toArray()),
      }
    })
}
export function surfaceRows(rig: Rig, id?: string) {
  const rows = []
  rig.asset.scene.updateWorldMatrix(true, true)
  for (const [index, s] of rig.surfaces.entries()) {
    const { mesh } = s
    const ranges = s.ranges
    if (id && !ranges.some((r) => r[0] === id)) continue
    const geo = s.geometry
    if (!geo.boundingBox) geo.computeBoundingBox()
    const bounds =
      mesh instanceof T.InstancedMesh ? (mesh.computeBoundingBox(), mesh.boundingBox!) : geo.boundingBox!
    const b = bounds.clone().applyMatrix4(mesh.matrixWorld)
    for (const [i, r] of ranges.entries()) {
      if (id && r[0] !== id) continue
      rows.push({
        owner: r[0],
        draw: index,
        instance: s.instances ? i : undefined,
        range: r,
        material: [mesh.material]
          .flat()
          .map((m) => m.name)
          .join(' · '),
        cullingBounds: [b.min.toArray(), b.max.toArray()],
      })
    }
  }
  return rows
}
export function requiredReasons(rig: Rig, id: string, job: Job) {
  const s = rig.parts.get(id)?.semantic
  const reasons = []
  if (s?.independent) reasons.push('Independent')
  if (s?.role || s?.point || s?.interactionId || s?.jointAxis) reasons.push('Interaction or role')
  if (s?.lod === 'preserve') reasons.push('Preserved detail')
  if (s?.collision && s.collision !== 'none') reasons.push('Collider')
  if (rig.model.sockets.some((a) => a.targetId === id)) reasons.push('Socket')
  if (rig.model.actions?.some((a) => a.bindings.some((b) => b.partId === id))) reasons.push('Action binding')
  for (const field of ['separateIds', 'preserveIds'] as const) {
    const ids = job.options[field]
    if (Array.isArray(ids) && ids.includes(id))
      reasons.push(field === 'separateIds' ? 'Separate draw' : 'Preserve detail')
  }
  if (!reasons.length && rig.anchors.has(id)) reasons.push('Transform or ancestor')
  if (!reasons.length) reasons.push('Rigid batch')
  return reasons
}

function page<T>(all: T[], { offset = 0, limit = 12 }: ProductionRequest) {
  const n = Math.min(limit, 24)
  return {
    items: all.slice(offset, offset + n),
    offset,
    total: all.length,
    nextOffset: offset + n < all.length ? offset + n : undefined,
  }
}
export function inspectInstance(instance: GameInstance, job: Job, args: ProductionRequest) {
  const { level, section = 'owners', owner, query } = args
  if (level) instance.setDetail(level)
  const rig = instance.rig
  if (owner && !rig.parts.has(owner)) invalid('Unknown owner ' + owner + '. Inspect owners first.')
  for (const p of args.poses ?? []) instance.actions.sample(p.id, p.phase)
  instance.update(0)
  const q = query?.toLowerCase()
  const info = { level: instance.detail, levels: instance.levels, units, section }
  const ids = [...rig.parts.values()]
    .filter(
      (p) =>
        (!owner || p.id === owner) &&
        (!q ||
          [p.id, p.name, p.semantic?.role, p.semantic?.interactionId].some((v) =>
            v?.toLowerCase().includes(q),
          )),
    )
    .map((p) => p.id)
  switch (section) {
    case 'owners': {
      const list = page(ids, args)
      const visible = new Set(rig.surfaces.flatMap((s) => s.ranges.map((r) => r[0])))
      return {
        ...info,
        ...list,
        items: list.items.map((id) => ({
          ...ownerInfo(rig, id),
          drawn: visible.has(id),
          reasons: requiredReasons(rig, id, job),
        })),
      }
    }
    case 'colliders':
      return {
        ...info,
        ...page(
          shapeRows(instance.levels.includes('collision') ? instance.at('collision') : rig, owner),
          args,
        ),
      }
    case 'surfaces':
      return { ...info, ...page(surfaceRows(rig, owner), args) }
    case 'actions':
      return {
        ...info,
        ...page(
          instance.actions.list.flatMap((a) =>
            a.bindings
              .filter((b) => !owner || b.partId === owner)
              .map((b) => ({
                id: a.id,
                name: a.name,
                animation: a.animation,
                duration: a.duration,
                binding: b,
                playback: a.playback,
              })),
          ),
          args,
        ),
      }
    case 'diagnostics':
      return {
        ...info,
        ...page(
          [...((job.summary?.warnings as string[]) ?? []), ...((job.summary?.diagnostics as object[]) ?? [])],
          args,
        ),
      }
  }
}
export async function inspectJob(job: Job, args: ProductionRequest, signal: AbortSignal) {
  const blob = job.artifact?.blob
  if (job.format !== 'game' || job.status !== 'complete' || !blob)
    invalid('Choose a completed Game export job.')
  const base = {
    profile: job.options.profile ?? 'articulated',
    sha256: await digest(blob),
    bytes: blob.size,
    measurement: 'encoded',
  }
  signal.throwIfAborted()
  if (job.options.profile === 'clip') {
    const file = await loadGameClip(blob, { signal })
    return {
      ...base,
      units,
      timing: { name: file.timing.name, duration: file.timing.duration },
      fingerprint: file.fingerprint,
      ...page(
        file.channels.map((c) => ({ id: c.id, property: c.property, keys: c.times.length })),
        args,
      ),
    }
  }
  const source = await loadGameAsset(blob, { signal })
  let instance: GameInstance | undefined
  try {
    instance = source.instantiate()
    const data = inspectInstance(instance, job, args)
    if (job.artifact?.blob !== blob) invalid('Result released. Start a new export.')
    return { ...base, ...data, fingerprint: source.report.fingerprint, cost: source.report.levels }
  } finally {
    instance?.dispose()
    source.dispose()
  }
}
