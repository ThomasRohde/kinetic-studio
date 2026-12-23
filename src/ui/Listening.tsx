import { hasSound, silence } from '../sound/schema'
import { useMemo, useSyncExternalStore } from 'react'
import { AudioLines, Volume2, VolumeX } from 'lucide-react'
import { IconButton } from './controls'
import { useStudio, short, humanize } from './state'
import type { Studio } from '../studio'
import type { Hit } from '../sound/events'
import './sound.css'

export function peakDb(value: number, precision = 1) {
  return (value > 0 ? short(20 * Math.log10(value), precision) : '−∞') + ' dB'
}
export function lineLevel(v: number) {
  return Math.max(0, Math.min(1, 1 + Math.log10(Math.max(1e-4, v)) / 3))
}
export function Meter() {
  const { sound } = useStudio()
  const values = useSyncExternalStore(sound.subscribe, sound.readMeter)
  return (
    <span
      className="stereo"
      title={'L ' + peakDb(values[0]) + ' · R ' + peakDb(values[1])}
      aria-label="Stereo output"
    >
      {values.map((v, i) => (
        <span key={i}>
          <i style={{ transform: 'scaleX(' + lineLevel(v) + ')' }} />
        </span>
      ))}
    </span>
  )
}
/** Listening to a project without sound works, so say why nothing plays. */
export function enableSound(s: Studio) {
  return s.run(async () => {
    await s.sound.enable()
    if (!hasSound(s.doc)) s.message(silence(s.doc) + ' Choose a part and add a voice in Sound.')
  })
}
export function Listen() {
  const s = useStudio(),
    a = s.sound
  const active = a.enabled && a.contextState === 'running'
  return (
    <div className="listen">
      <IconButton
        icon={active ? Volume2 : VolumeX}
        label={active ? 'Mute sound' : 'Enable sound'}
        active={active}
        onClick={() => (active ? a.disable() : void enableSound(s))}
      />
      <button
        className="showSound"
        aria-label="Open sound mixer"
        title={a.error || (a.busy ? 'Preparing soundtrack…' : (silence(s.doc) ?? 'Sound mixer'))}
        onClick={() => s.inspect('sound')}
      >
        <Meter />
      </button>
    </div>
  )
}
export function jump(s: Studio, event: Hit) {
  const index = s.sound.summary?.hits.indexOf(event)
  if (index === undefined || index < 0) return
  s.view.control({ time: event.time, playing: false })
  s.sound.selectedEvent = index
  s.select(event.strikes[0].sourceId)
  s.inspect('sound')
}
export function hitTitle(s: Studio, event: Hit) {
  const contact = event.contact
  const name = (id: string) => s.doc.nodes.find((n) => n.id === id)?.name ?? id
  return [
    short(event.time, 4) + ' s',
    contact
      ? name(contact.a) + ' × ' + name(contact.b)
      : humanize(event.kind) +
        (event.marker ? ' / ' + event.marker : '') +
        ' · ' +
        name(event.strikes[0].sourceId),
    ...event.strikes.map((v) => short(v.hz, 1) + ' Hz'),
  ].join(' · ')
}
export function SoundLane({ only }: { only: boolean }) {
  const s = useStudio(),
    score = s.sound.summary,
    ids = only ? s.doc.selection : undefined,
    duration = s.doc.timeline.duration
  const paths = useMemo(() => {
    const pos = (t: number) => short((1000 * t) / duration, 2)
    const hits = (score?.hits ?? []).filter(
      (h) =>
        !ids ||
        h.strikes.some((t) => ids.includes(t.sourceId)) ||
        (h.contact && [h.contact.a, h.contact.b].some((id) => ids.includes(id))),
    )
    let contact = '',
      tone = '',
      support = ''
    for (const h of hits) {
      const y = short(20 - Math.min(16, 3 + 12 * Math.sqrt(Math.max(...h.strikes.map((v) => v.strength)))), 2)
      const mark = 'M' + pos(h.time) + ' 21V' + y
      if (h.strikes.some((v) => v.pitched)) tone += mark
      else contact += mark
    }
    for (const stream of score?.streams ?? [])
      if (!ids || ids.includes(stream.sourceId)) support += 'M' + pos(stream.time) + ' 23H' + pos(stream.end)
    return { hits, tone, contact, support }
  }, [ids, duration, score])
  if (!hasSound(s.doc)) return null
  const { hits, tone, contact, support } = paths
  const nearest = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect(),
      t = (duration * (e.clientX - r.left)) / r.width
    if (!hits.length) return
    let lo = 0,
      hi = hits.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (hits[mid].time < t) lo = mid + 1
      else hi = mid
    }
    return lo && Math.abs(hits[lo - 1].time - t) < Math.abs(hits[lo].time - t) ? hits[lo - 1] : hits[lo]
  }
  return (
    <div className="trackRow soundTrack">
      <div className="trackName">
        <button onClick={() => s.inspect('sound')}>
          <AudioLines />
          <span>Sound</span>
          <small>{s.sound.error ? 'Review' : s.sound.busy ? 'Mixing…' : hits.length + ' hits'}</small>
        </button>
      </div>
      <div className="lane">
        <button
          className="soundLane"
          aria-label="Inspect sound event"
          title="Select a strike"
          onMouseMove={(e) => {
            const h = nearest(e)
            if (h) e.currentTarget.title = hitTitle(s, h)
          }}
          onClick={(e) => {
            const h = e.detail ? nearest(e) : (hits.find((v) => v.time >= s.view.timeline().time) ?? hits[0])
            if (h) jump(s, h)
            else s.inspect('sound')
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.stopPropagation()
              e.preventDefault()
              const t = s.view.timeline().time
              const h =
                e.key === 'ArrowRight'
                  ? (hits.find((v) => v.time > t + 0.000001) ?? hits[0])
                  : (hits.findLast((v) => v.time < t - 0.000001) ?? hits.at(-1))
              if (h) jump(s, h)
            }
          }}
        >
          <svg viewBox="0 0 1000 26" preserveAspectRatio="none" aria-hidden="true">
            <path d={support} stroke="#7ee6d099" strokeWidth="2" />
            <path d={contact} stroke="#6ae4c4a8" />
            <path d={tone} stroke="#f7c879" strokeWidth="2" />
          </svg>
        </button>
      </div>
    </div>
  )
}
