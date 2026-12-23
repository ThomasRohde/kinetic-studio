import type { SceneDocument } from '../core/schema'
import { invalid, SceneError } from '../core/errors'
import { pairKey, scopeFor, studySchema, type SpatialQuery, type Study } from './query'
import { worse, type Finding, type verify } from './verify'
import type { Request } from './model'

export const studyLimits = {
  cases: 64,
  samples: 4096,
  comparisons: 300000000,
  rows: 60000,
  chunks: 24576,
  comparisonsPerChunk: 128000,
  trianglesPerChunk: 700000,
  chunkTimeoutMs: 20000,
  cacheMiB: 96,
}
type Scope = Request['scope']
interface Context {
  key: string
  spec: SpatialQuery
  scope: Scope
}
interface Sample {
  ctx: Context
  sample: number
  time: number
}
type Group = ({ type: 'pair' } | { type: 'ground' }) & {
  first: number
  count: number
  left?: string[]
  right?: string[]
}
type Lane = Group | { type: 'search'; left: string[]; right?: string[] }
export type Chunk = Sample & { lane: Lane }
export type Note = {
  case: string
  sample: number
  time: number
  type: Lane['type']
  first?: number
  count?: number
  solids?: number
  cross?: number
  message: string
}
export type Measurement = {
  case: string
  sample: number
  type: Lane['type']
  time: number
  checkId: string
  pairId?: string
  a: string
  b?: string
  targets?: string[]
  gap: number
  state: string
  severity: string
  method: string
  overlap?: number
  fit?: Finding['fit']
  witness?: Finding['witness']
}
const limits = studyLimits
const meg = 1024 * 1024
const batchSize = 64
const blockSize = 352
const rowLimit = 8192
export const studyNotice =
  'Sampled poses only. AABB separation is a conservative lower bound. Overlap needs review. Mesh tests use triangle crossings and interior probes, which may miss containment. An overlap is an estimate at its deepest point. No certification between samples.'
function requireBudget(ok: boolean, message: string) {
  if (!ok) throw new SceneError('resource_limit', message)
}
const pages = (ids: string[], size: number) => {
  const pages: string[][] = []
  for (let i = 0; i < ids.length; i += size) pages.push(ids.slice(i, i + size))
  return pages
}

/** A plan has no posed geometry. Stable ordinals retain duplicates, reversed
 * pairs and repeated samples. Tile the upper triangle rather than dropping
 * the off-diagonal comparisons between blocks. */
