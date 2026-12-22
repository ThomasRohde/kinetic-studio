import { useState, useEffect, useMemo } from 'react'
import { Columns2, Download, FlipHorizontal, LoaderCircle, Pin, RotateCcw, ScanLine, X } from 'lucide-react'
import { type Studio, errorMessage } from '../studio'
import { modes, scopes, type Mode, type Scope, accents } from '../render/inspection/group'
import {
  defaults,
  freeze,
  requestFor,
  review,
  matches,
  views,
  type Reading,
  type Draft,
  type Request,
} from '../render/inspection/review'
import { planShots, type ShotPlan } from '../render/shots'
import { useStudio, short, humanize } from './state'
import { IconButton, Modal, NumberField } from './controls'
import './inspection.css'

const label: Record<Mode, string> = {
  shaded: 'Shaded',
  shadedWire: 'Shaded wireframe',
  wireframe: 'Wireframe',
  materials: 'Material IDs',
  normals: 'Surface normals',
  clay: 'Clay',
  weights: 'Skin weights',
  skeleton: 'Skeleton and sockets',
  highlight: 'Highlight',
  clearance: 'Clearance',
}
const groups: Record<Scope, string> = {
  nodes: 'Only these solids',
  subtrees: 'Include children',
  linked: 'Linked instances',
  driven: 'Driven parts',
  mechanism: 'Drivers and driven',
}
const viewNames = { iso: 'Isometric', live: 'Editor lens', sheet: 'Contact sheet' }
type Pin = {
  project: string
  revision: number
  reading?: Reading
  image: Blob
  request: Request
  draft: Draft
}
// One in-memory reference. Never retain a job, its large table or the scene.
const pins = new WeakMap<Studio, Pin>()
// Read the unscaled source PNG, accounting for the letterbox on the
// preview. Never guess a finish from an antialiased boundary.
function pickedColor(image: HTMLImageElement, x: number, y: number) {
  const { left, top, width, height } = image.getBoundingClientRect()
  const w = image.naturalWidth,
    h = image.naturalHeight
  if (!w || !h || !width || !height) return
  const scale = Math.min(width / w, height / h)
  const u = Math.floor((x - left - width / 2) / scale + w / 2)
  const v = Math.floor((y - top - height / 2) / scale + h / 2)
  if (u < 0 || v < 0 || u >= w || v >= h) return
  const tile = document.createElement('canvas')
  tile.width = tile.height = 1
  const ctx = tile.getContext('2d')
  if (!ctx) return
  ctx.drawImage(image, u, v, 1, 1, 0, 0, 1, 1)
  const rgb = ctx.getImageData(0, 0, 1, 1).data
  return '#' + [...rgb.slice(0, 3)].map((c) => c.toString(16).padStart(2, '0')).join('')
}
type Picture = { image: Blob; plan: Omit<ShotPlan, 'poses' | 'drawing'>; request: Request }
function useImage(image?: Blob) {
  const [state, set] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!image) return
    const url = URL.createObjectURL(image)
    set({ blob: image, url })
    return () => URL.revokeObjectURL(url)
  }, [image])
  return image && image === state?.blob ? state.url : undefined
}
function Gap({ reading, s }: { reading: Reading; s: Studio }) {
  const { row, datum } = reading
  const name = (id: string) => s.doc.nodes.find((n) => n.id === id)?.name ?? id
  return (
    <section className="inspectReading" aria-label="Sampled reading">
      <div>
        <b style={{ color: row.severity === 'info' ? 'var(--mint)' : '#ffb27b' }}>{row.gap} mm</b>
        <strong>{humanize(row.state)}</strong>
      </div>
      <div>
        {short(row.time, 6)} s · {row.method}
      </div>
      <div className="inspectPart">
        <i style={{ background: accents.focus }} />
        {name(row.a)} <small>{row.a}</small>
      </div>
      {row.b ? (
        <div className="inspectPart">
          <i style={{ background: accents.peer }} />
          {name(row.b)} <small>{row.b}</small>
        </div>
      ) : (
        <div className="inspectPart">
          <i style={{ background: accents.datum }} />
          Ground · {datum?.offsetMm} mm
        </div>
      )}
      <details>
        <summary>Sampled pose · {row.case}</summary>
        {row.witness ? (
          <>
            {[row.witness.a, row.witness.b].map((hit, index) => (
              <div key={index} style={{ overflowWrap: 'anywhere' }}>
                <b>
                  {index ? 'B' : 'A'} · {hit.component ?? name(index ? row.b! : row.a)}
                </b>
                {hit.face != null && <span> · Face {hit.face}</span>}
                <div>{hit.point.map((n) => short(n, 3)).join(' / ')} mm</div>
              </div>
            ))}
            <p>
              World XYZ at the sampled instant. Face numbers start at zero.{' '}
              {reading.repeat.cases[row.case].pose === 'setup'
                ? 'Points use the initial local pose. The image shows live deformation.'
                : 'In Clearance view the two markers coincide at a crossing.'}
            </p>
          </>
        ) : null}
        {row.targets?.length ? <div>Targets · {row.targets.join(' / ')}</div> : null}
        <p>
          {row.type === 'ground'
            ? 'Signed height of the lowest vertex along the plane normal. Negative is below the datum.'
            : reading.repeat.cases[row.case].interference?.mode === 'bounds'
              ? 'Box separation is a conservative lower bound. Review overlaps against the mesh.'
              : 'Mesh crossings and interior probes can miss containment. A zero gap gives no penetration depth.'}{' '}
          Motion between samples is unchecked.
        </p>
      </details>
    </section>
  )
}

