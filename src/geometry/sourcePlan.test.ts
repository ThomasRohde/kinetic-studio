import { loadSculta } from 'sculta-3d'
import { describe, expect, it, vi } from 'vitest'
import { compileGeometry } from './compile'
import { estimateGeometry } from './estimate'
import { inspectSource } from './profiles'
import { geometryIssues } from './protocol'
import { defaultGeometry, type Geometry } from './schema'
import { geometrySource } from './source'

const engine = await loadSculta()
const make = (source: string, scene = false) =>
  compileGeometry(engine, { kind: 'source', source, scene }).diagnostics
const lint = (source: string, scene = true) => inspectSource(source, scene).issues
const codes = (source: string, scene = true) => lint(source, scene).map((i) => i.code)

describe('source health', () => {
  it('distinguishes visible operands from hidden cutters and last-solid mode', () => {
    const source = 'blank=box(20,18,4)\ntool=cyl(3,8)\nplate=blank | cut(tool)'
    expect(codes(source)).toEqual(['visible-intermediate', 'visible-intermediate'])
    expect(codes(source, false)).toEqual([])
    const hidden = source.replaceAll('blank', '_blank').replaceAll('tool', '_tool')
    expect(codes(hidden)).toEqual([])
    expect(make(hidden, true).parts).toBe(1)
    expect(make(source, true).parts).toBe(3)
    expect(codes(source + '\ndel("blank")\ndel("tool")')).toEqual([])
    expect(codes('blank=box(10,12,4)\nblank=blank | cut(cyl(2,6))')).toEqual([])
  })
  it('retains a legitimate default and reports mixed assignment only as a contextual note', () => {
    const source = 'plain = box(2,2,2)\npainted = box(3,2,4) | move(8,0,0) | mat("brass")'
    const d = make(source, true)
    expect(d).toMatchObject({
      parts: 2,
      components: 2,
      volume: 32,
      issues: [{ severity: 'info', code: 'mixed-materials', line: 1 }],
    })
    expect(d.warnings).toEqual([])
    expect(codes('part = box(2,2,2)')).toEqual([])
    expect(codes('a = box(2,2,2)\nb = box(3,2,4) | move(8,0,0)')).toEqual([])
    expect(codes('a=box(1,2,3) | mat("blue")\nb=a | move(7,0,0)')).toEqual([])
  })
  it('reports repeated placements and coincident faces only for supported configurations', () => {
    expect(codes('a=box(10,10,10); b=box(10,10,10)')).toEqual(['duplicate-instance'])
    expect(codes('a=box(10,10,10); b=box(10,10,10) | move(10.000001,0,0)')).toEqual(['coincident-faces'])
    expect(codes('a=box(10,10,10); b=box(10,10,10) | move(10,40,0)')).toEqual([])
    expect(codes('a=box(10,10,10); b=box(10,10,10) | rot(12,0,45)')).toEqual([])
    const inst = '_post=cyl(2,12)\ninst(_post,at=[(1,2,3),(10,20,30),(1,2.0,3)])'
    expect(lint(inst)).toMatchObject([{ code: 'duplicate-instance', line: 2, column: 1 }])
    expect(codes('a=box(1,2,3) | pattern_linear(4,step=(0,0,0))')).toEqual(['duplicate-instance'])
  })
  it('warns conservatively about thin walls and measures precision without altering a mesh', () => {
    expect(codes('ring=pipe(10,9.999,4)')).toEqual(['thin-wall'])
    expect(codes('ring=pipe(10,9,4)')).toEqual([])
    expect(codes('p=box(12,6,9) | bevel(all,4)')).toEqual(['large-bevel'])
    expect(codes('p=box(60,40,1) | bevel(vertical,4)')).toEqual([])
    expect(codes('p=cyl(8,12,segs=96) | bevel(top_rim,0.6)')).toEqual([])
    const d = make('p=box(12,6,9)')
    expect(d.volume).toBeCloseTo(648)
    expect(d.precision).toEqual({
      unit: 'mm',
      smallestFeatureMm: 6,
      recommendedBevelMm: 1.2,
      toleranceMm: 0.000002861,
    })
    const bevel = make('p=box(12,6,9)\n  | bevel(all,4)')
    expect(bevel.issues?.some((i) => i.code === 'bevel-limit')).toBe(true)
    const thin = make('a=box(100,50,0.00008)')
    expect(thin.issues?.some((i) => i.code === 'near-degenerate')).toBe(true)
    expect(make('a=box(120000,3000,3500)').issues?.some((i) => i.code === 'unusual-scale')).toBe(true)
    expect(
      make('a=box(2,2,2) | add(box(2,2,2) | move(8,0,0))').issues?.some((i) => i.code === 'disconnected'),
    ).toBe(true)
    expect(make('a=box(2,2,2) | pattern_linear(4,step=(8,0,0))').issues ?? []).toEqual([])
    expect(make('label=text3d("AB",height=6,depth=0.4)').issues ?? []).toEqual([])
  })
  it('returns source locations and repair hints for kernel failures and policy violations', () => {
    for (const [text, op, code] of [
      ['  part=box(2,2,2) | cut(box(4,4,4))', 'cut', 'empty-boolean'],
      ['  part=extrude2d([(0,0),(1,1),(0,1),(1,0)],z0=1,z1=2)', 'extrude2d', 'invalid-profile'],
      ['  unit("m")', 'unit', 'units'],
      ['  units("ft")', 'units', 'units'],
      ['  part=load_solid("file.stl")', 'load_solid', 'external-file'],
      ['  part=import("file.stl")', 'import', 'external-file'],
    ] as const) {
      const source = '# 🔧 dimensions\r\n' + text
      try {
        make(source)
        throw Error('Missing issue')
      } catch (error) {
        const issue = geometryIssues(error)?.find((i) => i.severity === 'error')
        expect(issue, text).toMatchObject({ code, line: 2, offset: source.indexOf(op + '(') })
        expect(source.slice(issue!.offset, issue!.end)).toBe(op)
        expect(issue!.repair.length).toBeGreaterThan(12)
      }
    }
  })
  it('honors # comments, quoted calls, scalar floor division and literal material labels', () => {
    const source = [
      '# load("file") | cut(_other)',
      "units('mm')",
      'ratio = 18 // 7',
      'part = box(ratio, 3, 5) | mat("load(test) # units(test) ; cut(abc) profile p=ignored")',
    ].join('\n')
    expect(lint(source)).toEqual([])
    expect(make(source).size).toEqual([2, 3, 5])
    expect(lint('a=box(1,2,3) | mat("brass\\")\nunits("cm")')).toMatchObject([{ code: 'units', line: 2 }])
    expect(codes('p=box(1,2,3,at=[(i,0,0) for i in range(100000,100010)])')).toEqual([])
    expect(codes('p=box(1,2,3,at=[(i,0,0) for i in range(16,2048,2)])')).toContain('pattern-limit')
  })
  it('bounds reports even when many names and warnings coincide', () => {
    const text = Array.from({ length: 250 }, (_, i) => 'box_' + i + '=box(10,10,10)').join('\n')
    expect(lint(text)).toHaveLength(3)
    expect(lint(text).at(-1)?.additional).toBeGreaterThan(0)
    const errors = lint(text + '\npart=box(1,2,3)|pattern_linear(5000,step=(1,2,3))')
    expect(errors.length).toBeLessThanOrEqual(32)
    expect(errors.some((i) => i.severity === 'error')).toBe(true)
  })
})

