import { loadSculta } from 'sculta-3d'
import { Matrix4 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { applyCommands, createDocument, type Command } from '../core'
import { compileGeometry } from '../geometry/compile'
import { localMeshes } from '../render/snapshot'
import bird from './bird.fixture.json'
import type { MeshData, Request } from './model'
import { scopeFor, validation } from './query'
import { brief, verify } from './verify'

// The clockwork of a wind-up bird: 84 parts with gears, cams, a ratchet and a
// fly. Its motion keys are exact at the sample times. Nine joints overlap by
// design. The faults below were real ones, found while it was designed.
const engine = await loadSculta()
type Part = Request['solids'] extends Map<string, infer T> ? T : never
async function compile(source: string): Promise<Part> {
  const { glb, diagnostics } = compileGeometry(engine, { kind: 'source', source })
  const { scene } = await new GLTFLoader().parseAsync(glb, '')
  // Files are in metres with Y up.
  scene.rotation.x = Math.PI / 2
  scene.scale.setScalar(1000)
  scene.updateMatrixWorld(true)
  const meshes: MeshData[] = []
  scene.traverse((o) => {
    const { geometry: g } = o as import('three').Mesh
    if (g)
      meshes.push({
        local: o.matrixWorld.toArray(),
        positions: g.getAttribute('position').array as Float32Array,
        indices: g.index?.array as Uint16Array,
      })
  })
  return { bounds: { min: diagnostics.min, max: diagnostics.max }, meshes }
}
const joints = [
  ['roller_head', 'rod_head'],
  ['roller_tail', 'rod_tail'],
  ['roller_wing', 'rod_wing'],
  ['roller_beak', 'rod_beak'],
  ['rod_head', 'headpin'],
  ['rod_tail', 'tpinlo'],
  ['rod_wing', 'cross'],
  ['cross', 'wpinloN'],
  ['cross', 'wpinloF'],
]
const doc = applyCommands(createDocument(), [
  { op: 'timeline', patch: { duration: 30 } },
  ...bird.nodes.map((node) => ({ op: 'create', node })),
  ...bird.parts.map(([id, parent, source]) => ({
    op: 'create',
    node: {
      id: 's_' + id,
      name: id,
      parentId: parent ?? null,
      geometry: { kind: 'source', source },
    },
  })),
  ...bird.motions.map((m) => ({
    op: 'motion',
    motion: m.keys ? { ...m, keys: m.keys.map(([time, value]) => ({ time, value })) } : m,
  })),
] as Command[])
const withFits = applyCommands(
  doc,
  joints.map(([a, b], i) => ({
    op: 'fit',
    fit: { id: 'joint' + i, a: 's_' + a, b: 's_' + b, kind: 'press', overlap: 2.6 },
  })),
)
const solids: Request['solids'] = new Map()
beforeAll(async () => {
  for (const [id, , source] of bird.parts) solids.set('s_' + id, await compile(source!))
}, 60000)
function check(scene: typeof doc, parts = solids, times = bird.times, closer = false) {
  const spec = validation.parse({
    times,
    interference: { mode: 'mesh', movingOnly: true, tolerance: 0.005, closer },
  })
  const report = brief(verify({ doc: scene, spec, scope: scopeFor(scene, spec, 0), solids: parts }))
  const { pairs, fits } = report.interference!
  return {
    report,
    fits,
    pairs: pairs!,
    names: pairs!.map((p) => [p.a, p.b].map((s) => s.slice(2)).join('/')),
  }
}

describe('clearances of a complete mechanism', () => {
  it('gives one short line per pair with no exclusions', () => {
    const { report, pairs, names } = check(doc)
    expect(pairs.length).toBeLessThanOrEqual(14)
    expect(JSON.stringify(report).length).toBeLessThan(10000)
    for (const [a, b] of joints) expect(names.some((n) => n === a + '/' + b || n === b + '/' + a)).toBe(true)
    expect(pairs.filter((p) => p.state === 'intersection')).toHaveLength(joints.length)
  }, 60000)
  it('measures the intended fits and finds five real faults again', async () => {
    const clean = check(withFits)
    expect(clean.fits).toHaveLength(joints.length)
    expect(clean.pairs.filter((p) => p.state === 'intersection')).toEqual([])

    const source = (id: string) => bird.parts.find((p) => p[0] === id)![2]!
    const broken = new Map(solids)
    for (const [id, text] of [
      ['ratchet', source('ratchet') + ' | move(-1.8,0,0)'],
      ['flyvane', source('flyvane').replace('box(5.4,26,', 'box(5.4,30,')],
      ['bellball', source('bellball').replace('sphere(1.7', 'sphere(1.9')],
      ['headpin', source('headpin').replace('cyl(1.1,', 'cyl(1.2,')],
      ['pawlpost', source('pawlpost').replace('33.200', '45.200').replace('78.600', '84.600')],
    ]) {
      expect(text).not.toBe(source(id))
      broken.set('s_' + id, await compile(text))
    }
    const { pairs, names } = check(withFits, broken)
    for (const fault of [
      'ratchet/drumlip',
      'flyvane/stoplever',
      'bellball/headlink',
      'headpin/bell',
      'crankarm/pawlpost',
    ])
      expect(names).toContain(fault)
    expect(pairs[names.indexOf('ratchet/drumlip')].overlap).toBeCloseTo(0.9, 1)

    // The arm passes the post between these two times.
    const late = check(withFits, broken, [7.1, 7.648], true)
    expect(late.pairs[late.names.indexOf('crankarm/pawlpost')]).toMatchObject({ betweenSamples: true })
  }, 60000)
})
