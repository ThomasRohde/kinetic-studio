import { Box3, Matrix4, Vector3 } from 'three'
import { boxOf, dimensions } from '../core/bounds'
import { boxGap, type Request, type Surface, type Witness } from './model'
import { Budget, closest, penetration, type Depth } from './distance'
import { pairKey as key, type Fit } from './query'
import { PoseCache } from './reuse'

const round = (x: number) => +x.toFixed(6)
const place = (p: number[]) => p.map((x) => +x.toFixed(3))
type State =
  'intersection' | 'overlap' | 'fit' | 'contact' | 'close' | 'detached' | 'clear' | 'separated' | 'candidate'
export type Finding = {
  time: number
  a: string
  b: string
  state: State
  gap: number
  method: string
  severity: 'info' | 'warning' | 'review'
  /** Estimated depth in mm at `deepest`. Absent if it was not measured. */
  overlap?: number
  deepest?: number[]
  fit?: { id: string; permitted: number }
  witness?: Witness
  targets?: string[]
  index?: number
}
export function rank(v: Finding) {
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

const deeper = (a: Finding, b: Finding) => (a.overlap ?? 0) - (b.overlap ?? 0)
export function worse(a: Finding, b: Finding) {
  // The widest opening is the worst reading of parts that must stay together.
  const wider = a.state === 'detached' && b.state === 'detached' ? a.gap - b.gap : b.gap - a.gap
  return (rank(a) - rank(b) || deeper(a, b) || wider) > 0
}
/** All readings of one pair. The worst one represents it. */
type Line = {
  worst: Finding
  /** The worst reading that is not one of the crossings. */
  other?: Finding
  from: number
  to: number
  positions: number
  /** Samples where the surfaces cross. Their depth is measured after the sweep. */
  crossings: number[]
  measured: number
}
type Near = { a: string; b: string; low: number; sample: number }
type Posed = {
  time: number
  surfaces: Map<string, Surface>
  boxes: Map<string, Box3>
  cast?: Map<string, Surface>
  sample?: number
}

function lineOf({ worst: f, from, to, positions, crossings, measured }: Line) {
  const at = f.deepest ?? (f.witness && place(f.witness.a.point))
  return {
    a: f.a,
    b: f.b,
    ...(f.targets ? { targets: f.targets } : {}),
    state: f.state,
    severity: f.severity,
    gap: f.overlap === undefined ? f.gap : undefined,
    overlap: f.overlap,
    ...(at ? { at } : {}),
    time: +f.time.toFixed(4),
    from: +from.toFixed(4),
    to: +to.toFixed(4),
    positions,
    ...(f.fit ? { fit: f.fit } : {}),
    ...(measured < crossings.length ? { overlapMeasuredAt: measured } : {}),
    ...(positions ? {} : { betweenSamples: true }),
  }
}

export function verify(request: Request, cache = new PoseCache(), live?: import('./posed').LivingProbe) {
  if (request.living?.length && !live) throw Error('Missing living pose sampler. Retry in a fresh worker.')
  const { doc, spec, scope, solids, study } = request
  const liveIds = new Set(request.living?.map((o) => o.id))
  const oldHits = cache.hits,
    oldPoses = cache.poseReuses
  Object.freeze(doc.nodes)
  Object.freeze(doc.motions)
  const { ground, interference: search } = spec
  const plane = ground && new Vector3(...ground.normal).normalize()
  const ignored = new Set<string>()
  const members = (id: string) => scope.sets.get(id)!
  for (const [a, b] of search?.exclude ?? [])
    for (const A of members(a)) for (const B of members(b)) ignored.add(key(A, B))
  // A foreground check stops after 45 s. A study divides its work instead.
  let budget = study ? new Budget() : new Budget(24, 160)
  let depths = new Budget(study ? 6 : 40)
  const detail = search?.detail ?? (search?.pairs ? 'positions' : 'pairs')
  const summary = !study && detail === 'pairs'
  const lines = new Map<string, Line>()
  // Sampling can miss a contact between two times. Remember where each pair
  // came nearest, and look there again.
  const closer =
    summary && !live && search?.mode === 'mesh' && search.closer !== false && scope.times.length > 1
  const near = new Map<string, Near>()
  const placed: Map<string, Matrix4>[] = []
  const inPlace = (time: number, world: Map<string, Matrix4>, ...ids: string[]): Posed => ({
    time,
    surfaces: new Map(ids.map((id) => [id, cache.surface(id, solids.get(id)!.meshes, world.get(id)!)])),
    boxes: new Map(),
  })
  let held = 0
  let total = 0,
    tested = 0,
    culled = 0,
    sameCarrier = 0,
    excluded = 0
  const bins: Finding[][] = Array.from({ length: 5 }, () => [])
  function keep(finding: Finding, sample?: number) {
    // The usual state of an intended fit is not a finding of an open search.
    if (finding.state === 'fit' && !summary && !search?.pairs) {
      held++
      return
    }
    if (sample !== undefined) total++
    if (summary) {
      const { a, b, time } = finding
      let line = lines.get(key(a, b))
      if (!line) {
        line = { worst: finding, from: time, to: time, positions: 0, crossings: [], measured: 0 }
        lines.set(key(a, b), line)
      }
      if (worse(finding, line.worst)) line.worst = finding
      line.from = Math.min(line.from, time)
      line.to = Math.max(line.to, time)
      if (sample === undefined) return
      line.positions++
      if (finding.state === 'intersection' && !finding.method.includes('·')) line.crossings.push(sample)
      else if (!line.other || worse(finding, line.other)) line.other = finding
      return
    }
    const rows = bins[rank(finding)]
    if (rows.length < spec.limit) rows.push(finding)
  }
  function classify({ depth, point, bound, complete }: Depth, fit?: Fit): State {
    if (fit && depth <= fit.overlap && (complete || bound <= fit.overlap)) return 'fit'
    const { tolerance } = search!
    const shallow = point && depth <= tolerance && (complete || bound <= 2 * tolerance)
    return shallow && !fit ? 'contact' : 'intersection'
  }
  function depthOf(A: Surface, B: Surface, floor: number): Depth {
    try {
      return penetration(A, B, depths, floor)
    } catch {
      // The depth budget is spent. The intersection itself is still reported.
      return { depth: floor, bound: Infinity, complete: false }
    }
  }
  function measure(at: Posed, a: string, b: string, best?: Finding, range?: number): Finding | undefined {
    const { mode, clearance, tolerance, maxGap, pairs } = search!
    const { time, surfaces, boxes, cast } = at
    const precise = mode === 'mesh'
    const A = precise ? surfaces.get(a)!.box : boxes.get(a)!
    const B = precise ? surfaces.get(b)!.box : boxes.get(b)!
    const lower = boxGap(A, B)
    const alert = clearance + tolerance
    const note = (low: number) => {
      if (!closer || at.sample === undefined) return
      const id = key(a, b),
        old = near.get(id)
      if (!old || low < old.low) near.set(id, { a, b, low, sample: at.sample })
    }
    // For explicit assembly pairs report their minimum separation even
    // beyond the alert range. Broad culling uses only a lower bound.
    if ((!pairs && lower > (range ?? alert)) || (best && lower > best.gap + 1e-6)) {
      culled++
      note(lower)
      return
    }
    tested++
    let witness: Witness | undefined
    let gap = lower,
      state: State,
      method = 'box lower bound',
      overlap: Pick<Finding, 'overlap' | 'deepest'> | undefined
    const fit: Fit | undefined = scope.fits.get(key(a, b))
    if (precise) {
      const res = closest(surfaces.get(a)!, surfaces.get(b)!, budget, range ?? (pairs ? Infinity : alert))
      note(res ? res.gap : Math.max(lower, alert))
      if (!res) return
      method = res.evidence
      witness = res.witness
      gap = res.gap
      if (res.evidence !== 'surface distance') {
        state = 'intersection'
        // The sweep of a summary leaves the depth for later, so that each pair
        // gets a share of the budget.
        if (!summary || at.sample === undefined) {
          const found = depthOf(surfaces.get(a)!, surfaces.get(b)!, 0)
          if (found.point) overlap = { overlap: round(found.depth), deepest: place(found.point) }
          state = classify(found, fit)
        }
      } else if (gap <= tolerance) state = 'contact'
      else if (gap + tolerance < clearance) state = 'close'
      else if (maxGap !== undefined && gap > maxGap + tolerance) state = 'detached'
      else state = 'clear'
      if (fit && (state === 'contact' || state === 'close')) state = 'fit'
    } else {
      state =
        gap === 0
          ? 'overlap'
          : maxGap !== undefined && gap > maxGap + tolerance
            ? 'detached'
            : gap <= alert
              ? 'candidate'
              : 'separated'
    }
    // A closer look needs the measured gap of a clear pair to find its minimum.
    if (!pairs && range === undefined && (state === 'clear' || state === 'separated')) return
    const severity =
      state === 'intersection' ||
      state === 'detached' ||
      state === 'close' ||
      (state === 'contact' && clearance > tolerance)
        ? 'warning'
        : state === 'candidate' || state === 'overlap'
          ? 'review'
          : 'info'
    if (cast?.has(a) || cast?.has(b)) {
      const proxy = [a, b].some((id) => spec.surfaces?.[id]?.toLowerCase().startsWith('@bones'))
      method +=
        ' · ' +
        (spec.pose === 'setup' ? 'initial local pose' : 'current deformed pose') +
        (proxy ? ' · bone proxies' : '')
    }
    return {
      time,
      a,
      b,
      state,
      gap: round(gap),
      method,
      severity,
      ...overlap,
      ...(fit && precise ? { fit: { id: fit.id, permitted: fit.overlap } } : {}),
      ...(witness ? { witness } : {}),
    }
  }
  const samples = scope.times.map((time, sample) => {
    const poses = cache.matrices(request, time)
    if (summary) placed.push(poses)
    const area = new Box3()
    const surfaces = new Map<string, Surface>(),
      boxes = new Map<string, Box3>()
    const cast = live?.sample(request, time, poses, plane)
    for (const [id, part] of solids) {
      const world = poses.get(id)!
      if (!world.elements.every(Number.isFinite))
        throw Error('Non-finite pose for ' + id + ' at ' + time + ' s.')
      const sample = cast?.get(id)
      if (sample) surfaces.set(id, sample)
      const box = sample?.box ?? boxOf(part.bounds).applyMatrix4(world)
      boxes.set(id, box)
      area.union(box)
      if (part.meshes.length) surfaces.set(id, cache.surface(id, part.meshes, world, plane))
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
          const foot = surfaces.get(solid)?.foot
          const witness: Witness | undefined =
            foot && plane
              ? {
                  a: foot,
                  b: {
                    point: new Vector3(...foot.point).addScaledVector(plane, -gap).toArray(),
                    component: 'Datum',
                  },
                }
              : undefined
          return {
            ...(witness ? { witness } : {}),
            target,
            solid: target === solid ? undefined : solid,
            gap: round(gap),
            ...(study ? { raw: gap } : {}),
            state: gap < -ground.tolerance ? 'below' : gap > ground.tolerance ? 'above' : 'grounded',
          }
        })
      : undefined
    const counts: Partial<Record<State, number>> = {}
    const add = (finding: Finding) => {
      counts[finding.state] = (counts[finding.state] ?? 0) + 1
      keep(finding, sample)
    }
    if (search) {
      const { mode, pairs, clearance, tolerance } = search
      const precise = mode === 'mesh'
      const posed: Posed = { time, surfaces, boxes, cast, sample }
      const check = (a: string, b: string, best?: Finding) => {
        if (search.movingOnly && scope.carriers.get(a) === scope.carriers.get(b)) {
          sameCarrier++
          return
        }
        if (ignored.size && ignored.has(key(a, b))) {
          excluded++
          return
        }
        return measure(posed, a, b, best)
      }
      if (pairs) {
        for (const [index, [a, b]] of pairs.entries()) {
          let best: Finding | undefined, seat: Finding | undefined
          const report = (row: Finding) =>
            add({
              ...row,
              ...(study ? { index } : {}),
              ...(row.a !== a || row.b !== b ? { targets: [a, b] } : {}),
            })
          for (const A of members(a))
            for (const B of members(b)) {
              const row = check(A, B, best)
              if (!row) continue
              // A summary learns the depth later, so each crossing gets its own line.
              const crossing = summary && row.state === 'intersection'
              if (crossing) report(row)
              // A seated part is the nearest one, but it must not hide the others.
              if (row.state === 'fit' || (crossing && row.fit)) {
                if (!seat || worse(row, seat)) seat = row
              } else if (!best || row.gap < best.gap || (row.gap === best.gap && worse(row, best))) best = row
            }
          // The seat holds the assemblies together, so nothing is detached.
          if (seat && (!best || best.state === 'detached' || best.severity !== 'warning')) best = seat
          if (best && !(summary && best.state === 'intersection')) report(best)
        }
      } else {
        const ids = scope.selected
        const cross = scope.crossAt
        if (study && !ignored.size && !search.movingOnly && ids.length > 48) {
          const sorted = ids
            .map((id, i) => ({ i, box: precise ? surfaces.get(id)!.box : boxes.get(id)! }))
            .sort((a, b) => a.box.min.x - b.box.min.x)
          let skipped =
            cross === undefined ? (ids.length * (ids.length - 1)) / 2 : cross * (ids.length - cross)
          for (let i = 0; i < sorted.length; i++) {
            const u = sorted[i],
              end = u.box.max.x + clearance + tolerance + 1e-6
            for (let j = i + 1; j < sorted.length && sorted[j].box.min.x <= end; j++) {
              const v = sorted[j]
              if (cross !== undefined && u.i < cross === v.i < cross) continue
              skipped--
              const row = check(ids[Math.min(u.i, v.i)], ids[Math.max(u.i, v.i)])
              if (row) add(row)
            }
          }
          culled += skipped
        } else
          for (let i = 0; i < (cross ?? ids.length); i++)
            for (let j = cross ?? i + 1; j < ids.length; j++) {
              const row = check(ids[i], ids[j])
              if (row) add(row)
            }
      }
    }
    return { time, estimatedBounds: dimensions(area), ground: floor, counts: search ? counts : undefined }
  })
  if (summary) measureDepths()
  const closerLook = closer ? lookCloser() : undefined
  /** Give each crossing pair one position in turn, spread over its samples,
   * until all are measured or the budget is spent. */
  function measureDepths() {
    const work = [...lines.values()]
      .filter((l) => l.crossings.length)
      .map((line) => {
        const { a, b } = line.worst
        const n = line.crossings.length
        const order: number[] = []
        for (let step = 1; step < 2 * n; step *= 2)
          for (let i = 0; i < n; i += Math.max(1, Math.ceil(n / step)))
            if (!order.includes(line.crossings[i])) order.push(line.crossings[i])
        for (const i of line.crossings) if (!order.includes(i)) order.push(i)
        return {
          line,
          a,
          b,
          order,
          fit: scope.fits.get(key(a, b)),
          known: [] as number[][],
          best: undefined as Depth | undefined,
          time: 0,
          bound: 0,
          complete: true,
        }
      })
    for (let turn = 0; ; turn++) {
      const left = work.filter((w) => turn < w.order.length)
      if (!left.length || depths.spent) break
      for (const w of left) {
        const sample = w.order[turn],
          world = placed[sample]
        const base = world.get(w.b)!,
          relative = base.clone().invert().multiply(world.get(w.a)!)
        // A shared parent can change the scale, and then the depth changes too.
        const linear = base.clone().setPosition(0, 0, 0),
          metric = linear.clone().transpose().multiply(linear)
        const pose = [...relative.elements, ...metric.elements]
        const same = w.known.some((old) => old.every((x, i) => Math.abs(x - pose[i]) < 1e-7))
        if (!same) {
          const { surfaces } = inPlace(scope.times[sample], world, w.a, w.b)
          const found = depthOf(surfaces.get(w.a)!, surfaces.get(w.b)!, w.best?.depth ?? 0)
          if (depths.spent) break
          w.known.push(pose)
          w.complete &&= found.complete
          w.bound = Math.max(w.bound, found.bound)
          if (found.point || !w.best) {
            w.best = found
            w.time = scope.times[sample]
          }
        }
        w.line.measured++
      }
    }
    for (const { line, a, b, fit, best, time, bound, complete } of work) {
      if (!best) continue
      // An unmeasured position can be deeper, so a small depth proves nothing yet.
      const state =
        line.measured < line.crossings.length ? 'intersection' : classify({ ...best, bound, complete }, fit)
      line.worst = {
        ...line.worst,
        a,
        b,
        time: best.point ? time : line.worst.time,
        state,
        severity:
          state === 'intersection' || (state === 'contact' && search!.clearance > search!.tolerance)
            ? 'warning'
            : 'info',
        ...(best.point ? { overlap: round(best.depth), deepest: place(best.point) } : {}),
      }
      // A held fit or a light contact must not hide a warning from another time.
      if (line.other && worse(line.other, line.worst)) line.worst = line.other
    }
  }
  /** Halve the interval around the nearest pose of each pair a few times. The
   * result is still a set of samples. */
  function lookCloser() {
    const alert = search!.clearance + search!.tolerance
    const order = scope.times.map((_, i) => i).sort((i, j) => scope.times[i] - scope.times[j])
    const rankOf = new Map(order.map((i, n) => [i, n]))
    const corner = new Vector3(),
      moved = new Vector3()
    /** The longest path of a corner of a solid between two placements. */
    function path(id: string, from: Matrix4, to: Matrix4) {
      const { min, max } = boxOf(solids.get(id)!.bounds)
      let most = 0
      for (let n = 0; n < 8; n++) {
        corner.set(n & 1 ? max.x : min.x, n & 2 ? max.y : min.y, n & 4 ? max.z : min.z)
        most = Math.max(most, moved.copy(corner).applyMatrix4(from).distanceTo(corner.applyMatrix4(to)))
      }
      return most
    }
    /** How far two solids can come nearer to each other between two samples. A
     * spinning part makes one of these views much too large. */
    function travel(a: string, b: string, i: number, j: number) {
      const at = (id: string, n: number) => placed[n].get(id)!
      const seen = (id: string, from: string, n: number) => at(from, n).clone().invert().multiply(at(id, n))
      return Math.min(
        path(a, at(a, i), at(a, j)) + path(b, at(b, i), at(b, j)),
        path(a, seen(a, b, i), seen(a, b, j)),
        path(b, seen(b, a, i), seen(b, a, j)),
      )
    }
    const work: { pair: Near; times: [number, number, number]; reach: number; room: number }[] = []
    for (const [id, pair] of near) {
      const line = lines.get(id),
        worst = line?.worst
      // A pair that always crosses has no hidden contact.
      if (line && line.crossings.length === scope.times.length) continue
      const middle = worst?.overlap ? scope.times.indexOf(worst.time) : pair.sample
      const n = rankOf.get(middle)!
      const before = order[Math.max(0, n - 1)],
        after = order[Math.min(order.length - 1, n + 1)]
      const reach = Math.max(travel(pair.a, pair.b, before, middle), travel(pair.a, pair.b, middle, after))
      if (reach < 1e-6 || pair.low > reach + alert) continue
      const times: [number, number, number] = [scope.times[before], scope.times[middle], scope.times[after]]
      work.push({ pair, times, reach, room: worst ? Infinity : pair.low / reach })
    }
    // First the pairs that have no finding yet and are near for their speed.
    work.sort((x, y) => (x.room === y.room ? 0 : x.room - y.room))
    const poses = new Map<number, Map<string, Matrix4>>()
    let extra = 0,
      pairs = 0
    // This step may stop early, but it never fails the check itself.
    const sweep = budget
    budget = new Budget(12, 80)
    depths = new Budget(20)
    const counts = [tested, culled]
    const pose = (time: number) => {
      if (!poses.has(time)) poses.set(time, cache.matrices(request, time))
      return poses.get(time)!
    }
    function descend({ pair: { a, b }, times, reach }: (typeof work)[number]) {
      let [left, middle, right] = times
      // The parts cannot close a gap that is larger than their travel, and each
      // round halves the travel. Curved paths get some room.
      const look = (time: number, share: number) => {
        extra++
        const row = measure(inPlace(time, pose(time), a, b), a, b, undefined, 1.2 * reach * share + alert)
        if (row && row.state !== 'clear') keep(row)
        return row ? (row.overlap ? -row.overlap : row.gap) : Infinity
      }
      let lowest = look(middle, 1)
      for (let share = 1; share > 1 / 32 && lowest < Infinity; share /= 2) {
        const early = (left + middle) / 2,
          late = (middle + right) / 2
        const x = early === middle ? Infinity : look(early, share),
          y = late === middle ? Infinity : look(late, share)
        if (Math.min(x, y) < lowest) {
          lowest = Math.min(x, y)
          if (x <= y) [middle, right] = [early, middle]
          else [left, middle] = [middle, late]
        } else [left, right] = [early, late]
      }
    }
    try {
      for (const item of work) {
        if (extra >= 900) break
        descend(item)
        pairs++
      }
    } catch (error) {
      if (!budget.spent) throw error
    }
    budget = sweep
    ;[tested, culled] = counts
    return { pairs, samples: extra, skipped: work.length - pairs }
  }
  const all = [...lines.values()].sort((x, y) =>
    worse(x.worst, y.worst) ? -1 : worse(y.worst, x.worst) ? 1 : 0,
  )
  const listed = all.filter((l) => l.worst.state !== 'fit')
  const seated = all.filter((l) => l.worst.state === 'fit')
  const fits = seated
    .slice(0, 64)
    .map(({ worst: f }) => ({ ...f.fit!, a: f.a, b: f.b, overlap: f.overlap ?? 0 }))
  const findings = bins.reverse().flat().slice(0, spec.limit)
  return {
    units: 'mm',
    solids: solids.size,
    ...(live
      ? {
          living: {
            openPlacements: scope.selected.filter((id) => liveIds.has(id)).length,
            pose: spec.pose ?? 'current',
            surfaces: spec.surfaces,
            samples: live.samples,
            method:
              'CPU skin, morph and wind on visible triangles within each placement at a fixed analysis LOD. @bones uses approximate capsules. Terrain bounds use padded tile spheres. Alpha masks do not cut holes. Open surfaces have no certified volume. Setup freezes local deformation at zero while rigid parents keep their sample time.',
          },
        }
      : {}),
    ...(study ? { cache: { surfaces: cache.hits - oldHits, poses: cache.poseReuses - oldPoses } } : {}),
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
      truncated: summary ? listed.length > spec.limit : total > findings.length,
      findings,
      ...(held ? { heldFits: held } : {}),
      ...(summary ? { pairCount: listed.length, pairs: listed.slice(0, spec.limit).map(lineOf) } : {}),
      ...(fits.length ? { fits } : {}),
      ...(seated.length > fits.length ? { fitCount: seated.length } : {}),
      ...(closerLook ? { closerLook } : {}),
    },
    limits:
      'Discrete poses only. Boxes can over-report. Mesh contacts include near touches and coplanar faces. An overlap is an estimate at its deepest point. Interior probes can miss containment. Inspect motion between samples. No fabrication certification.',
  }
}

/** Leave out the parts of a report that one line per pair replaces. */
export function brief(report: ReturnType<typeof verify>) {
  if (!report.interference?.pairs) return report
  const { samples, interference, ...rest } = report
  const { findings: _, ...lines } = interference
  if (samples.length < 2) return { ...rest, samples, interference: lines }
  const times = samples.map((s) => s.time)
  return {
    ...rest,
    sampled: { count: times.length, from: Math.min(...times), to: Math.max(...times) },
    ...(rest.ground ? { samples: samples.map(({ time, ground }) => ({ time, ground })) } : {}),
    interference: lines,
  }
}