export default function Inspection() {
  const s = useStudio()
  const [sample] = useState(() => {
    const reading = s.reading && review(s.reading.job, s.reading.row)
    const doc = reading ? s.doc : s.simulation.scene()
    const { time, explode } = s.view.timeline()
    const live = s.view.viewState()
    if (live.following) live.camera = s.view.rig.read()
    return { doc, explode, reading, source: s.reading, live, draft: defaults(doc, time, reading) }
  })
  const { doc, reading, source } = sample
  const [pin, setPin] = useState(() => {
    const p = pins.get(s)
    if (p?.project === doc.id) return p
    pins.delete(s)
  })
  const [compare, match] = useState(false)
  const [divider, slide] = useState(50)
  const [draft, set] = useState(sample.draft)
  const [picture, show] = useState<Picture>()
  const [picked, pick] = useState<string>()
  const [busy, wait] = useState(true)
  const [error, warn] = useState('')
  const [serial, refresh] = useState(0)
  const stale = doc.id !== s.doc.id || doc.revision !== s.doc.revision
  const locked = compare ? pin : undefined
  const request = useMemo(
    () => locked?.request ?? requestFor(doc, draft, sample.live, sample.explode, reading),
    [draft, locked, sample, reading, doc],
  )
  const ready = !stale && !busy && !error && picture?.request === request
  const image = useImage(picture?.image)
  const reference = useImage(pin?.image)
  const info = picture?.plan.inspection,
    first = picture?.plan.cells[0]
  const update = (patch: Partial<Draft>) => set({ ...draft, ...patch })
  const close = () => s.show()
  useEffect(() => {
    if (stale) return
    const abort = new AbortController()
    wait(true)
    pick(undefined)
    warn('')
    const handle = setTimeout(async () => {
      try {
        const plan = planShots(
          doc,
          request,
          sample.live,
          { time: draft.time, explode: sample.explode },
          s.model.diagnostics,
        )
        const result = await s.view.inspectPhoto(plan, doc, abort.signal, plan.explode ?? undefined)
        const { poses: _poses, drawing: _drawing, ...meta } = plan
        if (!abort.signal.aborted) show({ image: result.image, plan: meta, request })
      } catch (e) {
        if (!abort.signal.aborted) warn(errorMessage(e))
      } finally {
        if (!abort.signal.aborted) wait(false)
      }
    }, 160)
    return () => {
      clearTimeout(handle)
      abort.abort()
    }
  }, [s, request, serial, stale, doc, sample, draft.time])
  const picking = ready && !locked && info?.mode === 'materials'
  const identified = info?.materials.filter((m) => m.color === picked) ?? []
  const keep = () => {
    if (!ready || !picture) return
    const p: Pin = {
      project: doc.id,
      revision: doc.revision,
      request: freeze(request, picture.plan),
      draft,
      reading,
      image: picture.image,
    }
    pins.set(s, p)
    setPin(p)
  }
  const recheck = () => {
    if (!pin?.reading || stale) return
    try {
      const study = s.production.estimate('validation', pin.reading.repeat)
      const job = s.production.jobs.start({ ...study, explode: pin.reading.explode })
      close()
      s.production.show(job)
    } catch (e) {
      warn(errorMessage(e))
    }
  }
  const cut = draft.cut
  const axis = cut?.axis ?? 0
  const bounds = first?.targetBounds
  const start = bounds?.min[axis] ?? -100,
    end = bounds?.max[axis] ?? 100
  const middle = (a: number) => short(bounds?.center[a] ?? 0, 6)
  const cutAt = (coordinate: number) => cut && update({ cut: { ...cut, coordinate } })
  const canCompare = pin && (!reading || matches(reading, pin.reading))
  const work = picture?.plan.workload
  const settings = locked?.draft ?? draft
  const gap = pin?.reading?.row
  return (
    <Modal title={reading ? 'Inspect clearance' : 'Inspect model'} onClose={close} wide>
      <div className="inspectPanel">
        <main className="inspectHero">
          <div className="inspectRibbon">
            <span title={doc.name}>
              {doc.name} · r{doc.revision}
            </span>
            <div>
              <select
                aria-label="View angle"
                value={settings.angle}
                disabled={compare}
                onChange={(e) => update({ angle: e.target.value as Draft['angle'] })}
              >
                {views.map((v) => (
                  <option key={v} value={v}>
                    {v in viewNames ? viewNames[v as keyof typeof viewNames] : humanize(v)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-pressed={
                  settings.angle === 'live' ? first?.camera.projection === 'orthographic' : settings.ortho
                }
                disabled={compare || draft.angle === 'live'}
                onClick={() => update({ ortho: !draft.ortho })}
              >
                Ortho
              </button>
              <button
                type="button"
                aria-pressed={settings.labels || settings.angle === 'sheet' || settings.observe}
                disabled={compare || draft.angle === 'sheet' || draft.observe}
                onClick={() => update({ labels: !draft.labels })}
              >
                Labels
              </button>
            </div>
          </div>
          <div className="inspectImage" aria-busy={busy}>
            {image && (
              <img
                src={image}
                alt="Current inspection"
                style={{ opacity: ready ? 1 : 0.32, cursor: picking ? 'crosshair' : undefined }}
                onClick={
                  picking ? (e) => pick(pickedColor(e.currentTarget, e.clientX, e.clientY) ?? '') : undefined
                }
              />
            )}
            {picking && picked !== undefined && (
              <span className="inspectIdentified" role="status">
                {identified.length ? identified.map((m) => m.name).join(' / ') : 'No exact swatch here'}
              </span>
            )}
            {locked && reference && ready && (
              <>
                <img
                  src={reference}
                  alt="Before correction"
                  style={{ clipPath: 'inset(0 ' + (100 - divider) + '% 0 0)' }}
                />
                <div className="inspectSplit" style={{ left: divider + '%' }} />
                <div className="inspectPair">
                  <b>
                    Before · r{locked.revision}
                    {gap ? ' · ' + gap.gap + ' mm' : ''}
                  </b>
                  <b>
                    Now · r{doc.revision}
                    {reading ? ' · ' + reading.row.gap + ' mm' : ''}
                  </b>
                </div>
              </>
            )}
            {stale ? (
              <b role="alert">The model has changed. Reopen inspection.</b>
            ) : error ? (
              <div role="alert">
                {error}
                <button className="secondary" onClick={() => refresh(serial + 1)}>
                  Retry
                </button>
              </div>
            ) : busy ? (
              <span role="status">
                <LoaderCircle className="spin" />
                Rendering…
              </span>
            ) : null}
          </div>
          <div className="inspectInfo">
            {locked ? (
              <>
                <span>Before</span>
                <input
                  aria-label="Comparison split"
                  type="range"
                  min="0"
                  max="100"
                  step="0.5"
                  value={divider}
                  onChange={(e) => slide(+e.target.value)}
                />
                <span>Current</span>
              </>
            ) : (
              <>
                <span>
                  {info
                    ? info.focus.count + info.peers.count + ' in focus · ' + info.surrounding + ' in context'
                    : 'Isolated preview'}
                </span>
                <span>
                  {work
                    ? work.cells +
                      ' × ' +
                      work.triangles.toLocaleString() +
                      ' triangles · ' +
                      picture!.plan.width +
                      ' × ' +
                      picture!.plan.height +
                      ' px'
                    : ''}
                </span>
              </>
            )}
          </div>
        </main>
        <aside className="inspectSettings">
          {reading && <Gap reading={reading} s={s} />}
          {pin && (
            <section className="inspectReference">
              <div className="row">
                <strong>
                  Before · r{pin.revision}
                  {gap ? ' · ' + gap.gap + ' mm' : ''}
                </strong>
                <IconButton
                  icon={X}
                  label="Clear reference"
                  onClick={() => {
                    pins.delete(s)
                    setPin(undefined)
                    match(false)
                  }}
                />
              </div>
              <small>
                {gap ? [gap.a, gap.b ?? 'Ground'].join(' / ') + ' · ' : ''}
                {short(pin.request.times![0], 5)} s · {label[pin.draft.mode]}
              </small>
              <div>
                <button
                  disabled={!canCompare || stale}
                  aria-pressed={compare}
                  onClick={() => match(!compare)}
                >
                  <Columns2 />
                  {compare ? 'End comparison' : 'Match reference'}
                </button>
                {gap && (
                  <button disabled={stale} onClick={recheck}>
                    Check same solids
                  </button>
                )}
              </div>
              {!canCompare && (
                <small>
                  The reading uses a different pose, pair or test. Check the original solids to compare.
                </small>
              )}
              {locked && (
                <small>
                  Matching view, light, section and time.{' '}
                  {gap && !reading ? 'Run the check for a new gap.' : ''}
                </small>
              )}
            </section>
          )}
          {!locked && (
            <>
              <section>
                <label>
                  Display
                  <select
                    aria-label="Inspection mode"
                    value={draft.mode}
                    onChange={(e) => update({ mode: e.target.value as Mode })}
                  >
                    {modes
                      .filter((v) =>
                        v === 'clearance'
                          ? reading && draft.target === 'parts'
                          : v !== 'highlight' || draft.target !== 'all',
                      )
                      .map((v) => (
                        <option value={v} key={v}>
                          {label[v]}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Focus
                  <select
                    aria-label="Focus on"
                    value={draft.target}
                    onChange={(e) => {
                      const target = e.target.value as Draft['target']
                      const mode =
                        target === 'parts'
                          ? 'clearance'
                          : target === 'all' && (draft.mode === 'highlight' || draft.mode === 'clearance')
                            ? 'shaded'
                            : draft.mode === 'clearance'
                              ? 'highlight'
                              : draft.mode
                      update({ target, mode })
                    }}
                  >
                    {reading && (
                      <>
                        <option value="parts">Reported solids</option>
                        <option value="parents">Their assemblies</option>
                      </>
                    )}
                    {!!doc.selection.length && (
                      <option value="selected">Selection · {doc.selection.length}</option>
                    )}
                    <option value="all">Whole model</option>
                  </select>
                </label>
                {draft.target === 'selected' && (
                  <label>
                    Include
                    <select
                      aria-label="Include related components"
                      value={draft.scope}
                      onChange={(e) => update({ scope: e.target.value as Scope })}
                    >
                      {scopes.map((v) => (
                        <option key={v} value={v}>
                          {groups[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {draft.target !== 'all' && (
                  <>
                    <div className="inspectToggle" role="group" aria-label="Surroundings">
                      {(['hide', 'ghost', 'show'] as const).map((v, i) => (
                        <button
                          key={v}
                          aria-pressed={draft.context === v}
                          onClick={() => update({ context: v })}
                        >
                          {['Isolate', 'Ghost', 'Surround'][i]}
                        </button>
                      ))}
                    </div>
                    {draft.context === 'ghost' && (
                      <label>
                        Opacity
                        <input
                          aria-label="Ghost opacity"
                          type="range"
                          min="0.015"
                          max=".65"
                          step=".005"
                          value={draft.opacity}
                          onChange={(e) => update({ opacity: +e.target.value })}
                        />
                      </label>
                    )}
                  </>
                )}
                {draft.mode === 'materials' && info?.mode === 'materials' && (
                  <>
                    <small>Select a color in the image or legend.</small>
                    <div className="inspectSwatches">
                      {info.materials.map((m) => (
                        <button
                          title={m.name}
                          key={m.name}
                          aria-pressed={picked === m.color}
                          onClick={() => pick(picked === m.color ? undefined : m.color)}
                        >
                          <i style={{ background: m.color }} />
                          {m.name}
                        </button>
                      ))}
                      {info.materialCount > info.materials.length && (
                        <small>+ {info.materialCount - info.materials.length} more</small>
                      )}
                    </div>
                    {identified.map((m) => (
                      <small key={m.name}>
                        {m.name} · {m.assignments} {m.assignments === 1 ? 'assignment' : 'assignments'}
                      </small>
                    ))}
                  </>
                )}
                {draft.mode === 'weights' && (
                  <>
                    <label>
                      Joint
                      <input
                        aria-label="Joint for skin weights"
                        maxLength={128}
                        placeholder="Strongest influence"
                        value={draft.bone ?? ''}
                        onChange={(e) => update({ bone: e.target.value })}
                      />
                    </label>
                    <small>
                      Enter a joint name such as LeftHand. Blue is zero, red is full weight. Leave empty to
                      map the strongest influence at each vertex.
                    </small>
                  </>
                )}
                {draft.mode === 'skeleton' && (
                  <small>Joint chains in cyan. Orange markers indicate grip and contact sockets.</small>
                )}
                {draft.mode === 'normals' && <small>View-space normals · RGB encodes XYZ</small>}
              </section>
              <section>
                <div className="row">
                  <strong>Section</strong>
                  <div className="inspectToggle">
                    {['Off', 'X', 'Y', 'Z'].map((v, i) => (
                      <button
                        key={v}
                        aria-pressed={cut ? axis === i - 1 : i === 0}
                        aria-label={'Section ' + v}
                        onClick={() =>
                          update({
                            cut: i ? { axis: i - 1, coordinate: middle(i - 1), reverse: false } : undefined,
                          })
                        }
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                </div>
                {cut && (
                  <>
                    <div className="inspectControls">
                      <NumberField
                        label="Section position"
                        value={cut.coordinate}
                        prefix={'XYZ'[axis]}
                        suffix="mm"
                        step={0.25}
                        commit={cutAt}
                      />
                      <IconButton
                        icon={FlipHorizontal}
                        label="Reverse cut"
                        active={cut.reverse}
                        onClick={() => update({ cut: { ...cut, reverse: !cut.reverse } })}
                      />
                    </div>
                    <input
                      type="range"
                      aria-label="Slide section"
                      min={start}
                      max={Math.max(start + 0.00001, end)}
                      step="any"
                      value={cut.coordinate}
                      onChange={(e) => cutAt(+e.target.value)}
                    />
                    <small>
                      <i style={{ background: accents.cut }} />
                      Open cut · Keep {'XYZ'[axis]} {cut.reverse ? '≤' : '≥'} {short(cut.coordinate)} mm
                    </small>
                  </>
                )}
              </section>
              {!reading && (
                <section>
                  <div className="inspectControls">
                    <NumberField
                      label="Inspection time"
                      value={draft.time}
                      prefix="T"
                      suffix="s"
                      min={0}
                      max={doc.timeline.duration}
                      step={1 / doc.timeline.fps}
                      commit={(time) => update({ time })}
                    />
                    <button
                      type="button"
                      aria-pressed={draft.observe}
                      onClick={() => update({ observe: !draft.observe })}
                    >
                      Three poses
                    </button>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max={doc.timeline.duration}
                    step="any"
                    value={draft.time}
                    aria-label="Sample time"
                    onChange={(e) => update({ time: +e.target.value })}
                  />
                  {draft.observe && (
                    <>
                      <label>
                        Interval
                        <NumberField
                          label="Sample interval"
                          value={draft.interval}
                          suffix="s"
                          min={0.0001}
                          max={doc.timeline.duration / 2}
                          step={1 / doc.timeline.fps}
                          commit={(interval) => update({ interval })}
                        />
                      </label>
                      <small>{request.times?.map((t) => short(t, 5)).join('  ·  ')} s</small>
                    </>
                  )}
                </section>
              )}
            </>
          )}
          {ready && (
            <details className="inspectNotes">
              <summary>Capture details</summary>
              {first && (
                <div>
                  {first.camera.projection} · {short(first.camera.fov, 2)}°
                </div>
              )}
              {bounds && <div>Focus bounds · {bounds.size.map((n) => short(n)).join(' × ')} mm</div>}
              <div>{info?.hidden} hidden solids excluded</div>
              <div>{work?.drawsPerCell} estimated draws per view</div>
              {work?.warnings
                .filter((w) => !w.includes('inline'))
                .map((w) => (
                  <p key={w}>{w}</p>
                ))}
            </details>
          )}
        </aside>
      </div>
      <div className="actions inspectFoot">
        {source ? (
          <button
            className="secondary"
            onClick={() => {
              close()
              s.production.show(source.job)
            }}
          >
            Back to study
          </button>
        ) : (
          <button
            className="secondary"
            onClick={() => {
              match(false)
              set(sample.draft)
              refresh(serial + 1)
            }}
          >
            <RotateCcw />
            Reset view
          </button>
        )}
        <span />
        {ready && image && (
          <a href={image} download={'Inspection r' + doc.revision + ' - ' + settings.mode + '.png'}>
            <Download />
            PNG
          </a>
        )}
        {!compare && (
          <button className="secondary" onClick={keep} disabled={!ready}>
            <Pin />
            {pin ? 'Replace reference' : 'Keep as before'}
          </button>
        )}
        {source ? (
          <button
            className="primary"
            disabled={stale}
            onClick={() => {
              close()
              s.reviewMeasurement(source.job, source.row)
            }}
          >
            <ScanLine />
            Jump to pose
          </button>
        ) : (
          <button className="primary" onClick={close}>
            Done
          </button>
        )}
      </div>
    </Modal>
  )
}
