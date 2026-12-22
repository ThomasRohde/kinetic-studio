import { useEffect, useMemo, useRef, useState } from 'react'
import { Files, FileSearch, FolderOpen, FileCheck2, CircleAlert } from 'lucide-react'
import { readProjectIndex } from '../assets/package'
import { projectFiles } from '../assets/inventory'
import { originals, scan, relink, needs, recover, type Recovery } from '../assets/recovery'
import { errorMessage } from '../studio'
import { Modal } from './controls'
import { useStudio } from './state'
import './projectFiles.css'

const size = (n: number) =>
  n < 1024
    ? n.toLocaleString() + ' B'
    : (n / (n < 1048576 ? 1024 : 1048576)).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
      (n < 1048576 ? ' KiB' : ' MiB')

export default function ProjectFiles() {
  const s = useStudio()
  const [plan, set] = useState<Recovery>()
  const [error, fail] = useState('')
  const [busy, status] = useState('')
  const chooser = useRef<HTMLInputElement>(null)
  const picks = useRef<HTMLInputElement>(null)
  const current = useRef<AbortController | null>(null)
  const doc = plan?.doc ?? s.doc
  const { rows, summary } = useMemo(
    () => projectFiles(doc, plan ? undefined : s.assets),
    [doc, plan, s.assets],
  )
  const missing = plan ? needs(plan) : []
  const unused = rows.filter((r) => r.usage === 'unused')
  const target = s.recoveryTarget

  async function run(label: string, job: (signal: AbortSignal) => Promise<void>) {
    if (current.current) return
    const c = new AbortController()
    current.current = c
    status(label)
    fail('')
    try {
      await job(c.signal)
    } catch (e) {
      if (!c.signal.aborted) fail(errorMessage(e))
    } finally {
      if (current.current === c) {
        current.current = null
        status('')
      }
    }
  }
  useEffect(() => {
    if (target)
      void run('Checking the saved project…', async (signal) => {
        const source = await s.library.recoverySource(target.id, target.kind)
        const checked = await scan(source, signal)
        if (!signal.aborted) set(checked)
      })
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [s, target])

  function close() {
    if (s.loading) return
    current.current?.abort()
    s.show()
  }
  function openCopy() {
    if (!plan) return
    const doc = s.doc
    void run('Decoding and checking originals…', async (signal) => {
      const next = await recover(plan, s.assets, signal)
      if (s.doc !== doc)
        throw Error('The active project changed during verification. Review it before opening a copy.')
      await s.open(next)
    })
  }
  const check = (file: File) =>
    run('Checking the project…', async (signal) => {
      const verified = await scan(await readProjectIndex(file, signal), signal)
      if (!signal.aborted) set(verified)
    })
  const supply = (files: File[]) =>
    run('Matching file contents…', async (signal) => {
      if (!plan) return
      const checked = await relink(plan, files, signal)
      if (!signal.aborted) set(checked)
    })
  return (
    <Modal title="Project files & recovery" onClose={close}>
      <input
        type="file"
        hidden
        ref={chooser}
        accept=".kinetic,.json"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void check(file)
          e.target.value = ''
        }}
      />
      <input
        type="file"
        hidden
        multiple
        ref={picks}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          if (files.length) void supply(files)
          e.target.value = ''
        }}
      />
      <div className="fileCheck">
        <header>
          <span>{plan ? 'Recovery copy' : 'Current project'}</span>
          <strong>{doc.name}</strong>
          <small>
            {summary.originals} original files · {size(summary.bytes)} · {summary.unused} unused
          </small>
        </header>
        {plan ? (
          <div role="status" className="fileReview" data-warn={missing.length > 0}>
            {missing.length ? <CircleAlert /> : <FileCheck2 />}
            <div>
              <strong>{missing.length ? missing.length + ' missing or damaged' : 'File hashes match'}</strong>
              <p>
                {missing.length
                  ? 'Select the original files below, including any glTF companions. Contents must match. You can add files in batches.'
                  : 'Studio will check each file and decode the project before opening a separate copy. The current project stays open if verification fails.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="fileReview" data-warn={!summary.offline}>
            <Files />
            <div>
              <strong>
                {summary.offline
                  ? summary.assets
                    ? 'All originals available locally'
                    : 'No external files required'
                  : 'Missing local originals'}
              </strong>
              <p>
                {summary.assets
                  ? 'Project exports include original bytes, hidden sources, recordings and private metadata. Choose an approved render or game export to share derivatives.'
                  : 'The scene, motion and generated geometry travel as editable project data.'}
              </p>
            </div>
          </div>
        )}
        {!!rows.length && (
          <div className="fileList scroll" role="list" aria-label="Project dependencies">
            {rows.map((r, i) => {
              const asset = doc.assets![i]
              const found = plan ? plan.payloads.has(asset.hash) : r.local
              const label = r.usage === 'active' ? 'In use' : r.usage === 'unused' ? 'Unused' : 'Retained'
              return (
                <details key={asset.id} role="listitem" open={!found}>
                  <summary>
                    <bdi>{asset.name}</bdi>
                    <small>{size(r.size)}</small>
                    <span data-warn={!found}>{found ? label : 'Missing'}</span>
                  </summary>
                  <small>
                    {asset.mime} · {r.references} direct references · {r.files} files
                  </small>
                  {r.usage === 'retained' && (
                    <small>
                      Used by a hidden object, muted source or stored material. Keep it with the project.
                    </small>
                  )}
                  {originals(asset).map((part, k) => (
                    <div className="filePart" key={k}>
                      <bdi>
                        {plan && !found && !plan.parts.has(part.hash) ? 'Required · ' : ''}
                        {part.name}
                      </bdi>
                      <small>{part.size.toLocaleString()} bytes</small>
                      <code>SHA-256 {part.hash}</code>
                    </div>
                  ))}
                </details>
              )
            })}
          </div>
        )}
        {!plan && !!unused.length && (
          <details>
            <summary>Review unused files · {size(unused.reduce((n, r) => n + r.size, 0))}</summary>
            <p>
              These originals have no links in the scene, sound or palette. Removing them from this project
              can be undone. Files on disk stay unchanged.
            </p>
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() =>
                void run('Removing unused files…', async () => {
                  await s.store.apply(
                    unused.map((r) => ({ op: 'removeAsset' as const, id: r.id })),
                    { label: 'Remove unused originals', ...s.stamp },
                  )
                })
              }
            >
              Remove {unused.length} unused
            </button>
          </details>
        )}
        {!plan && (
          <p>
            For a damaged backup, check a .kinetic file or a project JSON with an intact scene. Studio matches
            missing originals by SHA-256 without contacting a provider.
          </p>
        )}
        {busy && <p role="status">{busy}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="fileActions">
          <button disabled={s.loading} onClick={close}>
            {busy ? 'Cancel' : 'Close files'}
          </button>
          <button
            disabled={!!busy}
            className={plan ? 'secondary' : 'primary'}
            onClick={() => chooser.current?.click()}
          >
            <FileSearch />
            {plan ? 'Another file…' : 'Check project file…'}
          </button>
          {plan &&
            (missing.length ? (
              <button className="primary" disabled={!!busy} onClick={() => picks.current?.click()}>
                <FolderOpen />
                Choose originals…
              </button>
            ) : (
              <button className="primary" disabled={!!busy} onClick={openCopy}>
                Open recovered copy
              </button>
            ))}
        </div>
      </div>
    </Modal>
  )
}