export function planStudy(
  doc: SceneDocument,
  input: unknown,
  now = 0,
  triangles?: (id: string) => number | undefined,
) {
  const study = studySchema.parse(input)
  const entries = Object.entries(study.cases)
  if (!entries.length || entries.length > limits.cases) invalid('Provide 1 to 64 named validation cases.')
  const chunks: Chunk[] = []
  const selected = new Set<string>()
  const work: {
    name: string
    samples: number
    solids: number
    pairs: number
    readings: number
    comparisons: number
    chunks: number
  }[] = []
  let samples = 0,
    comparisons = 0,
    pairs = 0,
    readings = 0,
    scans = 0,
    meshTriangles = 0,
    groupMembers = 0
  for (const [key, spec] of entries) {
    if (!spec.interference && !spec.ground)
      invalid('Case “' + key + '” needs ground or interference. Use scene_validate for topology and bounds.')
    const scope = scopeFor(doc, spec, now, true)
    const n = scope.times.length,
      ctx = { key, spec, scope }
    const explicit = spec.interference?.pairs
    const pairCount = (explicit?.length ?? 0) * n
    const groundCount = scope.targets.length * n
    for (const id of scope.selected) selected.add(id)
    groupMembers += [...scope.sets.values()].reduce((s, v) => s + v.length, 0)
    requireBudget(
      groupMembers <= 3000000,
      'Limit expanded target membership to three million. Use fewer overlapping assembly groups.',
    )
    samples += n
    comparisons += scope.comparisons * n
    pairs += pairCount
    readings += groundCount
    requireBudget(samples <= limits.samples, 'Limit a study to 4,096 sampled poses. Divide the time window.')
    requireBudget(
      comparisons <= limits.comparisons,
      'Limit a study to 300 million solid comparisons. Reduce scope or sample times.',
    )
    requireBudget(
      pairs + readings <= limits.rows,
      'Limit one study to 60,000 requested readings. Narrow the scope or times.',
    )
    const lanes: Lane[] = []
    const weights = new Map<string, number>()
    for (const id of scope.meshIds) {
      const size = triangles?.(id) ?? 0
      weights.set(id, size)
      meshTriangles += size * n
    }
    const group = (type: Group['type'], count: number) => {
      let first = 0,
        cost = 0,
        geometry = 0
      const seen = new Set<string>()
      for (let i = 0; i < count; i++) {
        const [left, right] = type === 'ground' ? [scope.targets[i]] : explicit![i]
        const a = scope.sets.get(left)!,
          b = right ? scope.sets.get(right)! : undefined
        const work = b ? a.length * b.length : 0
        const more = (id: string) => (seen.has(id) ? 0 : (weights.get(id) ?? 0))
        let size = 0
        for (const id of a) size += more(id)
        if (b) for (const id of b) size += more(id)
        if (
          i > first &&
          (cost + work > limits.comparisonsPerChunk ||
            i - first >= batchSize ||
            size + geometry > limits.trianglesPerChunk)
        ) {
          lanes.push({ type, first, count: i - first })
          first = i
          cost = geometry = 0
          seen.clear()
        }
        for (const members of [a, b])
          if (members)
            for (const id of members)
              if (!seen.has(id)) {
                geometry += weights.get(id) ?? 0
                seen.add(id)
              }
        cost += work
      }
      if (first < count) lanes.push({ type, first, count: count - first })
    }
    group('ground', scope.targets.length)
    if (explicit) group('pair', explicit.length)
    else if (spec.interference) {
      scans += n
      const blocks = pages(scope.selected, blockSize)
      for (let i = 0; i < blocks.length; i++)
        for (let j = i; j < blocks.length; j++) {
          if (i === j && blocks[i].length < 2 && blocks.length > 1) continue
          lanes.push({ type: 'search', left: blocks[i], right: i !== j ? blocks[j] : undefined })
        }
    }
    requireBudget(
      chunks.length + n * lanes.length <= limits.chunks,
      'Limit a study to 24,576 work chunks. Use fewer samples or pairs.',
    )
    for (const [sample, time] of scope.times.entries())
      for (const lane of lanes) chunks.push({ ctx, sample, time, lane })
    work.push({
      name: key,
      samples: n,
      solids: scope.selected.length,
      pairs: pairCount,
      readings: groundCount,
      comparisons: scope.comparisons * n,
      chunks: lanes.length * n,
    })
  }
  const memoryBytes = Math.round(
    6 * meg +
      doc.nodes.length * 1250 +
      groupMembers * 24 +
      Math.min(meshTriangles, limits.trianglesPerChunk) * 230,
  )
  return {
    study,
    chunks,
    estimate: {
      feasible: true,
      operation: 'validation',
      nodes: doc.nodes.length,
      solids: selected.size,
      samples,
      pairs,
      ground: readings,
      openSamples: scans,
      comparisons,
      chunks: chunks.length,
      meshTriangleSamples: meshTriangles,
      estimatedBytes:
        Math.min(pairs + readings + (scans ? comparisons : 0), limits.rows) * 340 + chunks.length * 48,
      workingBytes: memoryBytes,
      cases: work,
      limits,
      interpretation: studyNotice,
      strategies: [
        'Use explicit assembly pairs for minimum distances.',
        'Narrow time windows for dense mesh work.',
        'Use movingOnly in an open search to ignore shared carriers.',
      ],
      warnings: scans
        ? [
            'Open searches return findings within the alert range only. Dense results can exceed the row limit.',
          ]
        : [],
    },
  }
}
export type StudyPlan = ReturnType<typeof planStudy>

function operands({ ctx, lane }: Chunk) {
  if (lane.type === 'search') return { left: lane.left, right: lane.right }
  const keys =
    lane.type === 'ground' ? [ctx.scope.targets[lane.first]] : ctx.spec.interference!.pairs![lane.first]
  return {
    left: lane.left ?? ctx.scope.sets.get(keys[0])!,
    right: lane.right ?? (keys[1] ? ctx.scope.sets.get(keys[1]) : undefined),
  }
}

/** Subdivide again when geometry, CPU, triangle or finding budgets would
 * overflow. A parent commits only once the entire partition is complete. */
