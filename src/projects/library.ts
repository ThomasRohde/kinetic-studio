import { parseDocument, serializeDocument, type SceneDocument } from '../core'

interface RecordEntry {
  id: string
  name: string
  updated: number
  text: string
  checkpoint?: string
  backup?: string
  token: string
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

/** Last local working copy, previous snapshot, and explicit save point are distinct.
 * Optimistic writes guard independent studio tabs from replacing each other. */
export class Library {
  private db?: Promise<IDBDatabase>
  private tokens = new Map<string, string>()
  private serial: Promise<unknown> = Promise.resolve()
  private open() {
    if (!this.db)
      this.db = new Promise((resolve, reject) => {
        const req = indexedDB.open('kinetic-projects-v1', 1)
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore('projects', { keyPath: 'id' })
          store.createIndex('byTime', 'updated')
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => resolve(req.result)
      })
    return this.db
  }
  private async store(mode: IDBTransactionMode = 'readonly') {
    return (await this.open()).transaction('projects', mode).objectStore('projects')
  }
  async list(): Promise<Summary[]> {
    const records: RecordEntry[] = await result((await this.store()).index('byTime').getAll())
    return records
      .reverse()
      .map(({ id, name, token, updated, checkpoint, backup }) => ({
        id,
        name,
        token,
        updated,
        saved: !!checkpoint,
        recovery: !!backup,
      }))
  }
  async load(id: string, kind: 'text' | 'checkpoint' | 'backup' = 'text') {
    const rec: RecordEntry = await result((await this.store()).get(id))
    if (!rec?.[kind]) throw Error('This local copy is no longer available.')
    this.tokens.set(id, rec.token)
    return parseDocument(rec[kind])
  }
  save(doc: SceneDocument, explicit = false) {
    const write = async () => {
      const { id, name } = doc
      const text = serializeDocument(doc)
      const s = await this.store('readwrite')
      const done = complete(s.transaction)
      const old: RecordEntry | undefined = await result(s.get(id)).catch(async (e) => {
        await done.catch(() => {})
        throw e
      })
      if (this.tokens.get(id) !== old?.token) {
        await done
        throw Error('A different tab saved this project. Save as a new project to keep your edits.')
      }
      if (!explicit && old?.text === text) {
        await done
        return
      }
      const token = crypto.randomUUID()
      const rec: RecordEntry = {
        id,
        name,
        token,
        updated: Date.now(),
        text,
        checkpoint: explicit ? text : old?.checkpoint,
        backup: old?.text === text ? old.backup : old?.text,
      }
      s.put(rec)
      await done
      this.tokens.set(id, token)
    }
    const next = this.serial.then(write, write)
    this.serial = next.catch(() => {})
    return next
  }
  async remove({ id, token }: Summary) {
    const store = await this.store('readwrite')
    const done = complete(store.transaction)
    const current: RecordEntry | undefined = await result(store.get(id)).catch(async (e) => {
      await done.catch(() => {})
      throw e
    })
    if (current?.token !== token) {
      await done
      throw Error('This project changed in another tab. Reopen the library and review it first.')
    }
    store.delete(id)
    await done
    this.tokens.delete(id)
  }
}
