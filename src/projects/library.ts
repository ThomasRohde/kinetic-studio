import { parseDocument, serializeDocument, type SceneDocument } from '../core'
import { AssetPool } from '../assets/pool'

interface RecordEntry {
  id: string
  name: string
  updated: number
  text: string
  // Absent before Studio 2.3. Keep the first pre-migration working copy
  // byte-for-byte, independent of the rotating autosave and checkpoint.
  format?: SceneDocument['version']
  original?: string
  checkpoint?: string
  backup?: string
  token: string
  // Absent on the original JSON-only records. The union is indexed across
  // projects, while individual lists follow their respective recovery copies.
  refs?: { text: string[]; checkpoint?: string[]; backup?: string[]; original?: string[] }
  hashes?: string[]
}
type Copy = 'text' | 'checkpoint' | 'backup' | 'original'
export type Summary = Pick<RecordEntry, 'id' | 'name' | 'updated' | 'token'> & {
  saved: boolean
  recovery: boolean
  original: boolean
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
  private sessions = new Map<string, { token?: string; loaded?: WeakRef<SceneDocument> }>()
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
          if (!store.indexNames.contains('byImage'))
            store.createIndex('byImage', 'hashes', { multiEntry: true })
          if (!db.objectStoreNames.contains('images')) db.createObjectStore('images')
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
    // Drop each potentially large set of snapshots as soon as its summary
    // is ready, rather than materializing the whole library with getAll().
    return this.transaction(
      'readonly',
      (store) =>
        new Promise<Summary[]>((resolve, reject) => {
          const request = store.index('byTime').openCursor(null, 'prev')
          const rows: Summary[] = []
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const cursor = request.result
            if (!cursor) return resolve(rows)
            const { id, name, updated, token, checkpoint, backup, original } = cursor.value as RecordEntry
            rows.push({
              id,
              name,
              updated,
              token,
              saved: !!checkpoint,
              recovery: !!backup,
              original: !!original,
            })
            cursor.continue()
          }
        }),
    )
  }

  private async snapshot(id: string, kind: Copy) {
    return this.transaction('readonly', async (projects, payloads) => {
      const rec = await result<RecordEntry | undefined>(projects.get(id))
      if (!rec?.[kind]) throw Error('This local copy is no longer available.')
      if (kind === 'text' && !rec.token)
        throw Error('This working copy has no save token. Open a recovery copy.')
      const doc = parseDocument(rec[kind])
      if (doc.id !== id)
        throw Error('The saved project identity is inconsistent. Open another recovery copy.')
      return { doc, token: rec.token, blobs: await readAssets(payloads, doc) }
    })
  }

  /** For explicitly recovering a separate copy. Never accept this snapshot
   * as a working copy or borrow an optimistic write token from it. */
  async recoverySource(id: string, kind: Copy) {
    const { doc, blobs } = await this.snapshot(id, kind)
    return { doc, blobs }
  }

  async stage(id: string, kind: Copy = 'text', signal?: AbortSignal) {
    signal?.throwIfAborted()
    const previousToken = this.sessions.get(id)?.token
    const { doc, token, blobs } = await this.snapshot(id, kind)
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
    if (token === undefined) return false
    this.staged.delete(doc)
    this.sessions.set(doc.id, { token, loaded: new WeakRef(doc) })
    return true
  }

  async load(id: string, kind: Copy = 'text', signal?: AbortSignal) {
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
      // Reading v1 as v2, adding defaults or normalizing JSON formatting
      // must not by itself replace any part of the stored record.
      if (!explicit && session.loaded?.deref() === doc) return
      this.pool.bind(doc)
      const text = serializeDocument(doc)
      const assets = doc.assets ?? []
      const token = await this.transaction('readwrite', async (projects, payloads) => {
        const old = await result<RecordEntry | undefined>(projects.get(id))
        if (session.token !== old?.token || (old && !session.token))
          throw Error('A different tab saved this project. Save as a new project to keep your edits.')
        if (!explicit && old?.text === text) return old.token
        const preserve = old && !old.original && (old.format === undefined || old.format < doc.version)
        const original = preserve ? old.text : old?.original
        const priorRefs = old?.refs?.text ?? old?.hashes
        const current = assets.map((asset) => asset.hash)
        const refs = {
          text: current,
          checkpoint: explicit ? current : old?.refs?.checkpoint,
          backup: old?.text === text ? old.refs?.backup : priorRefs,
          original: preserve ? priorRefs : old?.refs?.original,
        }
        const hashes = [
          ...new Set([
            ...refs.text,
            ...(refs.checkpoint ?? []),
            ...(refs.backup ?? []),
            ...(refs.original ?? []),
          ]),
        ]
        const rec: RecordEntry = {
          id,
          name,
          token: crypto.randomUUID(),
          updated: Date.now(),
          text,
          format: doc.version,
          original,
          checkpoint: explicit ? text : old?.checkpoint,
          backup: old?.text === text ? old.backup : old?.text,
          refs,
          hashes,
        }
        // Only new references can require new payloads. Updating a material,
        // moving the camera or saving a checkpoint never rewrites the payloads.
        // A newly imported verified package can repair a previously damaged
        // entry under the same hash. Each digest still occupies a single row.
        await Promise.all(
          assets.map(async (asset) => {
            // A missing blob may have been lost since opening. A verified
            // in-memory version can repair it in this same transaction.
            if (!old?.hashes?.includes(asset.hash) || !(await result(payloads.getKey(asset.hash))))
              payloads.put(this.pool.blob(asset), asset.hash)
          }),
        )
        projects.put(rec)
        await releaseUnused(
          projects,
          payloads,
          (old?.hashes ?? []).filter((hash) => !hashes.includes(hash)),
        )
        return rec.token
      })
      session.token = token
      session.loaded = undefined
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
