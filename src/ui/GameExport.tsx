import { useEffect, useMemo, useRef, useState } from 'react'
import { Columns2, Focus, Globe, SquareArrowOutUpRight, X } from 'lucide-react'
import type { Studio } from '../studio'
import { defaults, gamePreflight, type GamePreflight } from '../interchange/plan'
import {
  collisionKinds,
  detailLevels,
  profiles,
  type GameOptions,
  type GameProfile,
} from '../interchange/schema'
import type { compare, Variant } from '../interchange/compare'
import { Modal, TextField } from './controls'
import { ActionEditor } from './GameActions'
import './game-export.css'
export { SemanticEditor } from '../interchange/SemanticEditor'

type Props = {
  studio: Studio
  options: GameOptions
  change: (next: GameOptions) => void
  disabled?: boolean
  preflight?: GamePreflight
  hidePreflight?: boolean
}

const profileText: Record<GameProfile, [string, string]> = {
  articulated: [
    'Full articulated GLB',
    'One frame per visible node. Keep the hierarchy for reuse and new animation.',
  ],
  runtime: [
    'Real-time GLB',
    'Batch compatible rigid surfaces around moving frames. Every triangle keeps its source ID.',
  ],
  static: [
    'Static environment GLB',
    'Combine the visible environment at the playhead. Keep marked interaction frames.',
  ],
  clip: [
    'Animation only',
    'A Kinetic motion file for a matching rig. Includes tracks, rest pose and camera data.',
  ],
  collision: [
    'Collision GLB',
    'Export moving and fixed proxies with local dimensions and collision categories.',
  ],
  bundle: [
    'Runtime bundle',
    'A ZIP with three detail levels, collision shapes, a manifest and any baked motion.',
  ],
}
const labels = { full: 'Full', medium: 'Medium', distant: 'Distant', collision: 'Collision' }
const count = (n: number) => n.toLocaleString('en-US')
const bytes = (n: number) =>
  n < 1024 * 1024 ? Math.ceil(n / 1024) + ' KiB' : (n / 1024 / 1024).toFixed(1) + ' MiB'

function Numeric({
  label,
  value,
  min = 0,
  max,
  commit,
  step = 'any',
  empty,
}: {
  label: string
  value?: number
  min?: number
  max: number
  step?: number | 'any'
  empty?: string
  commit: (n?: number) => void
}) {
  const [draft, set] = useState<string>()
  return (
    <label className="gameParam">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        placeholder={empty}
        value={draft ?? value ?? ''}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const x = e.currentTarget.valueAsNumber
          if (Number.isFinite(x)) commit(Math.min(max, Math.max(min, step === 1 ? Math.round(x) : x)))
          else if (empty) commit()
          set(undefined)
        }}
      />
    </label>
  )
}

