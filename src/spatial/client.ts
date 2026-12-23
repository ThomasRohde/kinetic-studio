import type { BufferGeometry } from 'three'
import { invalid, SceneError } from '../core/errors'
import type { SceneDocument } from '../core/schema'
import type { Assembly } from '../render/assembly'
import { localMeshes } from '../render/snapshot'
import { scopeFor, type SpatialQuery } from './query'
import type { Request, MeshData } from './model'
import { brief, type verify } from './verify'

type Report = ReturnType<typeof verify>
type Buffer = Omit<MeshData, 'local'>
export function prepare(
  model: Assembly,
  doc: SceneDocument,
  spec: SpatialQuery,
  now: number,
  explode?: number,
  planned?: Request['scope'],
  document?: SceneDocument,
): Request {
  const scope = planned ?? scopeFor(doc, spec, now)
  const solids: Request['solids'] = new Map()
  const known = new Map<BufferGeometry, Buffer>()
  const actors = new Set<string>()
  const buffers = new Set<ArrayBufferLike>()
  let bytes = 0,
    triangles = 0,
    meshes = 0,
    vertices = 0
  function charge(a?: ArrayBufferView) {
    if (!a || buffers.has(a.buffer)) return
    bytes += a.buffer.byteLength
    if (bytes > 64 * 1024 * 1024) invalid('Validation buffers exceed 64 MiB. Narrow the scope.')
    buffers.add(a.buffer)
  }
  for (const id of scope.selected) {
    const diag = model.diagnostics(id)
    if (!diag) invalid('Missing dimensions for “' + id + '”. Wait for geometry to finish.')
    const part: MeshData[] = []
    const o = model.cast?.get(id)
    if (o) {
      actors.add(id)
      const r = o.source.recipe
      if ((r.kind === 'person' || r.kind === 'model') && r.mechanismId) actors.add(r.mechanismId)
    } else if (scope.meshIds.has(id)) {
      const root = model.parts.get(id)?.solid
      if (!root) invalid('Missing mesh for “' + id + '”.')
      localMeshes(root, (mesh, matrix) => {
        const g = mesh.geometry as BufferGeometry
        const pos = g.getAttribute('position')
        triangles += (g.index?.count ?? pos.count) / 3
        vertices += pos.count
        if (
          ++meshes > 20000 ||
          triangles > 700000 ||
          vertices > 2100000 ||
          triangles * scope.times.length > 24000000
        )
          invalid(
            'Use smaller groups or fewer samples. Limit each pose to 700,000 triangles, 20,000 meshes and the request to 24 million sampled triangles.',
          )
        let arrays = known.get(g)
        if (!arrays) {
          const attribute = 'isInterleavedBufferAttribute' in pos ? pos.clone() : pos
          const positions = attribute.array,
            indices = g.index?.array
          if (
            !(positions instanceof Float32Array) ||
            attribute.itemSize !== 3 ||
            attribute.normalized ||
            (indices &&
              !(
                indices instanceof Uint8Array ||
                indices instanceof Uint16Array ||
                indices instanceof Uint32Array
              ))
          )
            invalid('Unsupported vertex buffer on “' + id + '”. Use bounds mode.')
          charge(positions)
          charge(indices)
          arrays = { positions, indices }
          known.set(g, arrays)
        }
        part.push({ ...arrays, local: matrix.elements })
      })
      if (!part.length) invalid('No triangles on “' + id + '”.')
    }
    solids.set(id, { bounds: { min: diag.min, max: diag.max }, meshes: part })
  }
  // Send only pose inputs. Keep geometry recipes, user labels, texture and
  // audio bytes, pins and contact histories out of the computation.
  const bake = doc.physics?.bake
  const poseDoc: SceneDocument = document ?? {
    format: doc.format,
    id: doc.id,
    units: doc.units,
    name: 'Spatial sample',
    revision: doc.revision,
    version: doc.version,
    selection: [],
    timeline: doc.timeline,
    camera: doc.camera,
    lighting: doc.lighting,
    motions: doc.motions,
    constraints: doc.constraints,
    attachments: doc.attachments,
    climate: doc.climate,
    // Optical tracking does not steer a body or change a contact.
    shots: doc.shots?.map(({ follow: _, ...shot }) => shot),
    nodes: doc.nodes.map(({ id, parentId, position, pivot, scale, rotation, visible }) => ({
      id,
      parentId,
      position,
      pivot,
      scale,
      rotation,
      visible,
      name: id,
      geometry: null,
      material: null,
    })),
    physics:
      doc.physics?.enabled && bake
        ? { ...doc.physics, bodies: [], joints: [], bake: { ...bake, acoustic: undefined } }
        : undefined,
  }
  const living = actors.size ? [...actors].map((id) => model.cast!.get(id)!.source) : undefined
  if (living) {
    const files = new Set(living.flatMap((a) => (a.blob ? [a.blob] : [])))
    if ([...files].reduce((n, b) => n + b.size, 0) > 64 * 1024 ** 2)
      invalid('Validation model sources exceed 64 MiB. Narrow the scope.')
  }
  return { doc: poseDoc, scope, solids, spec, explode, living, study: !!planned }
}

export class SpatialInspector {
  private pending?: AbortController
  constructor(private model: Assembly) {}
  dispose() {
    this.pending?.abort()
  }
  inspect = async (
    doc: SceneDocument,
    q: SpatialQuery,
    now: number,
    explode: number | undefined,
    external: AbortSignal,
  ) => {
    external.throwIfAborted()
    if (this.pending)
      throw new SceneError('conflict', 'A spatial check is in progress. Wait for it before sampling again.')
    const request = prepare(this.model, doc, q, now, explode)
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic clearances',
    })
    this.pending = new AbortController()
    const signal = AbortSignal.any([external, this.pending.signal, AbortSignal.timeout(45000)])
    let cancel = () => {}
    try {
      const report = await new Promise<Report>((resolve, reject) => {
        cancel = () =>
          reject(
            signal.reason?.name === 'TimeoutError'
              ? Error('Validation timed out after 45 s. Narrow the scope or reduce samples.')
              : signal.reason,
          )
        signal.addEventListener('abort', cancel, { once: true })
        worker.onmessage = ({ data }: MessageEvent<{ report: Report } | { error: string }>) =>
          'report' in data ? resolve(data.report) : reject(new SceneError('invalid', data.error))
        worker.onerror = worker.onmessageerror = () =>
          reject(Error('Could not run the spatial worker. Retry after reloading the studio.'))
        worker.postMessage(request)
      })
      return brief(report)
    } finally {
      signal.removeEventListener('abort', cancel)
      worker.terminate()
      this.pending = undefined
    }
  }
}
