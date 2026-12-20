import { parseDocument, serializeDocument, type SceneDocument } from '../core'
import { AssetPool } from '../assets/pool'

interface RecordEntry {
  id: string
  name: string
  updated: number
  text: string
  checkpoint?: string
  backup?: string
  token: string
  // Absent on the original JSON-only records. The union is indexed across
  // projects, while individual lists follow their respective recovery copies.
  refs?: { text: string[]; checkpoint?: string[]; backup?: string[] }
  hashes?: string[]
}
export type Summary = Pick<RecordEntry, 'id' | 'name' | 'updated' | 'token'> & {
  saved: boolean
  recovery: boolean
}

function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('Project storage was interrupted.'))
  })
}
function result<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

function readAssets(store: IDBObjectStore, doc: SceneDocument) {
  return Promise.all((doc.assets ?? []).map((asset) => result<Blob | undefined>(store.get(asset.hash))))
}

/** Run after queuing the project put/delete. IndexedDB processes requests in
 * order. Reference counts reflect all changes in this same atomic transaction. */
async function releaseUnused(projects: IDBObjectStore, payloads: IDBObjectStore, removed: string[]) {
  const index = projects.index('byImage')
  await Promise.all(
    removed.map(async (hash) => {
      if (!(await result(index.count(hash)))) payloads.delete(hash)
    }),
  )
}

/** Last local working copy, previous snapshot, and explicit save point are distinct.
 * Optimistic writes guard independent studio tabs from replacing each other. */
export class Library {
  private db?: Promise<IDBDatabase>
  // Each save captures the current write session at enqueue time. A delayed
  // outgoing write cannot borrow the credentials of a newly opened session.
  private sessions = new Map<string, { token?: string }>()
  private staged = new WeakMap<SceneDocument, string>()
  private serial: Promise<unknown> = Promise.resolve()

  constructor(private readonly pool = new AssetPool()) {}

  private open() {
    if (!this.db)
      this.db = new Promise<IDBDatabase>((resolve, reject) => {
        let blocked = false
        const req = indexedDB.open('kinetic-projects-v1', 2)
        req.onupgradeneeded = () => {
          const db = req.result
          // Keep the original records and tokens intact. A v1 working copy,
          // checkpoint and backup remain independently readable.
          const store = db.objectStoreNames.contains('projects')
            ? req.transaction!.objectStore('projects')
            : db.createObjectStore('projects', { keyPath: 'id' })
          if (!store.indexNames.contains('byTime')) store.createIndex('byTime', 'updated')
          // Retain the v2 names for the hash index and blob store shared by images and audio.
          store.createIndex('byImage', 'hashes', { multiEntry: true })
          db.createObjectStore('images')
        }
        req.onblocked = () => {
          blocked = true
          reject(Error('Close older Kinetic Studio tabs to finish upgrading local storage, then retry.'))
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          if (blocked) {
            db.close()
            return
          }
          db.onversionchange = () => {
            db.close()
            this.db = undefined
          }
          db.onclose = () => {
            this.db = undefined
          }
          resolve(db)
        }
      }).catch((error) => {
        this.db = undefined
        throw error
      })
    return this.db
  }

  private async transaction<T>(
    mode: IDBTransactionMode,
    run: (projects: IDBObjectStore, payloads: IDBObjectStore) => Promise<T>,
  ) {
    const tx = (await this.open()).transaction(['projects', 'images'], mode)
    const done = complete(tx)
    try {
      const data = await run(tx.objectStore('projects'), tx.objectStore('images'))
      await done
      return data
    } catch (error) {
      try {
        tx.abort()
      } catch {
        /* Already aborted or completed. */
      }
      await done.catch(() => {})
      throw error
    }
  }

  private enqueue(write: () => Promise<void>) {
    const next = this.serial.then(write, write)
    this.serial = next.catch(() => {})
    return next
  }

  async list(): Promise<Summary[]> {
    const records = await this.transaction('readonly', (store) =>
      result<RecordEntry[]>(store.index('byTime').getAll()),
    )
    return records.reverse().map(({ id, name, token, updated, checkpoint, backup }) => ({
      id,
      name,
      token,
      updated,
      saved: !!checkpoint,
      recovery: !!backup,
    }))
  }

