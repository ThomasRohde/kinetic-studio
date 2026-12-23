import { resolvedMaterial } from '../core/materials'
import { useState } from 'react'
import {
  Copy,
  ClipboardPaste,
  Play,
  RotateCcw,
  Trash2,
  Music2,
  Link2,
  Unlink2,
  AudioWaveform,
} from 'lucide-react'
import { type AcousticSource, type SoundPatch, type Preset, presets, voiceFields } from '../sound/schema'
import { frequency, sourceFor, profileOf, tune, scales } from '../sound/author'
import { materials } from '../sound/materials'
import { useStudio, short } from './state'
import { IconButton, Group, Slider, TextField, NumberField } from './controls'
import { SoundBindings, asNote } from './SoundBindings'
import { Recordings } from './Recordings'
import { SoundStatus, MixPanel, SoundtrackPanel, LoopSection, EventList, Trace } from './SoundMixer'

type Change = (p: SoundPatch | null, replace?: boolean) => unknown
const overrides = Object.fromEntries(Object.keys(voiceFields.shape).map((k) => [k, null]))
function suggest(name: string, finish?: { metalness: number; transmission?: number } | null): Preset {
  if ((finish?.transmission ?? 0) > 0.3 || /glass|crystal|marble/i.test(name)) return 'glass'
  if (/wood|walnut|oak/i.test(name)) return 'hardwood'
  if (/steel|alloy|shaft/i.test(name)) return 'steel'
  if (/ceramic|ivory/i.test(name)) return 'ceramic'
  if (/copper/i.test(name)) return 'copper'
  if (/brass|gold|bronze/i.test(name)) return 'brass'
  return (finish?.metalness ?? 1) > 0.55 ? 'brass' : 'hardwood'
}

function Profiles({ source, change }: { source: AcousticSource; change: Change }) {
  const s = useStudio()
  const profiles = s.doc.sound?.profiles ?? []
  const [name, edit] = useState(source.profile ?? '')
  const existing = profiles.find((p) => p.id === name)
  const count = s.doc.sound?.sources.filter((v) => v.profile === name).length
  const use = (profile: string) => {
    if (profile) change({ ...overrides, profile })
    else change({ profile: null, ...profileOf(source) })
  }
  const save = () =>
    s.edit(
      [
        { op: 'acousticProfile', id: name, patch: profileOf(source) },
        { op: 'sound', ids: s.doc.selection, patch: { ...overrides, profile: name } },
      ],
      existing ? 'Update shared sound' : 'Share sound',
    )
  return (
    <Group
      title="Shared voice"
      folded
      aside={source.profile ? <small className="info">{source.profile}</small> : undefined}
    >
      <label className="pair">
        <span>Use</span>
        <select
          aria-label="Shared voice"
          value={source.profile ?? ''}
          onChange={(e) => {
            edit(e.target.value)
            use(e.target.value)
          }}
        >
          <option value="">Local</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id}
            </option>
          ))}
        </select>
      </label>
      {source.profile && (
        <div className="soundControls">
          <button className="secondary" onClick={() => use(source.profile!)}>
            Clear overrides
          </button>
          <IconButton icon={Unlink2} label="Detach shared voice" onClick={() => use('')} />
        </div>
      )}
      <input
        type="text"
        aria-label="Voice ID"
        value={name}
        onChange={(e) => edit(e.target.value)}
        maxLength={96}
        placeholder="Voice ID, e.g. bells"
      />
      <div className="soundControls">
        <button className="secondary" disabled={!name} onClick={save}>
          <Link2 />
          {existing ? 'Update voice · ' + count : 'Share current voice'}
        </button>
        {existing && (
          <IconButton
            icon={Trash2}
            label="Delete unused voice"
            disabled={!!count}
            onClick={() => s.edit([{ op: 'acousticProfile', id: name, patch: null }], 'Delete voice')}
          />
        )}
      </div>
      <small>
        Shares tone and tuning. Changes on an object override the shared values. Levels and triggers stay
        local.
      </small>
    </Group>
  )
}

