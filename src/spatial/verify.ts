import { Box3, Vector3 } from 'three'
import { boxOf, dimensions } from '../core/bounds'
import { evaluate, worldMatrices } from '../core/motion'
import { boxGap, transformed, type Request, type Surface } from './model'
import { Budget, closest } from './distance'

const round = (x: number) => +x.toFixed(6)
const key = (a: string, b: string) => (a < b ? a + '/' + b : b + '/' + a)
type State =
  'intersection' | 'overlap' | 'contact' | 'close' | 'detached' | 'clear' | 'separated' | 'candidate'
type Finding = {
  time: number
  a: string
  b: string
  state: State
  gap: number
  method: string
  severity: 'info' | 'warning' | 'review'
  targets?: string[]
}
function rank(v: Finding) {
  return v.state === 'intersection'
    ? 4
    : v.severity === 'warning'
      ? 3
      : v.severity === 'review'
        ? 2
        : v.state === 'contact'
          ? 1
          : 0
}

export function verify({ doc, spec, scope, solids, explode }: Request) {
  Object.freeze(doc.nodes)
  Object.freeze(doc.motions)
  const { ground, interference: search } = spec
  const plane = ground && new Vector3(...ground.normal).normalize()
  const ignored = new Set<string>()
  const members = (id: string) => scope.sets.get(id)!
  for (const [a, b] of search?.exclude ?? [])
    for (const A of members(a)) for (const B of members(b)) ignored.add(key(A, B))
  const budget = new Budget()
  let total = 0,
    tested = 0,
    culled = 0,
    sameCarrier = 0,
    excluded = 0
  const bins: Finding[][] = Array.from({ length: 5 }, () => [])
  const samples = scope.times.map((time) => {
    const frame = evaluate(doc, time, explode)
    const poses = worldMatrices(doc, frame)
    const area = new Box3()
    const surfaces = new Map<string, Surface>(),
      boxes = new Map<string, Box3>()
    for (const [id, part] of solids) {
      const world = poses.get(id)!
      if (!world.elements.every(Number.isFinite))
        throw Error('Non-finite pose for ' + id + ' at ' + time + ' s.')
      const box = boxOf(part.bounds).applyMatrix4(world)
      boxes.set(id, box)
      area.union(box)
      if (part.meshes.length) surfaces.set(id, transformed(part.meshes, world, plane))
    }
    const floor = ground
      ? scope.targets.map((target) => {
          let gap = Infinity,
            solid = ''
          for (const id of members(target)) {
            const h = surfaces.get(id)!.floor - ground.height
            if (h < gap) {
              gap = h
              solid = id
            }
          }
          return {
            target,
            solid: target === solid ? undefined : solid,
            gap: round(gap),
            state: gap < -ground.tolerance ? 'below' : gap > ground.tolerance ? 'above' : 'grounded',
          }
        })
      : undefined
    const counts: Partial<Record<State, number>> = {}
    const add = (finding: Finding) => {
      counts[finding.state] = (counts[finding.state] ?? 0) + 1
      total++
      const rows = bins[rank(finding)]
      if (rows.length < spec.limit) rows.push(finding)
    }
    if (search) {
      const { mode, clearance, tolerance, maxGap, pairs } = search
      const precise = mode === 'mesh'
      function check(a: string, b: string, best?: Finding): Finding | undefined {
        if (search?.movingOnly && scope.carriers.get(a) === scope.carriers.get(b)) {
          sameCarrier++
          return
        }
        if (ignored.size && ignored.has(key(a, b))) {
          excluded++
          return
        }
        const A = precise ? surfaces.get(a)!.box : boxes.get(a)!
        const B = precise ? surfaces.get(b)!.box : boxes.get(b)!
        const lower = boxGap(A, B)
        // For explicit assembly pairs report their minimum separation even
        // beyond the alert range. Broad culling uses only a lower bound.
        if ((!pairs && lower > clearance + tolerance) || (best && lower > best.gap + 1e-6)) {
          culled++
          return
        }
        tested++
        let gap = lower,
          state: State,
          method = 'box lower bound'
        if (precise) {
          const res = closest(
            surfaces.get(a)!,
            surfaces.get(b)!,
            budget,
            pairs ? Infinity : clearance + tolerance,
          )
          if (!res) return
          method = res.evidence
          gap = res.gap
          if (res.evidence !== 'surface distance') state = 'intersection'
          else if (gap <= tolerance) state = 'contact'
          else if (gap + tolerance < clearance) state = 'close'
          else if (maxGap !== undefined && gap > maxGap + tolerance) state = 'detached'
          else state = 'clear'
        } else {
          state =
            gap === 0
              ? 'overlap'
              : maxGap !== undefined && gap > maxGap + tolerance
                ? 'detached'
                : gap <= clearance + tolerance
                  ? 'candidate'
                  : 'separated'
        }
        if (!pairs && (state === 'clear' || state === 'separated')) return
        const severity =
          state === 'intersection' ||
          state === 'detached' ||
          state === 'close' ||
          (state === 'contact' && clearance > tolerance)
            ? 'warning'
            : state === 'candidate' || state === 'overlap'
              ? 'review'
              : 'info'
        return { time, a, b, state, gap: round(gap), method, severity }
      }
      if (pairs) {
        for (const [a, b] of pairs) {
          let best: Finding | undefined
          for (const A of members(a))
            for (const B of members(b)) {
              const row = check(A, B, best)
              if (row && (!best || row.gap < best.gap || (row.gap === best.gap && rank(row) > rank(best))))
                best = row
            }
          if (best) add({ ...best, ...(best.a !== a || best.b !== b ? { targets: [a, b] } : {}) })
        }
      } else {
        const ids = scope.selected
        for (let i = 0; i < ids.length; i++)
          for (let j = i + 1; j < ids.length; j++) {
            const row = check(ids[i], ids[j])
            if (row) add(row)
          }
      }
    }
    return { time, estimatedBounds: dimensions(area), ground: floor, counts: search ? counts : undefined }
  })
  const findings = bins.reverse().flat().slice(0, spec.limit)
  return {
    units: 'mm',
    solids: solids.size,
    samples,
    ground: ground && {
      normal: plane!.toArray(),
      height: ground.height,
      tolerance: ground.tolerance,
      method: 'minimum signed mesh vertex distance',
    },
    interference: search && {
      mode: search.mode,
      clearance: search.clearance,
      tolerance: search.tolerance,
      maxGap: search.maxGap,
      tested,
      culled,
      excluded,
      sameCarrier,
      triangleTests: budget.tests,
      faceBounds: budget.bounds,
      total,
      truncated: total > findings.length,
      findings,
    },
    limits:
      'Discrete poses only. Boxes can over-report. Mesh contacts include near touches and coplanar faces. Interior probes can miss containment. Inspect motion between samples. No fabrication certification.',
  }
}
