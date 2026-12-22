import { useEffect, useState } from 'react'
import { useStudio } from './state'
import { bound, type Job } from '../production/jobs'
import { maxArtifact, transferFormats } from '../production/transfer'
import { errorMessage } from '../studio'

export function Grant({ job }: { job: Job }) {
  const s = useStudio()
  const { transfer } = s.production
  const [recipient, set] = useState('')
  const [minutes, duration] = useState(5)
  const [pinned, pin] = useState(false)
  const [message, note] = useState('')
  const [secret, reveal] = useState('')
  const stale = !bound(job, s.doc)
  const active = transfer.active
  const assigned = active?.jobId === job.id
  useEffect(() => {
    reveal('')
    pin(false)
    note('')
  }, [job.id])
  useEffect(() => {
    if (!active) return
    const timeout = setTimeout(
      () => {
        reveal('')
        s.notify()
      },
      Math.max(0, active.expires - Date.now() + 1),
    )
    return () => clearTimeout(timeout)
  }, [active?.expires, s])
  const format = transferFormats.find((f) => f === job.format)
  if (!format || !job.artifact || job.artifact.blob.size > maxArtifact) return null
  const bytes = job.artifact.blob.size
  return (
    <details className="gameGrant">
      <summary>
        {assigned ? 'Transfer authorized · ' + active.recipient : 'Authorize a local transfer'}
      </summary>
      <small>
        {job.projectName} · r{job.revision} · {format} · {bytes.toLocaleString()} bytes. One completed file in
        this tab.
        {format === 'project'
          ? ' This includes editable sources, original media and embedded metadata.'
          : format === 'wav'
            ? ' This includes the mixed sound.'
            : ''}{' '}
        Only share the one-time authorization with a trusted host outside chat. Anyone holding it can read
        this result until expiry or revocation.
      </small>
      {assigned ? (
        <>
          <small>Expires at {new Date(active.expires).toLocaleTimeString()}.</small>
          {secret && (
            <button
              onClick={() =>
                void navigator.clipboard
                  .writeText(JSON.stringify({ recipient: active.recipient, grantKey: secret, jobId: job.id }))
                  .then(() => note('Copied. Clear the clipboard after passing the grant to the host.'))
                  .catch(() => note('Clipboard unavailable. Use the local collector.'))
              }
            >
              Copy host authorization
            </button>
          )}
          <button
            onClick={() => {
              transfer.revoke()
              reveal('')
              s.notify()
              note('Authorization revoked.')
            }}
          >
            Revoke
          </button>
        </>
      ) : (
        <>
          <label>
            Recipient
            <input
              placeholder="Local build host"
              maxLength={64}
              value={recipient}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <label>
            Minutes
            <input
              type="number"
              min={1}
              max={60}
              value={minutes}
              onChange={(e) => duration(Number(e.target.value))}
            />
          </label>
          {stale && (
            <label className="gameCheck">
              <input type="checkbox" checked={pinned} onChange={(e) => pin(e.target.checked)} />
              Allow this pinned revision
            </label>
          )}
          <button
            disabled={
              !recipient.trim() ||
              (stale && !pinned) ||
              !Number.isInteger(minutes) ||
              minutes < 1 ||
              minutes > 60
            }
            onClick={(e) => {
              if (!e.isTrusted) return
              const key = crypto.randomUUID()
              try {
                transfer.authorize(
                  {
                    key,
                    format,
                    recipient: recipient.trim(),
                    maxBytes: bytes,
                    expires: Date.now() + minutes * 60000,
                    allowPinned: pinned,
                  },
                  job,
                )
                reveal(key)
                s.notify()
                note('Authorized for this result only.')
              } catch (err) {
                note(errorMessage(err))
              }
            }}
          >
            {active ? 'Replace previous grant' : 'Authorize this file'}
          </button>
        </>
      )}
      {message && <small role="status">{message}</small>}
    </details>
  )
}
