import { useEffect, useMemo, useRef, useState } from 'react'
import { Group, NumberField, Slider, Vector } from '../../ui/controls'
import type { SceneDocument } from '../../core/schema'
import { poseReader, type AnchorReading } from '../poseReader'
import type { Occurrence } from '../runtime'
import { MotionControls } from './MotionControls'
import { WardrobeControls } from './WardrobeControls'
import { matchArm } from './author'
import { bakeFabric, fabric, fabricStatus, type FabricStatus } from './fabric'
import { eulerDegrees } from './math'
import type { Weather } from './particles'
import { evaluate } from './pose'
import { simulationSchema, type Mechanism, type Person, type Point, type Simulation } from './schema'
import type { MechanismLink } from './targets'

type Shared = {
  time: number
  duration: number
  link?: MechanismLink
  weather?: Weather
  onChange: (next: Person | Mechanism) => void
}
type Props = Shared & { options: Person | Mechanism }
type ActorProps = Shared & { options: Person }
type Meter = {
  joint: string
  target: string
  first: number
  end: number
  count: number
  peak: number
  angle: number
  worst: number
  fail?: number
}

async function contactInterval(
  read: (t: number) => unknown,
  start: number,
  end: number,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
) {
  const n = Math.ceil((end - start) * 60)
  const readings = new Map<string, Meter>()
  let last = performance.now()
  for (let i = 0; i <= n; i++) {
    signal.throwIfAborted()
    const time = Math.min(end, start + i / 60)
    const sample = read(time) as { contacts?: AnchorReading[] }
    for (const c of sample.contacts ?? []) {
      if (!c.active) continue
      const id = c.joint + '/' + c.target
      const row: Meter = readings.get(id) ?? {
        joint: c.joint,
        target: c.target,
        count: 0,
        first: time,
        end: time,
        angle: 0,
        peak: 0,
        worst: time,
      }
      row.count++
      row.end = time
      if (c.gap > row.peak) {
        row.worst = time
        row.peak = c.gap
      }
      row.angle = Math.max(row.angle, c.angle)
      if (c.remedy) row.fail ??= time
      readings.set(id, row)
    }
    if (performance.now() - last > 20) {
      onProgress(i / Math.max(1, n))
      await new Promise((resolve) => setTimeout(resolve, 0))
      last = performance.now()
    }
  }
  return [...readings.values()]
}