function split(c: Chunk): Chunk[] {
  const { lane } = c
  const children = (a: Lane, b: Lane) => [
    { ...c, lane: a },
    { ...c, lane: b },
  ]
  if (lane.type !== 'search' && lane.count > 1) {
    const n = Math.floor(lane.count / 2)
    return children({ ...lane, count: n }, { ...lane, first: lane.first + n, count: lane.count - n })
  }
  const { left, right } = operands(c)
  if (lane.type === 'search' && !right) {
    if (left.length <= 2) return []
    const h = Math.floor(left.length / 2),
      a = left.slice(0, h),
      b = left.slice(h)
    return [
      { ...c, lane: { ...lane, left: a } },
      { ...c, lane: { ...lane, left: a, right: b } },
      { ...c, lane: { ...lane, left: b } },
    ]
  }
  const horizontal = !right || left.length >= right.length
  const list = horizontal ? left : right!
  if (list.length < 2) return []
  const h = Math.floor(list.length / 2)
  return horizontal
    ? children({ ...lane, left: list.slice(0, h) }, { ...lane, left: list.slice(h) })
    : children({ ...lane, right: list.slice(0, h) }, { ...lane, right: list.slice(h) })
}

export function subset({ ctx, time, lane }: Chunk) {
  const { scope, spec } = ctx
  const sets = new Map<string, string[]>()
  const selected = new Set<string>()
  function add(id: string, override?: string[]) {
    const members = override ?? scope.sets.get(id)!
    sets.set(id, members)
    for (const n of members) selected.add(n)
    return members.length
  }
  const targets: string[] = []
  const ground = lane.type === 'ground' ? spec.ground : undefined
  let interference = lane.type !== 'ground' ? spec.interference : undefined
  let comparisons = 0,
    crossAt: number | undefined
  if (lane.type === 'ground') {
    for (const id of scope.targets.slice(lane.first, lane.first + lane.count)) {
      targets.push(id)
      add(id, lane.left)
    }
  } else if (lane.type === 'pair') {
    const pairs = interference!.pairs!.slice(lane.first, lane.first + lane.count)
    for (const [a, b] of pairs) comparisons += add(a, lane.left) * add(b, lane.right)
    interference = { ...interference!, pairs }
  } else {
    for (const id of lane.left) selected.add(id)
    if (lane.right) {
      crossAt = lane.left.length
      for (const id of lane.right) selected.add(id)
      comparisons = crossAt * lane.right.length
    } else comparisons = (selected.size * (selected.size - 1)) / 2
  }
  // An exclusion may be an ancestor of one or more tiled subtrees.
  for (const pair of interference?.exclude ?? [])
    for (const id of pair)
      if (!sets.has(id))
        sets.set(
          id,
          scope.sets.get(id)!.filter((n) => selected.has(n)),
        )
  const meshIds = ground || interference?.mode === 'mesh' ? selected : new Set<string>()
  const carriers = new Map<string, string>()
  if (interference?.movingOnly) for (const n of selected) carriers.set(n, scope.carriers.get(n)!)
  const part: Scope = {
    times: [time],
    targets,
    sets,
    meshIds,
    carriers,
    crossAt,
    selected: [...selected],
    comparisons,
    fits: scope.fits,
  }
  return {
    scope: part,
    spec: {
      pose: spec.pose,
      surfaces: spec.surfaces,
      ground: ground ? { ...ground, ids: undefined } : undefined,
      interference,
      limit: rowLimit,
    } as SpatialQuery,
  }
}

type Report = ReturnType<typeof verify>
export type Runner = (chunk: Chunk, work: ReturnType<typeof subset>, signal: AbortSignal) => Promise<Report>
const counters = () => ({
  tested: 0,
  culled: 0,
  excluded: 0,
  sameCarrier: 0,
  triangleTests: 0,
  faceBounds: 0,
  cacheHits: 0,
  poseReuses: 0,
  partitions: 0,
})
type Counters = ReturnType<typeof counters>
function combine(target: Counters, source: Counters) {
  for (const name of Object.keys(source) as (keyof Counters)[]) target[name] += source[name]
}

