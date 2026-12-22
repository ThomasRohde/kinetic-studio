import { useEffect, useMemo, useState } from 'react'
import { Group, NumberField, Slider } from '../../ui/controls'
import type { ModelOptions } from '../assets/schema'
import { jointNames, retargetSchema, socketSchema, type JointName, type Retarget } from './schema'
import { suggestMapping, type ForeignJoint } from './retarget'

type Input = ModelOptions & { retarget?: Retarget }
type Props = { options: Input; joints: ForeignJoint[]; onChange: (next: Input) => void }

function Mapping({ options, joints, onChange }: Props) {
  const [draft, set] = useState(() => retargetSchema.parse(options.retarget ?? {}))
  const [slot, pick] = useState<JointName>('Hips')
  const [query, filter] = useState('')
  useEffect(() => set(retargetSchema.parse(options.retarget ?? {})), [options])
  const base = useMemo(() => suggestMapping(joints), [joints])
  const mapped = useMemo(() => suggestMapping(joints, draft.map), [joints, draft.map])
  const lookup = (id: JointName) => mapped.find((j) => j.semantic === id)
  const missing = jointNames.filter((id) => !lookup(id))
  const ready =
    !!lookup('Hips') &&
    !!lookup('LeftUpperLeg') &&
    !!lookup('RightUpperLeg') &&
    ['Left', 'Right'].some((side) =>
      ['UpperLeg', 'LowerLeg', 'Foot'].every((part) => lookup((side + part) as JointName)),
    )
  const markers = draft.sockets
  const selected = lookup(slot)
  const choices = joints.filter(
    (j) => j.node === selected?.node || j.name.toLowerCase().includes(query.toLowerCase()),
  )
  function assign(node: number) {
    const map = draft.map?.filter((m) => m.semantic !== slot && (node < 0 || m.node !== node)) ?? []
    if (node !== -2) map.push({ semantic: slot, node })
    set({ ...draft, map })
  }
  return (
    <>
      <div className="lw-readings">
        <div>
          Humanoid joints
          <b>
            {mapped.length} / {jointNames.length}
          </b>
        </div>
        <small>
          {options.retarget
            ? 'Native motion replaces source playback for this occurrence.'
            : 'Source playback is unchanged until you apply a motion.'}
        </small>
      </div>
      <label className="pair">
        Motion
        <select
          aria-label="Retarget motion"
          value={draft.action}
          onChange={(e) => set({ ...draft, action: e.target.value as Retarget['action'] })}
        >
          {[
            'walk',
            'reach',
            'operator',
            'carry',
            'hoist',
            'receive',
            'idle',
            'crouch',
            'speak',
            'seated',
            'rest',
          ].map((key) => (
            <option key={key} value={key}>
              {key[0].toUpperCase() + key.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <details open={!ready}>
        <summary>Joint mapping · {missing.length} missing</summary>
        <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <div className="lw-rig" style={{ maxHeight: 158, overflow: 'auto' }}>
            {jointNames.map((id) => {
              const j = lookup(id)
              return (
                <button
                  key={id}
                  aria-pressed={slot === id}
                  title={j?.name}
                  onClick={() => {
                    pick(id)
                    filter('')
                  }}
                >
                  {id}
                  <small>
                    {!j ? 'Unmapped' : j.confidence === 1 ? 'Manual' : Math.round(100 * j.confidence) + '%'}
                  </small>
                </button>
              )
            })}
          </div>
          <input
            type="search"
            value={query}
            aria-label="Filter source bones"
            placeholder="Filter source bones"
            onChange={(e) => filter(e.currentTarget.value)}
          />
          <label>
            {slot}
            <select
              aria-label={'Map ' + slot}
              value={selected?.node ?? -1}
              onChange={(e) => assign(+e.target.value)}
            >
              <option value={-1}>Unmapped</option>
              {choices.map((j) => (
                <option key={j.node} value={j.node}>
                  {j.name} · #{j.node}
                </option>
              ))}
            </select>
          </label>
          <small>Suggestion · {base.find((j) => j.semantic === slot)?.name ?? 'None'}</small>
          <div className="row">
            <button onClick={() => assign(-2)}>Use suggestion</button>
            <button onClick={() => set({ ...draft, map: [] })}>Reset all</button>
          </div>
        </div>
      </details>
      <label className="pair">
        Heading
        <NumberField
          label="Target heading"
          value={draft.heading}
          suffix="°"
          min={-360}
          max={360}
          commit={(heading) => set({ ...draft, heading })}
        />
      </label>
      <label className="pair">
        Rate
        <NumberField
          label="Retarget rate"
          value={draft.speed}
          min={-4}
          max={4}
          step={0.05}
          commit={(speed) => set({ ...draft, speed })}
        />
      </label>
      <label className="pair">
        Offset
        <NumberField
          label="Retarget offset"
          value={draft.offset}
          suffix="s"
          min={-3600}
          max={3600}
          step={0.05}
          commit={(offset) => set({ ...draft, offset })}
        />
      </label>
      <Slider label="Weight" value={draft.weight} commit={(weight) => set({ ...draft, weight })} />
      <label className="tick">
        <input
          type="checkbox"
          checked={draft.inPlace}
          onChange={(e) => set({ ...draft, inPlace: e.currentTarget.checked })}
        />
        Walk in place
      </label>
      <label className="pair">
        Motion height
        <NumberField
          label="Source motion height"
          value={draft.height}
          suffix="mm"
          min={1500}
          max={2080}
          commit={(height) => set({ ...draft, height })}
        />
      </label>
      <label className="tick">
        <input
          type="checkbox"
          checked={!!markers}
          onChange={(e) => set({ ...draft, sockets: e.target.checked ? socketSchema.parse({}) : undefined })}
        />
        Match palms and soles
      </label>
      {markers ? (
        <>
          <small>
            Enter the right palm offset from the wrist with the arm straight down. X points right, Y forward,
            Z up. The left palm mirrors X.
          </small>
          {(['X', 'Y', 'Z'] as const).map((axis, i) => (
            <label key={axis} className="pair">
              Palm {axis}
              <NumberField
                label={'Right palm ' + axis}
                value={markers.palm[i]}
                suffix="mm"
                min={-400}
                max={400}
                commit={(value) => {
                  const palm: typeof markers.palm = [...markers.palm]
                  palm[i] = value
                  set({ ...draft, sockets: { ...markers, palm } })
                }}
              />
            </label>
          ))}
          <label className="pair">
            Stance
            <NumberField
              label="Contact stance"
              value={markers.stance}
              suffix="mm"
              min={-1500}
              max={1500}
              commit={(stance) => set({ ...draft, sockets: { ...markers, stance } })}
            />
          </label>
          <label className="tick">
            <input
              type="checkbox"
              checked={markers.ankle === undefined}
              onChange={(e) =>
                set({ ...draft, sockets: { ...markers, ankle: e.target.checked ? undefined : 90 } })
              }
            />
            Use rest ankle height
          </label>
          {markers.ankle !== undefined && (
            <label className="pair">
              Ankle
              <NumberField
                label="Ankle above sole"
                value={markers.ankle}
                suffix="mm"
                min={0}
                max={400}
                commit={(ankle) => set({ ...draft, sockets: { ...markers, ankle } })}
              />
            </label>
          )}
          <small>
            After applying, select Equipment in Playback. Run Contact check to find missed targets. Markers do
            not model finger closure or mesh contact.
          </small>
        </>
      ) : (
        ready && (
          <small>
            Uses normalized wrist and ankle targets. Enable palm and sole markers to connect equipment.
          </small>
        )
      )}
      {!ready && (
        <small className="warn">
          Assign Hips, both upper legs and at least one complete leg with its ankle.
        </small>
      )}
      {markers &&
        ready &&
        ['Left', 'Right'].map((side) =>
          ['UpperArm', 'LowerArm', 'Hand'].every((part) => lookup((side + part) as JointName)) ? null : (
            <small key={side} className="warn">
              {side} arm is incomplete. Its hand cannot be tested.
            </small>
          ),
        )}
      {options.retarget?.sockets && !markers && (
        <small className="warn">Applying without markers releases the equipment link.</small>
      )}
      <button
        className="secondary"
        disabled={!ready}
        onClick={() => onChange({ ...options, retarget: draft })}
      >
        Apply retargeted motion
      </button>
      {options.retarget && (
        <button className="secondary" onClick={() => onChange({ ...options, retarget: undefined })}>
          Restore source playback{options.retarget.sockets ? ' and release equipment' : ''}
        </button>
      )}
    </>
  )
}

export function RetargetControls(props: Props) {
  return (
    <Group title="Retarget motion" folded>
      <Mapping {...props} />
    </Group>
  )
}
