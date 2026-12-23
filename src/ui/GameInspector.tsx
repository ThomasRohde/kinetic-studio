import { useEffect, useMemo, useRef, useState } from 'react'
import { Focus, Pause, Play } from 'lucide-react'
import { useStudio } from './state'
import { Modal } from './controls'
import { GameOwner } from './GameOwner'
import { errorMessage } from '../studio'
import { active, bound, type Job } from '../production/jobs'
import type { Display, Review, Style } from '../interchange/review'
import type { Level } from '../../runtime/game'
import './game-ready.css'

const vec = (v?: number[]) => v?.map((x) => Number(x.toFixed(5))).join(' · ') ?? '—'
function save(name: string, data: string) {
  const a = document.createElement('a')
  a.download = name
  a.href = data
  a.click()
}
function InspectorControls({ job, view, exit }: { job: Job; view: Review; exit: () => void }) {
  const s = useStudio()
  const { instance, report, all } = view
  const actions = instance.actions
  const [state, set] = useState<Display>({
    level: instance.detail,
    id: '',
    style: 'materials',
    wire: false,
    isolate: false,
  })
  const [search, query] = useState('')
  const [issue, fail] = useState('')
  const [clock, refresh] = useState(0)
  const [play, run] = useState(false)
  const [loop, repeat] = useState(true)
  const [action, choose] = useState(actions.list[0]?.id ?? '')
  const [phase, scrub] = useState(0)
  const [delta, measure] = useState('')
  const [filter, diagnose] = useState('')
  const patch = (p: Partial<Display>) => {
    const next = { ...state, ...p }
    view.apply(next)
    set(next)
  }
  const stale = !bound(job, s.doc)
  const options = useMemo(
    () =>
      [...instance.parts.values()].filter((p) =>
        [p.id, p.name, p.semantic?.interactionId, p.semantic?.role].some((x) =>
          x?.toLowerCase().includes(search.trim().toLowerCase()),
        ),
      ),
    [instance, search],
  )
  const details = useMemo(() => view.details(state.id), [view, state.id, state.level, clock])
  const { owner, colliders, surfaces, warnings } = details
  const metrics = report.levels.find((l) => l.level === state.level)!
  const selected = actions.list.find((a) => a.id === action)
  const samples = actions.active
  function pose(fn: () => void) {
    try {
      fn()
      instance.update(0)
      view.invalidate()
      refresh((n) => n + 1)
      fail('')
      measure('')
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  function stop() {
    run(false)
    for (const l of actions.active) actions.pause(l.id)
  }
  function solo() {
    pose(() => {
      for (const l of actions.active) actions.stop(l.id, 'rest')
      actions.sample(action, phase)
    })
    run(false)
  }
  function compare() {
    void import('../interchange/review')
      .then(({ deviations }) => {
        const list = deviations(instance, s.doc, job.explode)
        const rows = ['mm', '°', 'scale']
          .map((unit) => {
            const values = list.filter((v) => v.unit === unit)
            return values.length
              ? Number(Math.max(...values.map((v) => v.value)).toPrecision(3)) + ' ' + unit
              : ''
          })
          .filter(Boolean)
        measure(
          rows.length
            ? 'Max local deviation · ' + rows.join(' / ')
            : 'No comparable rigid channels at this pose.',
        )
      })
      .catch((e) => fail(errorMessage(e)))
  }
  useEffect(() => {
    if (!play) return
    let id = 0,
      previous = performance.now(),
      last = 0
    function tick(now: number) {
      instance.update(Math.min(0.1, (now - previous) / 1000))
      previous = now
      view.invalidate()
      const layers = actions.active
      if (now - last > 125 || !layers.some((l) => !l.paused)) {
        const current = layers.find((l) => l.id === action)
        if (current && selected) scrub(current.time / selected.duration)
        refresh((n) => n + 1)
        last = now
      }
      if (!layers.some((l) => !l.paused)) {
        run(false)
        return
      }
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [view, play, action, selected, instance, actions])
  useEffect(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('dialog[open] canvas[data-result-view]')
    if (!canvas) return
    let x = 0,
      y = 0
    const down = (e: PointerEvent) => {
      x = e.clientX
      y = e.clientY
    }
    const up = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - x, e.clientY - y) > 5) return
      const id = view.pick(e.clientX, e.clientY)
      if (id) {
        query('')
        const next = { ...state, id }
        set(next)
        view.apply(next)
      }
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', up)
    }
  }, [view, state])
  return (
    <section className="gameReadings">
      <div className="gameStamp">
        <strong>
          {stale ? 'Stale result' : 'Encoded result'} · r{job.revision}
        </strong>
        <span>
          {String(details.profile ?? 'articulated')} · {job.artifact?.blob.size.toLocaleString()} bytes
        </span>
        <small title={view.sha256}>SHA-256 · {view.sha256}</small>
      </div>
      <div className="gameRow">
        <label>
          Detail
          <select
            aria-label="Detail"
            value={state.level}
            onChange={(e) => patch({ level: e.target.value as Level })}
          >
            {all.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          Display
          <select value={state.style} onChange={(e) => patch({ style: e.target.value as Style })}>
            <option value="materials">Materials</option>
            <option value="batches">Batch colors</option>
            <option value="instances">Instance colors</option>
            {(all.includes('collision') || view.manual) && <option value="overlay">Collision overlay</option>}
            {all.length > 1 && <option value="split">Split with full</option>}
          </select>
        </label>
        <label className="gameCheck">
          <input type="checkbox" checked={state.wire} onChange={(e) => patch({ wire: e.target.checked })} />
          Wireframe
        </label>
      </div>
      {state.style === 'split' && (
        <small>Left · full. Right · {state.level}. Choose a reduced or collision level to compare.</small>
      )}
      {view.manual && state.style === 'overlay' && !colliders.length && (
        <small>Choose a part with a manual collider to show its shapes.</small>
      )}
      <div className="gameCounts">
        <span>{metrics.draws} draws</span>
        <span>{metrics.triangles.toLocaleString()} triangles</span>
        <span>{(metrics.geometryBytes / 1024).toFixed(1)} KiB geometry</span>
      </div>
      <details>
        <summary>Materials &amp; detail costs</summary>
        <small>Top materials · model draws / submitted faces</small>
        {metrics.contributors.map((m) => (
          <div key={m.material}>
            {m.name || 'Material ' + m.material} · {m.draws} / {m.triangles}
          </div>
        ))}
        {report.levels.map((l) => (
          <div key={l.level}>
            {l.level} · {l.bytes.toLocaleString()} bytes · {Number(l.errorMm.toFixed(3))} mm error
          </div>
        ))}
        <small>Decoded geometry is estimated from distinct buffer views and instance matrices.</small>
        {details.decisions && (
          <>
            <div>
              {details.decisions.rigidDraws} rigid batches · {details.decisions.instances} instances in{' '}
              {details.decisions.instanceDraws} draws
            </div>
            <div>
              Instance matrices · {details.decisions.instanceBytes.toLocaleString()} bytes. Estimated savings
              against expanded geometry · {details.decisions.avoidedExpansionBytes.toLocaleString()} bytes.
            </div>
            {details.decisions.examples.map((e, i) => (
              <details key={i}>
                <summary>
                  {e.owner} × {e.count} · {e.selected} · {e.reason}
                </summary>
                <div>Estimated buffer bytes for this group alone</div>
                <div>
                  {e.count} individual draws · {e.costs.separateBytes.toLocaleString()} bytes, or{' '}
                  {e.costs.sharedBytes.toLocaleString()} shared
                </div>
                <div>1 rigid batch · {e.costs.batchBytes.toLocaleString()} bytes</div>
                <div>
                  1 instanced draw · {e.costs.instancedBytes.toLocaleString()} bytes including matrices
                </div>
                <div>Instance ranges · {e.costs.instanceRangeBytes.toLocaleString()} bytes of JSON</div>
                <div>Combined culling span (frame mm) · {vec(e.costs.spanMm)}</div>
              </details>
            ))}
            <small>
              Excluded by transform, material, uniqueness or policy ·{' '}
              {Object.values(details.decisions.excluded).join(' / ')}
            </small>
          </>
        )}
      </details>
      <label>
        Search owners
        <input
          type="search"
          placeholder="Part ID, name, interaction or role"
          value={search}
          onChange={(e) => query(e.target.value)}
        />
      </label>
      <label>
        Source part
        <select
          value={state.id}
          onChange={(e) => patch({ id: e.target.value, isolate: !!e.target.value && state.isolate })}
        >
          <option value="">{options.length ? options.length + ' owners · pick a part' : 'No matches'}</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.id}
            </option>
          ))}
        </select>
      </label>
      <div className="gameRow">
        <button onClick={() => view.frame(!!owner)}>
          <Focus />
          {owner ? 'Frame part' : 'Frame all'}
        </button>
        <button
          disabled={!owner}
          aria-pressed={state.isolate}
          onClick={() => patch({ isolate: !state.isolate })}
        >
          Isolate
        </button>
        <button
          disabled={!owner || stale}
          onClick={() => {
            s.show()
            s.select(state.id)
            s.inspect('object')
            exit()
          }}
        >
          Go to source
        </button>
      </div>
      {owner && (
        <div className="gameFacts">
          <strong>
            {owner.id} · {owner.role ?? 'Part'}
          </strong>
          <small>
            {details.protection.join(', ')} · {owner.retained ? 'independent frame' : 'inherited frame'}
          </small>
          <div>World origin (m) · {vec(owner.origin)}</div>
          <div>Pivot (mm) · {vec(owner.pivot)}</div>
          <div>
            Contact (m) · {vec(owner.point)} {owner.interactionId}
          </div>
          {owner.axis && <div>Joint axis · {vec(owner.axis)}</div>}
          {owner.sockets.map((p) => (
            <div key={p.id}>
              Socket {p.id} · {vec(p.position)} m · direction {vec(p.direction)}
            </div>
          ))}
          {!!owner.membership?.length && <div>Groups · {owner.membership.join(', ')}</div>}
          {colliders.map((p, i) => (
            <div className="gameShape" key={i}>
              <strong>
                {p.kind} · {p.body}
                {p.moving ? ' · moving' : ''}
              </strong>
              <div>Offset (mm) · {vec(p.offset)}</div>
              {p.size && <div>Z-up full size (mm) · {vec(p.size)}</div>}
              {p.dimensions && (
                <>
                  <div>Y-up full size (m) · {vec(p.dimensions)}</div>
                  <div>Half extents (m) · {vec(p.halfExtents)}</div>
                </>
              )}
              {p.kind === 'capsule' && <div>Straight length (m) · {p.straightLength}</div>}
              <div>
                World bounds (m) · {vec(p.bounds[0])} to {vec(p.bounds[1])}
              </div>
            </div>
          ))}
          <GameOwner key={owner.id} id={owner.id} job={job} />
          <details>
            <summary>{surfaces.length} source ranges</summary>
            {!surfaces.length && (
              <small>Group or suppressed at this level. Switch to full for comparison.</small>
            )}
            {surfaces.slice(0, 20).map((r, i) => (
              <p key={i}>
                Draw {r.draw}
                {r.instance !== undefined ? ' · instance ' + r.instance : ''} · {r.material}
                <br />
                Faces {r.range[3]}–{r.range[3] + r.range[4] - 1}
                <br />
                Cull box (m) · {vec(r.cullingBounds[0])} to {vec(r.cullingBounds[1])}
              </p>
            ))}
          </details>
        </div>
      )}
      {selected ? (
        <div className="gameFacts">
          <label>
            Action
            <select
              aria-label="Action"
              value={action}
              onChange={(e) => {
                const a = e.target.value
                choose(a)
                const next = actions.list.find((x) => x.id === a)!
                scrub((samples.find((l) => l.id === a)?.time ?? 0) / next.duration)
              }}
            >
              {actions.list.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.duration.toFixed(2)} s
                </option>
              ))}
            </select>
          </label>
          <small>
            {selected.bindings
              .slice(0, 10)
              .map((b) => b.partId + ' · ' + b.property)
              .join(', ')}
          </small>
          <label>
            Phase · {Math.round(phase * 100)}%
            <input
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={phase}
              onChange={(e) => {
                stop()
                const x = e.target.valueAsNumber
                scrub(x)
                pose(() => actions.sample(action, x))
              }}
            />
          </label>
          <div className="gameRow">
            <button onClick={solo}>Solo</button>
            <button onClick={() => pose(() => actions.sample(action, phase))}>Layer</button>
            <button
              onClick={() => {
                if (play) stop()
                else
                  pose(() => {
                    for (const l of samples) actions.play(l.id, { repeat: loop })
                    actions.play(action, { repeat: loop })
                    run(true)
                  })
              }}
            >
              {play ? (
                <>
                  <Pause />
                  Pause
                </>
              ) : (
                <>
                  <Play />
                  Play
                </>
              )}
            </button>
            <label className="gameCheck">
              <input type="checkbox" checked={loop} onChange={(e) => repeat(e.target.checked)} />
              Loop
            </label>
          </div>
          <small>
            {samples.length
              ? 'Active · ' + samples.map((l) => l.id).join(', ')
              : 'Scrub or play to pose the model. Layer adds a compatible action.'}
          </small>
          <button disabled={stale || !samples.length || play} onClick={compare}>
            Compare with evaluator
          </button>
          {delta && <div>{delta}</div>}
        </div>
      ) : (
        <small>No motion in this result. Choose an animated profile and visible targets.</small>
      )}
      {issue && <pre role="alert">{issue}</pre>}
      <details>
        <summary>Warnings · {warnings.length}</summary>
        <input
          type="search"
          placeholder="Filter warnings"
          value={filter}
          onChange={(e) => diagnose(e.target.value)}
        />
        {warnings
          .filter((w) => w.toLowerCase().includes(filter.toLowerCase()))
          .map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        {!warnings.length && <p>No warnings.</p>}
      </details>
      <div className="gameRow">
        <button
          onClick={() =>
            save(
              'inspection-r' + job.revision + '.json',
              'data:application/json;charset=utf-8,' +
                encodeURIComponent(JSON.stringify({ ...details, stale, delta }, null, 2)),
            )
          }
        >
          Save report
        </button>
        <button onClick={() => save('inspection-r' + job.revision + '.png', view.capture())}>
          Capture view
        </button>
      </div>
    </section>
  )
}

