import * as T from 'three'
import { afterEach, it, expect, vi } from 'vitest'
import {
  applyCommands,
  createDocument,
  serializeDocument,
  parseDocument,
  type Command,
  type SceneDocument,
} from '../src/core'
import { resolvedRegions, usedMaterials, regionMaterial, palette } from '../src/core/materials'
import { impact } from '../src/core/impact'
import { shadeGeometry } from '../src/render/surfaces/shading'
import { project, textureTransform } from '../src/render/surfaces/projection'
import { makeTextures } from '../src/render/surfaces/procedural'
import { joinCharts } from '../src/render/surfaces/join'
import { readRegions, prepareRegions } from '../src/geometry/regions'
import { sourceIndex } from '../src/geometry/patches'
import { snapshot, restoreSnapshot } from '../src/render/snapshot'
import { exportGame } from '../src/interchange'
import { makeAssembly, signal } from './interchange-fixture'
afterEach(() => vi.unstubAllGlobals())

const source = [
  'param radius = 9',
  'profile lens = ellipse(radius,5,16)',
  'glass = extrude2d(lens,z0=4,z1=6) | mat(materialId="smoke")',
  'housing = box(24,16,6) | mat(materialId="case")',
  'lamp = cyl(1,1) | move(10,6,4) | mat(materialId="led")',
  'trim = pipe(10,9,1) | move(0,0,-4) | mat("brass",color=(1,.7,.2))',
].join('\n')
const cmds: Command[] = [
  { op: 'create', node: { id: 'base', name: 'Base' } },
  {
    op: 'create',
    node: {
      id: 'head',
      name: 'Optics',
      parentId: 'base',
      geometry: { kind: 'source', scene: true, source },
      shading: { mode: 'smooth', crease: 35 },
    },
  },
  {
    op: 'material',
    id: 'case',
    material: { color: '#c84e2a', metalness: 0.6, roughness: 0.36, clearcoat: 0.4, clearcoatRoughness: 0.17 },
  },
  {
    op: 'material',
    id: 'smoke',
    material: {
      color: '#293e57',
      opacity: 0.67,
      ior: 1.55,
      transmission: 0.7,
      roughness: 0.09,
      metalness: 0,
    },
  },
  { op: 'material', id: 'led', material: { color: '#e4ffff', emissive: '#27dbc1', emissiveIntensity: 2.4 } },
  { op: 'material', id: 'spare', material: { color: '#f9ece2' } },
  {
    op: 'create',
    node: { id: 'other', name: 'Follower', sourceId: 'head', mirror: 'x', position: [40, 0, 0] },
  },
  { op: 'defineAssembly', id: 'assy', rootId: 'base' },
  {
    op: 'instantiate',
    id: 'copy',
    definitionId: 'assy',
    position: [-40, 0, 0],
    regions: { head: { glass: 'spare' } },
  },
]
const make = (extra: Command[] = []) => applyCommands(createDocument('Sensing', 'pbr'), [...cmds, ...extra])
it('retains the effective normals and named materials when making a mirrored instance independent', () => {
  const d = make([{ op: 'region', id: 'head', part: 'trim', materialId: 'spare' }])
  const detached = applyCommands(d, [
    {
      op: 'update',
      id: 'other',
      patch: { sourceId: null, geometry: { kind: 'source', scene: true, source } },
    },
  ])
  const other = detached.nodes.find((n) => n.id === 'other')!
  expect(other).toMatchObject({ regions: { trim: 'spare' }, shading: { mode: 'smooth', crease: 35 } })
})
const read = (doc: SceneDocument, id: string, part: string, src?: string) =>
  regionMaterial(
    doc,
    doc.nodes.find((n) => n.id === id)!,
    part,
    src,
  )
