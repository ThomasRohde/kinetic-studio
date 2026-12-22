import { plan } from '../core/graph'
import type { SceneDocument } from '../core/schema'
import type { Delivery } from './assets/schema'
import { reviewRights } from './assets/rights'

export function intendedUse(format: string, profile?: unknown): Delivery | undefined {
  switch (format) {
    case 'project':
      return 'project'
    case 'png':
    case 'video':
      return 'render'
    case 'glb':
    case 'animated':
      return 'model'
    case 'game':
      return profile === 'clip' ? 'animation' : 'game'
  }
}

/** A local backup must remain possible. Delivery only includes visible
 * occurrences. Review every source, including unused originals, for archives. */
export function deliveryReview(doc: SceneDocument, delivery: Delivery) {
  const assets = doc.assets ?? []
  const ids = new Set<string>()
  if (assets.some((a) => 'model' in a)) {
    const visible = new Set<string>()
    for (const n of plan(doc).parentsFirst) {
      if (!n.visible || (n.parentId && !visible.has(n.parentId))) continue
      visible.add(n.id)
      if (n.living?.kind === 'model') ids.add(n.living.options.assetId)
    }
  }
  const models = assets.filter((a) => 'model' in a)
  const included = delivery === 'project' ? models : models.filter((a) => ids.has(a.id))
  const result = reviewRights(included, delivery)
  return {
    ...result,
    visible: ids.size,
    included: included.length,
    unused: models.filter((a) => !ids.has(a.id)).length,
  }
}

export function licensingMessages(doc: SceneDocument, use: Delivery) {
  const review = deliveryReview(doc, use)
  const blockers: string[] = [],
    warnings: string[] = []
  if (!review.included) return { warnings, blockers }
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
      review.unused + ' unused or hidden models are included. Remove unneeded sources before sharing.',
    )
  return { warnings, blockers }
}
