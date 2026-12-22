import type { SceneDocument } from '../core/schema'
import type { Frame } from '../core/motion'
import type { MotionScope } from '../render/glbSampling'
import type { Model } from '../../runtime/format'
import { packGlb } from './glb'
import { hierarchy, uniqueNames } from './hierarchy'
import { assemble } from './batches'
import { outputLimit, type Settings } from './plan'
import type { Piece } from './geometry'
import type { Take } from './animation'
import { deliveryReview } from '../living/delivery'

export type ExportScene = {
  delivery?: import('../living/assets/schema').Delivery
  doc: SceneDocument
  scope: MotionScope
  options: Settings
  frame: Frame
  take?: Take
  model: Model
  signal: AbortSignal
  living?: import('../living/runtime').Source[]
  at?: number
  explode?: number
  deformation?: import('../../runtime/format').Deformation
  liveTracks?: number
  liveKeys?: number
  all: boolean
}

export async function encodeScene(input: ExportScene, pieces: Piece[], level: NonNullable<Model['level']>) {
  const { doc, scope, options, frame, take, model, signal, all } = input
  signal.throwIfAborted()
  const h = hierarchy(doc, scope, { ...model, level }, options, frame, take, all)
  const mapped = pieces.some((p) => p.material.normalMap)
    ? await (await import('./tangents')).normalCharts(pieces, signal)
    : pieces
  const stats = assemble(h, mapped, options.batchVertices, all)
  const actor =
    level !== 'collision' && input.living?.length
      ? await (await import('../living/bake')).bakeLiving(input, h, level)
      : undefined
  try {
    if (actor) {
      stats.draws += actor.draws
      stats.vertices += actor.vertices
      stats.triangles += actor.triangles
    } else if (doc.assets?.length) {
      // Image-only scenes and collision proxies bypass the actor bake.
      const rights = deliveryReview(doc, input.delivery ?? 'game', { profile: level })
      if (rights.included)
        h.scene.userData.kineticLiving = {
          version: 1,
          credits: rights.credits,
          provenance: rights.manifest,
        }
    }
    if (!stats.draws)
      throw Error('This export has no geometry. Review visibility, suppression and collision filters.')
    uniqueNames(h.scene)
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
    signal.throwIfAborted()
    const bytes = await new GLTFExporter().parseAsync(h.scene, {
      binary: true,
      onlyVisible: true,
      animations: h.animations,
      trs: true,
    })
    signal.throwIfAborted()
    if (!(bytes instanceof ArrayBuffer)) throw Error('GLB exporter returned an unexpected format.')
    if (bytes.byteLength > outputLimit)
      throw Error('GLB exceeds 256 MiB. Reduce image resolution or choose a smaller set of solids.')
    const blob = packGlb(bytes, h.animations.length > 0)
    return { blob, stats: { ...stats, level, bytes: blob.size }, livingTriangles: actor?.triangles ?? 0 }
  } finally {
    actor?.dispose()
  }
}
