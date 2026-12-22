import { useState } from 'react'
import { GameInspector } from './GameInspector'
import { Grant } from './Grant'
import {
  CircleCheck,
  CircleDashed,
  CircleAlert,
  LoaderCircle,
  FileDown,
  Download,
  Pause,
  Play,
  Trash2,
  Focus,
} from 'lucide-react'
import { active, bound, type Job } from '../production/jobs'
import { deliver, supportsSave } from '../production/delivery'
import { RightsFiles } from './DeliveryRights'
import { PairResults } from './Clearances'
import { useStudio } from './state'
import { IconButton } from './controls'
import { errorMessage } from '../studio'
import type { Measurement } from '../spatial/study'

export const size = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + ' GiB'
    : n >= 1024 ** 2
      ? (n / 1024 ** 2).toFixed(1) + ' MiB'
      : Math.ceil(n / 1024) + ' KiB'
function JobRights({ review }: { review: NonNullable<Job['rights']> }) {
  const project = review.manifest.delivery === 'project'
  const credit = review.issues.some((i) => i.severity === 'credit')
  return (
    <section className="jobRights" aria-label="Delivery rights">
      <strong className={review.blocked || credit ? 'jobOld' : ''}>
        {review.blocked ? 'Private backup only' : credit ? 'Attribution required' : 'Asset rights'}
      </strong>
      <small>
        {review.included} included · {review.excluded} excluded
        {project && ' · Keeps originals and private metadata'}
        {project && !!review.unused && ' · ' + review.unused + ' unused, hidden or muted'}
      </small>
      {review.blocked && <small>Clear the restricted sources before sharing this project.</small>}
      {credit && (
        <small>
          Include the required credits when sharing. Verify source links and describe your changes.
        </small>
      )}
      {!!review.issues.length && (
        <details>
          <summary>
            Review {review.issues.length} {review.issues.length === 1 ? 'notice' : 'notices'}
          </summary>
          {review.issues.map((i, index) => (
            <small key={index}>
              <b>{i.name}</b> · {i.reason} {i.action}
            </small>
          ))}
        </details>
      )}
      <RightsFiles review={review} />
    </section>
  )
}

