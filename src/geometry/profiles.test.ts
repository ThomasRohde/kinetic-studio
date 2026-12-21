import { loadSculta } from 'sculta-3d'
import { describe, expect, it, vi } from 'vitest'
import { compileGeometry } from './compile'
import { estimateGeometry } from './estimate'
import { parametricVariant } from './patches'
import { expandSource, inspectSource, profilesGuide, usesProfiles } from './profiles'
import { GeometryFailure, geometryIssues } from './protocol'
import { geometryKey } from './source'

const engine = await loadSculta()
const make = (source: string, scene = false) => compileGeometry(engine, { kind: 'source', source, scene })
function failure(source: string) {
  try {
    make(source)
  } catch (e) {
    expect(e).toBeInstanceOf(GeometryFailure)
    const issue = geometryIssues(e)?.find((row) => row.severity === 'error')
    expect(issue).toBeDefined()
    expect(issue!.repair.length).toBeGreaterThan(5)
    expect(issue!.line).toBe(source.slice(0, issue!.offset).split('\n').length)
    return issue!
  }
  throw Error('Expected failure for ' + source.slice(0, 120))
}

describe('named Sculta profiles', () => {
  it('compiles the published editable mounting plate, preserves raw locations and applies a variant', () => {
    const geometry = profilesGuide().geometry
    const base = compileGeometry(engine, geometry)
    expect(base.source).toBe(geometry.source)
    expect(base.diagnostics).toMatchObject({
      parts: 2,
      components: 2,
      watertight: true,
      degenerateFaces: 0,
      size: [64, 42, 9],
      parameters: [
        { name: 'width', line: 2, value: 64, editable: true },
        { name: 'thickness', line: 3, value: 6, editable: true },
        { name: 'pitch', line: 4, value: 14.72, editable: false },
      ],
      profiles: [
        { name: 'edge', points: 28 },
        { name: 'bolts', points: 96, loops: 6 },
        { name: 'hub', points: 6 },
        { name: 'bore', points: 24 },
      ],
      namedParts: [
        { name: 'plate', line: 7, material: true },
        { name: 'collar', line: 11, material: true },
      ],
      precision: { unit: 'mm' },
    })
    expect(base.diagnostics.warnings).toEqual([])
    expect(base.diagnostics.issues ?? []).toEqual([])
    expect(base.diagnostics.profiles?.[0]).toMatchObject({
      boundsMm: { min: [-32, -21], max: [32, 21] },
      validation: 'outline',
    })
    expect(base.diagnostics.profiles?.[0].minimumEdgeMm).toBeGreaterThan(1)
    const next = parametricVariant(geometry, { width: 74, thickness: 8 })
    expect(compileGeometry(engine, next).diagnostics).toMatchObject({
      size: [74, 42, 11],
      parameters: [{ value: 74 }, { value: 8 }, { value: 16 }],
    })
    expect(() => parametricVariant(geometry, { pitch: 17 })).toThrow(/numeric constant/)
    const expanded = expandSource(geometry.source)
    expect(usesProfiles(expanded)).toBe(false)
    expect(make(expanded, true).diagnostics.volume).toBe(base.diagnostics.volume)
    expect(estimateGeometry(geometry)).toMatchObject({
      triangles: base.diagnostics.triangles,
      profilePoints: 154,
      parts: 2,
      copies: 2,
    })
    expect(estimateGeometry(geometry).expandedSourceBytes).toBe(Buffer.byteLength(expanded))
    expect(estimateGeometry(geometry).estimatedMeshBytes).toBe(84 * base.diagnostics.triangles)
  })

  it('supports degree conversion, radians, floor division, signed modulo, functions and precedence', () => {
    const source = [
      'param a = 2+3*4//5',
      'param b = lerp(sqrt(4), 12, clamp(0.25, 0, 1))',
      'param c = min(45, 50, max(2, deg(asin(sin(rad(30))))))',
      'param d = -7 // 2 + (-1 % 3) + pow(3,2) + round(-2.5)',
      'param e = .5e2 + ceil(1.2) - floor(2.1) + abs(-2)*cos(0)',
      'param f = deg(atan2(1,1)+atan(1)+acos(1))+tan(0)',
      'part = box(a,b,c)',
    ].join('\n')
    const values = inspectSource(source).parameters.map((p) => p.value)
    for (const [i, v] of [4, 4.5, 30, 4, 52, 90].entries()) expect(values[i]).toBeCloseTo(v)
    expect(make(source).diagnostics.size[2]).toBeCloseTo(30)
  })

  it.each([
    ['ngon(6,12,30)', 6],
    ['roundrect(52,36,6,6)', 28],
    ['roundrect(52,36,18,6)', 26],
    ['ellipse(19,12,32)', 32],
    ['slot(44,14,12)', 26],
    ['channel(32,18,3)', 8],
    ['ibeam(32,24,3,4)', 12],
    ['periodic(48,0,2*pi,(12+cos(3*t))*cos(t),(12+cos(3*t))*sin(t))', 48],
    ['symmetric(sample(25,0,pi,19*cos(t),12*sin(t)),x)', 48],
    ['symmetric([(0,-9),(6,-9),(8,-6),(8,6),(0,9)],y)', 8],
    ['join(shift(arc(5,-90,90,8),10,0),shift(arc(5,90,270,8),-10,0))', 18],
    ['scale(rotate(ngon(4,8,45),30),2,3)', 4],
  ] as const)('extrudes %s as a strict watertight solid', (helper, n) => {
    const source = 'profile outline = ' + helper + '\npart = extrude2d(outline, z0=0, z1=4)'
    const { diagnostics: d } = make(source)
    expect(d.profiles?.[0].points).toBe(n)
    expect(d).toMatchObject({
      parts: 1,
      components: 1,
      watertight: true,
      degenerateFaces: 0,
      triangles: 4 * n - 4,
    })
  })

  it('reuses profiles across loft, radial features, multiple loops, sweep and a hollow revolve', () => {
    const source = [
      'profile foot = ellipse(20,16,24)',
      'profile tip = rotate(scale(foot,0.65,0.8),8)',
      'housing = loft([(0,foot),(12,tip)],exact=true)',
      'profile rim = ellipse(30,30,48)',
      'profile slots = radial(slot(8,3,6),8,19,10)',
      'fan = extrude2d(rim,z0=-5,z1=-1,holes=slots)',
      'profile corner = ellipse(2,2,12)',
      'profile perforations = loops(shift(corner,-10,0),shift(corner,10,0))',
      'lid = extrude2d(foot,z0=14,z1=17,holes=perforations)',
      'profile sleeve = close(shift(roundrect(3,6,0.6,4),9,22))',
      'drum = revolve(sleeve, segs=32)',
      'bridge = sweep(corner, [(-10,0,30),(10,0,30)])',
    ].join('\n')
    const { diagnostics: d } = make(source, true)
    expect(d).toMatchObject({ parts: 5, components: 5, watertight: true, degenerateFaces: 0 })
    expect(d.warnings).toEqual([])
    expect(d.profiles?.find((p) => p.name === 'slots')?.loops).toBe(8)
  })

  it('keeps multiline declarations, comments, labels, native variable names and old programs distinct', () => {
    const native =
      '# param bad = evil()\nprofile = [(0,0),(2,0),(1,1)]\npart = extrude2d(profile,z0=0,z1=3) | mat("param x = 1 # load(test)")'
    expect(usesProfiles(native)).toBe(false)
    expect(expandSource(native)).toBe(native)
    expect(make(native).diagnostics.volume).toBeCloseTo(3)
    const source =
      '# 🔧 name\r\n  param width = 64 # ignored\r\nprofile panel = roundrect(\r\n width, 42, # span\r\n 6, 8)\r\npart=bad(panel)'
    expect(usesProfiles(source)).toBe(true)
    const inspection = inspectSource(source)
    expect(inspection.parameters[0]).toMatchObject({
      offset: source.indexOf('param'),
      line: 2,
      editable: true,
    })
    expect(inspection.profiles[0]).toMatchObject({ offset: source.indexOf('profile'), line: 3, points: 36 })
    expect(expandSource(source).split('\n')).toHaveLength(source.split('\n').length)
    expect(failure(source)).toMatchObject({
      line: 6,
      column: 6,
      offset: source.indexOf('bad('),
      code: 'sculta',
    })
    expect(geometryKey({ kind: 'source', source })).not.toBe(
      geometryKey({ kind: 'source', source: 'units("mm")\n' + source }),
    )
  })

  it('distinguishes open paths from outlines and discloses bounded crossing tests', () => {
    const inspection = inspectSource('profile path = arc(6,-45,60,8)\nprofile large = ellipse(20,30,512)')
    expect(inspection.profiles.map((p) => p.validation)).toEqual(['path', 'partial'])
    expect(failure('profile flat = [(0,0),(1,0),(2,0)]\npart = extrude2d(flat,z0=0,z1=2)')).toMatchObject({
      code: 'invalid-profile',
      line: 1,
    })
    const source = 'part=box(4,4,4) | mat("finish\nparam fake = 3\n# load(file)")'
    expect(usesProfiles(source)).toBe(false)
    expect(expandSource(source)).toBe(source)
    expect(make(source).diagnostics.parts).toBe(1)
  })

  it.each([
    ['param width = 1/0', 'profile-number'],
    ['param width = sqrt(-1)', 'profile-number'],
    ['param width = pow(2,1024)', 'profile-number'],
    ['param width = clamp(1,10,2)', 'profile-domain'],
    ['param width = new Function()', 'profile-syntax'],
    ['param width = window.value', 'profile-syntax'],
    ['param width = execute(4)', 'profile-function'],
    ['param width = missing + 2', 'profile-name'],
    ['param width = 12\nparam width = 8', 'profile-name'],
    ['param width = 12\nwidth = 8', 'profile-name'],
    ['profile ring = fake(1)', 'profile-function'],
    ['profile ring = ellipse(2,-1,36)', 'profile-dimension'],
    ['profile ring = roundrect(2,2,2)', 'profile-dimension'],
    ['profile ring = channel(12,6,3)', 'profile-dimension'],
    ['profile ring = radial(ellipse(2,1),129,12)', 'profile-count'],
    ['profile ring = bolt_circle(8,10,5,12)', 'profile-overlap'],
    ['profile ring = sample(4097,0,1,t,t)', 'profile-count'],
    ['profile ring = radial(ellipse(2,1,128),80,20)', 'profile-budget'],
    ['profile ring = [(0,0),(2,2),(0,2),(2,0)]', 'invalid-profile'],
    ['profile ring = [(0,0),(0,0),(1,0)]', 'invalid-profile'],
    ['profile ring = []', 'invalid-profile'],
    ['profile ring = periodic(30,0,1,t,0)', 'invalid-profile'],
    ['profile ring = ellipse(1,2,"30")', 'profile-syntax'],
    ['param x = ' + '('.repeat(40) + '1' + ')'.repeat(40), 'profile-depth'],
    ['param x = ' + '-'.repeat(10_000) + '1', 'profile-depth'],
    ['param x = ' + '1+'.repeat(10_000) + '1', 'profile-budget'],
    [
      'profile p = periodic(4096,0,2*pi,' +
        'cos('.repeat(25) +
        't' +
        ')'.repeat(25) +
        ',' +
        'sin('.repeat(25) +
        't' +
        ')'.repeat(25) +
        ')',
      'profile-budget',
    ],
  ])('reports %s before starting a WASM session', (bad, code) => {
    const session = vi.spyOn(engine, 'createSession')
    try {
      const source = '# helper\n' + bad + '\npart=box(1,2,3)'
      const issue = failure(source)
      expect(issue.code).toBe(code)
      expect(issue.line).toBeGreaterThan(1)
      expect(inspectSource(source).issues[0]).toEqual(issue)
      expect(session).not.toHaveBeenCalled()
    } finally {
      session.mockRestore()
    }
  })
})