export function GameInspector({ job, close }: { job: Job; close: () => void }) {
  const s = useStudio()
  const ref = useRef<HTMLCanvasElement>(null)
  const [view, set] = useState<Review>()
  const [error, fail] = useState('')
  const [clip, setClip] = useState('')
  const isClip = job.options.profile === 'clip'
  const current = job.projectId === s.doc.id
  useEffect(() => {
    if (!current || job.status !== 'complete' || !job.artifact || !ref.current) return
    const c = new AbortController()
    const canvas = ref.current
    const load = async () => {
      if (isClip) {
        const { inspectJob } = await import('../interchange/inspection')
        const result = await inspectJob(job, { action: 'inspect' }, c.signal)
        if (!c.signal.aborted) setClip(JSON.stringify(result, null, 2))
      } else {
        const { reviewResult } = await import('../interchange/review')
        const r = await reviewResult(job, canvas, c.signal)
        if (!c.signal.aborted) set(r)
        else r.dispose()
      }
    }
    void load().catch((e) => {
      if (!c.signal.aborted) fail(errorMessage(e))
    })
    return () => c.abort()
  }, [job, job.status, job.artifact, current, isClip])
  return (
    <Modal title="Inspect result" wide onClose={close}>
      {!current ? (
        <p>Project changed. Open the original project to inspect this file.</p>
      ) : active(job) ? (
        <div className="gameRow">
          <progress max={1} value={job.progress} />
          {job.stage}
          <button onClick={() => s.production.jobs.cancel(job)}>Cancel export</button>
        </div>
      ) : error || !job.artifact ? (
        <pre role="alert">
          {error || job.error?.message || 'No completed result. Return to the plan and retry.'}
        </pre>
      ) : (
        <div className={isClip ? 'gameClip' : 'gameResult'}>
          <canvas
            data-result-view=""
            hidden={isClip}
            aria-label="Export geometry. Drag to orbit and click a part to inspect it."
            ref={ref}
          />
          {view ? (
            <InspectorControls view={view} job={job} exit={close} />
          ) : (
            <pre>{clip || 'Reading the completed file…'}</pre>
          )}
        </div>
      )}
    </Modal>
  )
}