export function Progress({ job }: { job: Job }) {
  return (
    <div className="exportProgress">
      <small className="row">
        <span role="status">{job.stage}</span>
        {Math.floor(100 * job.progress)}%
      </small>
      <progress aria-label="Export progress" value={job.progress} max={1} />
    </div>
  )
}
export function JobLog({
  selected,
  select,
  retry,
  inspect,
}: {
  selected?: Job
  select: (job?: Job) => void
  retry: (job: Job) => void
  inspect: (job: Job, row: Measurement) => void
}) {
  const s = useStudio()
  const { jobs } = s.production
  const [game, review] = useState<Job>()
  const [other, showOther] = useState(selected && selected.projectId !== s.doc.id)
  const mine = jobs.list.filter((j) => j.projectId === s.doc.id)
  const others = jobs.list.filter((j) => j.projectId !== s.doc.id)
  const foreign = !!other && others.length > 0
  const list = foreign ? others : mine
  const j = selected && list.includes(selected) ? selected : list[0]
  const [acting, working] = useState(false),
    [error, fail] = useState('')
  const busy = acting || !!j?.operation
  const storage = jobs.totals()
  async function act(fn: () => unknown) {
    if (busy) return
    working(true)
    fail('')
    try {
      await fn()
    } catch (error) {
      fail(errorMessage(error))
    } finally {
      working(false)
    }
  }
  function download(job: Job, saveAs = false) {
    return jobs.deliver(job, () => deliver(job, s.production.file(job), saveAs))
  }
  return (
    <div className="jobLog">
      {others.length > 0 && (
        <div className="jobScope" role="group" aria-label="Projects in this tab">
          {[false, true].map((away) => (
            <button
              key={String(away)}
              className="secondary"
              aria-pressed={away === foreign}
              disabled={busy}
              onClick={() => {
                showOther(away)
                select(undefined)
                fail('')
              }}
            >
              {away ? 'Other projects' : 'This project'} · {away ? others.length : mine.length}
            </button>
          ))}
        </div>
      )}
      <div className="jobList">
        {!list.length && <p>No jobs in this project. Completed files appear here for two hours.</p>}
        {list.map((job) => {
          const Icon =
            job.status === 'complete'
              ? CircleCheck
              : active(job)
                ? LoaderCircle
                : job.status === 'cancelled'
                  ? CircleDashed
                  : CircleAlert
          return (
            <button
              key={job.id}
              aria-pressed={job === j}
              disabled={busy}
              onClick={() => {
                fail('')
                select(job)
              }}
            >
              <Icon className={active(job) ? 'spinning' : ''} />
              <span>
                <b>{job.title}</b>
                {foreign && (
                  <small className="jobOwner" title={job.projectId}>
                    {job.projectName}
                  </small>
                )}
                <small>
                  r{job.revision} · {new Date(job.created).toLocaleTimeString()} ·{' '}
                  {active(job) ? Math.floor(100 * job.progress) + '%' : job.status}
                </small>
              </span>
            </button>
          )
        })}
      </div>
      {j && (
        <div className="jobDetail" key={j.id}>
          <div className="row">
            <strong>{j.title}</strong>
            <small>
              Revision {j.revision} · {j.status}
            </small>
          </div>
          {foreign ? (
            <small className="jobOld" title={j.projectId}>
              From {j.projectName} · {j.projectId.slice(0, 8)}. Open that project to inspect results or reuse
              settings.
            </small>
          ) : (
            !bound(j, s.doc) && (
              <small className="jobOld">
                Earlier revision. Results refer to the scene when this job started. Rerun to check changes.
              </small>
            )
          )}
          {active(j) && <Progress job={j} />}
          {j.error && <small className="jobOld">{j.error.message}</small>}
          {j.artifact && (
            <div className="jobFile">
              <FileDown />
              <span>{j.artifact.name}</span>
              <b>{size(j.artifact.blob.size)}</b>
            </div>
          )}
          {j.summary?.levels && Array.isArray(j.summary.levels) ? (
            <div>
              <small>
                {Number(j.summary.channels).toLocaleString()} channels ·{' '}
                {Number(j.summary.keys).toLocaleString()} keys
              </small>
              {j.summary.levels.map((row, i) => (
                <div className="row" key={i}>
                  <strong>{String(row.level ?? row.name ?? i + 1)}</strong>
                  <small>
                    {Number(row.triangles).toLocaleString()} triangles · {Number(row.draws).toLocaleString()}{' '}
                    draws
                  </small>
                </div>
              ))}
            </div>
          ) : null}
          {j.artifact && j.rights && <JobRights review={j.rights} />}
          {game && <GameInspector job={game} close={() => review(undefined)} />}
          {j.artifact && !foreign && <Grant job={j} />}
          <div className="jobActions">
            {j.format === 'game' && j.artifact && !foreign && (
              <button disabled={busy} onClick={() => review(j)}>
                Inspect result
              </button>
            )}
            {active(j) ? (
              <button
                className="secondary"
                disabled={j.status === 'cancelling'}
                onClick={() => jobs.cancel(j)}
              >
                <Pause />
                Cancel job
              </button>
            ) : (
              <>
                {j.format === 'validation' &&
                  bound(j, s.doc) &&
                  ['failed', 'cancelled'].includes(j.status) && (
                    <button className="primary" disabled={busy} onClick={() => act(() => jobs.resume(j))}>
                      <Play /> Resume
                    </button>
                  )}
                {(j.artifact || j.output) && (
                  <>
                    <button className="primary" disabled={busy} onClick={() => act(() => download(j))}>
                      <Download />
                      {j.output ? 'Download report' : j.delivery ? 'Download again' : 'Download'}
                    </button>
                    {supportsSave() && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => act(() => download(j, true))}
                      >
                        Save as…
                      </button>
                    )}
                  </>
                )}
                <button className="secondary" disabled={busy || foreign} onClick={() => retry(j)}>
                  Use settings
                </button>
                <button
                  disabled={busy}
                  title="Remove result and any saved checkpoint"
                  onClick={() =>
                    act(async () => {
                      await jobs.release(j)
                      if (others.length === 1 && foreign) showOther(false)
                      select(undefined)
                    })
                  }
                >
                  <Trash2 /> Release
                </button>
              </>
            )}
          </div>
          {j.delivery && <small role="status">{j.delivery.message}</small>}
          {j.checkpoint && (
            <small>
              {j.checkpoint.chunks} chunks saved locally · {size(j.checkpoint.bytes)} · subject to browser
              storage
            </small>
          )}
          {j.storageWarning && <small className="jobOld">{j.storageWarning}</small>}
          {error && <pre role="alert">{error}</pre>}
          {j.output && !foreign && (
            <PairResults
              job={j}
              inspect={(r) => (
                <IconButton
                  icon={Focus}
                  label={'Inspect ' + r.a + (r.b ? ' and ' + r.b : '') + ' at ' + r.time + ' s'}
                  disabled={!bound(j, s.doc)}
                  onClick={() => inspect(j, r)}
                />
              )}
            />
          )}
          <details>
            <summary>Settings and measurements</summary>
            <pre className="jobJson">
              {JSON.stringify(
                { settings: j.options, estimate: j.estimate, result: j.summary },
                null,
                2,
              ).slice(0, 32000)}
            </pre>
          </details>
        </div>
      )}
      <small className="retention">
        This tab · {storage.items} of {storage.limits.jobs} jobs · {size(storage.memoryBytes)} of 512 MiB
        memory · {size(storage.fileBytes)} of 6 GiB private files. Results expire after two hours or when the
        tab closes. Up to six validation checkpoints can remain on this device for 24 hours.
      </small>
    </div>
  )
}