function Scale() {
  const s = useStudio(),
    [root, setRoot] = useState('C4'),
    [scale, choose] = useState<keyof typeof scales>('pentatonic'),
    [taper, check] = useState(true)
  return (
    <Group title="Tune selection" aside={<Music2 />}>
      <div className="soundControls">
        <TextField label="Root note" value={root} commit={setRoot} />
        <select
          aria-label="Scale"
          value={scale}
          onChange={(e) => choose(e.target.value as keyof typeof scales)}
        >
          <option value="pentatonic">Major pentatonic</option>
          <option value="major">Major</option>
          <option value="minor">Minor</option>
        </select>
      </div>
      <label className="soundCheck">
        <input type="checkbox" checked={taper} onChange={(e) => check(e.target.checked)} />
        Longer decay on low notes
      </label>
      <button
        className="secondary"
        onClick={() =>
          s.run(async () => {
            const base = voiceFields.parse({ note: asNote(root) }).note
            await s.store.apply(tune(s.doc.selection, scale, base, {}, taper), {
              ...s.stamp,
              label: 'Tune ' + scale + ' scale',
            })
          })
        }
      >
        Tune in selection order
      </button>
    </Group>
  )
}

function Voice({ source, change }: { source: AcousticSource; change: Change }) {
  const s = useStudio(),
    a = s.sound,
    ids = s.doc.selection
  const all = ids.map((id) => sourceFor(s.doc, id))
  const different = (k: keyof AcousticSource) => all.some((v) => v?.[k] !== source[k])
  const preset = source.preset ?? 'brass',
    m = materials[preset]
  const voice = a.summary?.voices.find((v) => v.settings.targetId === source.targetId)
  const decay = source.decay ?? (voice?.body.decay ?? m.decay) * 2 ** (3 * (source.damping ?? 0))
  const hz =
    (source.note ? frequency(source.note) : (voice?.body.baseHz ?? m.hz)) * 2 ** ((source.pitch ?? 0) / 12)
  function adjust(
    key:
      | 'brightness'
      | 'hardness'
      | 'harmonicity'
      | 'velocity'
      | 'roughness'
      | 'strike'
      | 'damping'
      | 'impact'
      | 'roll'
      | 'slip',
    label: string,
    fallback: number,
    max = 1,
  ) {
    const value = source[key] ?? fallback
    if (different(key))
      return (
        <label className="pair">
          <span>{label}</span>
          <NumberField
            label={label}
            mixed
            value={value}
            min={0}
            step={0.01}
            max={max}
            commit={(v) => change({ [key]: v })}
          />
        </label>
      )
    return <Slider label={label} value={value} max={max} commit={(v) => change({ [key]: v })} />
  }
  return (
    <>
      <Group
        title="Acoustic material"
        aside={
          <div className="soundTools">
            <IconButton
              label="Copy sound"
              icon={Copy}
              onClick={() => {
                const { targetId, ...copy } = s.doc.sound!.sources.find(
                  (v) => v.targetId === source.targetId,
                )!
                a.clipboard = copy
                s.message('Sound copied')
              }}
            />
            <IconButton
              label="Paste sound"
              icon={ClipboardPaste}
              disabled={!a.clipboard}
              onClick={() => change(a.clipboard!, true)}
            />
            <IconButton
              label="Reset sound to preset"
              icon={RotateCcw}
              onClick={() => change({ preset }, true)}
            />
            <IconButton label="Remove sound" icon={Trash2} onClick={() => change(null)} />
          </div>
        }
      >
        <div className="soundTitle">
          <strong title={s.selected!.name}>
            {ids.length > 1 ? ids.length + ' selected' : s.selected!.name}
          </strong>
          <button
            className="switch"
            aria-label="Mute selection"
            aria-pressed={!!source.mute}
            onClick={() => change({ mute: !source.mute })}
          >
            Mute
          </button>
          <button
            className="switch"
            aria-label="Solo selection"
            aria-pressed={!!source.solo}
            onClick={() => change({ solo: !source.solo })}
          >
            Solo
          </button>
        </div>
        <div className="soundControls">
          <select
            aria-label="Acoustic material"
            value={different('preset') ? '' : preset}
            onChange={(e) => change({ preset: e.target.value as Preset })}
          >
            <option disabled value="">
              Mixed
            </option>
            {presets.map((k) => (
              <option value={k} key={k}>
                {materials[k].name}
              </option>
            ))}
          </select>
          <button
            className="secondary"
            disabled={!!source.mute || !!s.doc.sound?.mix?.mute}
            title="Audition current sound"
            onClick={() =>
              s.run(async () => {
                await a.enable()
                await a.audition(source.targetId)
              })
            }
          >
            <Play />
            Strike
          </button>
        </div>
        {different('gain') ? (
          <label className="pair">
            <span>Gain</span>
            <NumberField
              label="Gain"
              value={source.gain ?? 0}
              mixed
              min={-80}
              max={12}
              suffix="dB"
              commit={(gain) => change({ gain })}
            />
          </label>
        ) : (
          <Slider
            label="Gain"
            min={-80}
            max={12}
            step={0.5}
            suffix=" dB"
            value={source.gain ?? 0}
            commit={(gain) => change({ gain })}
          />
        )}
        <label className="pair">
          <span>Note or Hz</span>
          <div className="soundControls">
            <TextField
              label="Note or frequency"
              value={different('note') ? 'Mixed' : String(source.note ?? 'Auto')}
              commit={(v) => change({ note: v.toLowerCase() === 'auto' ? null : asNote(v) })}
            />
            <IconButton
              label="Use natural pitch"
              icon={RotateCcw}
              disabled={!all.some((v) => v?.note)}
              onClick={() => change({ note: null, pitch: null })}
            />
          </div>
        </label>
        <div className="soundControls">
          <NumberField
            label="Fine pitch"
            value={source.pitch ?? 0}
            min={-36}
            max={36}
            mixed={different('pitch')}
            step={0.01}
            prefix="Pitch"
            suffix="st"
            commit={(pitch) => change({ pitch })}
          />
          <NumberField
            label="Decay time"
            value={decay}
            min={0.014}
            max={7}
            mixed={different('decay')}
            step={0.01}
            prefix="Decay"
            suffix="s"
            commit={(decay) => change({ decay })}
          />
        </div>
        {ids.length === 1 && (
          <small className="resonance">
            {source.note ? 'Tuned' : 'Natural'} · {short(Math.min(9500, Math.max(24, hz)), 1)} Hz ·{' '}
            {short(voice?.body.decay ?? decay, 2)} s decay
          </small>
        )}
      </Group>
      {ids.length > 1 && <Scale />}
      <Group title="Contact response" folded>
        {adjust('impact', 'Impact', 1, 4)}
        {adjust('roll', 'Rolling', 0.6, 4)}
        {adjust('slip', 'Sliding', 0.5, 4)}
        <label className="pair">
          <span>Threshold</span>
          <NumberField
            label="Impact threshold"
            mixed={different('threshold')}
            value={source.threshold ?? 74}
            min={0}
            max={100000}
            suffix="mm/s"
            commit={(threshold) => change({ threshold })}
          />
        </label>
        {adjust('velocity', 'Velocity', 0.84)}
      </Group>
      <Group title="Resonance" folded>
        {adjust('hardness', 'Hardness', m.hard)}
        {adjust('brightness', 'Brightness', m.bright)}
        {adjust('damping', 'Damping', 0)}
        {adjust('roughness', 'Roughness', m.rough)}
        {adjust('harmonicity', 'Harmonicity', 0)}
        {adjust('strike', 'Strike point', 0.42)}
        <button className="secondary" onClick={() => change({ strike: null })}>
          Use contact position
        </button>
      </Group>
      {s.selected?.living &&
        (s.selected.living.kind !== 'model' || s.selected.living.options.retarget?.sockets) && (
          <Group title="Movement sound">
            <label className="soundCheck">
              <input
                type="checkbox"
                checked={source.foley !== false}
                onChange={(e) => change({ foley: e.target.checked })}
              />
              Follow contacts and wind
            </label>
            {s.selected.living.kind === 'model' && (
              <small>Follows action cues at target markers. Use Contact check to verify alignment.</small>
            )}
            {(s.selected.living.kind === 'person' || s.selected.living.kind === 'model') && (
              <label className="pair">
                Boot surface
                <select
                  aria-label="Boot surface"
                  value={source.ground ?? ''}
                  onChange={(e) =>
                    change({
                      ground: e.target.value ? (e.target.value as 'steel' | 'grass' | 'gravel') : null,
                    })
                  }
                >
                  <option value="">Follow action</option>
                  <option value="steel">Steel</option>
                  <option value="gravel">Gravel</option>
                  <option value="grass">Grass</option>
                </select>
              </label>
            )}
            <small>
              Enable sound to build the event list. Select an onset in Sound events to inspect the pose.
            </small>
          </Group>
        )}
      <SoundBindings source={source} change={change} />
      <Profiles source={source} change={change} />
    </>
  )
}
function AddSource({ change }: { change: Change }) {
  const s = useStudio(),
    active = s.selected!
  const [preset, pick] = useState(suggest(active.name, resolvedMaterial(s.doc, active)))
  return (
    <Group title={s.doc.selection.length === 1 ? 'Acoustic material' : s.doc.selection.length + ' selected'}>
      <div className="soundTitle">
        <strong>{active.name}</strong>
      </div>
      <div className="soundControls">
        <select
          aria-label="Acoustic material"
          value={preset}
          onChange={(e) => pick(e.target.value as Preset)}
        >
          {presets.map((k) => (
            <option key={k} value={k}>
              {materials[k].name}
            </option>
          ))}
        </select>
        <button
          className="secondary"
          disabled={!!s.doc.sound?.mix?.mute}
          onClick={() =>
            s.run(async () => {
              await s.sound.enable()
              await s.sound.audition(active.id, { targetId: active.id, preset })
            })
          }
        >
          <Play />
          Strike
        </button>
      </div>
      <button className="primary" onClick={() => change({ preset })}>
        <AudioWaveform />
        Assign sound
      </button>
      {s.sound.clipboard && (
        <button className="secondary" onClick={() => change(s.sound.clipboard!, true)}>
          <ClipboardPaste />
          Paste sound
        </button>
      )}
      <small>Strike to preview, then assign to hear impacts. Add a trigger for animated parts.</small>
    </Group>
  )
}
export function SoundPanel() {
  const s = useStudio(),
    ids = s.doc.selection,
    source = s.selected && sourceFor(s.doc, s.selected.id)
  const change: Change = (patch, replace) =>
    s.edit([{ op: 'sound', ids, patch, replace }], patch ? 'Edit sound' : 'Remove sound')
  const samples = <Recordings source={source} change={change} />
  return (
    <div className="soundPanel">
      <SoundStatus />
      <Trace />
      {s.sound.picking && samples}
      {source ? (
        <Voice source={source} change={change} />
      ) : s.selected ? (
        <AddSource change={change} />
      ) : (
        <div className="fields block">
          <small>Choose a part to assign its sound, or click a strike on the timeline to trace it.</small>
        </div>
      )}
      {s.selected && !s.sound.picking && samples}
      <MixPanel />
      <EventList />
      <SoundtrackPanel />
      <LoopSection />
      {!s.selected && !s.sound.picking && samples}
    </div>
  )
}
