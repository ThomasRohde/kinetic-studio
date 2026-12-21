import { Plus, ChevronDown, DiamondPlus, Trash2, KeyRound, Camera } from 'lucide-react'
import { curves, type Motion, type MotionInput, type Axis, type KeysTrack, type PingPong } from '../core'
import { uid, type Studio } from '../studio'
import { humanize, useStudio, short } from './state'
import { Group, IconButton, Menu, NumberField, Vector, type Action } from './controls'
import { motions, motionNames } from './icons'
import { axes, editKey, insertKeys } from './tracks'

function addTrack(s: Studio, kind: Motion['kind']) {
  const node = s.selected
  if (!node || kind === 'keys') return
  const base = { id: uid(kind), targetId: node.id }
  const source = s.doc.nodes.filter((n) => n !== node)
  const driver =
    source.find((n) => s.doc.motions.some((m) => m.targetId === n.id && m.kind === 'spin')) ?? source[0]
  if (!driver && ['gear', 'link', 'crank'].includes(kind)) return
  const sourceId = driver?.id
  const defaults: Record<typeof kind, MotionInput> = {
    spin: { ...base, kind: 'spin', speed: 45 },
    oscillate: { ...base, kind: 'oscillate', amplitude: 30, frequency: 1 },
    orbit: { ...base, kind: 'orbit', pivot: [0, 0, 0], speed: 36 },
    link: { ...base, kind: 'link', sourceId, ratio: -1 },
    gear: {
      ...base,
      kind: 'gear',
      sourceId,
      sourceTeeth: driver?.geometry?.kind === 'gear' ? driver.geometry.teeth : 24,
      teeth: node.geometry?.kind === 'gear' ? node.geometry.teeth : 12,
    },
    crank: { ...base, kind: 'crank', sourceId, axis: 'x', sourceAxis: 'z', radius: 8, rodLength: 24 },
    explode: { ...base, kind: 'explode', offset: [0, 0, 20] },
  }
  return s.motion(defaults[kind])
}
function ReturnPhase({ track: m }: { track: KeysTrack }) {
  const s = useStudio()
  const loop = m.pingPong
  const { duration, fps } = s.doc.timeline
  const last = m.keys.at(-1)!.time
  const set = (value?: PingPong) => s.motion({ ...m, pingPong: value })
  const enable = () => {
    if (last >= duration) {
      s.message('Leave time after the last key for the return. Increase duration in Scene.', true)
      return
    }
    const end = Math.max(last, Math.round(duration * 0.4 * fps) / fps) || duration * 0.4
    set({ hold: [end, Math.max(end, duration * 0.6)], returnEnd: duration })
  }
  return (
    <>
      <label className="row">
        Hold and return
        <input type="checkbox" checked={!!loop} onChange={() => (loop ? set() : enable())} />
      </label>
      {loop && (
        <>
          <div className="timingFields">
            {['Start', 'Hold at', 'Return at', 'End'].map((name, i) => (
              <label key={name}>
                <small>{name}</small>
                <NumberField
                  label={'Motion ' + name.toLowerCase()}
                  min={0}
                  step={1 / fps}
                  value={[loop.start ?? 0, ...loop.hold, loop.returnEnd][i]}
                  commit={(t) =>
                    set(
                      i === 0
                        ? { ...loop, start: t }
                        : i === 3
                          ? { ...loop, returnEnd: t }
                          : { ...loop, hold: i === 1 ? [t, loop.hold[1]] : [loop.hold[0], t] },
                    )
                  }
                />
              </label>
            ))}
          </div>
          <small>
            Hollow diamonds replay the forward keys in reverse. Editing the return changes both passes.
            {loop.returnEnd > duration ? ' The return extends past the timeline.' : ''}
          </small>
        </>
      )}
    </>
  )
}
function KeyList({ track: m }: { track: KeysTrack }) {
  const s = useStudio()
  const scalar = m.axis !== undefined
  const overrides =
    !scalar &&
    s.doc.motions
      .filter(
        (x) =>
          x.kind === 'keys' && x.axis && x.targetId === m.targetId && x.enabled && x.property === m.property,
      )
      .map((x) => x.kind === 'keys' && x.axis?.toUpperCase())
      .join(', ')
  return (
    <>
      <div className="row">
        <strong>
          {humanize(m.property)} · {m.axis?.toUpperCase() ?? 'XYZ'}
        </strong>
        <button className="smallButton" onClick={() => insertKeys(s, m.targetId, m.property, m.axis)}>
          <DiamondPlus />
          Set key
        </button>
      </div>
      {overrides && <small>Separate keys override {overrides}.</small>}
      <ReturnPhase track={m} />
      <div className={'keyList' + (scalar ? '' : ' vectorKeys')}>
        <div className="row">
          <small>Time (s)</small>
          {scalar && <small>Value</small>}
          <small>To next</small>
          <i />
        </div>
        {m.keys.map((k, i) => {
          const title = 'Key ' + (i + 1)
          return (
            <div key={i} className="keyValues">
              <div className="row">
                <NumberField
                  value={k.time}
                  label={title + ' time'}
                  step={1 / s.doc.timeline.fps}
                  min={0}
                  commit={(time) => editKey(s, m, i, { time })}
                />
                {typeof k.value === 'number' && (
                  <NumberField
                    value={k.value}
                    label={title + ' value'}
                    step={0.1}
                    commit={(value) => editKey(s, m, i, { value })}
                  />
                )}
                <select
                  value={k.interpolation}
                  aria-label={title + ' interpolation'}
                  onChange={(e) => {
                    const interpolation = e.target.value as typeof k.interpolation
                    editKey(s, m, i, {
                      interpolation,
                      bezier: interpolation === 'bezier' ? [0.25, 0.1, 0.25, 1] : undefined,
                    })
                  }}
                >
                  {curves.map((name) => (
                    <option key={name} value={name}>
                      {name === 'bezier' ? 'Cubic Bézier' : humanize(name)}
                    </option>
                  ))}
                </select>
                <IconButton
                  label={'Remove key ' + (i + 1)}
                  icon={Trash2}
                  onClick={() => editKey(s, m, i, null)}
                />
              </div>
              {Array.isArray(k.value) && (
                <Vector
                  label={title + ' value'}
                  value={k.value}
                  step={0.1}
                  commit={(value) => editKey(s, m, i, { value })}
                />
              )}
              {k.bezier && (
                <div className="timingFields">
                  {['X1', 'Y1', 'X2', 'Y2'].map((name, j) => (
                    <label key={name}>
                      <small>{name}</small>
                      <NumberField
                        label={title + ' ' + name}
                        step={0.01}
                        min={j % 2 ? -2 : 0}
                        max={j % 2 ? 3 : 1}
                        value={k.bezier![j]}
                        commit={(v) => {
                          const bezier: NonNullable<typeof k.bezier> = [...k.bezier!]
                          bezier[j] = v
                          editKey(s, m, i, { bezier })
                        }}
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

function MotionSettings({ track: m }: { track: Motion }) {
  const s = useStudio()
  const set = (patch: Partial<Motion>) => s.motion({ ...m, ...patch } as Motion)
  const number = (field: string, label: string, step = 1, suffix = '') => {
    const value = Reflect.get(m, field)
    return (
      <label className="pair">
        {label}
        <NumberField
          value={value}
          label={label}
          step={step}
          suffix={suffix}
          commit={(v) => set({ [field]: v })}
        />
      </label>
    )
  }
  const axis = (a: Axis, field: 'axis' | 'sourceAxis') => (
    <div className="pair">
      {field === 'axis' ? 'Axis' : 'Driver axis'}
      <div className="seg">
        {axes.map((k) => (
          <button key={k} aria-pressed={a === k} onClick={() => set({ [field]: k })}>
            {k.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  )
  const object = (key: 'sourceId' | 'carrierId', value?: string) => (
    <label className="pair">
      {key === 'carrierId' ? 'Carrier' : 'Driver'}
      <select value={value ?? ''} onChange={(e) => set({ [key]: e.target.value || undefined })}>
        {key === 'carrierId' && <option value="">Fixed axis</option>}
        {s.doc.nodes
          .filter((n) => n.id !== m.targetId)
          .map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
      </select>
    </label>
  )
  return (
    <Group
      title={motionNames[m.kind]}
      aside={
        <IconButton
          icon={Trash2}
          label="Delete motion"
          onClick={() => s.edit([{ op: 'removeMotion', id: m.id }], 'Remove motion')}
        />
      }
    >
      <label className="row">
        Enabled
        <input type="checkbox" checked={m.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
      </label>
      {m.kind === 'keys' && <KeyList track={m} />}
      {m.kind === 'oscillate' && (
        <label className="pair">
          Property
          <select value={m.property} onChange={(e) => set({ property: e.target.value as typeof m.property })}>
            <option value="rotation">Rotation</option>
            <option value="position">Position</option>
          </select>
        </label>
      )}
      {'axis' in m && m.kind !== 'keys' && axis(m.axis, 'axis')}
      {'sourceId' in m && (
        <>
          {object('sourceId', m.sourceId)}
          {axis(m.sourceAxis ?? m.axis, 'sourceAxis')}
        </>
      )}
      {'speed' in m && number('speed', 'Speed', 5, '°/s')}
      {m.kind === 'orbit' && (
        <>
          <span>Orbit center · mm</span>
          <Vector label="Orbit center" value={m.pivot} commit={(pivot) => set({ pivot })} />
        </>
      )}
      {m.kind === 'oscillate' && (
        <>
          {number('frequency', 'Frequency', 0.1, 'Hz')}
          {number('amplitude', 'Amplitude', 1, m.property === 'position' ? 'mm' : '°')}
        </>
      )}
      {m.kind === 'link' && number('ratio', 'Ratio', 0.1, '×')}
      {m.kind === 'gear' && (
        <>
          {number('sourceTeeth', 'Driver teeth')}
          {number('teeth', 'Driven teeth')}
          {object('carrierId', m.carrierId)}
          <label className="row">
            Internal mesh
            <input
              type="checkbox"
              checked={m.internal}
              onChange={(e) => set({ internal: e.target.checked })}
            />
          </label>
          <small>
            Ratio relative to carrier {short((m.sourceTeeth / m.teeth) * (m.internal ? 1 : -1), 4)}×
          </small>
        </>
      )}
      {m.kind === 'crank' && (
        <>
          {number('radius', 'Crank radius', 1, 'mm')}
          {number('rodLength', 'Rod length', 1, 'mm')}
        </>
      )}
      {'phase' in m && number('phase', 'Phase', 1, '°')}
      {m.kind === 'explode' && (
        <>
          <span>Offset · mm</span>
          <Vector value={m.offset} label="Offset" commit={(offset) => set({ offset })} />
          <label className="row">
            Animate in timeline
            <input
              type="checkbox"
              checked={m.start !== undefined}
              onChange={(e) =>
                set(
                  e.target.checked
                    ? { start: 0, end: s.doc.timeline.duration }
                    : { start: undefined, end: undefined },
                )
              }
            />
          </label>
          {m.start !== undefined ? (
            <>
              {number('start', 'Start', 0.1, 's')}
              {number('end', 'End', 0.1, 's')}
            </>
          ) : (
            <small>Drag Explode in the viewport to separate parts.</small>
          )}
        </>
      )}
    </Group>
  )
}

export function MotionPanel() {
  const s = useStudio()
  const object = s.selected,
    targetId = object?.id ?? '$camera'
  const tracks = s.doc.motions.filter((m) => m.targetId === targetId)
  const active = tracks.find((m) => m.id === s.motionId) ?? tracks[0]
  const actions: Action[] = object
    ? (Object.keys(motions) as Motion['kind'][])
        .filter((k) => k !== 'keys')
        .map((k) => ({
          name: motionNames[k],
          icon: motions[k],
          click: () => addTrack(s, k),
          disabled: s.doc.nodes.length < 2 && ['gear', 'crank', 'link'].includes(k),
        }))
    : []
  const props = object
    ? (['position', 'rotation', 'scale'] as const)
    : (['cameraPosition', 'cameraTarget'] as const)
  props.forEach((p, i) =>
    actions.push({
      name: 'Key ' + humanize(p).toLowerCase(),
      icon: DiamondPlus,
      separator: !!object && !i,
      click: () => insertKeys(s, targetId, p),
    }),
  )
  return (
    <>
      <div className="block fields">
        <strong className="ellipsis">
          {object ? <KeyRound /> : <Camera />}
          {object?.name ?? 'Camera'}
        </strong>
        <Menu items={actions} label="Add motion" className="secondary" right>
          <Plus />
          Add motion
          <ChevronDown />
        </Menu>
        {!object && (
          <small>Compose the shot and key the camera here. Select a part to animate it instead.</small>
        )}
        {tracks.map((m) => {
          const Icon = motions[m.kind]
          return (
            <button
              key={m.id}
              className={'trackChoice ' + (m.enabled ? '' : 'faded')}
              onClick={() => s.selectMotion(m.id)}
              aria-pressed={active === m}
            >
              <Icon />
              {m.kind === 'keys' ? humanize(m.property) : motionNames[m.kind]}
              <small>{m.kind === 'keys' && !m.axis ? 'XYZ' : 'axis' in m && m.axis?.toUpperCase()}</small>
            </button>
          )
        })}
      </div>
      {active && <MotionSettings key={active.id} track={active} />}
    </>
  )
}
