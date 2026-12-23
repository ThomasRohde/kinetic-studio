import type { GameOptions } from './schema'
type Measured = {
  level: 'full' | 'medium' | 'distant' | 'collision'
  draws: number
  geometryBytes: number
  triangles: number
}
export function budgetIssues(options: GameOptions, levels: Measured[], bytes: number, revision: number) {
  const b = options.optimization?.budgets
  const issues: {
    code: string
    severity: 'block' | 'warn'
    revision: number
    level: string
    field: string
    limit: number
    actual: number
    recovery: string
    message: string
  }[] = []
  function compare(
    level: string,
    field: string,
    actual: number,
    limit: number | undefined,
    recovery: string,
    severity = b?.onExceeded ?? 'warn',
  ) {
    if (limit === undefined || actual <= limit) return
    const message =
      'BUDGET_EXCEEDED · ' +
      level +
      ' ' +
      field +
      ' measured ' +
      actual +
      ' above limit ' +
      limit +
      '. ' +
      recovery
    issues.push({
      code: 'BUDGET_EXCEEDED',
      severity,
      level,
      field,
      actual,
      limit,
      revision,
      recovery,
      message,
    })
  }
  if (b) {
    compare(
      'artifact',
      'deliveryBytes',
      bytes,
      b.deliveryBytes,
      'Choose one level, reduce textures or raise the delivery allowance.',
    )
    for (const m of levels) {
      const l = b[m.level]
      if (!l) continue
      compare(
        m.level,
        'modelDraws',
        m.draws,
        l.modelDraws,
        'Review protected owners and materials or choose low-draw.',
        l.severity?.modelDraws ?? l.onExceeded,
      )
      compare(
        m.level,
        'geometryBytes',
        m.geometryBytes,
        l.geometryBytes,
        'Enable auto instancing or choose low-memory.',
        l.severity?.geometryBytes ?? l.onExceeded,
      )
      compare(
        m.level,
        'triangles',
        m.triangles,
        l.triangles,
        'Reduce source tessellation or revise the level limit.',
        l.severity?.triangles ?? l.onExceeded,
      )
    }
  }
  return issues
}
