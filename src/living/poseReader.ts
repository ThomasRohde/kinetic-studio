import { evaluate, worldMatrices } from '../core/motion'
import type { SceneDocument } from '../core/schema'
import type { Occurrence } from './runtime'

export type AnchorReading = {
  joint: string
  target: string
  gap: number
  angle: number
  active: boolean
  remedy?: string
}

/** Use the relative equipment frame at each sample. Reading an interval
 * must never reposition the viewport, transport or an imported armature. */
export function poseReader(
  doc: SceneDocument,
  o: { source: Occurrence['source']; instance: Pick<Occurrence['instance'], 'inspect'> },
) {
  const { id, recipe } = o.source
  const link = recipe.kind === 'person' || recipe.kind === 'model' ? recipe.mechanismId : undefined
  const target = link && doc.nodes.find((x) => x.id === link)?.living
  if (!link || !target || target.kind !== 'mechanism') return (t: number) => o.instance.inspect(t)
  // Only these parent chains set the relative frame. Constraints and baked
  // physics may introduce indirect dependencies, so always sample those scenes.
  const parents = new Map(doc.nodes.map((n) => [n.id, n.parentId]))
  const lineage = new Set<string>()
  for (const root of [id, link]) {
    let key: string | null | undefined = root
    while (key && !lineage.has(key)) {
      lineage.add(key)
      key = parents.get(key)
    }
  }
  const fixed =
    !doc.motions.some((m) => m.enabled && lineage.has(m.targetId)) &&
    !doc.constraints?.some((c) => c.enabled) &&
    !doc.physics?.bake
  const relative = (t: number) => {
    const m = worldMatrices(doc, evaluate(doc, t))
    return m.get(id)!.clone().invert().multiply(m.get(link)!)
  }
  const matrix = fixed ? relative(0) : undefined
  return (t: number) => o.instance.inspect(t, { mechanism: target.options, matrix: matrix ?? relative(t) })
}
