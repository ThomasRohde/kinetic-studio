import { useState } from 'react'
import { VolumeX, Volume2, ChevronLeft, ChevronRight, AudioLines, X, Repeat2, ListMusic } from 'lucide-react'
import { usePlayback, useStudio, short, humanize } from './state'
import { Group, IconButton, NumberField, Slider } from './controls'
import { Meter, peakDb, jump, lineLevel, hitTitle } from './Listening'
import type { AcousticSource, Mix } from '../sound/schema'

export function SoundStatus() {
  const s = useStudio(),
    a = s.sound
  const enabled = a.enabled && a.contextState === 'running'
  const mute = s.doc.sound?.mix?.mute
  return (
    <div className="fields block acousticHead">
      <div className="soundBar">
        <div className="soundTitle">
          <AudioLines />
          <strong>Acoustics</strong>
        </div>
        <button
          className={enabled ? 'secondary' : 'primary'}
          onClick={() => (enabled ? a.disable() : void s.run(a.enable))}
        >
          {enabled ? <Volume2 /> : <VolumeX />}
          {enabled ? 'Mute sound' : 'Enable sound'}
        </button>
      </div>
      <div className="meterRow">
        <Meter />
        <small>
          {a.busy
            ? 'Mixing…'
            : mute
              ? 'Mix muted'
              : !enabled
                ? 'Listening off'
                : a.playing
                  ? 'Live stereo'
                  : 'Listening'}
        </small>
      </div>
      {a.error && (
        <small className="warn" role="status">
          {a.error}
        </small>
      )}
      {a.summary?.warnings.map((w) => (
        <small className="warn" key={w}>
          {w}
        </small>
      ))}
      {a.pcm && a.pcm.over > 0 && (
        <small className="warn">
          {a.pcm.over} frames over full scale before limiting. Lower the master gain to ease limiting.
        </small>
      )}
      {s.simulation.previewing && (
        <small className="info">Listening to the preview. Bake to keep physical sounds.</small>
      )}
    </div>
  )
}

export function Trace() {
  const s = useStudio(),
    a = s.sound,
    index = a.selectedEvent
  if (index === undefined || !a.summary) return null
  const h = a.summary.hits[index]
  if (!h) return null
  const name = (id: string) => s.doc.nodes.find((n) => n.id === id)?.name ?? id
  const c = h.contact
  const sources = c
    ? [c.a, c.b]
    : [...new Set([...h.strikes.map((v) => v.sourceId), ...(h.partner ? [h.partner] : [])])]
  const step = (delta: number) => {
    const hits = a.summary!.hits
    jump(s, hits[(index + delta + hits.length) % hits.length])
  }
  return (
    <div className="fields block contactReadout">
      <div className="soundBar">
        <strong>
          {humanize(h.kind)} · {short(h.time, 4)} s
        </strong>
        <div className="soundTools">
          <IconButton icon={ChevronLeft} label="Previous sound event" onClick={() => step(-1)} />
          <IconButton icon={ChevronRight} label="Next sound event" onClick={() => step(1)} />
          <IconButton
            icon={X}
            label="Close sound event"
            onClick={() => {
              a.selectedEvent = undefined
              s.notify()
            }}
          />
        </div>
      </div>
      {sources.map((id) => (
        <div className="hitInfo" key={id}>
          <button title={name(id)} onClick={() => s.select(id)}>
            {name(id)}
          </button>
          {h.strikes
            .filter((v) => v.sourceId === id)
            .map((v) => (
              <b key={v.hz}>{short(v.hz, 1)} Hz</b>
            ))}
        </div>
      ))}
      {c && (
        <small>
          Step {c.tick} · {short(c.approach, 1)} mm/s · {short(c.impulse, 3)} mN·s
        </small>
      )}
      <small>World {h.point.map((n) => short(n, 1)).join(' / ')} mm</small>
    </div>
  )
}

