import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AssetPool } from '../assets'
import { bitmap, fixture } from '../assets/fixtures'
import { createDocument, parseDocument, SceneStore, type ImageAsset } from '../core'
import { Library } from './library'

const database = 'kinetic-projects-v1'

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('createImageBitmap', async () => bitmap())
})
afterEach(() => vi.unstubAllGlobals())

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result)
    operation.onerror = () => reject(operation.error)
  })
}

async function oldDatabase() {
  const opening = indexedDB.open(database, 1)
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('projects', { keyPath: 'id' }).createIndex('byTime', 'updated')
  }
  const db = await request(opening)
  function snapshot(name: string, revision: number) {
    return JSON.stringify({ ...createDocument(name, 'old'), revision, version: 1 })
  }
  await request(
    db
      .transaction('projects', 'readwrite')
      .objectStore('projects')
      .put({
        id: 'old',
        name: 'Active',
        updated: 1,
        token: 'legacy',
        text: snapshot('Active', 3),
        backup: snapshot('Earlier', 2),
        checkpoint: snapshot('Saved', 1),
      }),
  )
  return db
}

async function withImages<T>(operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await request(indexedDB.open(database, 2))
  try {
    return await request(operation(db.transaction('images', 'readwrite').objectStore('images')))
  } finally {
    db.close()
  }
}

async function keys() {
  return (await withImages((store) => store.getAllKeys())).sort()
}

function newProject() {
  const pool = new AssetPool(),
    library = new Library(pool)
  const store = new SceneStore(createDocument('Working copy', 'plate'), (doc) => pool.bind(doc))
  async function replace(kind: 'png' | 'jpeg' | 'webp') {
    const asset = await pool.register(fixture(kind), kind, { id: 'surface' })
    return store.apply([{ op: 'asset', asset }])
  }
  return { pool, library, store, replace }
}

