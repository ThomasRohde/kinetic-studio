import { describe, it, expect } from 'vitest'
import { BoxGeometry, Matrix4 } from 'three'
import { createDocument, applyCommands, type Command } from '../core'
import { PoseCache } from './reuse'
import { verify } from './verify'
import { scopeFor, validation } from './query'
import { emptyStudy, planStudy, remaining, runStudy, type Runner } from './study'
import type { Request } from './model'

function fixture(n: number, z = 1) {
  const commands: Command[] = [
    { op: 'create', node: { id: 'odd', name: 'Odd' } },
    { op: 'create', node: { id: 'even', name: 'Even' } },
  ]
  const solids: Request['solids'] = new Map()
  const box = new BoxGeometry(2, 2, 2)
  const meshes = [
    {
      positions: box.attributes.position.array as Float32Array,
      indices: box.index!.array as Uint16Array,
      local: new Matrix4().elements,
    },
  ]
  for (let i = 0; i < n; i++) {
    const id = 'n' + i
    commands.push({
      op: 'create',
      node: {
        id,
        name: id,
        parentId: i % 2 ? 'odd' : 'even',
        position: [i * 4.5, 0, z],
        geometry: { kind: 'box', width: 2, depth: 2, height: 2 },
      },
    })
    solids.set(id, { bounds: { min: [-1, -1, -1], max: [1, 1, 1] }, meshes })
  }
  commands.push({ op: 'motion', motion: { kind: 'spin', axis: 'z', targetId: 'n1', speed: 22, id: 'turn' } })
  const doc = applyCommands(createDocument(), commands)
  const cache = new PoseCache()
  const run: Runner = async (_c, { spec, scope }) => {
    const chosen: Request['solids'] = new Map(
      scope.selected.map((id) => [id, { ...solids.get(id)!, meshes: scope.meshIds.has(id) ? meshes : [] }]),
    )
    return verify({ doc, spec, scope, solids: chosen, study: true }, cache)
  }
  return { doc, solids, run }
}
const query = {
  times: [0, 1.25, 2, 2],
  interference: {
    mode: 'mesh',
    clearance: 3,
    pairs: [
      ['odd', 'even'],
      ['even', 'odd'],
      ['n0', 'n1'],
      ['n0', 'n1'],
    ],
  },
  ground: { ids: ['odd', 'even', 'even'] },
  limit: 120,
}
const abort = () => new AbortController()
describe('partitioned clearance evidence', () => {
  it('retains explicit order, duplicate samples and static BVHs, including resumable cancelled work', async () => {
    const { doc, solids, run } = fixture(12)
    const spec = validation.parse(query)
    const old = verify({ doc, spec, scope: scopeFor(doc, spec, 0), solids })
    const plan = planStudy(doc, { cases: { first: query } })
    const state = emptyStudy(),
      controller = abort()
    await expect(
      runStudy(plan, state, run, controller.signal, (_, p) => {
        if (p.completed === 3) controller.abort()
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(state.coverage.cursor).toBe(3)
    const partial = state.rows.slice()
    await runStudy(plan, state, run, abort().signal, () => {})
    expect(state.rows.slice(0, partial.length)).toEqual(partial)
    expect(state.rows).toHaveLength(28)
    expect(new Set(state.rows.map((r) => r.checkId)).size).toBe(28)
    expect(state.coverage).toMatchObject({ pairReadings: 16, groundReadings: 12, unresolved: [] })
    for (const f of old.interference!.findings)
      expect(
        state.rows.some(
          (r) => r.a === f.a && r.b === f.b && r.time === f.time && r.state === f.state && r.gap === f.gap,
        ),
      ).toBe(true)
    expect(remaining(plan, state.coverage).solidComparisonsPending).toBe(0)
    expect(state.coverage.poseReuses).toBeGreaterThan(0)
    const again = await runStudy(plan, emptyStudy(), run, abort().signal, () => {})
    expect(state).toEqual(again)
  })
  it('partitions dense assembly pairs and ground groups recursively with an exact tie break', async () => {
    const { doc, run } = fixture(20, -1.5)
    const plan = planStudy(doc, { cases: { group: query } })
    const before = await runStudy(plan, emptyStudy(), run, abort().signal, () => {})
    const split: Runner = (c, a, s) => {
      if (a.scope.selected.length > 3) throw Error('Use fewer than 700,000 triangles')
      return run(c, a, s)
    }
    const after = await runStudy(plan, emptyStudy(), split, abort().signal, () => {})
    expect(after.rows).toEqual(before.rows)
    expect(after.coverage.partitions).toBeGreaterThan(40)
    expect(after.coverage.lowestGround?.gap).toBe(-2.5)
    expect(after.coverage.cacheHits).toBeGreaterThan(0)
    expect(remaining(plan, after.coverage).solidComparisonsPending).toBe(0)
  })
  it('covers the off-diagonal pairs, counts the culled work and passes the old foreground limit', async () => {
    const { doc, run } = fixture(720)
    const scope = { times: [0, 0, 0, 0, 0, 0, 0], interference: { mode: 'bounds', clearance: 2.6 } }
    const q = validation.parse(scope)
    expect(() => scopeFor(doc, q, 0)).toThrow(/1,500,000/)
    const plan = planStudy(doc, { cases: { all: scope } })
    expect(plan.estimate.comparisons).toBe((7 * 720 * 719) / 2)
    const output = await runStudy(plan, emptyStudy(), run, abort().signal, () => {})
    expect(output.rows.length).toBe(719 * 7)
    expect(output.rows.filter((r) => r.pairId === 'n351/n352')).toHaveLength(7)
    expect(output.coverage.culled).toBeGreaterThan(1500000)
    expect(remaining(plan, output.coverage).solidComparisonsPending).toBe(0)
    expect(new Set(output.rows.map((r) => r.checkId)).size).toBe(719 * 7)
  })
  it('respects exclusions and reports partial coverage on a failed partition', async () => {
    const { doc, run } = fixture(6)
    const plan = planStudy(doc, {
      cases: {
        a: { interference: { pairs: [['odd', 'even']], exclude: [['even', 'odd']] } },
        b: { ground: { ids: ['odd'] } },
      },
    })
    const output = await runStudy(
      plan,
      emptyStudy(),
      (c, a, s) => {
        if (c.ctx.key === 'b') throw Error('Could not measure target')
        return run(c, a, s)
      },
      abort().signal,
      () => {},
    )
    expect(output.rows).toHaveLength(0)
    expect(output.coverage).toMatchObject({ excluded: 9, skippedPairs: 1, unresolved: [{ case: 'b' }] })
    expect(remaining(plan, output.coverage)).toMatchObject({ remainingChunks: 1, groundPending: 1 })
  })
})
