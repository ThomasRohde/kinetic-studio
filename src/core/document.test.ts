import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  applyCommands,
  createDocument,
  effectiveGeometry,
  evaluate,
  parseDocument,
  serializeDocument,
  worldMatrices,
  type Command,
  type SceneDocument,
} from './index'

const blank = createDocument('Assembly', 'working')
const create: Command = {
  op: 'create',
  node: {
    id: 'flange',
    name: 'Flange',
    geometry: {
      kind: 'pipe',
      outerRadius: 16,
      innerRadius: 4,
      height: 2,
      operations: [
        { kind: 'subtract', shape: { kind: 'cylinder', radius: 2, height: 4 }, position: [10, 0, 0] },
      ],
    },
    material: { color: '#b57837', roughness: 0.18, metalness: 0.85 },
  },
}
function part(doc: SceneDocument, id: string) {
  return doc.nodes.find((n) => n.id === id)!
}

describe('portable scene', () => {
  it('keeps classic light data sparse and validates opt-in environments', () => {
    const classic = applyCommands(blank, [{ op: 'lighting', patch: { intensity: 1.4 } }])
    expect(classic.version).toBe(2)
    expect(parseDocument(serializeDocument(classic)).lighting).toEqual({ ...blank.lighting, intensity: 1.4 })
    const lit = applyCommands(classic, [
      {
        op: 'lighting',
        patch: {
          elevation: 22,
          environment: 'darkRim',
          exposure: 1.03,
          envIntensity: 0.7,
          bloom: { enabled: true, strength: 0.4, threshold: 1.5 },
        },
      },
    ])
    expect(lit.version).toBe(3)
    expect(parseDocument(serializeDocument(lit))).toEqual(lit)
    expect(() => parseDocument({ ...lit, version: 2 })).toThrow('version 3')
    for (const bad of [
      { elevation: 90 },
      { environment: 'HDR' },
      { exposure: 0 },
      { envIntensity: -1 },
      { bloom: { enabled: true, strength: 1.6 } },
      { bloom: { threshold: 1 } },
    ])
      expect(() => parseDocument({ ...lit, lighting: { ...lit.lighting, ...bad } })).toThrow()
  })
  it('loads the guide as a real project and evaluates its counter-rotating linked copy', () => {
    const guide = readFileSync(new URL('../../docs/format.md', import.meta.url), 'utf8')
    const examples = Array.from(guide.matchAll(/^```json\r?\n([\s\S]*?)^```/gm), (match) =>
      JSON.parse(match[1]),
    )
    const file = examples.find((value) => value.format === 'kinetic')
    const sound = examples.find((value) => value.sound)
    const batch = examples.find(Array.isArray)
    if (!batch) throw new Error('Missing pointer commands in docs/format.md')
    expect(parseDocument(file).sound).toBeUndefined()
    const doc = applyCommands(parseDocument({ ...file, ...sound }), batch)
    expect(doc.sound?.sources[0]).toMatchObject({ targetId: 'arm', profile: 'bells', note: 'D5' })
    const frame = worldMatrices(doc, evaluate(doc, 1.5))
    expect(frame.get('arm')!.elements[13]).toBeCloseTo(18)
    expect(frame.get('echo')!.elements[13]).toBeCloseTo(-18)
    expect(frame.get('echo')!.elements[14]).toBeCloseTo(5)
    const opening = applyCommands(parseDocument(file), [
      { op: 'timeline', patch: { duration: 10 } },
      { op: 'motion', motion: examples.find((value) => value.kind === 'keys') },
    ])
    expect(opening.version).toBe(3)
    for (const [time, degrees] of [
      [0, 0],
      [2, 45],
      [5, 90],
      [8, 45],
      [10, 0],
    ]) {
      // The pointer's original spin is additive after the vector track.
      const e = worldMatrices(opening, evaluate(opening, time)).get('arm')!.elements
      expect(e[12]).toBeCloseTo(18 * Math.cos(((degrees + 60 * time) * Math.PI) / 180))
      expect(e[13]).toBeCloseTo(18 * Math.sin(((degrees + 60 * time) * Math.PI) / 180))
    }
  })

  it('round-trips procedural inputs, linked solids, references, sparse defaults, camera and motion', () => {
    const doc = applyCommands(blank, [
      {
        op: 'create',
        node: {
          id: 'copy',
          name: 'Second flange',
          sourceId: 'flange',
          parentId: 'assembly',
          position: [12, 4, 0],
        },
      },
      create,
      { op: 'create', node: { id: 'assembly', name: 'Shaft', visible: false } },
      {
        op: 'create',
        node: { id: 'boss', name: 'Boss', geometry: { kind: 'source', source: 'cyl(4,3) | bevel(all,0.2)' } },
      },
      {
        op: 'motion',
        motion: { id: 'swing', kind: 'oscillate', targetId: 'assembly', amplitude: 24, frequency: 1.5 },
      },
      {
        op: 'motion',
        motion: {
          id: 'cam',
          kind: 'keys',
          targetId: '$camera',
          property: 'cameraPosition',
          axis: 'y',
          keys: [{ time: 0, value: -50 }],
        },
      },
      { op: 'camera', patch: { projection: 'orthographic' } },
      { op: 'timeline', patch: { duration: 30, loop: false } },
      { op: 'lighting', patch: { azimuth: 60 } },
      { op: 'select', ids: ['copy'] },
    ])
    const text = serializeDocument(doc)
    const restored = parseDocument(text)
    expect(restored).toEqual(doc)
    expect(restored.revision).toBe(1)
    expect(part(restored, 'copy')).toMatchObject({
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      pivot: [0, 0, 0],
      material: null,
    })
    expect(effectiveGeometry(restored, part(restored, 'copy'))).toBe(part(restored, 'flange').geometry)
    expect(part(restored, 'assembly').geometry).toBeNull()
    expect(restored.motions[0]).toMatchObject({ axis: 'z', enabled: true, phase: 0, property: 'rotation' })
    expect(Object.isFrozen(restored.nodes[1].geometry)).toBe(true)
    expect(Object.isFrozen(create.node)).toBe(false)
  })

  it('does not insert create defaults on a patch or rewrite untouched objects', () => {
    const doc = applyCommands(blank, [
      create,
      { op: 'create', node: { id: 'copy', name: 'Copy', sourceId: 'flange' } },
    ])
    const next = applyCommands(doc, [{ op: 'update', id: 'flange', patch: { material: { roughness: 0.6 } } }])
    expect(next.nodes[0].material).toEqual({ color: '#b57837', metalness: 0.85, roughness: 0.6 })
    expect(next.nodes[1]).toBe(doc.nodes[1])
    expect(next.nodes[0].geometry).toBe(doc.nodes[0].geometry)
    expect(next.nodes[0].position).toBe(doc.nodes[0].position)
    expect(next.camera).toBe(doc.camera)
    expect(next.motions).toBe(doc.motions)
    const sparse = applyCommands(next, [
      { op: 'update', id: 'flange', patch: { material: { color: undefined }, position: undefined } },
      { op: 'camera', patch: { position: undefined } },
    ])
    expect(sparse.camera).toEqual(next.camera)
    expect(sparse.nodes[0]).toEqual(next.nodes[0])
    const regen = applyCommands(next, [
      { op: 'update', id: 'flange', patch: { geometry: { kind: 'sphere', radius: 2 }, material: null } },
    ])
    expect(effectiveGeometry(regen, regen.nodes[1])).toEqual({ kind: 'sphere', radius: 2 })
    expect(regen.nodes[0].material).toBeNull()
  })

  it('removes descendants, selection and dependent motion as one change', () => {
    const doc = applyCommands(blank, [
      create,
      { op: 'create', node: { id: 'child', name: 'Child', parentId: 'flange' } },
      { op: 'create', node: { id: 'leaf', name: 'Leaf', parentId: 'child' } },
      { op: 'create', node: { id: 'other', name: 'Other' } },
      { op: 'motion', motion: { id: 'link', kind: 'link', sourceId: 'leaf', targetId: 'other', ratio: 1 } },
      { op: 'motion', motion: { id: 'spin', kind: 'spin', targetId: 'child', speed: 10 } },
      { op: 'select', ids: ['leaf', 'other'] },
    ])
    const next = applyCommands(doc, [{ op: 'remove', id: 'flange' }])
    expect(next.nodes.map((n) => n.id)).toEqual(['other'])
    expect(next.selection).toEqual(['other'])
    expect(next.motions).toEqual([])
  })

  it('does not leave an invalid instance graph after deletion or a chained link', () => {
    const doc = applyCommands(blank, [
      create,
      { op: 'create', node: { id: 'copy', name: 'Copy', sourceId: 'flange' } },
    ])
    expect(() => applyCommands(doc, [{ op: 'remove', id: 'flange' }])).toThrow('Detach linked')
    expect(() =>
      applyCommands(doc, [{ op: 'create', node: { id: 'copy2', name: 'Copy', sourceId: 'copy' } }]),
    ).toThrow('Linked part')
    const detached = applyCommands(doc, [
      { op: 'update', id: 'copy', patch: { sourceId: null, geometry: doc.nodes[0].geometry } },
      { op: 'remove', id: 'flange' },
    ])
    expect(detached.nodes[0].geometry).toEqual(doc.nodes[0].geometry)
  })

  it('rejects malformed, ambiguous or executable inputs', () => {
    expect(() => parseDocument('{')).toThrow('JSON')
    expect(parseDocument({ ...blank, version: 4 })).toEqual({ ...blank, version: 4 })
    expect(() => parseDocument({ ...blank, version: 5 })).toThrow('version')
    expect(() => parseDocument({ ...blank, script: 'alert(1)' })).toThrow('script')
    expect(() => parseDocument({ ...blank, camera: { ...blank.camera, fov: Infinity } })).toThrow(
      'camera.fov',
    )
    expect(() => applyCommands(blank, [create, create])).toThrow('already exists')
    expect(() => applyCommands(blank, [{ op: 'select', ids: ['ghost'] }])).toThrow('missing node')
    expect(() =>
      applyCommands(blank, [{ op: 'create', node: { id: '__proto__', name: 'Invalid' } }]),
    ).toThrow('node.id')
    expect(() =>
      applyCommands(blank, [
        {
          op: 'create',
          node: {
            id: 'id',
            name: 'N',
            geometry: { kind: 'pipe', innerRadius: 4, outerRadius: 2, height: 1 },
          },
        },
      ]),
    ).toThrow('inner radius')
    expect(() =>
      applyCommands(blank, [{ op: 'create', node: { id: 'id', name: 'N', parentId: 'id' } }]),
    ).toThrow('Assembly cycle')
    expect(() => applyCommands(blank, [{ op: 'camera', patch: { position: blank.camera.target } }])).toThrow(
      'must differ',
    )
    expect(() => applyCommands(blank, [{ op: 'update', id: 'ghost', patch: {} }])).toThrow('unknown node')
  })

  it('bounds path traversal for a reverse-ordered hostile hierarchy', () => {
    const commands: Command[] = Array.from({ length: 600 }, (_, i) => ({
      op: 'create',
      node: { id: String(i), name: 'Nested', parentId: i < 599 ? String(i + 1) : null },
    }))
    expect(() => applyCommands(blank, commands)).toThrow('64 levels')
  })

  it('rejects individually valid but numerically unsafe nested scales and linked ratios', () => {
    const chain = Array.from({ length: 6 }, (_, i) => ({
      id: 'part' + i,
      name: 'Nested',
      parentId: i > 0 ? 'part' + (i - 1) : null,
    }))
    expect(() =>
      applyCommands(
        blank,
        chain.map((node) => ({ op: 'create', node: { ...node, scale: [10000, 1, 1] } })),
      ),
    ).toThrow('scale')
    const base = applyCommands(
      blank,
      chain.map((node) => ({ op: 'create', node })),
    )
    expect(() =>
      applyCommands(base, [
        { op: 'motion', motion: { id: 'drive', kind: 'spin', targetId: 'part0', speed: 360 } },
        {
          op: 'motion',
          motion: { id: 'first', kind: 'link', targetId: 'part1', sourceId: 'part0', ratio: 1e8 },
        },
        {
          op: 'motion',
          motion: { id: 'second', kind: 'link', targetId: 'part2', sourceId: 'part1', ratio: 1e8 },
        },
      ]),
    ).toThrow('angular precision')
  })
})
