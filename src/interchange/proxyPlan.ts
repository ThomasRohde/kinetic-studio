import { plan } from '../core/graph'
import type { SceneDocument } from '../core/schema'
import type { MotionScope } from '../render/glbSampling'
import type { CollisionKind } from './schema'
import type { Settings } from './plan'

/** Match inherited rules and one-off subtree selections in both the
 * immediate preflight and the writer, including manual group volumes. */
export function proxyPlan(doc: SceneDocument, scope: MotionScope, options: Settings, solids: Set<string>) {
  const bodies = new Map(doc.physics?.bodies.map((b) => [b.targetId, b]))
  const selected = new Set(options.collisionIds)
  const inherited = new Map<string, { kind: CollisionKind | 'none'; category?: string }>()
  return plan(doc).parentsFirst.flatMap(({ id, parentId, semantic }) => {
    if (!scope.visible.has(id)) return []
    const parent = parentId ? inherited.get(parentId) : undefined
    const category = semantic?.category ?? parent?.category
    const kind = semantic?.collision ?? parent?.kind ?? options.collision
    inherited.set(id, { category, kind })
    if (parentId && selected.has(parentId)) selected.add(id)
    if (kind === 'none' || (options.collisionIds && !selected.has(id))) return []
    const body = bodies.get(id)
    const hasProxy = kind === 'manual' ? semantic?.proxies?.length || body?.colliders.length : solids.has(id)
    return hasProxy ? [{ id, body, kind, category, semantic }] : []
  })
}
