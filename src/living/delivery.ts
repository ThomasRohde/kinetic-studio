import { plan } from '../core/graph'
import { palette, resolvedMaterial, resolvedRegions } from '../core/materials'
import type { Material, SceneDocument } from '../core/schema'
import { geometryRegions } from '../geometry/regions'
import type { Delivery } from './assets/schema'
import { reviewRights } from './assets/rights'

export function intendedUse(format: string, profile?: unknown): Delivery | undefined {
  switch (format) {
    case 'project':
      return 'project'
    case 'png':
    case 'wav':
    case 'video':
      return 'render'
    case 'glb':
    case 'animated':
      return 'model'
    case 'game':
      return profile === 'clip' ? 'animation' : 'game'
  }
}

export interface DeliveryOptions {
  format?: string
  profile?: unknown
  includeSound?: unknown
}

/** Match effective visibility and material inheritance, including a visible
 * occurrence linked to a hidden master. Sound follows the mixer, independently
 * of visual visibility. An enabled binding may trigger late or have a tail. */
export function activeDependencies(doc: SceneDocument) {
  const graph = plan(doc)
  const visible = new Set<string>()
  const ids = new Set<string>()
  const library = palette(doc)
  function maps(material?: Material | null) {
    for (const id of Object.values(material?.maps ?? {})) if (id) ids.add(id)
  }
  for (const n of graph.parentsFirst) {
    if (!n.visible || (n.parentId && !visible.has(n.parentId))) continue
    visible.add(n.id)
    if (n.living?.kind === 'model') ids.add(n.living.options.assetId)
    const shape = n.sourceId ? graph.nodes.get(n.sourceId)?.geometry : n.geometry
    if (!shape) continue
    const whole = resolvedMaterial(doc, n)
    maps(whole)
    for (const id of Object.values(resolvedRegions(doc, n) ?? {})) maps(library.get(id))
    // A whole-surface assignment supersedes Sculta source material references.
    if (!whole) for (const region of geometryRegions(shape)) maps(library.get(region.id))
  }
  if (doc.sound && !doc.sound.mix?.mute) {
    const solo = doc.sound.sources.some((s) => s.solo)
    for (const t of doc.sound.tracks ?? []) if (!t.mute) ids.add(t.assetId)
    for (const s of doc.sound.sources) if (s.clip && !s.mute && (!solo || s.solo)) ids.add(s.clip.assetId)
  }
  return ids
}

/** Editable archives and app redistribution carry all original bytes. A
 * render without a specific format means an image sequence with sound. */
export function deliveryReview(doc: SceneDocument, delivery: Delivery, options: DeliveryOptions = {}) {
  const assets = doc.assets ?? []
  const ids = assets.length ? activeDependencies(doc) : new Set<string>()
  const archived = delivery === 'project' || delivery === 'app'
  const audio = delivery === 'render' && options.format !== 'png' && options.includeSound !== false
  const visuals = options.format !== 'wav'
  const images =
    visuals && delivery !== 'animation' && options.profile !== 'collision' && options.profile !== 'clip'
  const included = assets.filter(
    (asset) =>
      archived || (ids.has(asset.id) && ('duration' in asset ? audio : 'width' in asset ? images : visuals)),
  )
  const result = reviewRights(included, delivery)
  return {
    ...result,
    visible: ids.size,
    included: included.length,
    unused: assets.filter((a) => !ids.has(a.id)).length,
    excluded: assets.length - included.length,
  }
}

export function licensingMessages(doc: SceneDocument, use: Delivery, options: DeliveryOptions = {}) {
  const review = deliveryReview(doc, use, options)
  const blockers: string[] = [],
    warnings: string[] = []
  if (!review.included) return { warnings, blockers, review }
  for (const i of review.issues) {
    const block = i.severity === 'block'
    const out = block && use !== 'project' ? blockers : warnings
    if (out.length >= 6) continue
    out.push(
      (block && use === 'project' ? 'Private backup only. ' : '') +
        i.name +
        ' • ' +
        i.reason +
        ' ' +
        i.action,
    )
  }
  if (review.unused && use === 'project')
    warnings.push(
      review.unused + ' unused, hidden or muted assets included. Remove unneeded sources before sharing.',
    )
  return { warnings, blockers, review }
}
