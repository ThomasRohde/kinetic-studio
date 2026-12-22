import { useState, useMemo, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, FileCode2, Search, Check } from 'lucide-react'
import type { Job } from '../production/jobs'
import type { Measurement } from '../spatial/study'
import { studyNotice } from '../spatial/study'
import { studySchema } from '../spatial/query'
import { useStudio } from './state'
import { IconButton, NumberField } from './controls'
import { issueMessage } from '../core/errors'
import type { Studio } from '../studio'

type Payload = Record<string, unknown>
export function defaultStudy(s: Studio) {
  const selection = s.doc.selection
  const pair = selection.length === 2
  return {
    cases: {
      check: {
        time: s.view.timeline().time,
        ...(selection.length && !pair ? { ids: selection } : {}),
        ...(pair ? { interference: { mode: 'mesh', pairs: [selection] } } : { ground: {} }),
      },
    },
  }
}
function RequestEditor({
  value,
  commit,
  editing,
}: {
  value: Payload
  commit: (o: Payload) => void
  editing: (b: boolean) => void
}) {
  const [text, set] = useState<string>(),
    [error, fail] = useState('')
  function update() {
    try {
      const data = JSON.parse(text!)
      const result = studySchema.safeParse(data.cases ? data : { cases: data })
      if (!result.success) throw Error(issueMessage(result.error.issues))
      commit(result.data)
      set(undefined)
      editing(false)
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Use a map of cases in JSON.')
    }
  }
  if (text === undefined)
    return (
      <button
        className="secondary"
        onClick={() => {
          editing(true)
          set(JSON.stringify(value, null, 2))
          fail('')
        }}
      >
        <FileCode2 /> Edit cases as JSON
      </button>
    )
  return (
    <div className="studyJson">
      <small>Paste a map of names to spatial queries. Times are seconds. Distances are in millimetres.</small>
      <textarea
        spellCheck={false}
        aria-label="Validation cases"
        value={text}
        onChange={(e) => {
          set(e.target.value)
          fail('')
        }}
      />
      {error && <pre role="alert">{error}</pre>}
      <div className="row">
        <button
          onClick={() => {
            set(undefined)
            editing(false)
          }}
        >
          Discard
        </button>
        <button className="secondary" onClick={update}>
          <Check /> Use these cases
        </button>
      </div>
    </div>
  )
}
function Target({ label, id, choose }: { label: string; id?: string; choose: (id: string) => void }) {
  const s = useStudio()
  const [search, query] = useState<string>()
  const items = s.doc.nodes,
    part = items.find((n) => n.id === id)
  const filtered =
    search === undefined
      ? []
      : items.filter((n) => (n.name + ' ' + n.id).toLowerCase().includes(search.toLowerCase())).slice(0, 20)
  return (
    <div className="studyTarget">
      <button
        className="secondary"
        title={id}
        onClick={() => query(search === undefined ? '' : undefined)}
        aria-expanded={search !== undefined}
        aria-label={label}
      >
        <Search />
        <span>{part?.name ?? 'Choose a part'}</span>
        <small>{label}</small>
      </button>
      {search !== undefined && (
        <>
          <input
            autoFocus
            aria-label={'Search ' + label}
            type="text"
            value={search}
            onChange={(e) => query(e.target.value)}
            placeholder="Find by name or ID"
          />
          <div className="studyMatches">
            {filtered.map((n) => (
              <button
                key={n.id}
                onClick={() => {
                  choose(n.id)
                  query(undefined)
                }}
              >
                <span>{n.name}</span>
                <small>{n.id}</small>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

export function ClearanceSetup({
  options,
  change,
  editing,
}: {
  options: Payload
  change: (next: Payload) => void
  editing: (b: boolean) => void
}) {
  const s = useStudio()
  const parsed = useMemo(() => studySchema.safeParse(options), [options])
  const scope = parsed.success ? parsed.data.cases : {}
  const keys = Object.keys(scope)
  const demo = keys.length === 1 && keys[0] === 'check' ? scope.check : undefined
  const test = demo?.interference
  const kind = demo?.ground ? 'ground' : test?.pairs ? 'pair' : 'search'
  const [pair, pick] = useState<string[]>(test?.pairs?.[0] ?? s.doc.selection.slice(0, 2))
  const simple = demo && !(demo.ground && test) && (!test?.pairs || test.pairs.length === 1)
  const duration = s.doc.timeline.duration
  const at = demo?.times ?? [demo?.time ?? s.view.timeline().time]
  const update = (patch: Payload) => change({ cases: { check: { ...demo, ...patch } } })
  const scan = (a: number, b: number, count: number) =>
    Array.from({ length: count }, (_, i) => (i === count - 1 ? b : a + ((b - a) * i) / (count - 1)))
  const setPair = (i: number, id: string) => {
    const next = [...pair]
    next[i] = id
    pick(next)
    if (next[0] && next[1]) update({ interference: { ...test, pairs: [next] } })
  }
  const mode = (mode: string) => {
    const ids = s.doc.selection.length ? s.doc.selection : undefined
    const defaults = s.doc.nodes.filter((n) => n.geometry || n.sourceId || n.living).map((n) => n.id)
    const a = pair[0] ?? defaults[0],
      b = pair[1] ?? defaults.find((id) => id !== a) ?? a
    pick([a, b])
    update({
      ids: mode === 'pair' ? undefined : ids,
      ground: mode === 'ground' ? {} : undefined,
      interference:
        mode === 'ground'
          ? undefined
          : mode === 'pair'
            ? { mode: 'mesh', pairs: [[a, b]] }
            : { mode: 'bounds', clearance: 0 },
    })
  }
  return (
    <div className="studySetup">
      {simple ? (
        <>
          <div className="exportChoice" role="group" aria-label="Measurement">
            <button onClick={() => mode('ground')} aria-pressed={kind === 'ground'}>
              Ground
            </button>
            <button
              disabled={s.doc.nodes.length < 2}
              onClick={() => mode('pair')}
              aria-pressed={kind === 'pair'}
            >
              Pair
            </button>
            <button onClick={() => mode('search')} aria-pressed={kind === 'search'}>
              Search
            </button>
          </div>
          {kind === 'pair' ? (
            <>
              {[0, 1].map((i) => (
                <Target
                  key={i}
                  id={test?.pairs?.[0][i]}
                  label={'Part ' + (i ? 'B' : 'A')}
                  choose={(id) => setPair(i, id)}
                />
              ))}
              <small>Groups include all their solids. Each reading names the closest two parts.</small>
            </>
          ) : (
            <>
              <label className="row">
                Scope
                <select
                  value={demo.ids ? 'selected' : 'all'}
                  onChange={(e) =>
                    update({
                      ids: e.target.value === 'selected' ? s.doc.selection : undefined,
                      ground: demo.ground ? { ...demo.ground, ids: undefined } : undefined,
                    })
                  }
                >
                  <option value="all">Whole scene</option>
                  <option value="selected" disabled={!s.doc.selection.length}>
                    Selection · {s.doc.selection.length}
                  </option>
                </select>
              </label>
              <small>
                {kind === 'ground'
                  ? 'The lowest vertex per target sets the gap. Select each foot separately to detect lifted feet.'
                  : 'Search includes hidden solids. Results include contacts and candidates within the alert range.'}
              </small>
            </>
          )}
          {test && (
            <>
              <label className="row">
                Method
                <select
                  value={test.mode}
                  onChange={(e) => update({ interference: { ...test, mode: e.target.value } })}
                >
                  <option value="bounds">Box bounds</option>
                  <option value="mesh">Mesh distance</option>
                </select>
              </label>
              <div className="row">
                Minimum gap
                <NumberField
                  label="Minimum gap"
                  value={test.clearance}
                  min={0}
                  step={0.1}
                  suffix="mm"
                  commit={(clearance) => update({ interference: { ...test, clearance } })}
                />
              </div>
              {kind === 'search' && (
                <label className="row">
                  Skip shared carriers
                  <input
                    type="checkbox"
                    checked={!!test.movingOnly}
                    onChange={(e) => update({ interference: { ...test, movingOnly: e.target.checked } })}
                  />
                </label>
              )}
            </>
          )}
          {s.doc.nodes.some((n) => n.living) && (
            <details>
              <summary>Living surfaces</summary>
              <label>
                Local pose
                <select value={demo.pose ?? 'current'} onChange={(e) => update({ pose: e.target.value })}>
                  <option value="current">Evaluate at each sample</option>
                  <option value="setup">Hold at zero below each parent</option>
                </select>
              </label>
              <small>
                Leave blank for the whole actor. Filter by a name such as Gloves or wheel, @bones for joint
                capsules, @land for bare terrain, or @plant:ID for one specimen.
              </small>
              {s.doc.nodes
                .filter(
                  (n) =>
                    n.living &&
                    (!demo.ids || demo.ids.includes(n.id) || demo.surfaces?.[n.id]) &&
                    (!test?.pairs || test.pairs.flat().includes(n.id)),
                )
                .slice(0, 32)
                .map((n) => (
                  <label key={n.id}>
                    {n.name}
                    <input
                      aria-label={n.name + ' surface'}
                      maxLength={128}
                      placeholder="All surfaces"
                      value={demo.surfaces?.[n.id] ?? ''}
                      onChange={(e) => {
                        const filters = { ...demo.surfaces }
                        if (e.target.value.trim()) filters[n.id] = e.target.value
                        else delete filters[n.id]
                        update({ surfaces: filters })
                      }}
                    />
                  </label>
                ))}
            </details>
          )}
          {demo.ground && (
            <div className="row">
              Ground height
              <NumberField
                label="Ground height"
                value={demo.ground.height}
                step={0.1}
                suffix="mm"
                commit={(height) => update({ ground: { ...demo.ground, height } })}
              />
            </div>
          )}
          <div className="row">
            Samples
            <NumberField
              label="Number of samples"
              value={at.length}
              min={1}
              max={2048}
              commit={(v) => {
                const n = Math.round(v)
                update(
                  n === 1
                    ? { time: at[0], times: undefined }
                    : {
                        time: undefined,
                        times: scan(at.length === 1 ? 0 : at[0], at.length === 1 ? duration : at.at(-1)!, n),
                      },
                )
              }}
            />
          </div>
          <div className="row">
            {at.length === 1 ? 'At' : 'From'}
            <NumberField
              label="First sample"
              value={at[0]}
              min={0}
              max={at.length === 1 ? duration : at.at(-1)}
              step={0.1}
              suffix="s"
              commit={(time) =>
                update(
                  at.length === 1 ? { time, times: undefined } : { times: scan(time, at.at(-1)!, at.length) },
                )
              }
            />
            {at.length > 1 && (
              <>
                to
                <NumberField
                  label="Last sample"
                  value={at.at(-1)!}
                  min={at[0]}
                  max={duration}
                  step={0.1}
                  suffix="s"
                  commit={(t) => update({ times: scan(at[0], t, at.length) })}
                />
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <strong>{keys.length} named cases</strong>
          <small>{keys.join(' · ')}</small>
          <button className="secondary" onClick={() => change(defaultStudy(s))}>
            Start from selection
          </button>
        </>
      )}
      <RequestEditor value={options} commit={change} editing={editing} />
      <small>{studyNotice}</small>
    </div>
  )
}

export const mm = (v: number) =>
  Number(v.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' mm'
export function PairResults({ job, inspect }: { job: Job; inspect: (r: Measurement) => ReactNode }) {
  const { coverage, rows } = job.output!
  const [page, go] = useState(0),
    [filter, set] = useState(''),
    [mode, change] = useState('all')
  const count = rows.length
  const matches = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            (mode === 'all' || (mode === 'issues' && r.severity !== 'info') || mode === r.type) &&
            [r.a, r.b, r.case, r.state, ...(r.targets ?? [])]
              .join(' ')
              .toLowerCase()
              .includes(filter.toLowerCase()),
        )
        .sort((a, b) => a.gap - b.gap || a.time - b.time),
    [rows, count, filter, mode],
  )
  const size = 10
  return (
    <div className="studyResults">
      <div className="productionMetrics">
        <div>
          <small>Pair checks</small>
          <strong>
            {coverage.pairReadings.toLocaleString()} / {Number(job.estimate.pairs).toLocaleString()}
          </strong>
        </div>
        <div>
          <small>Ground</small>
          <strong>
            {coverage.groundReadings} / {String(job.estimate.ground)}
          </strong>
        </div>
        <div>
          <small>Min. reported gap</small>
          <strong>{coverage.minimum ? mm(coverage.minimum.gap) : '—'}</strong>
        </div>
      </div>
      <small>
        {coverage.completed} / {String(job.estimate.chunks)} sampled chunks · {coverage.alerts} alerts ·{' '}
        {coverage.reviews} for review · {coverage.unresolved.length} unresolved · {coverage.skippedPairs}{' '}
        pairs fully excluded
      </small>
      {coverage.unresolved.length > 0 && (
        <details>
          <summary>Unresolved work</summary>
          {coverage.unresolved.map((u, i) => (
            <p key={i}>
              {u.case} at {u.time} s · {u.message}
            </p>
          ))}
        </details>
      )}
      <div className="row">
        <input
          type="text"
          aria-label="Find a reading"
          placeholder="Find case, component or state"
          value={filter}
          onChange={(e) => {
            set(e.target.value)
            go(0)
          }}
        />
        <select
          aria-label="Filter results"
          value={mode}
          onChange={(e) => {
            change(e.target.value)
            go(0)
          }}
        >
          <option value="all">All {count}</option>
          <option value="issues">Review</option>
          <option value="pair">Pairs</option>
          <option value="search">Search</option>
          <option value="ground">Ground</option>
        </select>
      </div>
      {matches.slice(page * size, (page + 1) * size).map((r) => (
        <div key={r.checkId} className="reading">
          <div>
            <strong title={r.a + (r.b ? ' ↔ ' + r.b : '')}>
              {r.a}
              {r.b ? ' ↔ ' + r.b : ''}
            </strong>
            <small>
              {r.case} · {+r.time.toFixed(5)} s · {r.method}
            </small>
          </div>
          <div className={r.severity}>
            <strong>{mm(r.gap)}</strong>
            <small>{r.state}</small>
          </div>
          {inspect(r)}
        </div>
      ))}
      {!matches.length && <small>No matching readings.</small>}
      {matches.length > size && (
        <div className="row">
          <IconButton
            label="Previous readings"
            icon={ArrowLeft}
            disabled={!page}
            onClick={() => go(page - 1)}
          />
          <small>
            {page * size + 1}–{Math.min(matches.length, (page + 1) * size)} of {matches.length} readings
          </small>
          <IconButton
            label="Next readings"
            icon={ArrowRight}
            disabled={(page + 1) * size >= matches.length}
            onClick={() => go(page + 1)}
          />
        </div>
      )}
      <small>{studyNotice}</small>
    </div>
  )
}
