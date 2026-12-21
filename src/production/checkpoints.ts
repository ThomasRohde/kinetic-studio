import type { SceneDocument } from '../core/schema'
import type { Job } from './jobs'
import { SceneError } from '../core/errors'
import { studySchema } from '../spatial/query'
import { studyLimits } from '../spatial/study'

const stores = ['headers', 'reports']
const ttl = 24 * 3600000
const encoder = new TextEncoder()
const version = 'clearances-2.3.0-1'
type Header = {
  id: string
  projectId: string
  revision: number
  updated: number
  bytes: number
  digest: string
  version: string
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}
function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? Error('Could not update the validation checkpoint.'))
  })
}
async function digest(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
export function geometryStamp(d: SceneDocument) {
  // Selection and the free lens can change without advancing the revision.
  // Neither participates in mechanical poses for spatial clearance.
  return digest(
    JSON.stringify({ ...d, selection: [], camera: undefined }, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ),
  )
}

/** Separate from the project database. Never claim a usable checkpoint
 * until its transaction committed. A browser may evict origin-local data. */
export class StudyCheckpoints {
  private db?: Promise<IDBDatabase>
  private open() {
    return (this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('kinetic-clearance-studies', 1)
      let blocked = false
      r.onupgradeneeded = () => {
        r.result.createObjectStore('headers', { keyPath: 'id' })
        r.result.createObjectStore('reports')
      }
      r.onerror = () => reject(r.error)
      r.onblocked = () => {
        blocked = true
        reject(Error('Close older Studio tabs to save a validation checkpoint.'))
      }
      r.onsuccess = () => {
        if (blocked) return r.result.close()
        const db = r.result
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
    }))
  }
  async save(job: Job) {
    if (job.format !== 'validation' || !job.output || !job.fingerprint) return
    const text = JSON.stringify({
      ...job,
      artifact: undefined,
      checkpoint: undefined,
      storageWarning: undefined,
    })
    const bytes = encoder.encode(text).length
    if (bytes > 32 * 1024 ** 2)
      throw new SceneError(
        'resource_limit',
        'Checkpoint exceeds 32 MiB. Keep this tab open and download the report.',
      )
    const entry: Header = {
      id: job.id,
      projectId: job.projectId,
      revision: job.revision,
      updated: Date.now(),
      bytes,
      digest: await digest(text),
      version,
    }
    const db = await this.open()
    const tx = db.transaction(stores, 'readwrite')
    const done = complete(tx)
    const headers = tx.objectStore(stores[0]),
      reports = tx.objectStore(stores[1])
    try {
      const history = await read<Header[]>(headers.getAll())
      let total = bytes,
        count = 1
      for (const row of history.sort((a, b) => b.updated - a.updated)) {
        if (row.id === entry.id) continue
        if (row.updated < entry.updated - ttl || count >= 6 || total + row.bytes > 128 * 1024 ** 2) {
          headers.delete(row.id)
          reports.delete(row.id)
        } else {
          total += row.bytes
          count++
        }
      }
      headers.put(entry)
      reports.put(text, entry.id)
      await done
    } catch (error) {
      await done.catch(() => {})
      throw error
    }
    job.checkpoint = {
      bytes,
      updated: entry.updated,
      rows: job.output.rows.length,
      chunks: job.output.coverage.cursor,
    }
    job.storageWarning = undefined
  }
  async matching(doc: SceneDocument) {
    const db = await this.open()
    const history = await read<Header[]>(db.transaction('headers').objectStore('headers').getAll())
    return history
      .filter(
        (r) =>
          r.version === version &&
          r.updated >= Date.now() - ttl &&
          r.projectId === doc.id &&
          r.revision === doc.revision,
      )
      .sort((a, b) => b.updated - a.updated)
  }
  async load(entry: Header, fingerprint: string): Promise<Job | undefined> {
    const db = await this.open()
    const text = await read<string | undefined>(
      db.transaction('reports').objectStore('reports').get(entry.id),
    )
    if (!text || encoder.encode(text).length !== entry.bytes || (await digest(text)) !== entry.digest) return
    const job = JSON.parse(text) as Job
    if (
      job.id !== entry.id ||
      job.format !== 'validation' ||
      job.projectId !== entry.projectId ||
      job.revision !== entry.revision ||
      job.fingerprint !== fingerprint ||
      !job.output ||
      !Array.isArray(job.output.rows) ||
      job.output.rows.length > studyLimits.rows ||
      !Number.isSafeInteger(job.output.coverage.cursor) ||
      job.output.coverage.cursor < 0 ||
      job.output.coverage.cursor > studyLimits.chunks ||
      !studySchema.safeParse(job.options).success
    )
      return
    job.updated = Date.now()
    job.checkpoint = {
      bytes: entry.bytes,
      updated: entry.updated,
      rows: job.output.rows.length,
      chunks: job.output.coverage.cursor,
    }
    if (job.status !== 'complete' && job.status !== 'partial') {
      job.status = 'cancelled'
      job.stage = 'Saved checkpoint'
      job.error = { code: 'cancelled', message: 'Recovered the last saved partition. Resume to continue.' }
    }
    return job
  }
  async remove(id: string) {
    const db = await this.open(),
      tx = db.transaction(stores, 'readwrite')
    for (const store of stores) tx.objectStore(store).delete(id)
    await complete(tx)
  }
  close() {
    void this.db?.then((db) => db.close()).catch(() => {})
  }
}
