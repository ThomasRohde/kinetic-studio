import { useEffect, useRef, useState } from 'react'
import { Box, FileUp, LoaderCircle } from 'lucide-react'
import { z } from 'zod'
import { Modal } from './controls'
import { useStudio } from './state'
import { errorMessage } from '../studio'
import './collection.css'

const entry = z.strictObject({
  id: z.uuid(),
  name: z
    .string()
    .min(1)
    .max(240)
    .regex(/^[^\\/\x00-\x1f\u202a-\u202e\u2066-\u2069]+$/),
  kind: z.enum(['model', 'project']),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  size: z
    .number()
    .int()
    .positive()
    .max(64 * 1024 ** 2 + 16),
})
const entries = z.array(entry).min(1).max(32)
type Entry = z.infer<typeof entry>

async function receive(key: string, id: string, signal: AbortSignal, expected?: number) {
  const response = await fetch(import.meta.env.BASE_URL + 'collection/' + id, {
    cache: 'no-store',
    mode: 'same-origin',
    credentials: 'omit',
    redirect: 'error',
    headers: { 'X-Kinetic-Collection': key },
    signal,
  })
  const size = Number(response.headers.get('content-length'))
  if (!response.ok || !size || size > (expected ?? 65536) || (expected && size !== expected))
    throw Error('Collection unavailable. Reopen the current local session link.')
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength !== size) throw Error('Incomplete file. Reopen the collection to try again.')
  return bytes
}

export default function LocalCollection({ session }: { session: string }) {
  const s = useStudio()
  const [list, set] = useState<Entry[]>([])
  const [active, select] = useState<string>()
  const [error, fail] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    const request = new AbortController()
    controller.current = request
    receive(session, 'list', request.signal)
      .then((bytes) => entries.parse(JSON.parse(new TextDecoder().decode(bytes))))
      .then((rows) => {
        if (!request.signal.aborted) set(rows)
      })
      .catch((e) => {
        if (!request.signal.aborted) fail(errorMessage(e))
      })
    return () => request.abort()
  }, [session])
  function close() {
    if (s.loading) return
    controller.current?.abort()
    s.show()
  }
  async function pick(item: Entry) {
    if (active || !controller.current) return
    const { signal } = controller.current
    const doc = s.doc
    fail('')
    select(item.id)
    try {
      const data = await receive(session, item.id, signal, item.size)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      if (Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('') !== item.hash)
        throw Error('Hash mismatch. Choose the file again in a new session.')
      signal.throwIfAborted()
      if (doc !== s.doc)
        throw Error('Project changed during selection. Review the current project and try again.')
      const file = new File([data], item.name)
      if (item.kind === 'project') await s.importFile(file, signal)
      else {
        s.collectionModel = file
        s.show('models')
      }
    } catch (e) {
      if (!signal.aborted) fail(errorMessage(e))
    } finally {
      if (!signal.aborted) select(undefined)
    }
  }
  return (
    <Modal title="Local collection" onClose={close}>
      <p>
        These files were selected when the local preview started. Projects open as separate copies. Review a
        model before placing it.
      </p>
      <div className="localFiles">
        {list.map((item) => {
          const project = item.kind === 'project'
          const Icon = project ? FileUp : Box
          return (
            <button key={item.id} disabled={!!active} onClick={() => void pick(item)}>
              {active === item.id ? <LoaderCircle className="spinning" /> : <Icon />}
              <span>
                <b>{item.name}</b>
                <small>
                  {item.size < 1024
                    ? item.size + ' B'
                    : (item.size / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
                      ' KiB'}{' '}
                  · SHA-256 {item.hash.slice(0, 12)}
                </small>
              </span>
              <strong>{active === item.id ? 'Checking…' : project ? 'Open copy' : 'Preview'}</strong>
            </button>
          )
        })}
      </div>
      {!error && !list.length && <p role="status">Reading the file list…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button disabled={s.loading} onClick={close}>
          {active ? 'Cancel' : 'Close collection'}
        </button>
      </div>
    </Modal>
  )
}