function Comparison({ studio, options, close }: Pick<Props, 'studio' | 'options'> & { close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [variant, choose] = useState<Variant>(
    options.profile === 'collision' ? 'collision' : options.lod === 'distant' ? 'distant' : 'medium',
  )
  const [job, status] = useState({ p: 0, stage: 'Reading the source' })
  const [preview, set] = useState<Awaited<ReturnType<typeof compare>>>()
  const [error, fail] = useState('')
  const [fraction, split] = useState(0.5)
  const doc = studio.doc
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    fail('')
    set(undefined)
    split(0.5)
    status({ p: 0, stage: 'Reading the source' })
    import('../interchange/compare')
      .then(({ compare }) => {
        signal.throwIfAborted()
        return compare(studio, canvas.current!, options, variant, signal, (p, stage) => status({ p, stage }))
      })
      .then((view) => {
        if (!signal.aborted) set(view)
      })
      .catch((e) => {
        if (!signal.aborted) fail(e instanceof Error ? e.message : String(e))
      })
    return () => controller.abort()
  }, [studio, doc, variant, options])
  return (
    <Modal title="Compare game assets" onClose={close} wide>
      <div className="gameCompare">
        <div className="row gameActions">
          <div className="exportChoice" role="group" aria-label="Compare full detail with">
            {(['medium', 'distant', 'collision'] as const).map((level) => (
              <button key={level} aria-pressed={variant === level} onClick={() => choose(level)}>
                {labels[level]}
              </button>
            ))}
          </div>
          <div className="row">
            <button disabled={!preview} onClick={() => preview?.frame(false)}>
              <Globe />
              All
            </button>
            <button disabled={!preview || !doc.selection.length} onClick={() => preview?.frame(true)}>
              <Focus />
              Selection
            </button>
          </div>
        </div>
        <div className="gameCanvas">
          <canvas key={variant} ref={canvas} aria-label="Drag to orbit the comparison and scroll to zoom" />
          {preview ? (
            <>
              <span>Full</span>
              <span>{labels[variant]}</span>
              <i style={{ left: fraction * 100 + '%' }} />
            </>
          ) : (
            <div role="status">
              {error || job.stage}
              {!error && <progress max={1} value={job.p} />}
              <button onClick={close}>{error ? 'Close' : 'Cancel comparison'}</button>
            </div>
          )}
        </div>
        {preview && (
          <>
            <input
              aria-label="Comparison split"
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={fraction}
              onChange={(e) => {
                split(+e.target.value)
                preview.split(+e.target.value)
              }}
            />
            <table>
              <thead>
                <tr>
                  <th>Variant</th>
                  <th>Triangles</th>
                  <th>Draws</th>
                  <th>{variant === 'collision' ? 'Shapes' : 'Est. error'}</th>
                  <th>File</th>
                </tr>
              </thead>
              <tbody>
                {preview.stats.map((s) => (
                  <tr key={s.level}>
                    <td>{labels[s.level]}</td>
                    <td>{count(s.triangles)}</td>
                    <td>{count(s.draws)}</td>
                    <td>
                      {variant === 'collision'
                        ? s.shapes
                          ? count(s.shapes)
                          : '—'
                        : +s.errorMm.toPrecision(3) + ' mm'}
                    </td>
                    <td>{bytes(s.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>
              {variant === 'collision'
                ? count(preview.stats[1].movingShapes ?? 0) + ' moving shapes in amber. Fixed shapes in teal.'
                : preview.stats[1].distanceM
                  ? 'About one pixel of estimated error at ' +
                    +preview.stats[1].distanceM!.toPrecision(3) +
                    ' m on a 1080 px short axis.'
                  : 'Protected parts can remain at full detail.'}{' '}
              Counts cover the entire export. Drag to orbit and scroll to zoom.
            </small>
          </>
        )}
      </div>
    </Modal>
  )
}

export function GameEstimate({ estimate: e }: { estimate: GamePreflight }) {
  return (
    <div className="gameEstimate">
      <dl>
        <div>
          <dt>Duration</dt>
          <dd>{e.duration} s</dd>
        </div>
        <div>
          <dt>Requested</dt>
          <dd>{e.fps} fps</dd>
        </div>
        <div>
          <dt>Base samples</dt>
          <dd>{count(e.samples)}</dd>
        </div>
        <div>
          <dt>Animated</dt>
          <dd>{count(e.animatedNodes)}</dd>
        </div>
        {!!e.living.occurrences && (
          <>
            <div>
              <dt>Rig controls</dt>
              <dd>{count(e.living.controls)}</dd>
            </div>
            <div>
              <dt>Bones</dt>
              <dd>{count(e.living.bones)}</dd>
            </div>
            <div>
              <dt>Living draws</dt>
              <dd>{count(e.living.draws)}</dd>
            </div>
            <div>
              <dt>Rig samples</dt>
              <dd>{count(e.living.jointSamples)}</dd>
            </div>
          </>
        )}
        <div>
          <dt>Inherited</dt>
          <dd>{count(e.inheritedNodes)}</dd>
        </div>
        <div>
          <dt>Static</dt>
          <dd>{count(e.staticNodes)}</dd>
        </div>
        <div>
          <dt>Est. memory</dt>
          <dd>{bytes(e.memoryBytes)}</dd>
        </div>
        <div>
          <dt>Est. output</dt>
          <dd>{bytes(e.outputBytes)}</dd>
        </div>
        <div>
          <dt>Sample cap</dt>
          <dd>{count(e.maxSamples)}</dd>
        </div>
      </dl>
      <small>
        {e.strategy}
        {e.effectiveFps > e.fps && e.animated ? ' Base grid rises to ' + e.effectiveFps + ' fps.' : ''}
      </small>
      {e.animated && (
        <small>
          {!!e.living.occurrences &&
            'Living estimates use visible detail, decoded texture bytes and changing control costs capped at 96 MiB. Imported keys can add samples. '}
          Estimates use the base grid. At the sample cap, pose buffers can reach {bytes(e.maxPoseBytes)} and
          raw keys {bytes(e.maxKeyBytes)} before fitting.
        </small>
      )}
      {e.issues.map((s) => (
        <small className="gameIssue" key={s} role="alert">
          {s}
        </small>
      ))}
      {e.warnings.length > 0 && (
        <details>
          <summary>Conversions and limits · {e.warnings.length}</summary>
          {e.warnings.map((w) => (
            <small key={w}>{w}</small>
          ))}
        </details>
      )}
    </div>
  )
}

export function GameExport({
  studio,
  options,
  change,
  disabled = false,
  preflight,
  hidePreflight = false,
}: Props) {
  const { doc, model } = studio
  const { explode } = studio.view.timeline()
  const [preview, open] = useState(false)
  const [author, editActions] = useState(false)
  const [budgetLevel, setLevel] = useState<'full' | 'medium' | 'distant' | 'collision'>('full')
  const optimization = options.optimization
  const budgets = optimization?.budgets ?? { onExceeded: 'warn' as const }
  const current = budgets[budgetLevel] ?? {}
  const profile = options.profile ?? defaults.profile
  const detailed = profile === 'runtime' || profile === 'static' || profile === 'bundle'
  const collision = profile === 'collision' || profile === 'bundle'
  const lod = options.lod ?? 'full'
  const reduce = detailed && (profile === 'bundle' || lod !== 'full')
  const pre = useMemo(
    () => (hidePreflight ? undefined : (preflight ?? gamePreflight(doc, model, options, explode))),
    [doc, model, model.generation, options, explode, preflight, hidePreflight],
  )
  const patch = (p: GameOptions) => change({ ...options, ...p })
  const selection = (key: 'preserveIds' | 'suppressIds' | 'separateIds' | 'collisionIds', label: string) => {
    const ids = options[key] ?? []
    return (
      <div key={key} className="gameSelection">
        <span>{label}</span>
        <button
          disabled={!doc.selection.length}
          onClick={() => patch({ [key]: doc.selection })}
          title={ids.length ? ids.slice(0, 20).join(', ') : 'Use current selection'}
        >
          {ids.length ? count(ids.length) + ' chosen' : 'Use selection'}
        </button>
        {ids.length > 0 && (
          <button aria-label={'Clear ' + label} onClick={() => patch({ [key]: undefined })}>
            <X />
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="gameSettings">
      <fieldset disabled={disabled}>
        <label className="gameParam">
          Profile
          <select
            aria-label="Profile"
            value={profile}
            onChange={(e) =>
              patch({
                profile: e.target.value as GameProfile,
                actionIds:
                  e.target.value === 'static'
                    ? undefined
                    : e.target.value === 'clip'
                      ? options.actionIds?.slice(0, 1)
                      : options.actionIds,
                ...(e.target.value === 'static' ? { start: undefined, end: undefined } : {}),
              })
            }
          >
            {profiles.map((p) => (
              <option key={p} value={p}>
                {profileText[p][0]}
              </option>
            ))}
          </select>
        </label>
        <small>{profileText[profile][1]}</small>
        {profile !== 'static' && (
          <details>
            <summary>Actions · {options.actionIds?.length ?? 0} selected</summary>
            <small>
              {profile === 'clip'
                ? 'Choose one standalone action or leave empty for the full take.'
                : 'Leave empty to keep the legacy take. Each selection adds a named animation.'}
            </small>
            {(doc.timeline.actions ?? []).map((a) => (
              <label key={a.id} className="gameCheck">
                <input
                  type="checkbox"
                  checked={!!options.actionIds?.includes(a.id)}
                  onChange={(e) => {
                    const ids = (profile === 'clip' ? [] : (options.actionIds ?? [])).filter(
                      (id) => id !== a.id,
                    )
                    if (e.target.checked) ids.push(a.id)
                    patch({ actionIds: ids.length ? ids : undefined })
                  }}
                />
                {a.name} · {a.bindings.length} bindings
              </label>
            ))}
            <div className="row">
              <button onClick={() => editActions(true)}>Edit game actions</button>
              {profile !== 'clip' && !!doc.timeline.actions?.length && (
                <button onClick={() => patch({ actionIds: doc.timeline.actions!.map((a) => a.id) })}>
                  Include all
                </button>
              )}
            </div>
          </details>
        )}
        {author && <ActionEditor close={() => editActions(false)} />}
        {profile !== 'clip' && (
          <details>
            <summary>Optimization &amp; limits</summary>
            <label className="gameParam">
              Policy
              <select
                aria-label="Policy"
                value={optimization?.policy ?? ''}
                onChange={(e) =>
                  patch({
                    optimization: e.target.value
                      ? {
                          ...optimization,
                          policy: e.target.value as NonNullable<GameOptions['optimization']>['policy'],
                          instancing: optimization?.instancing ?? 'auto',
                        }
                      : undefined,
                  })
                }
              >
                <option value="">Legacy</option>
                <option value="balanced">Balanced</option>
                <option value="low-draw">Low draw count</option>
                <option value="low-memory">Low memory</option>
              </select>
            </label>
            {optimization && (
              <>
                {detailed && (
                  <label className="gameCheck">
                    <input
                      type="checkbox"
                      checked={optimization.instancing === 'auto'}
                      onChange={(e) =>
                        patch({
                          optimization: { ...optimization, instancing: e.target.checked ? 'auto' : 'off' },
                        })
                      }
                    />
                    Instance compatible solids
                  </label>
                )}
                <small>
                  Auto uses EXT_mesh_gpu_instancing when repeated geometry saves memory. Turn it off for
                  readers without this extension. Limits are checked on encoded files.
                </small>
                <label className="gameParam">
                  If over budget
                  <select
                    value={budgets.onExceeded}
                    onChange={(e) =>
                      patch({
                        optimization: {
                          ...optimization,
                          budgets: { ...budgets, onExceeded: e.target.value as 'warn' | 'block' },
                        },
                      })
                    }
                  >
                    <option value="warn">Warn</option>
                    <option value="block">Block delivery</option>
                  </select>
                </label>
                <Numeric
                  label="Delivery bytes"
                  min={1}
                  max={536870912}
                  value={budgets.deliveryBytes}
                  step={1}
                  empty="No limit"
                  commit={(v) =>
                    patch({ optimization: { ...optimization, budgets: { ...budgets, deliveryBytes: v } } })
                  }
                />
                <label className="gameParam">
                  Budget level
                  <select
                    value={budgetLevel}
                    onChange={(e) => setLevel(e.target.value as typeof budgetLevel)}
                  >
                    {Object.entries(labels).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                {(['modelDraws', 'triangles', 'geometryBytes'] as const).map((field, i) => (
                  <div key={field + budgetLevel} className="gameLimit">
                    <Numeric
                      label={['Model draws', 'Triangles', 'Geometry bytes'][i]}
                      min={1}
                      max={536870912}
                      value={current[field]}
                      step={1}
                      empty="No limit"
                      commit={(v) =>
                        patch({
                          optimization: {
                            ...optimization,
                            budgets: { ...budgets, [budgetLevel]: { ...current, [field]: v } },
                          },
                        })
                      }
                    />
                    {current[field] !== undefined && (
                      <select
                        aria-label={['Model draws', 'Triangles', 'Geometry bytes'][i] + ' response'}
                        value={current.severity?.[field] ?? ''}
                        onChange={(e) =>
                          patch({
                            optimization: {
                              ...optimization,
                              budgets: {
                                ...budgets,
                                [budgetLevel]: {
                                  ...current,
                                  severity: { ...current.severity, [field]: e.target.value || undefined },
                                },
                              },
                            },
                          })
                        }
                      >
                        <option value="">Default ({current.onExceeded ?? budgets.onExceeded})</option>
                        <option value="warn">Warn</option>
                        <option value="block">Block delivery</option>
                      </select>
                    )}
                  </div>
                ))}
              </>
            )}
          </details>
        )}
        {detailed && profile !== 'bundle' && (
          <div className="row gameActions">
            Detail
            <div className="exportChoice" role="group" aria-label="Detail level">
              {detailLevels.map((d) => (
                <button key={d} aria-pressed={d === lod} onClick={() => patch({ lod: d })}>
                  {labels[d]}
                </button>
              ))}
            </div>
          </div>
        )}
        {collision && (
          <label className="gameParam">
            Default collider
            <select
              value={options.collision ?? defaults.collision}
              onChange={(e) => patch({ collision: e.target.value as GameOptions['collision'] })}
            >
              {collisionKinds.map((k) => (
                <option key={k} value={k}>
                  {k === 'mesh'
                    ? 'Static triangle mesh'
                    : k === 'manual'
                      ? 'Authored proxies'
                      : k === 'hull'
                        ? 'Convex hull'
                        : k[0].toUpperCase() + k.slice(1)}
                </option>
              ))}
            </select>
          </label>
        )}
        {(reduce || (collision && options.collision === 'mesh')) && (
          <details>
            <summary>Reduction budget</summary>
            <Numeric
              label="Target triangles (%)"
              min={1}
              max={100}
              empty={profile === 'bundle' ? '18 distant' : lod === 'medium' ? '50' : '18'}
              value={options.ratio === undefined ? undefined : options.ratio * 100}
              commit={(v) => patch({ ratio: v ? v / 100 : undefined })}
            />
            <Numeric
              label="Max. error (mm)"
              min={0.00001}
              max={1e8}
              empty="Automatic"
              value={options.maxErrorMm}
              commit={(maxErrorMm) => patch({ maxErrorMm })}
            />
            <small>
              {profile === 'bundle'
                ? 'The distant variant uses this budget. Medium uses a finer target. '
                : ''}
              Seams, moving joints and protected details can keep the result above the triangle target.
            </small>
          </details>
        )}
        {(detailed || collision) && (
          <details>
            <summary>Part rules</summary>
            {detailed && selection('separateIds', 'Separate frames')}
            {reduce && selection('preserveIds', 'Keep full detail')}
            {reduce && selection('suppressIds', 'Omit from reduced levels')}
            {collision && selection('collisionIds', 'Collide only with')}
            <small>
              Choose parts in the scene before opening Export. Rules include child geometry. Protected parts
              override omission.
            </small>
          </details>
        )}
        <details>
          <summary>{profile === 'static' ? 'Framing and batches' : 'Clip, framing and precision'}</summary>
          {profile !== 'static' && (
            <>
              <label className="gameParam">
                Clip name
                <TextField
                  value={options.clipName ?? defaults.clipName}
                  label="Clip name"
                  commit={(value) => patch({ clipName: value.slice(0, 128) })}
                />
              </label>
              <Numeric
                label="Clip In (s)"
                empty="Timeline start"
                min={0}
                max={doc.timeline.duration}
                value={options.start}
                commit={(start) => patch({ start })}
              />
              <Numeric
                label="Clip Out (s)"
                empty="Timeline end"
                min={0.001}
                max={doc.timeline.duration}
                value={options.end}
                commit={(end) => patch({ end })}
              />
              {!!doc.shots?.length && (
                <label className="gameParam">
                  Use shot
                  <select
                    aria-label="Export shot range"
                    value={
                      doc.shots.find((s) => s.start === options.start && s.end === options.end)?.id ??
                      (options.start !== undefined || options.end !== undefined ? 'custom' : '')
                    }
                    onChange={(e) => {
                      const shot = doc.shots?.find((s) => s.id === e.target.value)
                      patch({ start: shot?.start, end: shot?.end, clipName: shot?.name ?? options.clipName })
                    }}
                  >
                    {(options.start !== undefined || options.end !== undefined) &&
                      !doc.shots.some((s) => s.start === options.start && s.end === options.end) && (
                        <option value="custom" disabled>
                          Custom interval
                        </option>
                      )}
                    <option value="">Entire timeline</option>
                    {doc.shots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <Numeric
                label="Requested fps"
                min={1}
                max={240}
                step={1}
                value={options.fps ?? doc.timeline.fps}
                commit={(fps) => patch({ fps })}
              />
              <Numeric
                label="Translation (mm)"
                max={1000}
                value={options.translationMm ?? defaults.translationMm}
                commit={(translationMm) => patch({ translationMm })}
              />
              <Numeric
                label="Rotation (°)"
                max={10}
                value={options.rotationDeg ?? defaults.rotationDeg}
                commit={(rotationDeg) => patch({ rotationDeg })}
              />
              <Numeric
                label="Scale error"
                max={0.25}
                value={options.scaleError ?? defaults.scaleError}
                commit={(scaleError) => patch({ scaleError })}
              />
              <small>
                Local fit tolerances. Zero keeps every sampled key on that channel. GLB stores 32-bit floats.
              </small>
            </>
          )}
          <Numeric
            label="Camera width ÷ height"
            min={0.1}
            max={10}
            empty="16 ÷ 9"
            value={options.aspect}
            commit={(aspect) => patch({ aspect })}
          />
          {detailed && (
            <Numeric
              label="Vertices per batch"
              min={256}
              max={524288}
              step={1}
              value={options.batchVertices ?? defaults.batchVertices}
              commit={(batchVertices) => patch({ batchVertices })}
            />
          )}
        </details>
        {(detailed || collision) && (
          <div className="row gameActions">
            <button className="gameInspect" onClick={() => open(true)}>
              <Columns2 />
              Compare assets
            </button>
            <a href={import.meta.env.BASE_URL + 'runtime/'} target="_blank" rel="noopener noreferrer">
              Open player
              <SquareArrowOutUpRight />
            </a>
          </div>
        )}
      </fieldset>
      {pre && <GameEstimate estimate={pre} />}
      {preview && <Comparison studio={studio} options={options} close={() => open(false)} />}
    </div>
  )
}
