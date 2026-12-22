import { useState } from 'react'
import { Group, NumberField, Slider, TextField, Vector } from '../../ui/controls'
import { clip, carryLayers, presets } from './author'
import { stripAt } from './clock'
import { evaluate } from './pose'
import { action, stripSchema, type Action, type Person, type Strip } from './schema'
import type { MechanismLink } from './targets'

type Props = {
  time: number
  duration: number
  options: Person
  link?: MechanismLink
  onSeek?: (time: number) => void
  onChange: (next: Person) => void
}

function Seconds({
  name,
  value,
  commit,
  min = 0,
  max = 3600,
}: {
  name: string
  value: number
  commit: (n: number) => unknown
  min?: number
  max?: number
}) {
  return (
    <label className="pair">
      {name}
      <NumberField value={value} suffix="s" label={name} step={0.05} min={min} max={max} commit={commit} />
    </label>
  )
}
const title = (name: string) => name[0].toUpperCase() + name.slice(1)

function Strips({ options: p, onChange, time, duration, onSeek, link }: Props) {
  const [next, choose] = useState<Action>('reach')
  const [id, pick] = useState('')
  const [message, warn] = useState('')
  const rows = p.strips ?? []
  const current = rows.find((s) => s.id === id) ?? rows.at(-1)
  const slot = current ? rows.indexOf(current) : 0
  const full = rows.length >= 16 || time > 3600
  const save = (strips: Strip[]) => {
    warn('')
    onChange({ ...p, strips })
  }
  function add(row: Strip) {
    save([...rows, row])
    pick(row.id)
  }
  function update(partial: Partial<Strip>) {
    const checked = stripSchema.safeParse({ ...current, ...partial })
    if (!checked.success) {
      warn(checked.error.issues[0].message)
      return
    }
    save(rows.map((s) => (s === current ? checked.data : s)))
  }
  function swap(other: number) {
    const result = [...rows]
    result[slot] = result[other]
    result[other] = rows[slot]
    save(result)
  }
  const pos = current ? stripAt(current, time) : undefined
  const events = current?.events ?? []
  const source = (value: Action) => (
    <select aria-label="Motion library" value={value} onChange={(e) => choose(e.target.value as Action)}>
      {action.options.map((a) => (
        <option key={a} value={a}>
          {title(a)}
        </option>
      ))}
    </select>
  )
  return (
    <>
      <label className="pair">Motion{source(next)}</label>
      <button className="secondary" disabled={full} onClick={() => add(clip(p, next, time))}>
        Add at {time.toFixed(2)} s
      </button>
      <button
        className="secondary"
        disabled={full || rows.length > 14}
        onClick={() => {
          const result = carryLayers(p, time)
          pick(result.strips.at(-1)!.id)
          onChange(link ? { ...result, handProp: false } : result)
        }}
      >
        Layer walk + carry
      </button>
      <small>Later strips blend over earlier ones. The base action remains underneath.</small>
      {rows.length > 0 && (
        <div className="lw-rig">
          {rows.map((s, i) => (
            <button
              key={s.id}
              aria-pressed={s === current}
              onClick={() => {
                pick(s.id)
                warn('')
              }}
            >
              {i + 1} · {s.name}
              <small>{s.muted ? 'Muted' : s.start.toFixed(2) + ' s · ' + s.mask}</small>
            </button>
          ))}
        </div>
      )}
      {current && (
        <>
          <TextField label="Strip name" value={current.name} commit={(name) => update({ name })} />
          <div className="row">
            <button
              className="secondary"
              disabled={full}
              onClick={() =>
                add({
                  ...current,
                  id: clip(p, current.action, time).id,
                  name: current.name.slice(0, 55) + ' copy',
                  start: time,
                })
              }
            >
              Duplicate
            </button>
            <button onClick={() => update({ muted: !current.muted })}>
              {current.muted ? 'Enable' : 'Mute'}
            </button>
            <button onClick={() => save(rows.filter((s) => s !== current))}>Remove</button>
          </div>
          <div className="row">
            <button disabled={slot === 0} onClick={() => swap(slot - 1)}>
              Earlier
            </button>
            <button disabled={slot === rows.length - 1} onClick={() => swap(slot + 1)}>
              Later
            </button>
            {onSeek && (
              <button disabled={current.start > duration} onClick={() => onSeek(current.start)}>
                Go to in
              </button>
            )}
          </div>
          <small>
            {title(current.action)} ·{' '}
            {pos
              ? 'source ' + pos.sourceTime.toFixed(3) + ' s · ' + (100 * pos.weight).toFixed(0) + '%'
              : 'outside playhead'}
          </small>
          {onSeek && (
            <Slider
              label="Audition"
              min={0}
              max={current.duration}
              step={0.01}
              value={Math.min(current.duration, Math.max(0, time - current.start))}
              suffix="s"
              live
              commit={(s) => onSeek(Math.min(duration, current.start + s))}
            />
          )}
          {message && <small role="alert">{message}</small>}
          <label className="pair">
            Mask
            <select
              aria-label="Body mask"
              value={current.mask}
              onChange={(e) => update({ mask: e.target.value as Strip['mask'] })}
            >
              {['body', 'upper', 'lower', 'arms', 'face'].map((k) => (
                <option key={k} value={k}>
                  {title(k)}
                </option>
              ))}
            </select>
          </label>
          <Slider label="Weight" value={current.weight} commit={(weight) => update({ weight })} />
          <Seconds name="Place" value={current.start} commit={(start) => update({ start })} />
          <Seconds
            name="Length"
            min={0.05}
            value={current.duration}
            commit={(duration) => update({ duration })}
          />
          <Seconds
            name="Source in"
            value={current.trimIn}
            max={current.trimOut - 0.05}
            commit={(trimIn) => update({ trimIn })}
          />
          <Seconds
            name="Source out"
            value={current.trimOut}
            min={current.trimIn + 0.05}
            commit={(trimOut) => update({ trimOut })}
          />
          <label className="pair">
            Rate
            <NumberField
              label="Strip rate"
              value={current.rate}
              min={-4}
              max={4}
              step={0.05}
              commit={(rate) => update({ rate })}
            />
          </label>
          <div className="row">
            <button disabled={!current.rate} onClick={() => update({ rate: -current.rate })}>
              Reverse
            </button>
            <button
              onClick={() =>
                update({
                  duration: Math.min(
                    3600,
                    Math.max(0.05, (current.trimOut - current.trimIn) / Math.abs(current.rate || 1)),
                  ),
                })
              }
            >
              Fit length
            </button>
          </div>
          <label className="tick">
            <input
              type="checkbox"
              checked={current.loop}
              onChange={(e) => update({ loop: e.target.checked })}
            />
            Loop source
          </label>
          <label className="tick">
            <input
              type="checkbox"
              checked={current.additive}
              onChange={(e) => update({ additive: e.target.checked })}
            />
            Add joint rotations
          </label>
          {current.action === 'walk' && (
            <label className="tick">
              <input
                type="checkbox"
                checked={current.inPlace ?? p.inPlace}
                disabled={!!p.path}
                onChange={(e) => update({ inPlace: e.target.checked })}
              />
              Walk in place
            </label>
          )}
          <Seconds name="Fade in" value={current.fadeIn} commit={(fadeIn) => update({ fadeIn })} />
          <Seconds name="Fade out" value={current.fadeOut} commit={(fadeOut) => update({ fadeOut })} />
          <small>
            Use overlapping fades for crossfades. A negative rate plays from the source out point.
          </small>
          <button
            className="secondary"
            disabled={!pos || events.length >= 32}
            onClick={() =>
              update({ events: [...events, { name: 'Cue ' + (events.length + 1), time: pos!.sourceTime }] })
            }
          >
            Add event
          </button>
          {events.map((event, i) => (
            <div key={i}>
              <TextField
                label={'Event ' + (i + 1)}
                value={event.name}
                commit={(name) =>
                  update({ events: events.map((item) => (item === event ? { ...event, name } : item)) })
                }
              />
              <div className="row">
                <NumberField
                  label="Source time"
                  value={event.time}
                  suffix="s"
                  step={0.01}
                  min={0}
                  max={3600}
                  commit={(time) =>
                    update({ events: events.map((item) => (item === event ? { ...event, time } : item)) })
                  }
                />
                <button onClick={() => update({ events: events.filter((item) => item !== event) })}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </>
      )}
    </>
  )
}

type Cue = NonNullable<Person['cues']>[number]
function Keys({ time, options: p, onChange, onSeek, link }: Props) {
  const keys = p.cues ?? []
  const sample = evaluate(p, time, link)
  const at = keys.find((k) => Math.abs(k.time - time) < 1e-5)
  function key(patch: Partial<Cue>) {
    const next = { time, ...at, ...patch }
    const cues = keys.filter((k) => k !== at)
    if (Object.keys(next).some((k) => k !== 'time' && next[k as keyof Cue] !== undefined)) cues.push(next)
    onChange({ ...p, cues: cues.sort((a, b) => a.time - b.time) })
  }
  if (time > 3600 || (!at && keys.length >= 512))
    return <small>Select an existing cue within the first hour.</small>
  return (
    <>
      <small>
        At {time.toFixed(3)} s · editing a channel sets a key. Each channel interpolates between its own keys
        in scene seconds.
      </small>
      <Slider label="Smile" value={sample.smile} commit={(expression) => key({ expression })} />
      <Slider label="Blink" value={sample.blink} commit={(blink) => key({ blink })} />
      <Slider label="Mouth" value={sample.mouth} commit={(mouth) => key({ mouth })} />
      <button
        className="secondary"
        onClick={() => key({ expression: sample.smile, blink: sample.blink, mouth: sample.mouth })}
      >
        Key face
      </button>
      <small>
        Author mouth opening manually against the recording. Speech is not recognized automatically.
      </small>
      <button
        className="secondary"
        onClick={() => key({ gaze: at?.gaze ? undefined : sample.look.toArray() })}
      >
        {at?.gaze ? 'Clear gaze key' : 'Key gaze'}
      </button>
      {at?.gaze && <Vector label="Keyed gaze" value={at.gaze} commit={(gaze) => key({ gaze })} />}
      <Slider label="Grip IK" value={at?.weight ?? p.ik} commit={(weight) => key({ weight })} />
      {(['left', 'right'] as const).map((side) => {
        const grip = side === 'right' ? 'rightGrip' : 'leftGrip'
        const curl = side === 'right' ? 'rightCurl' : 'leftCurl'
        const joint = title(side) + 'Hand'
        const here = sample.contacts.find((c) => c.joint === joint)!.achieved
        return (
          <details key={side}>
            <summary>{title(side)} hand</summary>
            <Slider label="Curl" value={at?.[curl] ?? p.curl} commit={(v) => key({ [curl]: v })} />
            <button className="secondary" onClick={() => key({ [grip]: at?.[grip] ? undefined : here })}>
              {at?.[grip] ? 'Clear grip key' : 'Key grip'}
            </button>
            {at?.[grip] && (
              <Vector label={joint + ' key'} value={at[grip]} commit={(v) => key({ [grip]: v })} />
            )}
          </details>
        )
      })}
      {keys.length > 0 && (
        <>
          <small>{keys.length} keys · select to edit</small>
          <select
            aria-label="Jump to cue"
            value={at?.time ?? ''}
            onChange={(e) => {
              if (e.target.value !== '') onSeek?.(+e.target.value)
            }}
          >
            <option value="">Choose a time</option>
            {keys.map((k) => (
              <option key={k.time} value={k.time}>
                {k.time.toFixed(3)} s ·{' '}
                {Object.keys(k)
                  .filter((name) => name !== 'time')
                  .join(', ')}
              </option>
            ))}
          </select>
          {at && (
            <button onClick={() => onChange({ ...p, cues: keys.filter((k) => k !== at) })}>Remove key</button>
          )}
        </>
      )}
    </>
  )
}

function Path({ time, options: p, onChange, onSeek }: Props) {
  const path = p.path ?? []
  const active = path.find((k) => Math.abs(k.time - time) < 1e-5)
  const [id, pick] = useState<number>()
  const target = path.find((k) => k.time === id) ?? active ?? path.at(-1)
  const last = path.at(-1)
  const update = (patch: Partial<NonNullable<Person['path']>[number]>) => {
    const next = path.map((k) => (k === target ? { ...k, ...patch } : k)).sort((a, b) => a.time - b.time)
    onChange({ ...p, path: next })
    if (patch.time !== undefined) pick(patch.time)
  }
  if (['carry', 'hoist', 'receive', 'operator', 'seated', 'rest'].includes(p.action))
    return <small>This action owns displacement. Switch to walk or idle for a custom path.</small>
  if (!last || !target)
    return (
      <>
        <small>
          Walk extracts root motion at twice the stride each second. In place removes that travel. A path owns
          both travel and heading.
        </small>
        <button
          className="secondary"
          onClick={() =>
            onChange({
              ...p,
              path: [
                { time: 0, position: [0, 0, 0] },
                { time: 2, position: [0, p.stride * 4, 0] },
              ],
            })
          }
        >
          Start path
        </button>
      </>
    )
  const i = path.indexOf(target)
  function add(stop: boolean) {
    const t = Math.min(3600, last!.time + (stop ? 1 : 2))
    const [x, y, z] = last!.position
    const heading = ((last!.yaw ?? 0) * Math.PI) / 180
    const distance = stop ? 0 : p.stride * 4
    onChange({
      ...p,
      path: [
        ...path,
        {
          time: t,
          position: [x - distance * Math.sin(heading), y + distance * Math.cos(heading), z],
          yaw: last!.yaw,
        },
      ],
    })
    pick(t)
    onSeek?.(t)
  }
  return (
    <>
      <small>A path owns travel. Times set the speed. Use a repeated point to hold or turn.</small>
      <select
        value={target.time}
        aria-label="Path waypoint"
        onChange={(e) => {
          pick(+e.target.value)
          onSeek?.(+e.target.value)
        }}
      >
        {path.map((k, i) => (
          <option value={k.time} key={k.time}>
            Point {i + 1} · {k.time.toFixed(2)} s
          </option>
        ))}
      </select>
      <Seconds
        name="Arrive"
        value={target.time}
        min={i === 0 ? 0 : path[i - 1].time + 0.01}
        max={i === path.length - 1 ? 3600 : path[i + 1].time - 0.01}
        commit={(time) => update({ time })}
      />
      <Vector label="Waypoint" value={target.position} commit={(position) => update({ position })} />
      <label className="tick">
        <input
          type="checkbox"
          checked={target.yaw === undefined}
          onChange={(e) => update({ yaw: e.target.checked ? undefined : 0 })}
        />
        Face along path
      </label>
      {target.yaw !== undefined && (
        <label className="pair">
          Heading
          <NumberField
            label="Waypoint heading"
            value={target.yaw}
            min={-360}
            max={360}
            suffix="°"
            commit={(yaw) => update({ yaw })}
          />
        </label>
      )}
      <div className="row">
        <button disabled={path.length === 256 || last.time >= 3600} onClick={() => add(false)}>
          Extend
        </button>
        <button disabled={path.length === 256 || last.time >= 3600} onClick={() => add(true)}>
          Hold
        </button>
        <button
          disabled={path.length < 3}
          onClick={() => onChange({ ...p, path: path.filter((k) => k !== target) })}
        >
          Remove
        </button>
      </div>
      <button onClick={() => onChange({ ...p, path: undefined })}>Release path</button>
    </>
  )
}

function Saved({ options: p, onChange }: Props) {
  const saved = p.presets ?? []
  const items = [...presets, ...saved]
  const [slot, pick] = useState(0)
  const choice = items[slot] ?? items[0]
  return (
    <>
      <small>Presets store joint offsets. Start from the Rest action to pose the bind skeleton.</small>
      <select aria-label="Pose preset" value={items.indexOf(choice)} onChange={(e) => pick(+e.target.value)}>
        {items.map((item, i) => (
          <option key={i} value={i}>
            {item.name}
          </option>
        ))}
      </select>
      <div className="row">
        <button onClick={() => onChange({ ...p, pose: choice.pose })}>Apply</button>
        <button disabled={!p.pose?.length} onClick={() => onChange({ ...p, pose: [] })}>
          Reset
        </button>
        <button
          disabled={!p.pose?.length || saved.length >= 24}
          onClick={() => {
            onChange({ ...p, presets: [...saved, { name: 'Pose ' + (saved.length + 1), pose: p.pose! }] })
            pick(items.length)
          }}
        >
          Save new
        </button>
      </div>
      {saved.includes(choice) && (
        <>
          <TextField
            label="Pose name"
            value={choice.name}
            commit={(name) =>
              onChange({
                ...p,
                presets: saved.map((s) => (s === choice ? { ...s, name: name.slice(0, 64) } : s)),
              })
            }
          />
          <button onClick={() => onChange({ ...p, presets: saved.filter((s) => s !== choice) })}>
            Remove preset
          </button>
        </>
      )}
      {p.action === 'seated' && (
        <>
          <small>Seat surface centre in actor-local millimetres</small>
          <Vector
            label="Seat position"
            value={p.seat ?? [0, 0, 450]}
            commit={(seat) => onChange({ ...p, seat })}
          />
        </>
      )}
    </>
  )
}

export function MotionControls(props: Props) {
  return (
    <>
      <Group title="Action strips" folded>
        <Strips {...props} />
      </Group>
      <Group title="Face & grip keys" folded>
        <Keys {...props} />
      </Group>
      <Group title="Path" folded>
        <Path {...props} />
      </Group>
      <Group title="Pose presets" folded>
        <Saved {...props} />
      </Group>
    </>
  )
}