  async stage(id: string, kind: 'text' | 'checkpoint' | 'backup' = 'text', signal?: AbortSignal) {
    signal?.throwIfAborted()
    const previousToken = this.sessions.get(id)?.token
    const { doc, token, blobs } = await this.transaction('readonly', async (projects, payloads) => {
      const rec = await result<RecordEntry | undefined>(projects.get(id))
      if (!rec?.[kind]) throw Error('This local copy is no longer available.')
      const doc = parseDocument(rec[kind])
      if (doc.id !== id)
        throw Error('The saved project identity is inconsistent. Open another recovery copy.')
      return { doc, token: rec.token, blobs: await readAssets(payloads, doc) }
    })
    // Hash and decode outside the IDB transaction, with a coherent snapshot
    // of both the document and its binary dependencies.
    await this.pool.hydrate(doc, blobs, signal)
    signal?.throwIfAborted()
    // A slow decode must not roll back a newer save. Recovery snapshots open
    // as separate projects and never authorize edits to the working copy.
    if (kind === 'text') {
      const currentToken = this.sessions.get(id)?.token
      if (currentToken !== previousToken && currentToken !== token)
        throw Error('This project changed while opening. Reopen the library and review the latest copy.')
      this.staged.set(doc, token)
    }
    return doc
  }

  /** Called synchronously on successful scene replacement, before subscribers
   * can autosave. Cancelled or stale switches never advance the active token. */
  accept(doc: SceneDocument) {
    const token = this.staged.get(doc)
    if (token === undefined) return
    this.staged.delete(doc)
    this.sessions.set(doc.id, { token })
  }

  async load(id: string, kind: 'text' | 'checkpoint' | 'backup' = 'text', signal?: AbortSignal) {
    const doc = await this.stage(id, kind, signal)
    this.accept(doc)
    return doc
  }

  /** Resolve the synchronous sessionStorage draft after a page interruption. */
  async hydrate(doc: SceneDocument, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (!doc.assets?.length) return
    const blobs = await this.transaction('readonly', (_, payloads) => readAssets(payloads, doc))
    await this.pool.hydrate(doc, blobs, signal)
  }

  save(doc: SceneDocument, explicit = false) {
    const session = this.sessions.get(doc.id) ?? {}
    this.sessions.set(doc.id, session)
    return this.enqueue(async () => {
      const { id, name } = doc
      const text = serializeDocument(doc)
      const assets = doc.assets ?? []
      const token = await this.transaction('readwrite', async (projects, payloads) => {
        const old = await result<RecordEntry | undefined>(projects.get(id))
        if (session.token !== old?.token)
          throw Error('A different tab saved this project. Save as a new project to keep your edits.')
        if (!explicit && old?.text === text) return old.token
        const refs = {
          text: assets.map((asset) => asset.hash),
          checkpoint: explicit ? assets.map((asset) => asset.hash) : old?.refs?.checkpoint,
          backup: old?.text === text ? old.refs?.backup : old?.refs?.text,
        }
        const hashes = [...new Set([...refs.text, ...(refs.checkpoint ?? []), ...(refs.backup ?? [])])]
        const rec: RecordEntry = {
          id,
          name,
          token: crypto.randomUUID(),
          updated: Date.now(),
          text,
          checkpoint: explicit ? text : old?.checkpoint,
          backup: old?.text === text ? old.backup : old?.text,
          refs,
          hashes,
        }
        // Only new references can require new payloads. Updating a material,
        // moving the camera or saving a checkpoint never rewrites the payloads.
        // A newly imported verified package can repair a previously damaged
        // entry under the same hash. Each digest still occupies a single row.
        for (const asset of assets) {
          if (!old?.hashes?.includes(asset.hash)) payloads.put(this.pool.blob(asset), asset.hash)
        }
        projects.put(rec)
        await releaseUnused(
          projects,
          payloads,
          (old?.hashes ?? []).filter((hash) => !hashes.includes(hash)),
        )
        return rec.token
      })
      session.token = token
    })
  }

  remove({ id, token }: Summary) {
    return this.enqueue(async () => {
      await this.transaction('readwrite', async (projects, payloads) => {
        const current = await result<RecordEntry | undefined>(projects.get(id))
        if (!current || current.token !== token)
          throw Error('This project changed in another tab. Reopen the library and review it first.')
        projects.delete(id)
        await releaseUnused(projects, payloads, current.hashes ?? [])
      })
      this.sessions.delete(id)
    })
  }
}
