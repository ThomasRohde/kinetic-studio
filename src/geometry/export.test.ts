import { execFileSync } from 'node:child_process'
import { loadSculta, type ScultaObservation } from 'sculta-3d'
import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, evaluate, worldMatrices } from '../core'
import { compileGeometry } from './compile'
import { exportSculta } from './export'

const engine = await loadSculta()

describe('Sculta-Pipe snapshot', () => {
  it('exports world-space animated pivots, nested transforms, linked geometry, and visible selection through the real CLI', () => {
    const doc = applyCommands(createDocument('Rig', 'test'), [
      {
        op: 'create',
        node: {
          id: 'rig',
          name: 'Assembly',
          rotation: [22, 15, 4],
          position: [10, 20, 30],
          scale: [1.4, 0.8, 1.3],
          pivot: [2, 1, -1],
        },
      },
      {
        op: 'create',
        node: {
          id: 'one',
          name: 'Plate',
          geometry: { kind: 'box', width: 8, depth: 4, height: 3 },
          parentId: 'rig',
          rotation: [8, 3, 7],
          position: [4, 1, -7],
          pivot: [1, 2, 3],
          material: { color: '#78d5aa', roughness: 0.5, metalness: 0.8 },
        },
      },
      {
        op: 'create',
        node: { id: 'two', name: 'Linked plate', sourceId: 'one', parentId: 'rig', position: [-6, 9, 10] },
      },
      { op: 'create', node: { id: 'three', name: 'Outside assembly', sourceId: 'one' } },
      {
        op: 'create',
        node: { id: 'invisible', name: 'Hidden', sourceId: 'one', parentId: 'rig', visible: false },
      },
      { op: 'motion', motion: { id: 'spin', targetId: 'one', kind: 'spin', speed: 14 } },
      { op: 'motion', motion: { id: 'separate', targetId: 'two', kind: 'explode', offset: [3, 2, 1] } },
    ])
    const options = { time: 1.75, explode: 0.5, ids: ['rig'] }
    const output = exportSculta(doc, options)
    const result = execFileSync(
      process.execPath,
      ['node_modules/sculta-3d/bin/sculta.mjs', 'eval', '--strict', '--scene', '--json', '-'],
      { input: output, encoding: 'utf8' },
    )
    const report: ScultaObservation = JSON.parse(result)
    expect(report.ok).toBe(true)
    const world = worldMatrices(doc, evaluate(doc, options.time, options.explode))
    expect(Object.keys(report.parts)).toEqual(['ks0_1_one', 'ks0_2_two'])
    expect(output).toContain('metallic=0.8, roughness=0.5')
    expect(output.split('box(')).toHaveLength(2)
    for (const [part, t] of [
      ['ks0_1_one', 'one'],
      ['ks0_2_two', 'two'],
    ]) {
      const box = new Box3(new Vector3(-4, -2, -1.5), new Vector3(4, 2, 1.5)).applyMatrix4(world.get(t)!)
      box.min.toArray().forEach((value, i) => expect(report.parts[part].bbox_min[i]).toBeCloseTo(value, 6))
      box.max.toArray().forEach((value, i) => expect(report.parts[part].bbox_max[i]).toBeCloseTo(value, 6))
    }
    const selected = exportSculta(doc, { ids: ['two'] })
    expect(selected).toContain('ks0_1_two')
    expect(selected).not.toContain('ks0_1_one')
  })
  it('preserves Sculta authorship, isolates aliases and excludes helpers across components', () => {
    const raws = [
      { kind: 'source', source: '_test=3\npart=box(2,2,_test)\nshaft=pipe(4,3,7)', scene: true },
      { kind: 'source', source: 'part=box(10,10,3)\nbolt=part | cut(cyl(2,6))' },
      { kind: 'source', source: 'r = 3 # comment with = and |\n  sphere(r)\n   | move(12, 4, 3)' },
      { kind: 'source', source: 'box(5,2,1) | mat("literal\u0023part", color=(.2,.3,.4))' },
      { kind: 'source', source: 'box(3,3,3)\nsmooth(28)\nweight=2' },
      { kind: 'source', source: 'box(2,2,2)\np=box(3,2,1)', scene: true },
      { kind: 'source', source: 'result=box(2,4,6)\nflat()' },
    ] as const
    const doc = applyCommands(
      createDocument('Test\nnot_code()', 'assembly'),
      raws.map((geometry, i) => ({
        op: 'create',
        node: { id: 'p' + i, name: 'Body ' + i + '\nnot_code()', position: [i * 30, 0, 0], geometry },
      })),
    )
    const diagnostics = raws.map((g) => compileGeometry(engine, g).diagnostics)
    const source = exportSculta(doc, { diagnostics: (id) => diagnostics[Number(id.slice(1))] })
    const s = engine.createSession()
    try {
      const result = s.eval(source, { strict: true })
      expect(result.ok).toBe(true)
      expect(Object.keys(result.parts)).toHaveLength(9)
      expect(result.parts.ks0_4_p2.bbox_max[0]).toBeCloseTo(75)
      expect(result.parts.ks0_5_p3.volume).toBeCloseTo(10)
      expect(result.parts.ks0_6_p4.volume).toBeCloseTo(27)
      expect(result.parts.ks0_7_p5.volume + result.parts.ks0_8_p5.volume).toBeCloseTo(14)
      expect(result.parts.ks0_9_p6.volume).toBeCloseTo(48)
      expect(result.parts.ks0_3_p1.volume).toBeCloseTo(diagnostics[1].volume)
      expect(s.exportSceneBytes().byteLength).toBeGreaterThan(1000)
    } finally {
      s.free()
    }
  })
})