it('keeps new fields opt-in, avoids native label collisions, and ignores comments and multiline literals', () => {
  const text =
    'a=box(1,1,1)|mat("ksRegion0")\n# mat(materialId="red")\nb=box(2,2,2)|mat("blue\nparam foo=2\n")\nc=box(3,3,3)|mat(materialId="metal")'
  expect(readRegions(text)).toMatchObject([{ id: 'metal', marker: 'ksRegion1', line: 6 }])
  expect(prepareRegions(text)).toContain('mat("ksRegion1")')
  expect(sourceIndex(text).map((row) => row.name)).toEqual(['a', 'b', 'c'])
  expect(() => readRegions('mat(materialId=glass)')).toThrow(/quoted/)
  expect(
    applyCommands(createDocument(), [
      {
        op: 'create',
        node: { id: 'a', name: 'Native', geometry: { kind: 'source', source: text.split('\nc=')[0] } },
      },
    ]).version,
  ).toBe(2)
  expect(
    applyCommands(createDocument(), [
      { op: 'material', id: 'test', material: { procedural: { kind: 'rubber' } } },
    ]).version,
  ).toBe(4)
})
it('prevents silent material loss including masked source references and scopes linked overrides', () => {
  const doc = make([
    { op: 'region', id: 'head', part: 'glass', materialId: 'led' },
    { op: 'update', id: 'other', patch: { regions: { trim: 'case' } } },
  ])
  expect(doc.version).toBe(4)
  expect(
    resolvedRegions(
      doc,
      doc.nodes.find((n) => n.id === 'other')!,
    ),
  ).toEqual({ glass: 'led', trim: 'case' })
  expect(read(doc, 'copy:head', 'glass', 'smoke')?.shared).toBe('spare')
  expect(read(doc, 'other', 'glass', 'smoke')?.shared).toBe('led')
  expect([
    ...usedMaterials(
      doc,
      doc.nodes.find((n) => n.id === 'head')!,
    ),
  ]).toContain('smoke')
  expect(impact(doc, [{ kind: 'material', id: 'smoke' }]).affected).toBeGreaterThanOrEqual(3)
  expect(() => applyCommands(doc, [{ op: 'removeMaterial', id: 'smoke' }])).toThrow(/still in use/)
  expect(() =>
    applyCommands(doc, [{ op: 'region', id: 'head', part: 'glass', materialId: 'absent' }]),
  ).toThrow(/absent/)
  const detached = applyCommands(doc, [
    { op: 'detachAssembly', id: 'copy' },
    { op: 'region', id: 'head', part: 'glass', materialId: null },
  ])
  expect(read(detached, 'copy:head', 'glass', 'smoke')?.shared).toBe('spare')
  expect(read(detached, 'other', 'glass', 'smoke')?.shared).toBe('smoke')
  expect(parseDocument(serializeDocument(detached))).toEqual(detached)
})
it('updates real Sculta material slots without recompilation, including mirrors and snapshot restoration', async () => {
  const doc = make()
  const model = await makeAssembly(doc)
  const by = (id: string) => {
    const result = new Map<string, T.MeshStandardMaterial>()
    model.parts.get(id)!.solid!.traverse((o) => {
      if (o instanceof T.Mesh) result.set(o.userData.kineticRegion, o.material)
    })
    return result
  }
  try {
    expect(model.builds).toBe(1)
    const head = by('head'),
      other = by('other'),
      copy = by('copy:head')
    expect(head.size).toBe(4)
    expect(head.get('trim')!.name).toBe('brass')
    expect(head.get('housing')).toMatchObject({ name: 'case', clearcoatRoughness: 0.17, clearcoat: 0.4 })
    expect(head.get('glass')).toMatchObject({
      name: 'smoke',
      ior: 1.55,
      transparent: true,
      opacity: 0.67,
      transmission: 0.7,
    })
    expect(head.get('lamp')).toMatchObject({ emissiveIntensity: 2.4 })
    expect(other.get('glass')).toBe(head.get('glass'))
    expect(copy.get('glass')!.name).toBe('spare')
    const next = applyCommands(doc, [
      {
        op: 'material',
        id: 'smoke',
        replace: true,
        material: { color: '#abcdef', transmission: 0.4, ior: 1.4 },
      },
    ])
    ;(await model.prepare(next, signal)).commit()
    expect(model.builds).toBe(1)
    expect(by('head').get('glass')).toBe(by('other').get('glass'))
    expect(by('head').get('glass')!.color.getHexString()).toBe('abcdef')
    expect(by('copy:head').get('glass')!.name).toBe('spare')
    const restored = restoreSnapshot(snapshot(model))
    try {
      expect(
        restored.meshes.find((m) => m.mesh.userData.kineticRegion === 'glass')!.mesh.material,
      ).toMatchObject({ name: 'smoke', ior: 1.4 })
    } finally {
      restored.dispose()
    }
    const broken = applyCommands(next, [{ op: 'region', id: 'head', part: 'typo', materialId: 'led' }])
    await expect(model.prepare(broken, signal)).rejects.toThrow(/typo/)
    expect(by('head').get('housing')).toBe(head.get('housing'))
    const game = await exportGame(next, model, { profile: 'runtime' }, { time: 0, signal })
    const b = new Uint8Array(await game.blob.arrayBuffer())
    const json = JSON.parse(
      new TextDecoder().decode(b.subarray(20, 20 + new DataView(b.buffer).getUint32(12, true))),
    )
    expect(
      json.materials.find((m: { name: string }) => m.name === 'smoke').extensions.KHR_materials_ior.ior,
    ).toBe(1.4)
    expect(JSON.stringify(json)).toContain('housing')
  } finally {
    model.dispose()
  }
})
it('shares generated channel data, refreshes on seed edits, preserves the clean recipe and projects a weather mask', async () => {
  const doc = make([
    {
      op: 'material',
      id: 'case',
      replace: true,
      material: {
        procedural: { kind: 'powderCoat', resolution: 128, seed: 47, weather: { style: 'abandoned' } },
      },
    },
  ])
  expect(palette(doc).get('case')?.color).toBe('#236a6c')
  const model = await makeAssembly(doc)
  const texture = () => {
    let item: T.MeshStandardMaterial | undefined
    model.parts.get('head')!.solid!.traverse((o) => {
      if (o instanceof T.Mesh && o.userData.kineticRegion === 'housing') item = o.material
    })
    return item!
  }
  try {
    const first = texture()
    expect((first.map as T.DataTexture).image.width).toBe(128)
    expect(first.normalMap && first.aoMap && first.metalnessMap && first.roughnessMap).toBeTruthy()
    expect(first.color.getHexString()).toBe('ffffff')
    expect(model.surfaceStats().uploads).toBe(5)
    const change = (seed: number, mask = false) =>
      applyCommands(doc, [
        {
          op: 'material',
          id: 'case',
          replace: true,
          material: {
            procedural: { kind: 'powderCoat', resolution: 128, seed, weather: { style: 'abandoned' } },
            mapping: { mode: 'planar', axis: 'z', reliefMask: mask, size: [32, 32] },
          },
        },
      ])
    ;(await model.prepare(change(47), signal)).commit()
    expect(texture().map!.source).toBe(first.map!.source)
    ;(await model.prepare(change(48), signal)).commit()
    const second = texture()
    expect(second.map!.source).not.toBe(first.map!.source)
    ;(await model.prepare(change(48, true), signal)).commit()
    expect(texture().map!.source).not.toBe(second.map!.source)
    expect(model.surfaceStats().uploads).toBe(10)
    expect(serializeDocument(doc).length).toBeLessThan(8000)
  } finally {
    model.dispose()
  }
})
it('centres signed box charts in local millimetres and aligns colour, emission and alpha on all six faces', async () => {
  const owner = new T.Group(),
    part = new T.Group()
  owner.add(part)
  owner.rotation.x = 1.36
  const mesh = new T.Mesh(new T.BoxGeometry(16, 12, 8), new T.MeshStandardMaterial())
  mesh.position.set(123, -311, 79)
  part.add(mesh)
  owner.updateMatrixWorld(true)
  const mapping = { mode: 'box' as const, reliefMask: true, size: [20, 20] as [number, number] }
  const chart = await project(part, mapping, signal, 1048576)
  const uv = (chart.model.children[0] as T.Mesh).geometry.attributes.uv
  const normal = (chart.model.children[0] as T.Mesh).geometry.attributes.normal
  const seen = new Set()
  for (let i = 0; i < uv.count; i++) {
    const side = Math.floor(uv.getY(i) * 2) * 3 + Math.floor(uv.getX(i) * 3)
    const n = new T.Vector3().fromBufferAttribute(normal, i)
    expect(side).toBe(n.z > 0 ? 0 : n.z < 0 ? 1 : n.x > 0 ? 2 : n.x < 0 ? 3 : n.y > 0 ? 4 : 5)
    seen.add(side)
  }
  expect(seen.size).toBe(6)
  expect(textureTransform(chart, mapping).matrix.equals(new T.Matrix3())).toBe(true)
  await expect(project(part, { ...mapping, size: [16, 16] }, signal, 1048576)).rejects.toThrow('17.28 mm')
  const data = new Uint8Array(4 * 4 * 4)
  for (let i = 0; i < data.length; i++) data[i] = i
  const image = new T.DataTexture(data, 4, 4)
  const maps = await makeTextures(
    {
      color: '#995533',
      metalness: 0.2,
      roughness: 0.5,
      mapping,
      procedural: { kind: 'paintedSteel', resolution: 128, weather: { style: 'abandoned' } },
      maps: { emissive: 'source', opacity: 'source' },
    },
    { emissive: image, opacity: image },
    signal,
    part,
  )
  expect(maps).toHaveLength(7)
  expect(maps[5].colorSpace).toBe(T.SRGBColorSpace)
  expect(maps[6].colorSpace).toBe(T.NoColorSpace)
  for (const t of maps) expect([t.image.width, t.image.height]).toEqual([384, 256])
  for (const t of maps.slice(5))
    for (let i = 0; i < 6; i++) {
      const start = (Math.floor(i / 3) * 384 * 128 + (i % 3) * 128) * 4
      expect(t.image.data![start + 2]).toBe(2)
      expect(t.image.data![start + (127 * 384 + 127) * 4 + 2]).toBe(62)
    }
  // The local Z+ face catches different levels of dust than its underside.
  const packed = maps[0].image.data!
  let different = 0
  for (let y = 32; y < 96; y++)
    for (let x = 32; x < 96; x++) {
      const i = 4 * (384 * y + x)
      if (packed[i] !== packed[i + 128 * 4]) different++
    }
  expect(different).toBeGreaterThan(1000)
  chart.dispose()
  for (const t of [...maps, image, mesh.geometry, mesh.material]) t.dispose()
})
it('blends matching inclined faces, protects foreground occluders and preserves unshared steps', async () => {
  const size = 32
  const faces = Array.from({ length: 6 }, () => new Float32Array(size ** 2).fill(-Infinity))
  const color = new Uint8Array(4 * 6 * size ** 2)
  // Plane x+y=10. View X+ has u=y and view Y+ has u=-x.
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      faces[2][y * size + x] = 10 - (x - 15.5)
      faces[4][y * size + x] = 10 + (x - 15.5) + (y < 7 ? 5 : 0)
      color[4 * ((y + size) * size * 3 + size + x)] = 200
    }
  const pixel = (x: number, y: number) => color[4 * (y * size * 3 + 2 * size + x)]
  await joinCharts(faces, [color], size, 32, signal)
  expect(pixel(20, 15)).toBe(100)
  expect(pixel(20, 3)).toBe(0)
  expect(pixel(20, 6)).toBe(0)
  const ac = new AbortController()
  ac.abort()
  await expect(joinCharts(faces, [color], size, 32, ac.signal)).rejects.toMatchObject({ name: 'AbortError' })
})
it('welds render normals across UV seams within a crease without rounding positions or eroding end caps', async () => {
  const original = new T.CylinderGeometry(12, 12, 16, 16, 1)
  const p = original.attributes.position
  const copy = Array.from(p.array)
  const round = await shadeGeometry(original, 35, signal)
  const flat = await shadeGeometry(original, 0, signal)
  const sharp = await shadeGeometry(original, 10, signal)
  const n = (g: T.BufferGeometry, i: number) => new T.Vector3().fromBufferAttribute(g.attributes.normal, i)
  const coords = round.attributes.position
  let sides = 0,
    caps = 0
  for (let i = 0; i < coords.count; i++) {
    const k = original.index!.getX(i)
    const v = new T.Vector3().fromBufferAttribute(p, k)
    expect(v.toArray()).toEqual(new T.Vector3().fromBufferAttribute(coords, i).toArray())
    expect(n(sharp, i).dot(n(flat, i))).toBeCloseTo(1, 5)
    if (Math.abs(n(flat, i).y) > 0.99) {
      expect(n(round, i).dot(n(flat, i))).toBeCloseTo(1, 5)
      caps++
    } else if (Math.abs(v.x) > 0.0001) {
      expect(n(round, i).dot(v.setY(0).normalize())).toBeCloseTo(1, 4)
      sides++
    }
  }
  expect(sides).toBeGreaterThan(50)
  expect(caps).toBeGreaterThan(50)
  expect(Array.from(p.array)).toEqual(copy)
  for (const g of [original, round, flat, sharp]) g.dispose()
})
