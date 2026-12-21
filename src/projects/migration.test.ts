import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetPool } from '../assets'
import { bitmap, fixture } from '../assets/fixtures'
import { applyCommands, createDocument, parseDocument, type SceneDocument } from '../core'
import { Library } from './library'

const database = 'kinetic-projects-v1'
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('createImageBitmap', async () => bitmap())
})
afterEach(() => vi.unstubAllGlobals())

function request<T>(op: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result)
    op.onerror = () => reject(op.error)
  })
}

async function transaction<T>(store: 'projects' | 'images', op: (s: IDBObjectStore) => IDBRequest<T>) {
  const db = await request(indexedDB.open(database, 2))
  try {
    return await request(op(db.transaction(store, 'readwrite').objectStore(store)))
  } finally {
    db.close()
  }
}
const row = (id: string) => transaction('projects', (store) => store.get(id))
const hashes = () => transaction('images', (store) => store.getAllKeys())

// Real v2 object-store layout, before any v4 authoring capabilities.
async function seed() {
  const pool = new AssetPool(),
    library = new Library(pool)
  const asset = await pool.register(fixture('png'), 'Dial', { id: 'dial' })
  const doc = applyCommands(createDocument('Gauge', 'gauge'), [
    { op: 'asset', asset },
    { op: 'material', id: 'satin', material: { color: '#5289a0', roughness: 0.36, metalness: 0.4 } },
    {
      op: 'create',
      node: {
        id: 'face',
        name: 'Dial',
        materialId: 'satin',
        geometry: { kind: 'box', width: 23, depth: 4, height: 14 },
      },
    },
  ])
  expect(doc.version).toBe(3)
  await library.save(doc, true)
  const prior = await row(doc.id)
  delete prior.format
  delete prior.original
  delete prior.refs.original
  prior.text = JSON.stringify(doc, null, 2) + '\n'
  await transaction('projects', (store) => store.put(prior))
  return { prior, asset }
}
function promote(doc: SceneDocument) {
  return applyCommands(doc, [
    { op: 'removeAsset', id: 'dial' },
    { op: 'bookmark', bookmark: { id: 'first', name: 'Initial view', camera: doc.camera } },
  ])
}

describe('migration and original-copy asset ownership', () => {
  it('does not reserialize a staged working copy merely because v3 used other JSON formatting', async () => {
    const { prior } = await seed()
    const library = new Library()
    const doc = await library.stage(prior.id)
    expect(library.accept(doc)).toBe(true)
    expect(library.accept(doc)).toBe(false)
    await library.save(doc)
    expect(await row(doc.id)).toEqual(prior)
    expect((await library.list())[0]).toMatchObject({ original: false, saved: true, recovery: false })
  })

  it('keeps the original source and bytes after future checkpoints, even when the new scene drops the asset', async () => {
    const { prior, asset } = await seed()
    const library = new Library()
    let doc = promote(await library.load(prior.id))
    expect(doc.version).toBe(4)
    await library.save(doc, true)
    for (const name of ['One', 'Two', 'Three']) {
      doc = applyCommands(doc, [{ op: 'rename', name }])
      await library.save(doc, true)
    }
    const current = await row(doc.id)
    expect(current.original).toEqual(prior.text)
    expect(current.refs).toMatchObject({ text: [], checkpoint: [], backup: [], original: [asset.hash] })
    expect(current.hashes).toEqual([asset.hash])
    expect(current.backup).not.toBe(current.original)
    expect(await hashes()).toEqual([asset.hash])
    const pool = new AssetPool(),
      reader = new Library(pool)
    const recovered = await reader.stage(doc.id, 'original')
    expect(reader.accept(recovered)).toBe(false)
    expect(recovered).toEqual(parseDocument(prior.text))
    expect(await pool.blob(asset).arrayBuffer()).toEqual(await fixture('png').arrayBuffer())
    await expect(reader.save(recovered)).rejects.toThrow(/different tab/)
    const [summary] = await library.list()
    expect(summary).toMatchObject({ original: true, recovery: true, saved: true })
    await reader.save({ ...recovered, id: 'safe-copy', revision: 0 })
    await library.remove(summary)
    expect(await hashes()).toEqual([asset.hash])
    await reader.remove((await reader.list())[0])
    expect(await hashes()).toEqual([])
  })

  it('aborts migration atomically if a binary payload cannot be written', async () => {
    const { prior } = await seed()
    const pool = new AssetPool(),
      library = new Library(pool)
    const original = await library.load(prior.id)
    const asset = await pool.register(fixture('webp'), 'Paint', { id: 'paint' })
    const next = applyCommands(promote(original), [{ op: 'asset', asset }])
    const blob = vi.spyOn(pool, 'blob').mockImplementationOnce(() => {
      throw Error('Interrupted asset write')
    })
    await expect(library.save(next, true)).rejects.toThrow(/interrupted asset/i)
    blob.mockRestore()
    expect(await row(prior.id)).toEqual(prior)
    expect(await hashes()).toEqual(prior.hashes)
    await library.save(next, true)
    expect(await row(prior.id)).toMatchObject({ original: prior.text })
    expect((await new Library().load(prior.id)).assets).toEqual([asset])
  })

  it('uses the correct stale-write token and never grants edit rights when reading a recovery copy', async () => {
    const { prior } = await seed()
    const first = new Library(),
      second = new Library()
    const initial = await first.load(prior.id)
    const stale = await second.load(prior.id)
    const current = promote(initial)
    await first.save(current)
    const original = await second.stage(prior.id, 'original')
    expect(second.accept(original)).toBe(false)
    await expect(second.save({ ...stale, name: 'Older tab' })).rejects.toThrow(/different tab/)
    expect(await first.load(prior.id)).toEqual(current)
    expect(await row(prior.id)).toMatchObject({ original: prior.text })
  })

  it('repairs missing durable bytes during an edit only from a verified live manifest', async () => {
    const { prior, asset } = await seed()
    const library = new Library()
    const viewed = await library.load(prior.id)
    await transaction('images', (store) => store.delete(asset.hash))
    await expect(new Library().load(prior.id)).rejects.toThrow(/missing saved bytes/i)
    await library.save({ ...viewed, name: 'Backed up' })
    expect(await hashes()).toEqual([asset.hash])
    expect(await new Library().load(prior.id, 'original')).toEqual(viewed)
  })

  it('rejects a manifest that aliases known bytes under the wrong metadata', async () => {
    const { prior, asset } = await seed()
    const library = new Library(),
      doc = await library.load(prior.id)
    await expect(library.save({ ...doc, assets: [{ ...asset, width: asset.width + 1 }] })).rejects.toThrow(
      /metadata/,
    )
    expect(await row(doc.id)).toEqual(prior)
  })
})
