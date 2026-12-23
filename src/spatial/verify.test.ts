import { describe, expect, it, vi } from 'vitest'
import { BoxGeometry, Matrix4, Vector3 } from 'three'
import { applyCommands, createDocument, type Vec3 } from '../core'
import { transformed, boxGap, type MeshData } from './model'
import { brief, verify } from './verify'
import { scopeFor, validation } from './query'
import { Budget, closest, penetration } from './distance'

function mesh(width = 2, depth = 2, height = 2): MeshData {
  const box = new BoxGeometry(width, depth, height)
  return {
    local: new Matrix4().elements,
    positions: box.attributes.position.array as Float32Array,
    indices: box.index!.array as Uint16Array,
  }
}
const unit = mesh()
const sample = (m: MeshData = unit, xyz: Vec3 = [0, 0, 0], angle = 0) =>
  transformed([m], new Matrix4().makeRotationZ(angle).setPosition(...xyz))
const check = (a = sample(), b = sample()) => closest(a, b, new Budget())

describe('Posed surface measurements', () => {
  it('distinguishes overlapping bounds, clearance, contact and penetration', () => {
    const strip = mesh(16, 0.5, 2)
    const a = sample(strip, [0, 0, 0], Math.PI / 4),
      b = sample(strip, [0, 1.5, 0], Math.PI / 4)
    expect(boxGap(a.box, b.box)).toBe(0)
    expect(check(a, b).gap).toBeCloseTo(1.5 / Math.SQRT2 - 0.5, 6)
    expect(check(sample(), sample(unit, [2, 0, 0]))).toEqual({ gap: 0, evidence: 'surface distance' })
    expect(check(sample(), sample(unit, [2.153, 0, 0])).gap).toBeCloseTo(0.153)
    expect(check(sample(), sample(unit, [0.41, 0.2, -0.25], 0.2)).evidence).toBe('triangle crossing')
    expect(check(sample(), sample(mesh(0.3, 0.4, 0.5))).evidence).toBe('interior sample')
    expect(check(sample(), sample(unit, [1.9, 0, 0])).evidence).not.toBe('surface distance')
  })
  it('finds skew edge interior minima and ignores unindexed buffer slack', () => {
    const segment = (array: number[]) => ({
      local: new Matrix4().elements,
      positions: new Float32Array(array),
    })
    const a = sample(segment([-4, 0, 0, 4, 0, 0, 0, -1, -1]))
    const b = sample(segment([0, -3, 1, 0, 3, 1, 1, 0, 2]))
    expect(check(a, b).gap).toBeCloseTo(1)
    const extra = new Float32Array([...unit.positions, 70, 20, -900])
    const trimmed = transformed([{ ...unit, positions: extra }], new Matrix4(), new Vector3(0, 0, 1))
    expect(trimmed.floor).toBeCloseTo(-1)
    expect(trimmed.box.max.x).toBe(1)
  })
  it('agrees with analytical separated box distances under a common rigid rotation', () => {
    const mat = new Matrix4().makeRotationZ(1.27).multiply(new Matrix4().makeRotationX(0.34))
    const a = transformed([unit], mat)
    for (let i = 0; i < 60; i++) {
      const v = new Vector3((i % 4) - 2, (i % 7) - 3, 2 + i * 0.327)
      const b = transformed([unit], mat.clone().multiply(new Matrix4().makeTranslation(...v.toArray())))
      const analytic = Math.hypot(...v.toArray().map((x) => Math.max(0, Math.abs(x) - 2)))
      const result = check(a, b)
      expect(result.gap, JSON.stringify({ result, i, x: boxGap(a.box, b.box) })).toBeCloseTo(analytic, 6)
      expect(check(b, a).gap).toBeCloseTo(analytic, 6)
    }
  })
})
const doc = applyCommands(createDocument(), [
  { op: 'create', node: { id: 'machine', name: 'Assembly', position: [0, 0, 1] } },
  {
    op: 'create',
    node: {
      id: 'shoe',
      name: 'Boot',
      parentId: 'machine',
      geometry: { kind: 'box', width: 2, height: 2, depth: 2 },
    },
  },
  { op: 'create', node: { id: 'step', name: 'Obstacle', position: [2.2, 0, 1], sourceId: 'shoe' } },
  {
    op: 'motion',
    motion: {
      id: 'strike',
      targetId: 'shoe',
      kind: 'keys',
      property: 'position',
      keys: [
        { time: 0, value: [0, 0, 0] },
        { time: 1, value: [1, 0, -0.8] },
        { time: 2, value: [-1, 0, 3] },
      ],
      pingPong: { hold: [2, 3], returnEnd: 5 },
    },
  },
])
function inspect(opts: unknown, scene = doc) {
  const spec = validation.parse(opts)
  const scope = scopeFor(scene, spec, 0)
  const bounds = { min: [-1, -1, -1] as Vec3, max: [1, 1, 1] as Vec3 }
  return verify({
    doc: scene,
    spec,
    scope,
    solids: new Map(scope.selected.map((id) => [id, { bounds, meshes: [unit] }])),
  })
}
describe('Multi-time ground and clearance reports', () => {
  it('can omit rigidly attached trim but retain all contacts against other mechanisms', () => {
    const pair = applyCommands(doc, [
      { op: 'create', node: { id: 'cap', name: 'Fixed cap', parentId: 'shoe', sourceId: 'shoe' } },
      { op: 'create', node: { id: 'plate', name: 'Fixed plate', sourceId: 'shoe', position: [2.2, 0, 1] } },
    ])
    const result = inspect(
      { times: [0, 1], interference: { mode: 'mesh', movingOnly: true, detail: 'positions' } },
      pair,
    ).interference!
    expect(result).toMatchObject({ total: 4, sameCarrier: 4 })
    expect(result.findings.every((x) => x.time === 1 && x.state === 'intersection')).toBe(true)
    const withGap = inspect(
      { time: 0, interference: { mode: 'mesh', movingOnly: true, clearance: 0.21, detail: 'positions' } },
      pair,
    ).interference!
    expect(withGap.findings).toHaveLength(4)
    expect(withGap.findings.every((x) => x.state === 'close' && x.gap === 0.2)).toBe(true)
    expect(() => inspect({ interference: { movingOnly: true, pairs: [['step', 'shoe']] } })).toThrow(
      'movingOnly',
    )
  })
  it('finds penetration and detachment under nested reversible transforms', () => {
    const r = inspect({
      times: [0, 1, 2, 4, 5],
      ground: { ids: ['machine'] },
      interference: { mode: 'mesh', pairs: [['step', 'machine']], clearance: 0.3, maxGap: 1 },
    })
    expect(r.samples.map((s) => s.ground![0].state)).toEqual([
      'grounded',
      'below',
      'above',
      'below',
      'grounded',
    ])
    expect(r.samples.map((s) => s.ground![0].gap)).toEqual([0, -0.8, 3, -0.8, 0])
    expect(r.samples.map((s) => Object.keys(s.counts!)[0])).toEqual([
      'close',
      'intersection',
      'detached',
      'intersection',
      'close',
    ])
    expect(r.interference!.total).toBe(5)
    expect(r.interference!.findings[0]).toMatchObject({
      severity: 'warning',
      time: 1,
      state: 'intersection',
      a: 'step',
      b: 'shoe',
      targets: ['step', 'machine'],
    })
  })
  it('measures the depth of an overlap at its deepest point', () => {
    const deep = (a = sample(), b = sample(), floor = 0) => penetration(a, b, new Budget(), floor)
    expect(deep(sample(), sample(unit, [1.7, 0.1, 0.2])).depth).toBeCloseTo(0.3, 3)
    expect(deep(sample(), sample(unit, [1.7, 0.1, 0.2], 0.3)).bound).toBeLessThan(0.7)
    // A thin pin through a wall is as deep as half of the wall.
    const pin = deep(sample(mesh(10, 0.4, 0.4)), sample(mesh(1, 8, 8)))
    expect(pin.depth).toBeCloseTo(0.5, 1)
    expect(Math.abs(pin.point![0])).toBeLessThan(0.05)
    // A solid that is fully inside another one has no surface crossing.
    expect(deep(sample(), sample(mesh(0.4, 0.4, 0.4))).depth).toBeCloseTo(0.8, 1)
    expect(deep(sample(), sample(unit, [2.1, 0, 0]))).toMatchObject({ depth: 0, complete: true })
    expect(deep(sample(), sample(unit, [1.7, 0.1, 0.2]), 0.31).point).toBeUndefined()
  })
  it('gives one line per pair and looks again between the samples', () => {
    const request = { times: [0, 2, 3, 5], interference: { mode: 'mesh' } }
    const { interference: r, ...rest } = brief(inspect(request))
    expect(rest).toMatchObject({ sampled: { count: 4, from: 0, to: 5 } })
    expect(rest).not.toHaveProperty('samples')
    expect(r).not.toHaveProperty('findings')
    // The strike at 1 s falls between two clear samples.
    expect(r).toMatchObject({ total: 0, pairCount: 1, closerLook: { pairs: 1, skipped: 0 } })
    expect(r!.pairs![0]).toMatchObject({ state: 'intersection', positions: 0, betweenSamples: true })
    expect((r!.pairs![0] as { overlap: number }).overlap).toBeGreaterThan(0.5)
    expect(
      brief(inspect({ ...request, interference: { mode: 'mesh', closer: false } })).interference,
    ).toMatchObject({
      pairCount: 0,
    })
  })
  it('keeps measuring an intended fit and reports an overlap that is too large', () => {
    const fit = (overlap: number) =>
      applyCommands(doc, [
        { op: 'fit', fit: { id: 'seat', a: 'step', b: 'machine', kind: 'press', overlap } },
      ])
    const run = (scene: typeof doc, more = {}) =>
      inspect({ times: [0, 1], interference: { mode: 'mesh', closer: false, ...more } }, scene).interference!
    expect(run(fit(0.9))).toMatchObject({
      pairCount: 0,
      fits: [{ id: 'seat', permitted: 0.9, overlap: 0.8 }],
    })
    expect(run(fit(0.5)).pairs).toMatchObject([
      { state: 'intersection', overlap: 0.8, fit: { id: 'seat', permitted: 0.5 } },
    ])
    expect(run(fit(0.9), { detail: 'positions' })).toMatchObject({ total: 0, heldFits: 1, findings: [] })
    expect(run(fit(0.9), { pairs: [['step', 'shoe']] }).findings).toMatchObject([
      { state: 'clear', time: 0 },
      { state: 'fit', severity: 'info', time: 1 },
    ])
    expect(fit(0.9).version).toBe(4)
    const removed = applyCommands(fit(0.9), [{ op: 'remove', id: 'step' }])
    expect(removed.fits).toEqual([])
    expect(applyCommands(fit(0.9), [{ op: 'removeFit', id: 'seat' }]).fits).toEqual([])
    expect(() =>
      applyCommands(doc, [{ op: 'fit', fit: { id: 'x', a: 'step', b: 'gone', kind: 'pin' } }]),
    ).toThrow('missing part')
  })
  it('measures a fit again when a shared parent changes its scale', () => {
    const geometry = { kind: 'box' as const, width: 2, height: 2, depth: 2 }
    const scaled = applyCommands(createDocument('Growing fit'), [
      { op: 'create', node: { id: 'root', name: 'Root' } },
      { op: 'create', node: { id: 'seat', name: 'Seat', parentId: 'root', geometry } },
      { op: 'create', node: { id: 'peg', name: 'Peg', parentId: 'root', position: [1.7, 0, 0], geometry } },
      {
        op: 'motion',
        motion: {
          id: 'grow',
          kind: 'keys',
          targetId: 'root',
          property: 'scale',
          keys: [
            { time: 0, value: [1, 1, 1] },
            { time: 1, value: [2, 2, 2] },
          ],
        },
      },
      { op: 'fit', fit: { id: 'press', a: 'seat', b: 'peg', kind: 'press', overlap: 0.5 } },
    ])
    const report = inspect({ times: [0, 1], interference: { mode: 'mesh', closer: false } }, scaled)
    expect(report.interference!.pairs).toMatchObject([
      { state: 'intersection', overlap: 0.6, time: 1, fit: { permitted: 0.5 } },
    ])
  })
  it('keeps a detached reading of a pair that holds its fit at another time', () => {
    const scene = applyCommands(doc, [
      { op: 'fit', fit: { id: 'seat', a: 'step', b: 'machine', kind: 'press', overlap: 0.9 } },
    ])
    const r = inspect(
      {
        times: [0, 1, 2],
        interference: {
          mode: 'mesh',
          detail: 'pairs',
          pairs: [['step', 'shoe']],
          maxGap: 0.1,
          closer: false,
        },
      },
      scene,
    ).interference!
    expect(r.fits).toBeUndefined()
    expect(r.pairs).toMatchObject([{ state: 'detached', severity: 'warning', time: 2, positions: 3 }])
    expect(r.pairs![0].gap).toBeGreaterThan(1)
  })
  it('does not let a held fit hide another part of the same assembly', () => {
    const geometry = { kind: 'box' as const, width: 2, height: 2, depth: 2 }
    const part = (id: string, parentId: string, x: number, y: number) => ({
      op: 'create' as const,
      node: { id, name: id, parentId, position: [x, y, 0] as Vec3, geometry },
    })
    const build = (gap: number) =>
      applyCommands(createDocument('Seat'), [
        { op: 'create', node: { id: 'left', name: 'Left' } },
        { op: 'create', node: { id: 'right', name: 'Right' } },
        { op: 'create', node: { id: 'empty', name: 'Empty' } },
        part('plug', 'left', 0, 0),
        part('arm', 'left', 0, 9),
        part('socket', 'right', 1.7, 0),
        part('wall', 'right', 2 + gap, 9),
        { op: 'fit', fit: { id: 'seat', a: 'plug', b: 'socket', kind: 'press', overlap: 0.5 } },
        // This group has no solids. The check passes over its fit.
        { op: 'fit', fit: { id: 'old', a: 'empty', b: 'wall', kind: 'pin' } },
      ])
    for (const detail of ['pairs', 'positions'] as const) {
      const run = (gap: number) => {
        const r = inspect(
          {
            time: 0,
            interference: { mode: 'mesh', detail, pairs: [['left', 'right']], clearance: 0.2, maxGap: 0.3 },
          },
          build(gap),
        ).interference!
        return detail === 'pairs' ? r.pairs! : r.findings
      }
      const names = { a: 'arm', b: 'wall', targets: ['left', 'right'], severity: 'warning' }
      expect(run(-0.4)).toMatchObject([{ ...names, state: 'intersection', overlap: 0.4 }])
      expect(run(0.1)).toMatchObject([{ ...names, state: 'close', gap: 0.1 }])
      // The seat still joins the assemblies.
      expect(run(5).filter((f) => f.severity === 'warning')).toEqual([])
    }
  })
  it('does not call a fit held when the depth budget ends early', () => {
    const scene = applyCommands(doc, [
      { op: 'fit', fit: { id: 'seat', a: 'step', b: 'machine', kind: 'press', overlap: 0.9 } },
    ])
    const spent = vi.spyOn(Budget.prototype, 'spent', 'get')
    spent.mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true)
    const r = inspect(
      { times: [1, 1.05], interference: { mode: 'mesh', closer: false } },
      scene,
    ).interference!
    spent.mockRestore()
    expect(r.fits).toBeUndefined()
    expect(r.pairs).toMatchObject([{ state: 'intersection', positions: 2, overlapMeasuredAt: 1 }])
  })
  it('honors ground offset, exclusions in either order, result budget and tolerance', () => {
    const r = inspect({
      times: [1, 4],
      limit: 1,
      ground: { ids: ['machine'], normal: [0, 0, 2], height: -0.77, tolerance: 0.05 },
      interference: { mode: 'bounds', detail: 'positions' },
    })
    expect(r.samples[0].ground![0]).toMatchObject({ state: 'grounded', gap: -0.03 })
    expect(r.interference).toMatchObject({
      total: 2,
      truncated: true,
      findings: [{ state: 'overlap', severity: 'review' }],
    })
    expect(
      inspect({ time: 1, interference: { mode: 'mesh', exclude: [['step', 'machine']] } }).interference,
    ).toMatchObject({ excluded: 1, total: 0 })
    expect(
      inspect({ ground: { ids: ['machine'], normal: [1, 0, 0], height: -1 } }).samples[0].ground![0].gap,
    ).toBe(0)
  })
  it('rejects bad scopes and unbounded samples', () => {
    for (const args of [
      { ground: { normal: [0, 0, 0] } },
      { ground: { ids: ['missing'] } },
      { time: 999 },
      { times: Array(97).fill(0) },
      { times: [0, 1], time: 0 },
      { interference: { pairs: [['machine', 'shoe']] } },
      { interference: { maxGap: 1 } },
      { ids: ['step'], ground: { ids: ['machine'] } },
    ])
      expect(() => inspect(args)).toThrow()
  })
})