describe('Sculta workload plan', () => {
  it('accounts for default involute gear sample bands without enforcing them as limits', () => {
    for (const teeth of [12, 41, 42, 46, 47, 58, 59, 64, 65, 136]) {
      const source = 'gear(' + teeth + ',module=2,h=4,bore=2)'
      expect(estimateGeometry({ kind: 'source', source })).toMatchObject({
        confidence: 'estimate',
        triangles: make(source).triangles,
      })
    }
  })
  it('counts explicit loft sections and holes and leaves macro-expanded parts unknown', () => {
    const plan = (source: string) => estimateGeometry({ kind: 'source', source, scene: true })
    expect(
      plan('p=extrude2d([(0,0),(6,0),(6,6),(0,6)],z0=0,z1=1,holes=[[(1,1),(3,1),(2,2)]])').profilePoints,
    ).toBe(7)
    expect(plan('p=loft([(0,[(0,0),(6,0),(6,6)]),(1,[(0,0),(3,0),(3,3)])])').profilePoints).toBe(6)
    expect(plan('def cap(size)=sphere(size)\na=box(1,2,3)\nb=cap(5)')).toMatchObject({
      confidence: 'unknown',
      triangles: null,
    })
  })
  it('counts revolved poles, hollow closures and open caps once', () => {
    for (const path of [
      '[(0,-2),(2,-2),(2,2),(0,2)]',
      '[(1,-2),(2,-2),(2,2),(1,2),(1,-2)]',
      '[(1,-2),(2,-2),(2,2),(1,2)]',
      '[(0,-4),(3,0),(0,4)]',
    ]) {
      const source = 'p=revolve(' + path + ',segs=18)'
      expect(estimateGeometry({ kind: 'source', source })).toMatchObject({
        confidence: 'estimate',
        triangles: make(source).triangles,
      })
    }
  })
  it('estimates rim strips and prism corners separately, retaining the estimate label', () => {
    for (const source of [
      'box(6,7,8)|bevel(all,.1,segs=3)',
      'box(6,7,8)|bevel(vertical,.1,segs=4)',
      'cyl(4,8,segs=24)|bevel(top_rim,.1,segs=2)',
      'cyl(4,8,segs=24)|bevel(outer_rim,.1,segs=3)',
      'box(6,7,8)|shell(.1,open_top=false)',
    ])
      expect(estimateGeometry({ kind: 'source', source })).toMatchObject({
        confidence: 'estimate',
        triangles: make(source).triangles,
      })
  })
  it('matches exact kernel counts for supported primitives and generated copies', () => {
    const values: Geometry[] = [
      ...(['box', 'cylinder', 'pipe', 'sphere', 'torus', 'cone'] as const).map(defaultGeometry),
      { kind: 'cone', radius: 8, topRadius: 5, height: 7, segments: 18 },
      { kind: 'sphere', radius: 1, segments: 5 },
      { kind: 'torus', radius: 4, tube: 1, segments: 31 },
      { kind: 'source', source: 'p=pipe(5,2,3,16)' },
      { kind: 'source', source: 'p=cyl(8,4,segments=12)' },
      { kind: 'source', source: 'p=torus(4,1,20)' },
      { kind: 'source', source: 'p=box(1,2,3) | pattern_linear(count=6,step=(4,0,0))' },
      { kind: 'source', source: 'p=box(1,2,3,at=[(i,0,0) for i in range(0,128,4)])' },
      {
        kind: 'box',
        width: 12,
        depth: 8,
        height: 2,
        operations: [
          { kind: 'linear', count: 3, step: [15, 0, 0] },
          { kind: 'radial', count: 6, radius: 86 },
        ],
      },
    ]
    for (const g of values) {
      const expected = compileGeometry(engine, g).diagnostics
      const plan = estimateGeometry(g)
      expect(plan, geometrySource(g)).toMatchObject({
        triangles: expected.triangles,
        parts: expected.parts,
        copies: expected.components,
        confidence: 'known',
      })
      expect(plan.sourceBytes).toBe(Buffer.byteLength(g.kind === 'source' ? g.source : geometrySource(g)))
    }
  })
  it('counts source copies, hidden prototypes and Booleans without claiming unknown triangle counts', () => {
    const plan = (source: string) => estimateGeometry({ kind: 'source', source, scene: true })
    expect(plan('_post=box(1,2,3)\ninst(_post,at=[(1,2,3),(10,20,30)])')).toMatchObject({
      parts: 2,
      copies: 2,
      triangles: 24,
    })
    expect(plan('p=box(1,2,3,at=[(i*10,0,0) for i in range(10)])')).toMatchObject({
      parts: 1,
      copies: 10,
      triangles: 120,
    })
    expect(plan('p=box(1,2,3) | cut(cyl(1,4)) | intersect(box(4,4,4))')).toMatchObject({
      booleans: 2,
      triangles: null,
      confidence: 'unknown',
    })
    expect(plan('def cap(size)=sphere(size)\na=cap(5)')).toMatchObject({ confidence: 'unknown' })
    expect(plan('p=gear(56,module=2)')).toMatchObject({ confidence: 'estimate' })
    expect(plan('p=box(2,2,2) | cut(cyl(1,4))').estimatedMeshBytes).toBeNull()
  })
  it('rejects excessive static patterns, including aliases and explicit param counts, before native allocation', () => {
    const session = vi.spyOn(engine, 'createSession')
    try {
      for (const source of [
        'p=box(2,2,2) | pattern_linear(512,step=(3,0,0)) | radial(5,r=12)',
        'param n = 64\n_blank=cyl(3,4)|array(n,step=(10,0,0))\np=_blank|radial(64,r=200)',
        'p=sphere(4,segs=96)|array(128,step=(10,0,0))',
        'p=box(2,2,2) | pattern_linear(2e5,step=(3,0,0))',
      ])
        expect(() => make(source)).toThrow(/Pattern|pattern/)
      expect(session).not.toHaveBeenCalled()
    } finally {
      session.mockRestore()
    }
  })
})