function chunkResult() {
  return {
    counts: counters(),
    findings: [] as Finding[],
    floor: [] as NonNullable<Report['samples'][number]['ground']>,
  }
}
type Segment = ReturnType<typeof chunkResult>
function reportResult(r: Report) {
  const i = r.interference
  return {
    counts: {
      tested: i?.tested ?? 0,
      culled: i?.culled ?? 0,
      excluded: i?.excluded ?? 0,
      sameCarrier: i?.sameCarrier ?? 0,
      triangleTests: i?.triangleTests ?? 0,
      faceBounds: i?.faceBounds ?? 0,
      cacheHits: r.cache?.surfaces ?? 0,
      poseReuses: r.cache?.poses ?? 0,
      partitions: 1,
    },
    findings: i?.findings ?? [],
    floor: r.samples[0].ground ?? [],
  }
}
function merge(out: Segment, c: Chunk, child: Chunk, part: Segment) {
  combine(out.counts, part.counts)
  const { lane } = c
  if (lane.type === 'search') {
    requireBudget(
      out.findings.length + part.findings.length <= limits.rows,
      'More than 60,000 findings in a chunk. Narrow scope, clearance or times.',
    )
    out.findings.push(...part.findings.slice(0, rowLimit))
    for (let i = rowLimit; i < part.findings.length; i++) out.findings.push(part.findings[i])
  } else if (lane.count > 1 && child.lane.type !== 'search') {
    const offset = child.lane.first - lane.first
    for (const f of part.findings) out.findings.push({ ...f, index: f.index! + offset })
    out.floor.push(...part.floor)
  } else if (lane.type === 'ground') {
    const h = part.floor[0]
    if (!out.floor.length || h.raw! < out.floor[0].raw!) out.floor[0] = h
  } else {
    const f = part.findings[0],
      best = out.findings[0]
    if (!f) return
    const [a, b] = c.ctx.spec.interference!.pairs![lane.first]
    const before = (x: Finding, y: Finding) =>
      x.a === y.a
        ? c.ctx.scope.sets.get(b)!.indexOf(x.b) < c.ctx.scope.sets.get(b)!.indexOf(y.b)
        : c.ctx.scope.sets.get(a)!.indexOf(x.a) < c.ctx.scope.sets.get(a)!.indexOf(y.a)
    if (
      !best ||
      f.gap < best.gap ||
      (best.gap === f.gap && (worse(f, best) || (!worse(best, f) && before(f, best))))
    )
      out.findings[0] = f
  }
}
function recoverable(error: unknown) {
  if (error instanceof SceneError && error.code === 'worker_timeout') return true
  return (
    error instanceof Error &&
    /million (face bounds|triangle comparisons)|exceed 64 MiB|700,000 triangles|split partition/i.test(
      error.message,
    )
  )
}

export async function sampleChunk(c: Chunk, run: Runner, signal: AbortSignal) {
  let requests = 0
  async function visit(c: Chunk): Promise<Segment> {
    signal.throwIfAborted()
    requireBudget(
      ++requests <= 1024,
      'One partition required over 1,024 sub-requests. Narrow the assembly, reduce complexity or split it.',
    )
    const work = subset(c)
    try {
      if (work.scope.comparisons > limits.comparisonsPerChunk)
        throw Error('Split partition for comparison budget.')
      const result = await run(c, work, signal)
      if (result.interference?.truncated) throw Error('Split partition for findings.')
      if (result.interference) {
        const { tested, excluded, culled, sameCarrier } = result.interference
        if (tested + excluded + culled + sameCarrier !== work.scope.comparisons)
          throw Error('Incomplete comparison coverage. Retry from a checkpoint.')
      }
      return reportResult(result)
    } catch (error) {
      signal.throwIfAborted()
      if (!recoverable(error)) throw error
      const children = split(c)
      if (!children.length) throw error
      const result = chunkResult()
      for (const child of children) merge(result, c, child, await visit(child))
      return result
    }
  }
  return visit(c)
}

