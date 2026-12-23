import { useState } from 'react'
import { FolderOpen, Play, Square } from 'lucide-react'
import { chooseFolder, parseHosts, supportsFolder, type SessionEntry } from '../unattended/session'
import { errorMessage } from '../studio'
import { Modal } from './controls'
import { size } from './Jobs'
import { useStudio } from './state'

const verbs = { save: 'Saved', import: 'Imported', project: 'Started' }
function Log({ entries }: { entries: SessionEntry[] }) {
  if (!entries.length) return <p>No files saved or imported yet.</p>
  return (
    <ul className="sessionLog" aria-label="Session log">
      {entries.toReversed().map((e, i) => (
        <li key={entries.length - i}>
          <b>
            {verbs[e.kind]} {e.name}
          </b>
          <small>
            {[
              new Date(e.time).toLocaleTimeString(),
              e.kind === 'project' ? '' : e.project,
              e.bytes === undefined ? '' : size(e.bytes),
              e.url,
              e.license && (e.license === 'unknown' ? 'Licence unknown' : e.license),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </li>
      ))}
    </ul>
  )
}

export function UnattendedSession() {
  const s = useStudio()
  const session = s.unattended
  const run = session.current
  const [folder, setFolder] = useState<FileSystemDirectoryHandle>()
  const [sites, setSites] = useState(run?.hosts.join('\n') ?? '')
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  async function act(work: () => Promise<void>) {
    working(true)
    fail('')
    try {
      await work()
    } catch (e) {
      // Closing the folder picker is a choice, not a failure.
      if (!(e instanceof Error && e.name === 'AbortError')) fail(errorMessage(e))
    } finally {
      working(false)
    }
  }
  return (
    <Modal title="Unattended session" onClose={() => s.show()}>
      {session.active && run ? (
        <>
          <p role="status">
            Active since {new Date(run.started).toLocaleTimeString()}. Files go to{' '}
            <strong>{session.folderName}</strong>. Import sites: {run.hosts.join(', ') || 'none'}.
          </p>
          <Log entries={run.log} />
        </>
      ) : (
        <>
          <p>
            Let the connected agent model several assets without you. It can save finished files to one
            folder, import from the sites you list and start the next project. An existing file is never
            replaced.
          </p>
          <div className="row">
            <span>
              Output folder <strong>{folder?.name ?? 'Not selected'}</strong>
            </span>
            <button
              className="secondary"
              disabled={busy || !supportsFolder()}
              onClick={() => void act(async () => setFolder(await chooseFolder()))}
            >
              <FolderOpen />
              Choose folder…
            </button>
          </div>
          {!supportsFolder() && (
            <p role="alert">
              This browser cannot save to a folder. Use a current desktop version of Chrome or Edge.
            </p>
          )}
          <label className="fields">
            Permitted import sites
            <textarea
              rows={3}
              spellCheck={false}
              placeholder="assets.example.com"
              value={sites}
              onChange={(e) => setSites(e.target.value)}
            />
          </label>
          <small>
            One site per line. Leave this empty to prevent imports. A site must permit downloads from a
            browser. The agent declares the licence, and Studio cannot verify it.
          </small>
          <small>
            Saves GLB, game and project files. A project file includes the original media and its metadata.
            The folder also gets a log. Keep this tab open. A reload ends the session.
          </small>
          {run?.ended && (
            <details open={!!run.log.length}>
              <summary>Last session · {run.ended.reason}</summary>
              <Log entries={run.log} />
            </details>
          )}
        </>
      )}
      {session.warning && <p role="alert">{session.warning}</p>}
      {error && <pre role="alert">{error}</pre>}
      <div className="actions">
        <button onClick={() => s.show()}>Close</button>
        {session.active ? (
          <button className="danger" onClick={() => session.stop()}>
            <Square />
            Stop session
          </button>
        ) : (
          <button
            className="primary"
            disabled={busy || !folder}
            onClick={(e) => {
              if (!e.isTrusted || !folder) return
              void act(async () => {
                await session.start(folder, parseHosts(sites))
                s.show()
                s.message('Unattended session started')
              })
            }}
          >
            <Play />
            Start session
          </button>
        )}
      </div>
    </Modal>
  )
}
