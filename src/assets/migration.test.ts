import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { applyCommands, createDocument, parseDocument, serializeDocument, type SceneDocument } from '../core'
import { snapshotBytes } from '../core/document'
import { example, examples, packaged } from '../examples'
import { finishChannels, synthesizeFinish } from '../finishes'
import { AssetPool, exportProject, importProject } from './index'

function stable(doc: SceneDocument) {
  const serialized = serializeDocument(doc)
  const copy = parseDocument(serialized)
  expect(copy).toEqual(doc)
  expect(snapshotBytes(copy)).toBe(Buffer.byteLength(serialized))
  expect(serializeDocument(copy) === serialized).toBe(true)
  return copy
}
function bundledScene(file: string) {
  const bytes = readFileSync(new URL('../../public/examples/' + file, import.meta.url))
  const binary = bytes.subarray(0, 8).toString() === 'KINETIC\0'
  const text = binary ? bytes.toString('utf8', 16, 16 + bytes.readUInt32LE(12)) : bytes.toString()
  return parseDocument(text)
}

describe('project format evolution', () => {
  it.each(examples.map(({ id }) => id))(
    'reopens the supplied %s recipe including all stable references',
    (id) => {
      stable(example(id))
    },
  )
  it.each(packaged)('preserves the full $id scene and its referenced media manifest', ({ id, file }) => {
    const original = bundledScene(file)
    const result = stable(original)
    expect(result.version).toBe(original.version)
    if (['aria', 'cascade', 'metamorphosis'].includes(id))
      expect(result.sound?.sources.length).toBeGreaterThan(0)
    if (id === 'cascade') expect(result.physics?.bake?.steps).toBeGreaterThan(0)
  })
  it('orders object fields consistently while retaining vectors, selection, key order and user identifiers', () => {
    const initial = applyCommands(createDocument('Shared identities', 'identity'), [
      {
        op: 'create',
        node: { id: 'toString', name: 'View', position: [3, 1, 2], geometry: { kind: 'sphere', radius: 8 } },
      },
      { op: 'create', node: { id: 'constructor', name: 'Frame', sourceId: 'toString' } },
      { op: 'select', ids: ['constructor', 'toString'] },
      {
        op: 'motion',
        motion: {
          id: 'track',
          kind: 'keys',
          targetId: 'toString',
          property: 'position',
          keys: [
            { time: 0, value: [9, 7, 5] },
            { time: 3, value: [0, 1, 2] },
          ],
        },
      },
    ])
    const bookmark = { id: 'start', name: 'View', camera: initial.camera }
    const result = applyCommands(initial, [{ op: 'bookmark', bookmark }])
    const copied = stable(result)
    const reversed = { ...copied, selection: [...copied.selection].reverse() }
    expect(serializeDocument(reversed)).not.toBe(serializeDocument(result))
    const reorder = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reorder)
      if (!value || typeof value !== 'object') return value
      return Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, row]) => [key, reorder(row)]),
      )
    }
    expect(serializeDocument(reorder(result) as SceneDocument)).toBe(serializeDocument(result))
    expect(copied.nodes.map((n) => n.id)).toEqual(['toString', 'constructor'])
    expect(copied.selection).toEqual(['constructor', 'toString'])
    expect(copied.motions).toEqual(initial.motions)
  })
  it('stores the seeded weathering recipe once and regenerates identical maps after portable import', async () => {
    const doc = applyCommands(createDocument(), [
      {
        op: 'material',
        id: 'worn',
        material: {
          procedural: {
            kind: 'paintedSteel',
            seed: 345,
            resolution: 128,
            color: '#3f8383',
            weather: { style: 'service', age: 0.65, chips: 0.42, dust: 0.13 },
          },
        },
      },
      {
        op: 'create',
        node: {
          id: 'body',
          name: 'Body',
          materialId: 'worn',
          geometry: { kind: 'box', width: 80, depth: 20, height: 30 },
        },
      },
      {
        op: 'create',
        node: { id: 'copy', name: 'Copy', sourceId: 'body', materialId: 'worn', position: [0, 60, 0] },
      },
    ])
    const recipe = doc.materials![0].procedural!
    const expected = synthesizeFinish(recipe)
    const file = exportProject(doc, new AssetPool())
    expect(file.ext).toBe('kinetic.json')
    expect(file.blob.size).toBeLessThan(4000)
    const reopened = await importProject(file.blob, new AssetPool())
    expect(reopened.version).toBe(4)
    expect(reopened.materials).toHaveLength(1)
    expect(reopened.nodes.map((n) => n.materialId)).toEqual(['worn', 'worn'])
    expect(reopened.assets ?? []).toEqual([])
    const regenerated = synthesizeFinish(reopened.materials![0].procedural!)
    for (const slot of finishChannels) {
      expect(regenerated.maps[slot]).toHaveLength(expected.maps[slot].length)
      expect(regenerated.maps[slot].every((v, i) => v === expected.maps[slot][i])).toBe(true)
    }
    expect((await exportProject(reopened, new AssetPool()).blob.text()) === (await file.blob.text())).toBe(
      true,
    )
  })
  it('refuses unknown semantics, unsupported format versions and incomplete binary envelopes', async () => {
    const base = createDocument()
    const pool = new AssetPool()
    const load = (input: unknown) => importProject(new Blob([JSON.stringify(input)]), pool)
    await expect(load({ ...base, version: 9 })).rejects.toThrow(/unsupported kinetic project version 9/i)
    await expect(load({ ...base, version: '4' })).rejects.toThrow(/integer/)
    await expect(load({ ...base, version: 4, futureMotion: { enabled: true } })).rejects.toThrow(
      /futureMotion/,
    )
    await expect(load({ ...base, version: 3, bookmarks: [] })).rejects.toThrow(/version 4/)
    await expect(load({ ...base, nodes: undefined })).rejects.toThrow(/nodes/)
    await expect(importProject(new Blob(['KINETIC\0']), pool)).rejects.toThrow(/incomplete/i)
    await expect(importProject(new Blob([new Uint8Array([0xe2, 0x82])]), pool)).rejects.toThrow(/UTF-8/)
  })
})