export function readings(c: Chunk, segment: Segment) {
  const { lane, ctx, sample, time } = c
  const list: Measurement[] = []
  const row = { case: ctx.key, sample, time, type: lane.type }
  const prefix = ctx.key + '/' + sample + '/' + lane.type + '/'
  for (const f of segment.findings) {
    const pair = lane.type === 'pair' ? ctx.spec.interference!.pairs![lane.first + f.index!] : [f.a, f.b]
    const key = pairKey(pair[0], pair[1])
    list.push({
      ...row,
      a: f.a,
      b: f.b,
      gap: f.gap,
      state: f.state,
      method: f.method,
      ...(f.overlap === undefined ? {} : { overlap: f.overlap }),
      ...(f.fit ? { fit: f.fit } : {}),
      ...(f.witness ? { witness: f.witness } : {}),
      severity: f.severity,
      targets: f.targets,
      checkId: prefix + (lane.type === 'pair' ? lane.first + f.index! : key),
      pairId: key,
    })
  }
  if (lane.type === 'ground')
    for (const [i, h] of segment.floor.entries()) {
      list.push({
        ...row,
        checkId: prefix + (lane.first + i),
        a: h.solid ?? h.target,
        targets: [h.target],
        gap: h.gap,
        state: h.state,
        severity: h.state === 'grounded' ? 'info' : 'warning',
        method: 'minimum signed mesh vertex distance',
        ...(h.witness ? { witness: h.witness } : {}),
      })
    }
  if (lane.type === 'pair')
    list.sort((a, b) => Number(a.checkId.slice(prefix.length)) - Number(b.checkId.slice(prefix.length)))
  return list
}

export type Coverage = ReturnType<typeof newCoverage>
export const newCoverage = () => ({
  ...counters(),
  cursor: 0,
  completed: 0,
  pairReadings: 0,
  groundReadings: 0,
  skippedPairs: 0,
  alerts: 0,
  reviews: 0,
  minimum: undefined as Measurement | undefined,
  lowestGround: undefined as Measurement | undefined,
  states: {} as Record<string, number>,
  unresolved: [] as Note[],
})
export type StudyOutput = { coverage: Coverage; rows: Measurement[] }
export function emptyStudy(): StudyOutput {
  return { coverage: newCoverage(), rows: [] }
}

export async function runStudy(
  plan: StudyPlan,
  output: StudyOutput,
  run: Runner,
  signal: AbortSignal,
  onProgress: (chunk: Chunk, coverage: Coverage) => void | Promise<void>,
) {
  const { coverage, rows } = output
  for (; coverage.cursor < plan.chunks.length;) {
    signal.throwIfAborted()
    const c = plan.chunks[coverage.cursor],
      lane = c.lane
    try {
      const data = await sampleChunk(c, run, signal)
      signal.throwIfAborted()
      const newRows = readings(c, data)
      requireBudget(
        rows.length + newRows.length <= limits.rows,
        'Storage limit of 60,000 findings. Reduce scope or use explicit pairs.',
      )
      for (const f of newRows) {
        rows.push(f)
        coverage.states[f.state] = (coverage.states[f.state] ?? 0) + 1
        if (f.type === 'ground') {
          if (!coverage.lowestGround || f.gap < coverage.lowestGround.gap) coverage.lowestGround = f
          coverage.groundReadings++
        } else {
          if (f.type === 'pair') coverage.pairReadings++
          if (!coverage.minimum || f.gap < coverage.minimum.gap) coverage.minimum = f
        }
        if (f.severity === 'warning') coverage.alerts++
        if (f.severity === 'review') coverage.reviews++
      }
      if (lane.type === 'pair') coverage.skippedPairs += lane.count - data.findings.length
      combine(coverage, data.counts)
      coverage.completed++
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof SceneError && ['worker_failed', 'resource_limit', 'stale'].includes(error.code))
        throw error
      const message = error instanceof Error ? error.message : 'Validation failed.'
      coverage.unresolved.push({
        case: c.ctx.key,
        time: c.time,
        sample: c.sample,
        type: lane.type,
        ...(lane.type === 'search'
          ? { solids: lane.left.length, cross: lane.right?.length }
          : { first: lane.first, count: lane.count }),
        message,
      })
      if (coverage.unresolved.length >= 128)
        throw new SceneError(
          'resource_limit',
          '128 unresolved partitions. Inspect the first issue and reduce scope.',
        )
    }
    coverage.cursor++
    await onProgress(c, coverage)
  }
  return output
}

export function remaining(plan: StudyPlan, coverage: Coverage) {
  const n = coverage.tested + coverage.culled + coverage.excluded + coverage.sameCarrier
  return {
    remainingChunks: plan.estimate.chunks - coverage.completed,
    solidComparisonsPending: plan.estimate.comparisons - n,
    pairReadingsPending: plan.estimate.pairs - coverage.pairReadings - coverage.skippedPairs,
    groundPending: plan.estimate.ground - coverage.groundReadings,
  }
}
