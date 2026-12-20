import { loadSculta } from 'sculta-3d'
import { describe, expect, it, vi } from 'vitest'
import { compileGeometry } from './compile'
import { defaultGeometry, defaultOperation, geometrySchema, type Geometry } from './schema'
import { geometryKey, geometrySource } from './source'

const engine = await loadSculta()
const make = (geometry: Geometry) => compileGeometry(engine, geometry)
function gltf(buffer: ArrayBuffer) {
  expect(new DataView(buffer).getUint32(0, true)).toBe(0x46546c67)
  const length = new DataView(buffer).getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)))
}

describe('Sculta WASM integration', () => {
  it('rotates Boolean operands in the same XYZ frame as a node, then translates', () => {
    const { diagnostics } = make({
      kind: 'box',
      width: 20,
      depth: 20,
      height: 20,
      operations: [
        {
          kind: 'intersect',
          shape: { kind: 'box', width: 2, depth: 4, height: 8 },
          rotation: [90, 90, 0],
          position: [1, 2, 3],
        },
      ],
    })
    for (const [i, n] of [8, 2, 4].entries()) expect(diagnostics.size[i]).toBeCloseTo(n)
    for (const [i, n] of [-3, 1, 1].entries()) expect(diagnostics.min[i]).toBeCloseTo(n)
  })
  it('compiles every built-in shape through strict manifold checks', () => {
    for (const kind of [
      'box',
      'sphere',
      'cylinder',
      'cone',
      'pipe',
      'torus',
      'gear',
      'extrude',
      'revolve',
      'source',
    ] as const) {
      const shape = defaultGeometry(kind)
      const { diagnostics, glb } = make(shape)
      expect(diagnostics).toMatchObject({
        watertight: true,
        degenerateFaces: 0,
        boundaryEdges: 0,
        nonManifoldEdges: 0,
        nonManifoldVertices: 0,
        parts: 1,
        components: 1,
      })
      expect(diagnostics.volume).toBeGreaterThan(0)
      expect(diagnostics.triangles).toBeGreaterThan(0)
      expect(gltf(glb).nodes.length).toBe(1)
      const restored = make({ kind: 'source', source: geometrySource(shape) })
      expect(restored.diagnostics.size).toEqual(diagnostics.size)
      expect(restored.diagnostics.volume).toBeCloseTo(diagnostics.volume)
    }
  })
  it('normalizes default options and key order, keeping export scopes distinct', () => {
    const gear: Geometry = { kind: 'gear', teeth: 32, module: 2, height: 4 }
    expect(geometryKey(gear)).toBe(geometryKey({ height: 4, module: 2, teeth: 32, kind: 'gear', bore: 0 }))
    const recipe = geometrySource(gear)
    expect(geometryKey(gear)).toBe(geometryKey({ kind: 'source', source: recipe }))
    expect(geometryKey(gear)).not.toBe(geometryKey({ kind: 'source', source: recipe, scene: true }))
    const { sourceNames, lastPart } = make(gear).diagnostics
    expect(make({ kind: 'source', source: recipe }).diagnostics).toMatchObject({ sourceNames, lastPart })
  })
  it('uses Z-up mm for measurements and Y-up metres for transport', () => {
    const { diagnostics, glb } = make({ kind: 'source', source: 'box(10,20,30) | move(1,2,3)' })
    expect(diagnostics.min).toEqual([-4, -8, -12])
    expect(diagnostics.max).toEqual([6, 12, 18])
    const metadata = gltf(glb)
    expect(metadata.accessors[0].min).toEqual([-0.004, -0.012, -0.012])
    expect(metadata.accessors[0].max).toEqual([0.006, 0.018, 0.008])
  })
  it('measures selected part and retains GLB instance transforms for multipart sources', () => {
    const source = 'one=box(2,2,2)\ntwo=box(2,2,2) | move(8,0,0)'
    const one = make({ kind: 'source', source })
    expect(one.diagnostics).toMatchObject({
      parts: 1,
      lastPart: 'two',
      sourceNames: ['one', 'two'],
      size: [2, 2, 2],
      min: [7, -1, -1],
    })
    const both = make({ kind: 'source', source, scene: true })
    expect(both.diagnostics).toMatchObject({ parts: 2, size: [10, 2, 2], volume: 16 })
    const data = gltf(both.glb)
    expect(data.nodes).toHaveLength(2)
    expect(data.nodes[1].translation[0]).toBeCloseTo(0.008)
    expect(data.meshes).toHaveLength(1)
  })
  it('inspects explicit inst() entries excluded from the kernel parts dictionary', () => {
    const { diagnostics } = make({
      kind: 'source',
      source: '_p=box(1,2,3)\ninst(_p,at=[(1,2,3),(4,5,6)])',
      scene: true,
    })
    expect(diagnostics.parts).toBe(2)
    expect(diagnostics.volume).toBeCloseTo(12)
    diagnostics.size.forEach((v, i) => expect(v).toBeCloseTo([4, 5, 6][i]))
  })
  it('produces true Boolean, shell, bevel, and pattern operations', () => {
    const volume = make(defaultGeometry('box')).diagnostics.volume
    for (const kind of ['union', 'subtract', 'intersect', 'shell', 'bevel', 'linear', 'radial'] as const) {
      const op = defaultOperation(kind)
      const r = make({ kind: 'box', width: 24, depth: 18, height: 12, operations: [op] })
      if ('count' in op) {
        expect(r.diagnostics.components).toBe(op.count)
        expect(r.diagnostics.volume).toBeCloseTo(volume * op.count)
      } else if (op.kind === 'union') expect(r.diagnostics.volume).toBeGreaterThan(volume)
      else expect(r.diagnostics.volume).toBeLessThan(volume)
    }
    const through = make({
      kind: 'box',
      width: 24,
      depth: 18,
      height: 12,
      operations: [
        {
          kind: 'subtract',
          shape: { kind: 'cylinder', radius: 2, height: 30 },
          rotation: [90, 0, 0],
          position: [3, 0, 0],
        },
      ],
    })
    expect(through.diagnostics.volume).toBeCloseTo(volume - 18 * 128 * Math.sin(Math.PI / 32), 4)
  })
  it('rejects invalid parameters, unsupported units, external assets and invalid volumes', () => {
    expect(geometrySchema.safeParse({ kind: 'box', width: 1, depth: 2, height: 0 }).success).toBe(false)
    expect(
      geometrySchema.safeParse({ kind: 'pipe', outerRadius: 1, innerRadius: 2, height: 3 }).success,
    ).toBe(false)
    expect(() => make({ kind: 'source', source: 'units("m")\nbox(1,2,3)' })).toThrow(/millimetres/)
    expect(() => make({ kind: 'source', source: 'load("anything.glb")' })).toThrow(/File loading/)
    expect(() => make({ kind: 'source', source: 'load_scene("anything.glb")' })).toThrow(/File loading/)
    expect(() => make({ kind: 'source', source: 'box(1,2,3) | cut(box(2,4,6))' })).toThrow(/empty|invalid/i)
    expect(() => make({ kind: 'source', source: '_local = box(1,2,3)' })).toThrow(/visible solids/)
    expect(() => make({ kind: 'source', source: 'box(1,2,3) # load("ignored")' })).not.toThrow()
  })
  it('checks generated pattern sizes before copying and preserves source equivalence', () => {
    const batch: Geometry = {
      kind: 'box',
      width: 1,
      depth: 2,
      height: 3,
      operations: [
        { kind: 'bevel', width: 0.1 },
        { kind: 'linear', count: 3, step: [4, 0, 0] },
        { kind: 'radial', count: 5, radius: 12 },
      ],
    }
    const generated = make(batch).diagnostics
    const script = make({ kind: 'source', source: geometrySource(batch) }).diagnostics
    expect(generated.components).toBe(15)
    expect(generated.triangles).toBe(script.triangles)
    expect(generated.volume).toBeCloseTo(script.volume, 6)
    expect(() =>
      make({
        kind: 'sphere',
        segments: 96,
        radius: 3,
        operations: [{ kind: 'linear', count: 256, step: [10, 0, 0] }],
      }),
    ).toThrow(/Pattern would exceed/)
  })
  it('keeps state transactional, including after a failed edit', () => {
    const s = engine.createSession()
    try {
      s.eval('part=box(1,2,3)', { unit: 'mm' })
      s.tx('checkpoint', 'valid')
      const before = s.invariants()
      expect(() => s.eval('part=box(6,7,8)\npart=missing(5)')).toThrow()
      expect(s.invariants()).toEqual(before)
      s.eval('part=box(3,4,5)')
      s.tx('rollback', 'valid')
      expect(s.invariants()).toEqual(before)
    } finally {
      s.free()
    }
  })
  it('releases every WASM session once across success, failure and instance inspection', () => {
    const makeSession = engine.createSession.bind(engine)
    const free = vi.fn()
    const sessions = vi.spyOn(engine, 'createSession').mockImplementation(() => {
      const s = makeSession()
      const dispose = s.free.bind(s)
      s.free = () => {
        dispose()
        free()
      }
      return s
    })
    try {
      for (let i = 0; i < 60; i++) make({ kind: 'box', width: 1 + i, depth: 2, height: 3 })
      expect(() => make({ kind: 'source', source: 'bad()' })).toThrow()
      make({ kind: 'source', source: '_p=box(1,2,3)\ninst(_p,at=[(1,2,3),(4,5,6)])', scene: true })
      expect(free).toHaveBeenCalledTimes(63)
      expect(sessions).toHaveBeenCalledTimes(63)
    } finally {
      sessions.mockRestore()
    }
  })
})