function useOperation(key: string, options: object) {
  const current = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  useEffect(() => {
    setProgress(undefined)
    setError('')
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [key, options])
  async function run(work: (s: AbortSignal, progress: (value: number) => void) => Promise<void>) {
    current.current?.abort()
    const task = (current.current = new AbortController())
    setProgress(0)
    setError('')
    try {
      await work(task.signal, setProgress)
    } catch (e) {
      if (!task.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (current.current === task) {
        setProgress(undefined)
        current.current = null
      }
    }
  }
  const busy = progress !== undefined
  const feedback = (
    <>
      {busy && (
        <div className="row" role="status">
          <progress style={{ width: '55%', accentColor: 'var(--mint)' }} value={progress} max={1} />
          <button onClick={() => current.current?.abort()}>Cancel</button>
        </div>
      )}
      {error && <small role="alert">{error}</small>}
    </>
  )
  return { run, feedback, busy }
}

function climateKey({ link, weather, duration }: Props) {
  return [
    weather?.key,
    duration,
    link?.matrix.elements.join(','),
    link?.mechanism.kind,
    link?.mechanism.angle,
    link?.mechanism.hoistTime,
    link?.mechanism.valveOffset,
    link?.mechanism.railHeight,
  ].join('|')
}

function Picking({ time, options: p, onChange, link }: ActorProps) {
  const [side, select] = useState<'left' | 'right'>('right')
  const [warning, warn] = useState('')
  const name = side === 'right' ? 'Right' : 'Left'
  const f = evaluate(p, time, link)
  const grip = side === 'right' ? 'rightGrip' : 'leftGrip'
  const foot = side === 'right' ? 'rightFoot' : 'leftFoot'
  const wrist = side === 'right' ? 'rightWrist' : 'leftWrist'
  const ankle = side === 'right' ? 'rightAnkle' : 'leftAnkle'
  const fk = side === 'right' ? 'rightFK' : 'leftFK'
  const pole = side === 'right' ? 'rightPole' : 'leftPole'
  const hand = f.contacts.find((c) => c.joint === name + 'Hand')!
  const sole = f.contacts.find((c) => c.joint === name + 'Foot')!
  const fields: [typeof grip | typeof foot | typeof pole | 'gaze', string, Point][] = [
    [grip, 'Grip', hand.achieved],
    [foot, 'Sole', sole.achieved],
    [pole, 'Elbow pole', f.frames[name + 'LowerArm'].point.toArray()],
    ['gaze', 'Gaze', f.look.toArray()],
  ]
  if (p.mirror) return <small>Turn off Mirror before positioning individual left and right targets.</small>
  return (
    <>
      <div className="row">
        {(['left', 'right'] as const).map((s) => (
          <button
            key={s}
            className="secondary"
            style={{ flex: 1 }}
            aria-pressed={side === s}
            onClick={() => select(s)}
          >
            {s === 'left' ? 'Left' : 'Right'}
          </button>
        ))}
      </div>
      <small>Pin the current pose in actor-local millimetres. A pin overrides equipment tracking.</small>
      <div className="row">
        {(['FK', 'IK'] as const).map((mode) => (
          <button
            key={mode}
            className="secondary"
            onClick={() => {
              try {
                onChange(matchArm(p, time, side, mode, link))
                warn('')
              } catch (error) {
                warn(error instanceof Error ? error.message : String(error))
              }
            }}
          >
            Match {mode}
          </button>
        ))}
        {p[fk] && <button onClick={() => onChange({ ...p, [fk]: false })}>Resume IK</button>}
      </div>
      <small>Match FK stores local offsets. Match IK pins the hand and elbow plane.</small>
      {warning && <small role="alert">{warning}</small>}
      {fields.map(([id, label, at]) => {
        const pinned = !!p[id]
        return (
          <div key={id} className="vecField">
            <div className="row">
              <span>{label}</span>
              <button
                className="smallButton"
                onClick={() =>
                  onChange({
                    ...p,
                    [id]: pinned ? undefined : at,
                    ...(id === grip
                      ? {
                          [wrist]: pinned ? undefined : eulerDegrees(f.frames[name + 'Hand'].turn),
                          [fk]: false,
                        }
                      : {}),
                    ...(id === foot
                      ? { [ankle]: pinned ? undefined : eulerDegrees(f.frames[name + 'Foot'].turn) }
                      : {}),
                  })
                }
              >
                {pinned ? 'Release' : 'Pin'} {label.toLowerCase()}
              </button>
            </div>
            {p[id] && (
              <Vector label={name + ' ' + label} value={p[id]} commit={(v) => onChange({ ...p, [id]: v })} />
            )}
          </div>
        )
      })}
      {p[wrist] && (
        <>
          <small>Wrist • XYZ degrees</small>
          <Vector label={name + ' wrist'} value={p[wrist]} commit={(v) => onChange({ ...p, [wrist]: v })} />
        </>
      )}
      {p[ankle] && (
        <>
          <small>Foot • XYZ degrees</small>
          <Vector label={name + ' foot'} value={p[ankle]} commit={(v) => onChange({ ...p, [ankle]: v })} />
        </>
      )}
      <Slider label="Grip IK" value={p.ik} commit={(ik) => onChange({ ...p, ik })} />
      <small>
        {hand.target} · {hand.active ? hand.gap.toFixed(2) + ' mm' : 'Free hand'} · elbow{' '}
        {hand.flexion.toFixed(1)}°
      </small>
      {hand.remedy && <small className="warn">{hand.remedy}</small>}
    </>
  )
}

export function Contacts({
  doc,
  actor,
  onSeek,
}: {
  doc: SceneDocument
  actor: Occurrence
  onSeek?: (time: number) => void
}) {
  const duration = doc.timeline.duration
  const [start, from] = useState(0),
    [end, to] = useState(Math.min(120, duration))
  const [report, setReport] = useState<Meter[]>()
  const key = actor.source.id + '/' + start + '/' + end
  const { run, busy, feedback } = useOperation(key, doc)
  useEffect(() => setReport(undefined), [doc, key])
  const skipped = useMemo(() => {
    if (actor.source.recipe.kind !== 'model') return []
    const pose = actor.instance.inspect(0) as { retarget?: { skipped: string[] } }
    return pose.retarget?.skipped ?? []
  }, [actor])
  const bad = end < start || end - start > 120 || end > duration
  return (
    <>
      <label className="pair">
        From
        <NumberField label="Contact start" suffix="s" min={0} max={duration} value={start} commit={from} />
      </label>
      <label className="pair">
        To
        <NumberField label="Contact end" suffix="s" min={0} max={duration} value={end} commit={to} />
      </label>
      <small>
        Active grip and sole markers at 60 Hz, including motion of the actor and linked equipment. Check the
        visible surfaces separately.
      </small>
      {skipped.length > 0 && (
        <small className="warn">Incomplete rig. No measurements for {skipped.join(', ')}.</small>
      )}
      {bad && <small className="warn">Select up to 120 seconds within this timeline.</small>}
      <button
        className="secondary"
        disabled={busy || bad}
        onClick={() =>
          run(async (signal, update) => {
            const result = await contactInterval(poseReader(doc, actor), start, end, signal, update)
            if (!signal.aborted) setReport(result)
          })
        }
      >
        Measure contacts
      </button>
      {feedback}
      {report?.map((row) => (
        <div key={row.joint + row.target} className="lw-readings">
          <div data-error={row.fail !== undefined}>
            {row.joint} · {row.target}
            <b>{row.peak.toFixed(2)} mm</b>
          </div>
          <small>
            {row.count} readings · {row.angle.toFixed(2)}° peak
          </small>
          {row.fail !== undefined && (
            <>
              <p className="warn">First miss at {row.fail.toFixed(3)} s</p>
              <small>Move the stance or the target closer and measure again.</small>
              {onSeek && (
                <div className="row">
                  <button className="secondary" onClick={() => onSeek(row.fail!)}>
                    First miss
                  </button>
                  <button className="secondary" onClick={() => onSeek(row.worst)}>
                    Worst gap
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      ))}
      {report && !report.length && <small>No pinned contacts in this interval.</small>}
    </>
  )
}

function FabricControls(props: Props) {
  const { options: p, time, link, weather, duration, onChange } = props
  const settings = simulationSchema.parse(p.simulation ?? {})
  const key = climateKey(props)
  const base = useMemo(() => fabricStatus(p, link, weather), [p, key])
  const [reading, record] = useState<FabricStatus>()
  useEffect(() => record(undefined), [p, key])
  const { busy, feedback, run } = useOperation(key, p)
  const change = (patch: Partial<Simulation>) => onChange({ ...p, simulation: { ...settings, ...patch } })
  const expired = base.state === 'stale' || base.state === 'damaged'
  const active = p.cloth !== 'off' && base.layers.length > 0
  const paused = settings.pause !== undefined
  const end = Math.min(duration, settings.start + settings.length)
  const freeze = Math.min(3600, time)
  const estimate =
    Math.max(0, Math.ceil((end - settings.start) * 60) + 1) * 8 * base.layers.reduce((n, g) => n + g.count, 0)
  async function review(signal: AbortSignal, update: (value: number) => void) {
    const engine = fabric(p)
    const stop = Math.min(time, settings.start + settings.length)
    let last = performance.now()
    for (let s = settings.start; s < stop; s += 0.5) {
      engine.sample(s, weather, link)
      if (performance.now() - last > 22) {
        update((s - settings.start) / (stop - settings.start))
        await new Promise((resolve) => setTimeout(resolve, 0))
        signal.throwIfAborted()
        last = performance.now()
      }
    }
    engine.sample(time, weather, link)
    if (!signal.aborted) record(engine.status())
  }
  return (
    <>
      <label className="pair">
        Dynamics
        <select
          aria-label="Fabric dynamics"
          value={p.cloth}
          onChange={(e) => onChange({ ...p, cloth: e.target.value as Person['cloth'] })}
        >
          <option value="full">Full</option>
          <option value="light">Light</option>
          <option value="off">Off</option>
        </select>
      </label>
      {!base.layers.length && (
        <small>Enable the jacket for a flap and shoulder tag, or choose Ponytail for tied hair.</small>
      )}
      {active && (
        <>
          <div className="lw-readings">
            <div data-error={expired}>
              Cache
              <b>
                {paused
                  ? 'Paused'
                  : expired
                    ? 'Live · ' + base.state
                    : base.state === 'baked'
                      ? 'Baked'
                      : 'Live'}
              </b>
            </div>
            {base.layers.map((l) => (
              <div key={l.id}>
                {l.id.replace(/([a-z])([A-Z])/g, '$1 $2')}
                <b>{l.count} particles</b>
              </div>
            ))}
          </div>
          {expired && (
            <small className="warn">
              These samples no longer match. Playback uses a fresh simulation. Bake again or clear the
              recording.
            </small>
          )}
          <div className="row">
            <button className="secondary" onClick={() => change({ pause: paused ? undefined : freeze })}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              className="secondary"
              title="Start at the playhead without pre-roll"
              onClick={() => change({ start: freeze, pause: undefined, settle: 0 })}
            >
              Reset
            </button>
            <button
              className="secondary"
              title="Start at the playhead after one second of settling"
              onClick={() => change({ start: freeze, pause: undefined, settle: 1 })}
            >
              Settle
            </button>
          </div>
          <small>Reset and settle start the simulation at the playhead.</small>
          <label className="pair">
            Start
            <NumberField
              label="Fabric start"
              suffix="s"
              value={settings.start}
              min={0}
              max={Math.min(duration, 3600)}
              step={0.1}
              commit={(start) => change({ start })}
            />
          </label>
          <label className="pair">
            Length
            <NumberField
              label="Fabric length"
              suffix="s"
              value={settings.length}
              min={0.1}
              max={120}
              step={0.1}
              commit={(length) => change({ length })}
            />
          </label>
          <details>
            <summary>Fabric response</summary>
            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              <Slider
                label="Stretch"
                min={0.35}
                value={settings.stretch}
                commit={(stretch) => change({ stretch })}
              />
              <Slider label="Bend" value={settings.bend} commit={(bend) => change({ bend })} />
              <Slider
                label="Damping"
                min={0.015}
                max={0.45}
                step={0.005}
                value={settings.damping}
                commit={(damping) => change({ damping })}
              />
              <Slider
                label="Friction"
                value={settings.friction}
                commit={(friction) => change({ friction })}
              />
              <Slider label="Wind" max={2} value={settings.wind} commit={(wind) => change({ wind })} />
              <label className="pair">
                Thickness
                <NumberField
                  label="Cloth thickness"
                  suffix="mm"
                  min={0.1}
                  max={10}
                  value={settings.thickness}
                  step={0.1}
                  commit={(thickness) => change({ thickness })}
                />
              </label>
            </div>
          </details>
          <button className="secondary" disabled={busy} onClick={() => run(review)}>
            Check at {time.toFixed(2)} s
          </button>
          {reading && (
            <div className="lw-readings">
              <small>Proxy contacts · {(settings.start + reading.tick / 60).toFixed(2)} s</small>
              {reading.layers.map((layer) => (
                <div key={layer.id}>
                  {layer.id}
                  <b>
                    {(layer.stretch * 100).toFixed(2)}% · {layer.depth.toFixed(2)} mm
                  </b>
                </div>
              ))}
              <small>Peak extension and intrusion into the collision margin.</small>
            </div>
          )}
          <button
            className="secondary"
            disabled={busy || end <= settings.start}
            onClick={() =>
              run(async (signal, update) => {
                const bake = await bakeFabric(p, link, weather, duration, signal, update)
                if (!signal.aborted) onChange({ ...p, bake })
              })
            }
          >
            {p.bake ? 'Bake again' : 'Bake fabric'} · {(estimate / 1048576).toFixed(2)} MiB
          </button>
          <small>60 Hz through {end.toFixed(2)} s. Positions travel with the project.</small>
          {feedback}
        </>
      )}
      {p.bake && (
        <button className="secondary" disabled={busy} onClick={() => onChange({ ...p, bake: undefined })}>
          Clear bake · {(p.bake.data.length / 1048576).toFixed(2)} MiB
        </button>
      )}
    </>
  )
}

export function PeopleControls(props: Props) {
  return (
    <>
      {'height' in props.options && (
        <>
          <Group title="Pins & gaze" folded>
            <Picking {...props} options={props.options} />
          </Group>
          <MotionControls {...props} options={props.options} />
          <Group title="Wardrobe fit" folded>
            <WardrobeControls options={props.options} onChange={props.onChange} />
          </Group>
        </>
      )}
      <Group title="Fabric" folded>
        <FabricControls {...props} />
      </Group>
    </>
  )
}
