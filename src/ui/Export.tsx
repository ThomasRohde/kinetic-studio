import { hasSound } from '../sound/schema'
import { DeliveryRights } from './DeliveryRights'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FileJson,
  Box,
  Image,
  Film,
  AudioLines,
  ListMusic,
  Code2,
  Clapperboard,
  Download,
  PackageOpen,
  Activity,
  ListChecks,
  CircleCheck,
  AlertTriangle,
  Clock,
  ArrowRight,
} from 'lucide-react'
import { Modal } from './controls'
import { useStudio } from './state'
import { type Job, type Product, type Workload, active, bound } from '../production/jobs'
import { deliver } from '../production/delivery'
import { shotSize } from '../production/framing'
import { type Studio, errorMessage } from '../studio'
import { GameEstimate } from './GameExport'
import { GameInspector } from './GameInspector'
import type { GamePreflight } from '../interchange/plan'
import { FramePreview, SettingsPanel } from './OutputSettings'
import { JobLog, Progress, size } from './Jobs'
import { defaultStudy } from './Clearances'
import './export.css'

type Tab = Product | 'jobs'
type Options = Record<string, unknown>
const tabs = [
  [
    'project',
    'Project',
    'Kinetic JSON',
    FileJson,
    'Keep editable geometry, assemblies, finishes, lighting, shots, physics and sound. Undo history and recovery copies stay in this browser.',
  ],
  [
    'glb',
    '3D scene',
    'GLB',
    Box,
    'A snapshot of the visible meshes, materials, hierarchy and camera at the playhead.',
  ],
  [
    'animated',
    'Animated 3D',
    'GLB',
    Clapperboard,
    'Keep the full hierarchy and bake visible motion and camera tracks. Sampled animation is portable. Solvers remain in Studio.',
  ],
  [
    'game',
    'Game asset',
    'GLB · ZIP',
    PackageOpen,
    'Prepare a rig, a reusable animation or a runtime bundle with detail levels and collision shapes.',
  ],
  [
    'png',
    'Still image',
    'PNG',
    Image,
    'Set the frame independently of the editor. Safe areas appear in the preview only.',
  ],
  [
    'video',
    'Animation',
    'MP4 or WebM',
    Film,
    'Render the shot sequence or choose a fixed camera. Auto tries MP4 first, then WebM.',
  ],
  [
    'wav',
    'WAV',
    'Stereo PCM',
    AudioLines,
    'Render the master mix. Include enough time for the final notes to decay.',
  ],
  [
    'cues',
    'Sound events',
    'JSON',
    ListMusic,
    'List the time, level and side of every hit, for music or another sound program.',
  ],
  [
    'sculta',
    'Sculta-Pipe',
    'Source',
    Code2,
    'Export solid recipes and posed transforms. Motion and studio lighting stay in the project.',
  ],
  [
    'validation',
    'Clearances',
    'Sampled study',
    Activity,
    'Measure gaps or contact with the ground at discrete times. Results stay linked to this revision.',
  ],
  ['jobs', 'Jobs', 'Files & studies', ListChecks, ''],
] as const
function defaults(s: Studio, format: Tab): Options {
  if (format === 'video') return { ...shotSize(s.shotGuides.gate), includeSound: hasSound(s.doc) }
  if (format === 'png')
    return {
      ...shotSize(s.shotGuides.gate),
      time: s.view.timeline().time,
      camera: s.view.viewState().following ? undefined : s.view.viewState().camera,
    }
  if (format === 'validation') return defaultStudy(s)
  if (format === 'game') return { profile: 'runtime', aspect: 16 / 9 }
  return {}
}
const num = (n: unknown) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 4 })
function Preflight({ format, data: e }: { format: Product; data: Workload }) {
  const valid = e.feasible
  const metrics: [string, string][] = []
  if (format === 'video' || format === 'png') metrics.push(['Output', e.width + ' × ' + e.height])
  if (format === 'video')
    metrics.push(
      ['Timeline', num(e.duration) + ' s · ' + num(e.fps) + ' fps'],
      ['Frames', num(e.frames)],
      ['Sound', e.includeSound ? '48 kHz stereo' : 'Silent'],
      ['Storage', e.storage === 'file' ? 'Private file' : 'Memory'],
    )
  if (format === 'validation')
    metrics.push(
      ['Poses', num(e.samples)],
      ['Solid pairs', num(e.comparisons)],
      ['Requested pairs', num(e.pairs)],
      ['Ground checks', num(e.ground)],
      ['Chunks', num(e.chunks)],
    )
  if (format === 'wav')
    metrics.push(
      ['Sources', num(e.sources)],
      ['Voice-seconds', num(e.voiceSeconds)],
      ['Frames', num(e.frames)],
    )
  if (format === 'project' || format === 'sculta') metrics.push(['Objects', num(e.nodes)])
  metrics.push(
    [e.exactBytes ? 'File size' : 'Est. output', size(e.estimatedBytes)],
    ['Est. memory', size(e.workingBytes)],
  )
  return (
    <section className="workPlan">
      <strong className={valid ? 'ready' : 'jobOld'}>
        {valid ? <CircleCheck /> : <AlertTriangle />}
        {valid ? 'Ready' : 'Check settings'}
      </strong>
      {format === 'animated' || format === 'glb' || format === 'game' ? (
        <GameEstimate estimate={e as Workload & GamePreflight} />
      ) : (
        <>
          <dl>
            {metrics.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {e.blockers?.map((item) => (
            <small className="jobOld" key={item}>
              {item}
            </small>
          ))}
          {e.warnings.map((item) => (
            <small key={item}>{item}</small>
          ))}
          {Array.isArray(e.strategies) && (
            <details>
              <summary>Options &amp; limits</summary>
              {e.strategies.map((t: string) => (
                <small key={t}>{t}</small>
              ))}
              {!!e.limits && (
                <small>
                  {Object.entries(e.limits as Options)
                    .map(([k, v]) => k.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()) + ' ' + num(v))
                    .join(' · ')}
                </small>
              )}
            </details>
          )}
        </>
      )}
    </section>
  )
}

