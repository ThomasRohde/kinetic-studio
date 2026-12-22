import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as T from 'three'
import { applyCommands, createDocument, type SceneDocument, type Vec3 } from '../core'
import { imageGlobals } from '../living/people/imageGlobals.test-support'
import { closest, Budget } from './distance'
import { transformed, type Request } from './model'
import { validation, scopeFor } from './query'
import { LivingProbe } from './posed'
import { verify } from './verify'
import { measureAt } from '../production/tracking'
import { evaluate, worldMatrices } from '../core/motion'
beforeEach(() => imageGlobals())
afterEach(() => vi.unstubAllGlobals())

function request(doc: SceneDocument, input: unknown): Request {
  const spec = validation.parse(input),
    scope = scopeFor(doc, spec, 0)
  const bounds = { min: [0, 0, 0] as Vec3, max: [2, 2, 2] as Vec3 }
  return {
    doc,
    spec,
    scope,
    solids: new Map(scope.selected.map((id) => [id, { bounds, meshes: [] }])),
    living: doc.nodes.flatMap((n) => (n.living ? [{ id: n.id, recipe: n.living }] : [])),
  }
}
function setup() {
  return applyCommands(createDocument(), [
    {
      op: 'create',
      node: {
        id: 'wheel',
        name: 'Service',
        living: { kind: 'mechanism', options: { kind: 'valve', cloth: 'off' } },
      },
    },
    {
      op: 'create',
      node: {
        id: 'lin',
        name: 'Operator',
        living: { kind: 'person', mechanismId: 'wheel', options: { action: 'operator', cloth: 'off' } },
      },
    },
    { op: 'timeline', patch: { duration: 32 } },
  ])
}
it('samples live and setup below the same occurrence, measuring attachment grips and moved soles independently', async () => {
  const doc = setup(),
    probe = new LivingProbe()
  const check = async (input: unknown) => {
    const req = request(doc, input)
    await probe.prepare(req)
    return verify(req, undefined, probe)
  }
  try {
    const measured = await check({ times: [4, 14, 24, 4], ids: ['lin'], ground: {} })
    expect(measured.samples.map((s) => s.ground?.[0].gap)).toEqual([180, 540, 540, 180])
    const stance = measured.samples[0].ground![0].witness!
    expect(stance.a.component).toBeTruthy()
    expect(stance.a.point[2]).toBeCloseTo(180, 4)
    expect(stance.b.point[2]).toBeCloseTo(0, 4)
    const selected = {
      time: 14,
      surfaces: { lin: 'leather', wheel: 'wheel' },
      interference: { mode: 'mesh', pairs: [['lin', 'wheel']] },
    }
    const actual = await check(selected)
    const rest = await check({ ...selected, pose: 'setup' })
    const proxy = await check({ ...selected, surfaces: { lin: '@bones:hand', wheel: 'wheel' } })
    expect(actual.interference!.findings[0].gap).toBeLessThan(12)
    expect(actual.interference!.findings[0].method).toContain('current deformed')
    expect(rest.interference!.findings[0].gap).toBeGreaterThan(1800)
    expect(rest.interference!.findings[0].method).toContain('initial local')
    for (const result of [actual, rest, proxy]) {
      const { gap, witness } = result.interference!.findings[0]
      expect(witness?.b.component?.toLowerCase()).toContain('wheel')
      expect(witness?.a.face).toBeGreaterThanOrEqual(0)
      expect(new T.Vector3(...witness!.a.point).distanceTo(new T.Vector3(...witness!.b.point))).toBeCloseTo(
        gap,
        5,
      )
    }
    expect(actual.interference!.findings[0].witness!.a.component?.toLowerCase()).toContain('leather')
    expect(proxy.interference!.findings[0].method).toContain('bone proxies')
    expect(proxy.interference!.findings[0].gap).toBeGreaterThan(20)
    const pose = (t: number) => measureAt(doc, t, worldMatrices(doc, evaluate(doc, t)))!('lin')!
    expect(pose(14).max[2] - pose(0).max[2]).toBeGreaterThan(350)
    await expect(check({ ...selected, surfaces: { lin: 'missing layer' } })).rejects.toThrow(
      'No matching surface',
    )
    expect(() => request(doc, { surfaces: { missing: '@land' } })).toThrow('living occurrence')
  } finally {
    probe.dispose()
  }
}, 20000)
it('does not infer solid containment from a garment envelope', () => {
  const surface = (width: number) => {
    const g = new T.BoxGeometry(width, width, width)
    return transformed(
      [
        {
          positions: g.attributes.position.array as Float32Array,
          local: new T.Matrix4().elements,
          indices: g.index!.array as Uint16Array,
        },
      ],
      new T.Matrix4(),
    )
  }
  const a = surface(2),
    b = surface(8)
  expect(closest(a, b, new Budget()).evidence).toBe('interior sample')
  b.open = true
  expect(closest(a, b, new Budget())).toMatchObject({ gap: 3, evidence: 'surface distance' })
})
