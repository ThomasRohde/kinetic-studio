import { NodeChoice } from './NodeChoice'
import { Play, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import {
  type AcousticSource,
  type Binding,
  type SoundPatch,
  bindingKinds,
  contactKinds,
  contactTriggers,
  frictionMaterials,
} from '../sound/schema'
import { Group, IconButton, NumberField, TextField } from './controls'
import { useStudio } from './state'
import { effectiveGeometry } from '../core'

const names: Record<Binding['kind'], string> = {
  gear: 'Gear teeth',
  motor: 'Motor',
  tick: 'Interval click',
  cross: 'Crossing',
  distance: 'Distance',
  turn: 'Reversal',
  pulse: 'Timed pulse',
  travel: 'Travel',
  bed: 'Continuous',
  collision: 'Contact accent',
  friction: 'Friction',
}

export function asNote(value: string) {
  return Number.isFinite(Number(value)) ? Number(value) : value
}
export function SoundBindings({
  source,
  change,
}: {
  source: AcousticSource
  change: (patch: SoundPatch) => unknown
}) {
  const s = useStudio(),
    bindings = source.bindings ?? []
  const [kind, pick] = useState<Binding['kind']>('gear')
  const other = s.doc.nodes.filter((n) => !s.doc.selection.includes(n.id))
  const teethOf = (drive?: string) => {
    const node = drive ? s.doc.nodes.find((n) => n.id === drive) : s.selected
    const g = node && effectiveGeometry(s.doc, node)
    return g?.kind === 'gear' ? g.teeth : 24
  }
  const add = () => {
    const next: Binding = { kind }
    if (kind === 'distance') next.otherId = other[0]?.id
    if (kind === 'friction') next.material = 'fabric'
    change({ bindings: [...bindings, next] })
  }
  const different = s.doc.selection.some(
    (id) =>
      JSON.stringify(s.doc.sound?.sources.find((v) => v.targetId === id)?.bindings ?? []) !==
      JSON.stringify(bindings),
  )
  return (
    <Group title="Motion & triggers" folded={!bindings.length} aside={<small>{bindings.length} / 8</small>}>
      {different && (
        <small className="warn">Mixed triggers. Editing applies this list to the selection.</small>
      )}
      {bindings.map((b, i) => {
        const update = (patch: Partial<Binding>) =>
          change({ bindings: bindings.map((item, k) => (k === i ? { ...item, ...patch } : item)) })
        const driven = !['pulse', 'collision', 'distance', 'bed'].includes(b.kind)
        const friction = b.kind === 'friction'
        const variable = ['travel', 'turn', 'cross', 'tick', 'motor', 'friction'].includes(b.kind)
        const property =
          b.property ?? (['travel', 'turn', 'cross', 'friction'].includes(b.kind) ? 'position' : 'rotation')
        const units = b.kind === 'pulse' ? 's' : b.kind === 'distance' || property === 'position' ? 'mm' : '°'
        const single = ['distance', 'cross'].includes(b.kind)
        const speed = ['motor', 'travel', 'friction'].includes(b.kind)
        return (
          <div key={i} className="binding">
            <div className="soundBar">
              <strong>{names[b.kind]}</strong>
              <IconButton
                label={'Remove ' + names[b.kind]}
                icon={Trash2}
                onClick={() => change({ bindings: bindings.filter((_, k) => k !== i) })}
              />
            </div>
            {friction && (
              <>
                <label className="pair">
                  <span>Surface</span>
                  <select
                    aria-label="Friction material"
                    value={b.material}
                    onChange={(e) => update({ material: e.target.value as Binding['material'] })}
                  >
                    {frictionMaterials.map((m) => (
                      <option value={m} key={m}>
                        {m === 'slidingMetal' ? 'Sliding metal' : m[0].toUpperCase() + m.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="pair">
                  <span>Pressure</span>
                  <NumberField
                    label="Friction pressure"
                    value={b.pressure ?? 1}
                    min={0}
                    max={4}
                    step={0.05}
                    suffix="×"
                    commit={(pressure) => update({ pressure })}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={source.mute || s.doc.sound?.mix?.mute}
                  title="Hear the surface start, reverse and stop at test speeds"
                  onClick={() =>
                    s.run(async () => {
                      await s.sound.enable()
                      await s.sound.audition(source.targetId, { ...source, clip: undefined }, i)
                    })
                  }
                >
                  <Play />
                  Audition surface
                </button>
                <small>Test strokes use the voice roughness. Playback follows the local track below.</small>
                {source.clip && !source.clip.layer && (
                  <small className="warn">
                    Set the recording to Layer to hear this surface during playback.
                  </small>
                )}
              </>
            )}
            {driven && (
              <>
                <label className="pair">
                  <span>Driven by</span>
                  <NodeChoice
                    label="Sound driver"
                    empty="This object"
                    value={b.driveId ?? ''}
                    change={(id) => {
                      const driveId = id || undefined
                      update({
                        driveId,
                        ...(friction && b.otherId === (driveId ?? source.targetId)
                          ? { otherId: undefined }
                          : {}),
                      })
                    }}
                  />
                </label>
                {friction && (
                  <label className="pair">
                    <span>Relative to</span>
                    <NodeChoice
                      label="Friction partner"
                      empty="Fixed"
                      value={b.otherId ?? ''}
                      change={(id) => update({ otherId: id || undefined })}
                      accept={(n) => (b.driveId ? n.id !== b.driveId : !s.doc.selection.includes(n.id))}
                    />
                  </label>
                )}
                <div className="pair">
                  <span>Track</span>
                  <div className="soundControls">
                    {variable ? (
                      <select
                        aria-label="Sound property"
                        value={property}
                        onChange={(e) => update({ property: e.target.value as Binding['property'] })}
                      >
                        <option value="rotation">Rotation</option>
                        <option value="position">Position</option>
                      </select>
                    ) : (
                      <span>Rotation</span>
                    )}
                    <select
                      aria-label="Sound axis"
                      className="axisSelect"
                      value={b.axis ?? 'z'}
                      onChange={(e) => update({ axis: e.target.value as Binding['axis'] })}
                    >
                      {['x', 'y', 'z'].map((k) => (
                        <option value={k} key={k}>
                          {k.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}
            {(b.kind === 'collision' || b.kind === 'distance') && (
              <label className="pair">
                <span>Partner</span>
                <NodeChoice
                  label="Sound partner"
                  value={b.otherId ?? ''}
                  empty={b.kind === 'collision' ? 'Any contact' : undefined}
                  change={(id) => update({ otherId: id || undefined })}
                  accept={(n) => !s.doc.selection.includes(n.id)}
                />
              </label>
            )}
            {b.kind === 'gear' && (
              <label className="pair">
                <span>Teeth</span>
                <NumberField
                  label="Sound teeth"
                  value={b.teeth ?? teethOf(b.driveId)}
                  min={1}
                  max={2000}
                  commit={(teeth) => update({ teeth })}
                />
              </label>
            )}
            {speed && (
              <label className="pair">
                <span>Rated speed</span>
                <NumberField
                  label="Reference speed"
                  value={b.reference ?? (property === 'rotation' ? 360 : 300)}
                  min={0.001}
                  suffix={units + '/s'}
                  commit={(reference) => update({ reference })}
                />
              </label>
            )}
            {['tick', 'pulse'].includes(b.kind) && (
              <label className="pair">
                <span>Every</span>
                <NumberField
                  label="Trigger interval"
                  value={b.interval ?? (b.kind === 'pulse' ? 1 : 90)}
                  min={0.01}
                  max={100000}
                  suffix={units}
                  step={b.kind === 'pulse' ? 0.01 : 1}
                  commit={(interval) => update({ interval })}
                />
              </label>
            )}
            {(single || ['tick', 'pulse', 'gear'].includes(b.kind)) && (
              <label className="pair">
                <span>{single ? 'Cross at' : 'Phase'}</span>
                <NumberField
                  label="Trigger phase"
                  value={b.phase ?? 0}
                  step={0.1}
                  suffix={units}
                  commit={(phase) => update({ phase })}
                />
              </label>
            )}
            {(single || ['turn', 'gear', 'tick', 'friction'].includes(b.kind)) && (
              <label className="pair">
                <span>Direction</span>
                <select
                  aria-label="Trigger direction"
                  value={b.direction ?? 'both'}
                  onChange={(e) => update({ direction: e.target.value as Binding['direction'] })}
                >
                  <option value="both">Both ways</option>
                  <option value="up">Rising</option>
                  <option value="down">Falling</option>
                </select>
              </label>
            )}
            {b.kind !== 'travel' && !friction && (
              <label className="pair">
                <span>Note or Hz</span>
                <TextField
                  label="Trigger note"
                  value={String(b.note ?? 'Auto')}
                  commit={(v) => update({ note: v.toLowerCase() === 'auto' ? undefined : asNote(v) })}
                />
              </label>
            )}
            {contactTriggers.some((k) => k === b.kind) && (
              <label className="pair">
                <span>Contact</span>
                <select
                  aria-label="Contact voice"
                  value={b.voice ?? ''}
                  onChange={(e) =>
                    update(
                      e.target.value
                        ? { voice: e.target.value as Binding['voice'] }
                        : { voice: undefined, tension: undefined },
                    )
                  }
                >
                  <option value="">Struck part</option>
                  {contactKinds.map((k) => (
                    <option value={k} key={k}>
                      {k[0].toUpperCase() + k.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {b.voice && (
              <div className="pair">
                <span>Tension</span>
                <div className="soundControls">
                  <select
                    aria-label="Tension source"
                    value={Array.isArray(b.tension) ? 'drive' : 'fixed'}
                    onChange={(e) => update({ tension: e.target.value === 'drive' ? [0, 360] : 0.5 })}
                  >
                    <option value="fixed">Fixed</option>
                    <option value="drive">Follows drive</option>
                  </select>
                  {Array.isArray(b.tension) ? (
                    <>
                      <NumberField
                        label="Slack at"
                        value={b.tension[0]}
                        suffix={units}
                        commit={(v) => update({ tension: [v, (b.tension as number[])[1]] })}
                      />
                      <NumberField
                        label="Tight at"
                        value={b.tension[1]}
                        suffix={units}
                        commit={(v) => update({ tension: [(b.tension as number[])[0], v] })}
                      />
                    </>
                  ) : (
                    <NumberField
                      label="Contact tension"
                      value={b.tension ?? 0.5}
                      min={0}
                      max={1}
                      step={0.05}
                      commit={(tension) => update({ tension })}
                    />
                  )}
                </div>
              </div>
            )}
            {!speed && b.kind !== 'bed' && (
              <label className="pair">
                <span>Decay · s</span>
                <TextField
                  label="Trigger decay"
                  value={String(b.decay ?? 'Auto')}
                  commit={(v) => update({ decay: v.toLowerCase() === 'auto' ? undefined : Number(v) })}
                />
              </label>
            )}
            <label className="pair">
              <span>Level</span>
              <NumberField
                label="Trigger gain"
                value={b.gain ?? 0}
                min={-80}
                max={12}
                step={0.5}
                suffix="dB"
                commit={(gain) => update({ gain })}
              />
            </label>
          </div>
        )
      })}
      <div className="soundControls">
        <select
          aria-label="New sound binding"
          value={kind}
          onChange={(e) => pick(e.target.value as Binding['kind'])}
        >
          {bindingKinds.map((k) => (
            <option key={k} value={k} disabled={k === 'distance' && !other.length}>
              {names[k]}
            </option>
          ))}
        </select>
        <IconButton label="Add sound binding" disabled={bindings.length >= 8} icon={Plus} onClick={add} />
      </div>
      {!bindings.length && (
        <small>
          Follow a moving part or accent a particular collision. Physical impacts already play automatically.
        </small>
      )}
    </Group>
  )
}
