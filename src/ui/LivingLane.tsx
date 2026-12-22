import { useMemo, useState, type PointerEvent } from 'react'
import { Clapperboard, Wind, PersonStanding, Cog, Layers } from 'lucide-react'
import { useStudio, humanize, short } from './state'
import { gaitBands, type Lane } from '../living/schedule'
import { nodeIcon } from './icons'
import { roundTime } from './tracks'
const icons = { cast: PersonStanding, weather: Wind, strip: Layers, machine: Cog, lens: Clapperboard }
export function LivingLane({ row, seek }: { row: Lane; seek: (e: PointerEvent<HTMLDivElement>) => void }) {
  const s = useStudio(),
    doc = s.doc,
    { duration, fps } = doc.timeline,
    node = doc.nodes.find((n) => n.id === row.id)
  const [delta, drag] = useState(0)
  const phases = useMemo(
    () =>
      node?.living?.kind === 'herd' || node?.living?.kind === 'animal'
        ? gaitBands(node, row.end)
        : row.periods,
    [node, row],
  )
  const percent = (n: number) => Math.max(0, Math.min(100, (n * 100) / duration)) + '%'
  const select = () => {
    if (row.role === 'lens') s.show('shots')
    else if (row.role === 'weather') s.show('weather')
    else {
      s.select(row.id)
      s.inspect('object')
    }
  }
  const change = (t: number) => {
    const r = node?.living
    if (!row.strip || r?.kind !== 'person') return
    if (!s.doc.nodes.includes(node!)) return s.message('The clip changed. Try moving it again.', true)
    const start = Math.min(Math.max(0, duration - (row.end - row.start)), Math.max(0, roundTime(t, fps)))
    if (start === row.start) return
    const strips = r.options.strips?.map((c) => (c.id !== row.strip ? c : { ...c, start }))
    void s.patch(row.id, { living: { ...r, options: { ...r.options, strips } } }, 'Move ' + row.name)
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !row.strip) return
    e.stopPropagation()
    const b = e.currentTarget,
      x = e.clientX,
      width = b.parentElement!.getBoundingClientRect().width
    let desired = row.start
    b.setPointerCapture(e.pointerId)
    b.onpointermove = (event) => {
      desired = Math.max(
        0,
        Math.min(
          duration - row.end + row.start,
          roundTime(row.start + (duration * (event.clientX - x)) / width, fps),
        ),
      )
      drag(desired - row.start)
    }
    b.onpointercancel = () => {
      desired = row.start
    }
    b.onlostpointercapture = () => {
      b.onpointermove = b.onlostpointercapture = b.onpointercancel = null
      change(desired)
      drag(0)
    }
  }
  const jump = (t: number) => s.view.control({ time: Math.min(duration, t), playing: false })
  const Icon = row.role === 'cast' && node ? nodeIcon(node) : icons[row.role]
  const span = (start: number, end: number) => ({
    left: percent(start + delta),
    right: percent(duration - end - delta),
  })
  return (
    <div
      className={
        'trackRow liveTrack ' +
        row.role +
        (row.muted ? ' muted' : '') +
        (doc.selection.includes(row.id) ? ' current' : '')
      }
    >
      <div className="trackName">
        <button title={row.name + ' · ' + row.label} onClick={select}>
          <Icon />
          <span>{row.name}</span>
          <small>{humanize(row.label)}</small>
        </button>
      </div>
      <div className="lane liveBand" onPointerDown={seek}>
        {row.strip ? (
          <button
            type="button"
            className="liveClip"
            style={span(row.start, row.end)}
            title={row.name + ' · ' + short(row.start + delta, 2) + ' s · Drag to move or use arrow keys'}
            aria-label={'Move ' + row.name}
            onPointerDown={move}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
                e.stopPropagation()
                e.preventDefault()
                change(row.start + ((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1)) / fps)
              }
            }}
            onDoubleClick={select}
          >
            {row.name}
          </button>
        ) : (
          <span className="baseBand" style={span(row.start, row.end)} />
        )}
        {phases
          .slice(0, 128)
          .filter((p) => p.start < duration)
          .map((p, i) => (
            <button
              key={i}
              style={{
                ...span(p.start, p.end),
                ...(phases.some((q, k) => k !== i && q.end > p.start && q.start < p.end)
                  ? { height: '10px', top: i % 2 ? 14 : 3 }
                  : {}),
              }}
              className="liveInterval"
              aria-label={p.name + ' at ' + short(p.start, 3) + ' seconds'}
              title={p.name + ' · ' + short(p.start, 2) + ' – ' + short(p.end, 2) + ' s'}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => jump(p.start + delta)}
            >
              {row.role === 'lens' ? (
                <>
                  <span className="cutIndex" aria-hidden>
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="cutName">{p.name.replace(/^\d+\s*\/\s*/, '')}</span>
                </>
              ) : (
                <span>{humanize(p.name)}</span>
              )}
            </button>
          ))}
        {row.markers.slice(0, 128).map((e, i) => (
          <button
            className="liveCue"
            key={i}
            style={{ left: percent(e.time + delta) }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => jump(e.time + delta)}
            aria-label={e.name + ' at ' + short(e.time, 3) + ' seconds'}
            title={e.name + ' · ' + short(e.time, 3) + ' s'}
          />
        ))}
      </div>
    </div>
  )
}
