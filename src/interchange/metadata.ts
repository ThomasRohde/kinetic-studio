import { shapeOf } from '../living/channels'
import type { Deformation } from '../../runtime/format'
import type { SceneDocument } from '../core/schema'
import { geometryKey } from '../geometry/source'
import type { Model, Part } from '../../runtime/format'
import { makeCamera, type Take } from './animation'
import type { Frame } from '../core/motion'
import { MiB } from './plan'

/** Geometry recipes and authored hierarchy are independent of playhead,
 * paint, selection, node order, project revision and the motion itself. */
export async function metadata(
  doc: SceneDocument,
  visible: Set<string>,
  aspect: number,
  take?: Take,
  frame?: Frame,
): Promise<Model> {
  const sources = new Set<string>()
  const parts: Part[] = []
  for (const n of doc.nodes) {
    if (!visible.has(n.id)) continue
    const { id, name, parentId, position, rotation, scale, pivot, sourceId, mirror, semantic } = n
    const rest = { position, rotation, scale, pivot }
    const pose = frame?.transforms.get(id)
    const baked =
      pose &&
      (Object.keys(rest) as (keyof typeof rest)[]).some((k) => rest[k].some((x, i) => x !== pose[k][i]))
        ? pose
        : undefined
    parts.push({ id, name, parentId, sourceId: sourceId ?? undefined, rest, baked, mirror, semantic })
    if (sourceId) sources.add(sourceId)
  }
  const descriptors = doc.nodes
    .filter((n) => visible.has(n.id) || sources.has(n.id))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((n) => [
      n.id,
      visible.has(n.id),
      n.parentId,
      n.sourceId,
      n.mirror,
      n.position,
      n.rotation,
      n.scale,
      n.pivot,
      n.geometry ? geometryKey(n.geometry) : shapeOf(doc, n.living),
    ])
  const bytes = new TextEncoder().encode(JSON.stringify(descriptors))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint =
    'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  const { id, name, version, revision } = doc
  const camera = frame ? makeCamera(frame.camera, aspect) : undefined
  return {
    format: 'kinetic-model',
    version: 1,
    source: { id, name, version, revision },
    fingerprint,
    frame: 'Z-up-mm/XYZ-deg',
    camera: 'Y-up-m',
    aspect,
    timing: take?.timing,
    view: camera
      ? { position: camera.position.toArray(), quaternion: camera.quaternion.toArray() }
      : undefined,
    parts,
    sockets: (doc.attachments ?? []).filter((a) => visible.has(a.targetId)),
    assemblies: doc.assemblies?.map(({ id, rootId }) => ({ id, rootId })),
    occurrences: doc.occurrences
      ?.filter((o) => visible.has(o.id))
      .map(({ id, definitionId }) => ({ id, definitionId })),
    audioAnchors: doc.sound?.sources.map((s) => s.targetId).filter((id) => visible.has(id)),
    groups: doc.selectionSets?.map(({ id, name, ids }) => ({
      id,
      name,
      ids: ids.filter((x) => visible.has(x)),
    })),
    explodes: doc.motions.flatMap((m) =>
      m.enabled && m.kind === 'explode' && m.start === undefined && visible.has(m.targetId)
        ? [{ targetId: m.targetId, offset: m.offset }]
        : [],
    ),
    cameraShots: doc.shots?.map(({ id, name, start, end }) => ({ id, name, start, end })),
  }
}

export const clipLimit = 128 * MiB

/** Serialize one typed channel at a time. Never inflate the complete sample
 * matrix into JavaScript arrays or require one contiguous JSON string. */
export function writeClip(
  model: Model,
  take: Take,
  signal: AbortSignal,
  deformation?: Deformation,
  kineticLiving?: unknown,
) {
  const header =
    JSON.stringify({
      ...model,
      format: 'kinetic-clip',
      timing: take.timing,
      version: deformation ? 2 : 1,
      deformation,
      kineticLiving,
    }).slice(0, -1) + ',"channels":['
  const chunks: BlobPart[] = [header]
  let size = new TextEncoder().encode(header).byteLength
  if (size + 2 > clipLimit) throw Error('Clip exceeds 128 MiB of JSON. Select a shorter interval.')
  for (const [i, c] of take.channels.entries()) {
    signal.throwIfAborted()
    const text =
      (i ? ',' : '') +
      JSON.stringify({
        id: c.id,
        property: c.property,
        times: Array.from(c.times),
        values: Array.from(c.values),
      })
    size += text.length
    if (size + 2 > clipLimit)
      throw Error('Clip exceeds 128 MiB of JSON. Enable key fitting or export a shorter take.')
    chunks.push(text)
  }
  chunks.push(']}')
  return new Blob(chunks, { type: 'application/json' })
}