describe('project library and durable image ownership', () => {
  it('upgrades a real v1 schema in place, retaining working copy, checkpoint, backup and token', async () => {
    const old = await oldDatabase()
    old.close()
    const { library } = newProject()
    expect(await library.list()).toMatchObject([{ id: 'old', token: 'legacy', saved: true, recovery: true }])
    const current = await library.load('old')
    expect(current).toMatchObject({ name: 'Active', version: 2, revision: 3 })
    expect(await library.load('old', 'checkpoint')).toMatchObject({ name: 'Saved', revision: 1 })
    expect(await library.load('old', 'backup')).toMatchObject({ name: 'Earlier', revision: 2 })
    await library.save({ ...current, name: 'Migrated' })
    expect((await library.load('old')).name).toBe('Migrated')
    expect((await library.load('old', 'checkpoint')).name).toBe('Saved')
    expect((await library.load('old', 'backup')).name).toBe('Active')
    expect(await keys()).toEqual([])
  })
  it('reports a blocked database upgrade and recovers when the old connection closes', async () => {
    const old = await oldDatabase()
    const library = new Library()
    try {
      await expect(library.list()).rejects.toThrow(/close older/i)
    } finally {
      old.close()
    }
    expect(await library.list()).toMatchObject([{ id: 'old', token: 'legacy' }])
  })
  it('retains the exact bytes for each recovery point and collects unreferenced images transactionally', async () => {
    const { library, store, replace } = newProject()
    const a = await replace('png')
    await library.save(a, true)
    const b = await replace('jpeg')
    await library.save(b)
    const c = await replace('webp')
    await library.save(c)
    const expected = [a, b, c].map((doc) => doc.assets![0].hash)
    expect(await keys()).toEqual([...expected].sort())
    const restored = newProject()
    for (const [kind, hash] of [
      ['checkpoint', expected[0]],
      ['backup', expected[1]],
      ['text', expected[2]],
    ] as const) {
      const loaded = await restored.library.load('plate', kind)
      expect(loaded.assets![0].hash).toBe(hash)
      expect(restored.pool.blob(loaded.assets![0]).size).toBe(loaded.assets![0].size)
    }
    const before = (await library.list())[0]
    await library.save(c)
    expect((await library.list())[0].token).toBe(before.token)
    await library.save(c, true)
    expect(await keys()).toEqual(expected.slice(1).sort())
    await library.save(await store.apply([{ op: 'rename', name: 'Clean' }]))
    expect(await keys()).toEqual([expected[2]])
    // Undo twice across images that have already left durable storage.
    await store.undo()
    await store.undo()
    const recovered = await store.undo()
    expect(recovered.assets?.[0].hash).toBe(expected[0])
    await library.save(recovered)
    expect(await keys()).toEqual([expected[0], expected[2]].sort())
    expect((await new Library().load('plate')).assets?.[0].hash).toBe(expected[0])
  })
  it('deduplicates across projects and keeps bytes live in another tab after the last stored owner goes away', async () => {
    const { library, replace } = newProject()
    const original = await replace('png')
    const copied = parseDocument({ ...original, id: 'copy', name: 'Save as' })
    await library.save(original, true)
    await library.save(copied, true)
    expect(await keys()).toEqual([original.assets![0].hash])
    const second = newProject()
    const fromOtherTab = await second.library.load('copy')
    const remove = async (id: string) =>
      library.remove((await library.list()).find((item) => item.id === id)!)
    await remove('plate')
    expect(await keys()).toHaveLength(1)
    await remove('copy')
    expect(await keys()).toEqual([])
    await expect(second.library.save({ ...fromOtherTab, name: 'Stale' })).rejects.toThrow(
      /another|different tab/i,
    )
    await second.library.save({ ...fromOtherTab, id: 'rescued' })
    const restored = await new Library().load('rescued')
    expect(restored.assets).toEqual(original.assets)
    expect(await keys()).toHaveLength(1)
  })
  it('serializes competing saves and rejects a stale delete without changing image ownership', async () => {
    const first = newProject(),
      other = newProject()
    await first.library.save(await first.replace('png'))
    await other.library.load('plate')
    const stale = (await other.library.list())[0]
    const latest = await first.replace('jpeg')
    await first.library.save(latest)
    await expect(other.library.save(await other.replace('webp'))).rejects.toThrow(/different tab/)
    await expect(other.library.remove(stale)).rejects.toThrow(/another tab/)
    expect(await keys()).toHaveLength(2)
    expect(await other.library.load('plate')).toEqual(latest)
  })
  it('cannot roll back a local save token while a previous version is still decoding', async () => {
    const { library, pool, replace } = newProject()
    const original = await replace('png')
    await library.save(original)
    let start!: () => void, release!: () => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(pool, 'hydrate').mockImplementationOnce(async () => {
      start()
      await blocked
    })
    const stale = library.load('plate')
    await started
    const current = await replace('webp')
    try {
      await library.save(current)
    } finally {
      release()
    }
    await expect(stale).rejects.toThrow(/changed while opening/i)
    await library.save({ ...current, name: 'Latest' })
    expect(await new Library().load('plate')).toMatchObject({ name: 'Latest', assets: current.assets })
  })
  it('an abandoned open of the working copy cannot authorize an older tab to overwrite it', async () => {
    const first = newProject(),
      second = newProject()
    const original = await first.replace('png')
    await first.library.save(original)
    const old = await second.library.load('plate')
    const latest = await first.replace('webp')
    await first.library.save(latest)
    const incoming = await second.library.stage('plate')
    expect(incoming).toEqual(latest)
    const active = new SceneStore(old, () => {
      throw Error('Cancelled model preparation')
    })
    await expect(
      active.replace(incoming, { onCommit: () => second.library.accept(incoming) }),
    ).rejects.toThrow(/Cancelled/)
    await expect(second.library.save({ ...old, name: 'Stale' })).rejects.toThrow(/different tab/)
    expect(await first.library.load('plate')).toEqual(latest)
    await second.store.replace(incoming, { onCommit: () => second.library.accept(incoming) })
    await second.library.save({ ...second.store.getSnapshot(), name: 'Fresh session' })
    expect((await first.library.load('plate')).name).toBe('Fresh session')
  })
  it('a delayed write retains its outgoing session after a staged load is accepted', async () => {
    const first = newProject(),
      second = newProject()
    await first.library.save(await first.replace('png'))
    const old = await second.library.load('plate')
    const latest = await first.replace('webp')
    await first.library.save(latest)
    const incoming = await second.library.stage('plate')
    const outgoing = second.library.save({ ...old, name: 'Earlier pending save' })
    second.library.accept(incoming)
    await expect(outgoing).rejects.toThrow(/different tab/)
    expect(await first.library.load('plate')).toEqual(latest)
  })
  it('reading a checkpoint cannot authorize overwriting another tab’s edits to the working copy', async () => {
    const first = newProject(),
      second = newProject()
    const original = await first.replace('png')
    await first.library.save(original, true)
    const old = await second.library.load('plate')
    const newer = await first.replace('webp')
    await first.library.save(newer)
    expect(await second.library.load('plate', 'checkpoint')).toEqual(original)
    await expect(second.library.save({ ...old, name: 'Stale' })).rejects.toThrow(/different tab/)
    expect(await first.library.load('plate')).toEqual(newer)
  })
  it('does not rewrite blob payloads on unrelated changes or leave partial records after a failed save', async () => {
    const { library, pool, store, replace } = newProject()
    const original = await replace('png')
    await library.save(original)
    const read = vi.spyOn(pool, 'blob')
    const changed = await store.apply([{ op: 'rename', name: 'Edited' }])
    await library.save(changed, true)
    expect(read).not.toHaveBeenCalled()
    const extra = await pool.register(fixture('webp'), 'Extra', { id: 'other' })
    const absent: ImageAsset = { ...extra, id: 'missing', hash: 'd'.repeat(64) }
    await expect(library.save({ ...changed, assets: [extra, absent] })).rejects.toThrow(/missing image/i)
    expect(await keys()).toEqual([original.assets![0].hash])
    expect(await library.load('plate')).toEqual(changed)
    await library.save({ ...changed, assets: [extra] })
    expect(await keys()).toHaveLength(2)
  })
  it('resolves an interrupted metadata draft and rejects missing saved bytes even with a hot cache', async () => {
    const { library, replace } = newProject()
    const doc = await replace('png')
    await library.save(doc)
    const recovered = newProject()
    const sessionCopy = parseDocument({ ...doc, id: 'draft' })
    await recovered.library.hydrate(sessionCopy)
    const image = sessionCopy.assets![0]
    expect(recovered.pool.blob(image).size).toBe(image.size)
    await withImages((store) => store.delete(image.hash))
    await expect(library.load(doc.id)).rejects.toThrow(/missing saved bytes/i)
    await expect(recovered.library.hydrate(sessionCopy)).rejects.toThrow(/missing saved bytes/i)
    expect(recovered.pool.blob(image).size).toBe(image.size)
  })
  it('can repair a damaged durable blob by importing another verified copy of that image', async () => {
    const { library, replace } = newProject()
    const doc = await replace('png')
    const asset = doc.assets![0]
    await library.save(doc)
    await withImages((store) => store.put(fixture('jpeg'), asset.hash))
    await expect(new Library().load(doc.id)).rejects.toThrow(/size/i)
    const second = newProject()
    const copy = await second.replace('png')
    await second.library.save({ ...copy, id: 'repair' }, true)
    expect(await new Library().load(doc.id)).toEqual(doc)
    expect(await keys()).toEqual([asset.hash])
  })
})