function ChannelLevels({ sources }: { sources: AcousticSource[] }) {
  const s = useStudio(),
    v = usePlayback(),
    pcm = s.sound.pcm
  const names = new Map(s.doc.nodes.map((n) => [n.id, n.name]))
  const channels = new Map(pcm?.channels.map((c) => [c.id, c]))
  return (
    <div className="mixChannels">
      {sources.map(({ targetId: id, mute, solo }) => {
        const channel = channels.get(id)
        const value = channel && s.sound.playing ? (channel.levels[Math.floor(v.time * 25)] ?? 0) : 0
        const name = names.get(id)!
        return (
          <div className="mixChannel" key={id}>
            <button
              title={name + ' · ' + (channel ? 'peak ' + peakDb(channel.peak) : 'no signal')}
              aria-label={'Inspect ' + name}
              aria-pressed={s.doc.selection.includes(id)}
              onClick={() => {
                s.sound.selectedEvent = undefined
                s.select(id)
              }}
            >
              <span>{name}</span>
              <span className="channelMeter">
                <i style={{ transform: 'scaleX(' + lineLevel(value) + ')' }} />
              </span>
            </button>
            <button
              className="switch"
              aria-label={'Mute ' + name}
              title={'Mute ' + name}
              aria-pressed={!!mute}
              onClick={() => s.edit([{ op: 'sound', ids: [id], patch: { mute: !mute } }], 'Mute source')}
            >
              M
            </button>
            <button
              className="switch"
              aria-label={'Solo ' + name}
              title={'Solo ' + name}
              aria-pressed={!!solo}
              onClick={() => s.edit([{ op: 'sound', ids: [id], patch: { solo: !solo } }], 'Solo source')}
            >
              S
            </button>
          </div>
        )
      })}
    </div>
  )
}
function Channels({ sources }: { sources: AcousticSource[] }) {
  const [page, setPage] = useState(0)
  const index = Math.min(page, Math.max(0, Math.ceil(sources.length / 16) - 1))
  return (
    <>
      <ChannelLevels sources={sources.slice(index * 16, index * 16 + 16)} />
      {sources.length > 16 && (
        <div className="soundBar">
          <IconButton
            label="Previous channels"
            icon={ChevronLeft}
            disabled={!index}
            onClick={() => setPage(index - 1)}
          />
          <small>
            {index * 16 + 1}–{Math.min(sources.length, (index + 1) * 16)} of {sources.length}
          </small>
          <IconButton
            label="Next channels"
            icon={ChevronRight}
            disabled={(index + 1) * 16 >= sources.length}
            onClick={() => setPage(index + 1)}
          />
        </div>
      )}
    </>
  )
}
export function MixPanel() {
  const s = useStudio(),
    a = s.sound,
    all = s.doc.sound?.sources ?? [],
    mix = s.doc.sound?.mix ?? {}
  const update = (patch: Mix) => s.edit([{ op: 'mix', patch }], 'Adjust mix')
  return (
    <Group title="Mixer" folded={!!s.selected} aside={<small>{all.length} sources</small>}>
      <Slider
        label="Master"
        min={-60}
        max={12}
        step={0.5}
        suffix=" dB"
        value={mix.gain ?? -1.5}
        commit={(gain) => update({ gain })}
      />
      <Slider label="Room" value={mix.room ?? 0.22} commit={(room) => update({ room })} />
      <Slider label="Stereo" value={mix.spatial ?? 0.95} commit={(spatial) => update({ spatial })} />
      <label className="soundCheck">
        <input type="checkbox" checked={!!mix.mute} onChange={(e) => update({ mute: e.target.checked })} />
        Mute mix, including exports
      </label>
      {a.pcm && (
        <small>
          Peak {peakDb(a.pcm.peak)} · {a.pcm.maxVoices} voices · {Math.round(a.ms)} ms
          {!!a.pcm.compressedFrames && (
            <span title="Stereo sample frames above the limiter knee before output">
              {' · Limiter active for ' + short((a.pcm.compressedFrames / a.pcm.rate) * 1000, 2) + ' ms'}
            </span>
          )}
        </small>
      )}
      {all.length > 0 && <Channels sources={all} />}
    </Group>
  )
}

export function LoopSection() {
  const s = useStudio(),
    { duration, loop, loopRange } = s.doc.timeline
  const [start, end] = loopRange ?? [0, duration]
  const edit = (loopRange: [number, number] | null) =>
    s.edit([{ op: 'timeline', patch: { loopRange, loop: !!loopRange || loop } }], 'Set playback loop')
  return (
    <Group title="Loop section" folded={!loopRange} aside={<Repeat2 />}>
      <div className="soundControls">
        <NumberField
          label="Loop start"
          prefix="In"
          suffix="s"
          value={start}
          min={0}
          step={0.01}
          max={end - 0.02}
          commit={(v) => edit([v, end])}
        />
        <NumberField
          label="Loop end"
          prefix="Out"
          suffix="s"
          value={end}
          min={start + 0.02}
          max={duration}
          step={0.01}
          commit={(v) => edit([start, v])}
        />
        <IconButton icon={X} label="Clear loop section" disabled={!loopRange} onClick={() => edit(null)} />
      </div>
      <div className="soundControls">
        <button className="secondary" onClick={() => edit([s.view.timeline().time, end])}>
          Mark in
        </button>
        <button className="secondary" onClick={() => edit([start, s.view.timeline().time])}>
          Mark out
        </button>
      </div>
      <small>Applies during playback. Export uses the full timeline.</small>
    </Group>
  )
}
export function EventList() {
  const s = useStudio(),
    hits = s.sound.summary?.hits ?? []
  const [only, filter] = useState(!!s.selected),
    [page, set] = useState(0)
  const filtered = only
    ? hits.filter(
        (h) =>
          h.strikes.some((t) => s.doc.selection.includes(t.sourceId)) ||
          (h.contact && [h.contact.a, h.contact.b].some((id) => s.doc.selection.includes(id))),
      )
    : hits
  const index = Math.min(page, Math.max(0, Math.ceil(filtered.length / 12) - 1))
  return (
    <Group title="Sound events" folded aside={<ListMusic />}>
      <label className="soundCheck">
        <input
          type="checkbox"
          checked={only}
          onChange={(e) => {
            set(0)
            filter(e.target.checked)
          }}
        />
        Selection only · {filtered.length} strikes
      </label>
      <div className="contactTable">
        {filtered.slice(index * 12, (index + 1) * 12).map((h, i) => (
          <button key={i} title={hitTitle(s, h)} onClick={() => jump(s, h)}>
            <span>{hitTitle(s, h).split(' · ')[1]}</span>
            <small>{short(h.time, 3)} s</small>
          </button>
        ))}
      </div>
      {filtered.length > 12 && (
        <div className="soundBar">
          <IconButton
            label="Earlier strikes"
            icon={ChevronLeft}
            disabled={!index}
            onClick={() => set(index - 1)}
          />
          <small>
            Page {index + 1} of {Math.ceil(filtered.length / 12)}
          </small>
          <IconButton
            label="Later strikes"
            icon={ChevronRight}
            disabled={(index + 1) * 12 >= filtered.length}
            onClick={() => set(index + 1)}
          />
        </div>
      )}
    </Group>
  )
}