export function ExportDialog() {
  const s = useStudio()
  const controller = s.production
  const [request] = useState(controller.review)
  const [format, pick] = useState<Tab>(request?.job ? 'jobs' : (request?.format ?? s.exportRequest))
  const [settings, save] = useState<Partial<Record<Tab, Options>>>(() => ({
    [format]: request?.options ?? defaults(s, format),
  }))
  const [job, watch] = useState<Job | undefined>()
  const [inspection, reviewGame] = useState<Job>()
  const [focus, select] = useState(request?.job)
  const [error, fail] = useState('')
  const [editing, edit] = useState(false)
  const [editingRights, editRights] = useState(false)
  const [source, reviewRevision] = useState({ projectId: s.doc.id, revision: s.doc.revision })
  const pending = useRef(false)
  const options = settings[format] ?? {}
  const counts = controller.jobs.list.length
  const stale = !bound(source, s.doc)
  const busy = !!job && active(job)
  const item = tabs.find(([key]) => key === format)!
  const estimate = useMemo(() => {
    if (format === 'jobs') return {}
    try {
      return { data: controller.estimate(format, options).estimate }
    } catch (error) {
      return { error: errorMessage(error) }
    }
  }, [format, options, controller, s.doc, s.simulation.previewing, s.model.generation])
  const content = useRef<HTMLDivElement>(null)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    const root = nav.current
    if (!root) return
    const reveal = () =>
      root.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    const size = new ResizeObserver(reveal)
    size.observe(root)
    return () => size.disconnect()
  }, [format])
  function change(options: Options) {
    save((prev) => ({ ...prev, [format]: options }))
    fail('')
  }
  function choose(key: Tab, options?: Options) {
    if (!options && key === format) return
    if (!settings[key] || options) save((prev) => ({ ...prev, [key]: options ?? defaults(s, key) }))
    if (key !== 'validation' && key !== 'jobs' && key !== 'game') s.exportRequest = key
    if (key === 'jobs') void controller.recover()
    edit(false)
    pick(key)
    fail('')
    content.current?.scrollTo(0, 0)
  }
  function close() {
    pending.current = false
    s.show()
  }
  function cancel() {
    pending.current = false
    if (job) controller.jobs.cancel(job)
    watch(undefined)
  }
  function start(download: boolean, inspect = false) {
    if (format === 'jobs' || busy || stale || editing || editingRights) return
    fail('')
    try {
      const task = controller.start(format, options)
      if (inspect) reviewGame(task)
      else if (!download) {
        close()
        s.message('Queued ' + task.title + ' · Review in Jobs')
      } else if (format === 'validation') {
        select(task)
        choose('jobs')
      } else {
        pending.current = true
        watch(task)
      }
    } catch (error) {
      fail(errorMessage(error))
    }
  }
  useEffect(() => {
    if (!job || active(job) || !pending.current) return
    pending.current = false
    if (job.error) {
      fail(job.error.message)
      watch(undefined)
      return
    }
    const file = job.artifact
    if (file)
      void controller.jobs
        .deliver(job, () => deliver(job, file))
        .then((result) => {
          if (result.state === 'failed') {
            fail(result.message)
            watch(undefined)
          } else {
            s.show()
            s.message(result.message)
          }
        })
        .catch((error) => {
          fail(errorMessage(error))
          watch(undefined)
        })
    else {
      fail('This result is no longer available. Start a new export.')
      watch(undefined)
    }
  }, [controller, job, job?.status, s])
  const preview =
    format === 'video' ||
    format === 'png' ||
    format === 'project' ||
    format === 'animated' ||
    format === 'glb' ||
    format === 'game'
  return (
    <Modal title="Export" wide onClose={close}>
      {inspection && <GameInspector job={inspection} close={() => reviewGame(undefined)} />}
      <div className="production">
        <nav aria-label="Production options" ref={nav}>
          {tabs.map(([key, label, ext, Icon]) => {
            const sub = key === 'project' && s.doc.assets?.length ? 'Kinetic package' : ext
            return (
              <button
                key={key}
                aria-label={
                  key === 'wav' || key === 'jobs' || key === 'validation' ? label : label + ' ' + sub
                }
                aria-pressed={key === format}
                disabled={busy || editingRights}
                onClick={() => choose(key)}
              >
                <Icon />
                <span>
                  {label}
                  {key === 'jobs' && counts > 0 && <em>{counts}</em>}
                  <small>{sub}</small>
                </span>
              </button>
            )
          })}
        </nav>
        <div className="productionBody" ref={content}>
          {format === 'jobs' ? (
            <JobLog
              selected={focus}
              select={select}
              retry={(job) => choose(job.format, job.options)}
              inspect={(job, row) => {
                close()
                s.openInspection({ job, row })
              }}
            />
          ) : (
            <>
              <div className="productionHead">
                <h3>{item[1]}</h3>
                <small title={s.doc.name}>
                  {s.doc.name} · r{s.doc.revision}
                </small>
              </div>
              <div className="productionColumns">
                <div className="workSetup">
                  {preview && (
                    <FramePreview
                      key={'preview-' + format}
                      format={format}
                      options={options}
                      enabled={!busy}
                    />
                  )}
                  <p>{item[4]}</p>
                  <fieldset disabled={busy || editingRights} key={format}>
                    <SettingsPanel
                      format={format}
                      options={options}
                      change={change}
                      editing={edit}
                      estimate={estimate.data}
                    />
                  </fieldset>
                </div>
                <div className="workReport">
                  <DeliveryRights
                    format={format}
                    profile={options.profile}
                    includeSound={options.includeSound}
                    disabled={busy || stale || editing}
                    onEditing={editRights}
                    onSaved={(projectId, revision) => {
                      // Only an edit initiated here may advance this review.
                      // An unrelated revision or project still requires reopening.
                      if (source.projectId === projectId && source.revision + 1 === revision)
                        reviewRevision({ projectId, revision })
                    }}
                  />
                  {estimate.data && <Preflight format={format} data={estimate.data} />}
                  {s.simulation.previewing && format !== 'png' && (
                    <button
                      className="secondary"
                      onClick={() => {
                        close()
                        s.inspect('physics')
                      }}
                    >
                      Open Physics <ArrowRight />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      {(error || estimate.error || stale) && format !== 'jobs' && (
        <pre role="alert">
          {stale ? (
            <>
              The project changed.{' '}
              {format === 'game' ? (
                <button
                  onClick={() => {
                    reviewRevision({ projectId: s.doc.id, revision: s.doc.revision })
                    fail('')
                  }}
                >
                  Review current revision
                </button>
              ) : (
                'Close and reopen Export to use the current revision.'
              )}
            </>
          ) : (
            error || estimate.error
          )}
        </pre>
      )}
      {busy && <Progress job={job} />}
      <div className="actions productionFooter">
        {format !== 'jobs' && !busy && (
          <small>
            <Clock /> Results kept for two hours in Jobs
          </small>
        )}
        {busy ? (
          <>
            <button onClick={cancel}>Cancel export</button>
            <button className="primary" onClick={close}>
              Continue in background
            </button>
          </>
        ) : (
          <>
            <button onClick={close}>{format === 'jobs' ? 'Done' : 'Cancel'}</button>
            {format !== 'jobs' && (
              <>
                {format === 'game' && (
                  <button
                    className="secondary"
                    disabled={editing || editingRights || !!estimate.error || stale}
                    onClick={() => start(false, true)}
                  >
                    Inspect result
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={editing || editingRights || !!estimate.error || stale}
                  onClick={() => start(false)}
                >
                  Queue
                </button>
                <button
                  className="primary"
                  disabled={editing || editingRights || !!estimate.error || stale}
                  onClick={() => start(true)}
                >
                  {format === 'validation' ? (
                    <>
                      <Activity /> Run study
                    </>
                  ) : (
                    <>
                      <Download />
                      Download
                    </>
                  )}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
