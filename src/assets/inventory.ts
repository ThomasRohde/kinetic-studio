import { references } from '../core/impact'
import type { SceneDocument } from '../core/schema'
import { activeDependencies } from '../living/delivery'
import type { AssetPool } from './pool'

export function projectFiles(doc: SceneDocument, pool?: Pick<AssetPool, 'blob'>) {
  const assets = doc.assets ?? []
  const active = assets.length ? activeDependencies(doc) : new Set()
  const uses = assets.length ? references(doc).filter((e) => e.to.kind === 'asset') : []
  const rows = assets.map((asset) => {
    let local: boolean | undefined
    if (pool)
      try {
        local = pool.blob(asset).size === asset.size
      } catch {
        local = false
      }
    const edges = uses.filter((e) => e.to.id === asset.id)
    return {
      id: asset.id,
      local,
      files: 'model' in asset ? asset.model.files.length : 1,
      size: asset.size,
      usage: active.has(asset.id) ? 'active' : edges.length ? 'retained' : 'unused',
      references: edges.length,
    }
  })
  return {
    rows,
    summary: {
      assets: assets.length,
      originals: rows.reduce((n, r) => n + r.files, 0),
      bytes: rows.reduce((n, r) => n + r.size, 0),
      offline: pool ? rows.every((r) => r.local) : undefined,
      unused: rows.filter((r) => r.usage === 'unused').length,
      retained: rows.filter((r) => r.usage === 'retained').length,
      policy:
        'Project files keep originals, declarations and embedded metadata. For derivative delivery, choose a render or approved game asset. Review licences and names before sharing.',
    },
  }
}
