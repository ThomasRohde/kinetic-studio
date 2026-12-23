import { hasSound } from '../sound/schema'
import { LivingLane } from './LivingLane'
import { livingRows } from '../living/schedule'
import { resolvedMaterial } from '../core/materials'
import { memo, useMemo, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Repeat2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Activity,
  PanelBottomClose,
  DiamondPlus,
  Camera,
  Eye,
  EyeOff,
  Clapperboard,
  Layers,
} from 'lucide-react'
import { usePlayback, useStudio, short, humanize } from './state'
import { IconButton, Menu, NumberField } from './controls'
import { motions, motionNames } from './icons'
import { editKey, insertKeys, roundTime } from './tracks'
import type { Motion } from '../core'
import { returnTime } from '../core/keys'
import type { Studio } from '../studio'
import { Listen, SoundLane } from './Listening'

export function play(s: Studio) {
  const { playing } = s.view.timeline()
  s.view.control({ playing: !playing })
}
export function step(s: Studio, dir: number) {
  const fps = s.doc.timeline.fps
  s.view.control({ playing: false, time: (Math.round(s.view.timeline().time * fps) + dir) / fps })
}
function Transport() {
  const s = useStudio(),
    v = usePlayback(),
    doc = s.doc
  const { duration, fps, loop } = doc.timeline
  const patch = (part: Partial<typeof doc.timeline>) =>
    s.edit([{ op: 'timeline', patch: part }], 'Edit timeline')
  return (
    <div className="transport">
      <IconButton
        icon={SkipBack}
        label="Start (Home)"
        onClick={() => s.view.control({ time: 0, playing: false })}
      />
      <IconButton icon={ChevronLeft} label="Previous frame (←)" onClick={() => step(s, -1)} />
      <IconButton
        className="play"
        icon={v.playing ? Pause : Play}
        label={v.playing ? 'Pause (Space)' : 'Play (Space)'}
        onClick={() => play(s)}
      />
      <IconButton icon={ChevronRight} label="Next frame (→)" onClick={() => step(s, 1)} />
      <IconButton
        icon={SkipForward}
        label="End"
        onClick={() => s.view.control({ time: duration, playing: false })}
      />
      <IconButton icon={Repeat2} label="Loop playback" active={loop} onClick={() => patch({ loop: !loop })} />
      <Listen />
      <div className="timecode">
        <NumberField
          value={short(v.time, 2)}
          label="Playhead seconds"
          commit={(time) => s.view.control({ time, playing: false })}
        />
        <span>/</span>
        <NumberField
          label="Duration in seconds"
          value={duration}
          min={0.01}
          commit={(duration) => patch({ duration })}
          suffix="s"
        />
      </div>
      <Menu
        label="Playback speed"
        items={[0.05, 0.25, 0.5, 1, 1.5, 2, 4, 8].map((speed) => ({
          name: speed + '×',
          checked: speed === v.speed,
          click: () => s.view.control({ speed }),
        }))}
      >
        {v.speed}×<ChevronDown />
      </Menu>
      <Menu
        label="Frames per second"
        items={[12, 24, 25, 30, 50, 60].map((fps) => ({
          name: fps + ' fps',
          checked: doc.timeline.fps === fps,
          click: () => patch({ fps }),
        }))}
      >
        {fps} fps
        <ChevronDown />
      </Menu>
    </div>
  )
}
function Playhead() {
  const s = useStudio(),
    v = usePlayback()
  return (
    <div className="playhead" style={{ left: (v.time / s.doc.timeline.duration) * 100 + '%' }}>
      <i />
    </div>
  )
}
function Lane({ motion: m, duration, fps }: { motion: Motion; duration: number; fps: number }) {
  const s = useStudio()
  const [moving, move] = useState<{ index: number; time: number }>()
  const start = m.kind === 'explode' ? (m.start ?? 0) : 0
  const end = m.kind === 'explode' ? (m.end ?? duration) : duration
  const begin = (e: PointerEvent<HTMLButtonElement>, i: number) => {
    if (m.kind !== 'keys') return
    e.stopPropagation()
    const b = e.currentTarget,
      rect = b.parentElement!.getBoundingClientRect()
    b.setPointerCapture(e.pointerId)
    s.selectMotion(m.id)
    let time = m.keys[i].time
    s.view.control({ time, playing: false })
    const change = (e: globalThis.PointerEvent) => {
      time = Math.max(
        0,
        Math.min(duration, roundTime((duration * (e.clientX - rect.left)) / rect.width, fps)),
      )
      move({ index: i, time })
      s.view.control({ time })
    }
    b.onpointermove = change
    b.onlostpointercapture = () => {
      b.onpointermove = b.onlostpointercapture = null
      if (time !== m.keys[i].time) {
        if (s.doc.motions.includes(m)) void editKey(s, m, i, { time })
        else s.message('This track changed during the drag. Review its current keys and try again.', true)
      }
      move(undefined)
    }
  }
  return (
    <div
      className={'lane ' + (m.kind === 'explode' ? 'explodeTrack' : m.kind)}
      onClick={() => s.selectMotion(m.id)}
    >
      {m.kind === 'keys' ? (
        <>
          {m.pingPong && (
            <>
              <span
                className="holdKeys"
                title="Hold"
                style={{
                  left: (m.pingPong.hold[0] / duration) * 100 + '%',
                  width: ((m.pingPong.hold[1] - m.pingPong.hold[0]) / duration) * 100 + '%',
                }}
              />
              {m.keys.map((k, i) => {
                const t = returnTime(k.time, m.pingPong!)
                return t <= duration && t !== k.time ? (
                  <span
                    key={i}
                    className="returnKey"
                    style={{ left: (t / duration) * 100 + '%' }}
                    title={'Return · ' + short(t) + ' s'}
                  />
                ) : null
              })}
            </>
          )}
          {m.keys.map((k, i) => (
            <button
              key={i}
              className="key"
              aria-label={'Key at ' + k.time + ' s'}
              title={k.time + ' s · ' + k.value}
              onPointerDown={(e) => begin(e, i)}
              onKeyDown={(e) => {
                if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.stopPropagation()
                  editKey(s, m, i, null)
                }
              }}
              style={{ left: ((moving?.index === i ? moving.time : k.time) / duration) * 100 + '%' }}
            />
          ))}
        </>
      ) : (
        <div
          className="strip"
          style={{ left: (start / duration) * 100 + '%', width: ((end - start) / duration) * 100 + '%' }}
        >
          {m.kind === 'spin'
            ? m.speed + '°/s'
            : m.kind === 'link'
              ? '× ' + +m.ratio.toPrecision(5)
              : m.kind === 'gear'
                ? m.sourceTeeth + ' : ' + m.teeth
                : m.kind === 'orbit'
                  ? m.speed + '°/s'
                  : m.kind === 'oscillate'
                    ? m.frequency + ' Hz'
                    : m.kind === 'explode' && m.start === undefined
                      ? 'Manual'
                      : motionNames[m.kind]}
        </div>
      )}
    </div>
  )
}
function useSeek() {
  const s = useStudio(),
    { duration, fps } = s.doc.timeline
  return (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = e.currentTarget,
      r = el.getBoundingClientRect()
    const set = (x: number) =>
      s.view.control({ playing: false, time: roundTime(((x - r.left) / r.width) * duration, fps) })
    el.setPointerCapture(e.pointerId)
    set(e.clientX)
    el.onpointermove = (next) => set(next.clientX)
    el.onlostpointercapture = () => {
      el.onpointermove = el.onlostpointercapture = null
    }
  }
}

// Draw recorded height in the body's local frame. On level tracks prefer
// the horizontal axis with the largest excursion. Never resample the bake.
function SampleLane({ values, hz, duration }: { values: number[]; hz: number; duration: number }) {
  const seek = useSeek()
  const steps = values.length / 7 - 1
  const trace = useMemo(() => {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < values.length; i += 7)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], values[i + k])
        max[k] = Math.max(max[k], values[i + k])
      }
    const span = min.map((v, k) => max[k] - v)
    const axis = span[2] > 0.01 ? 2 : span[0] > span[1] ? 0 : 1
    let line = ''
    const count = Math.min(steps, 500)
    for (let j = 0; j <= count; j++) {
      const i = Math.round((j * steps) / count),
        value = values[7 * i + axis]
      const y = span[axis] < 0.001 ? 10 : 18 - (16 * (value - min[axis])) / span[axis]
      line += (j ? 'L' : 'M') + ((1000 * i) / steps).toFixed(2) + ' ' + y.toFixed(2)
    }
    return {
      line,
      label: 'Local ' + 'XYZ'[axis] + ' · ' + short(min[axis], 2) + ' to ' + short(max[axis], 2) + ' mm',
    }
  }, [values, steps])
  return (
    <div
      className="lane simStrip"
      onPointerDown={seek}
      title={trace.label + ' · ' + hz + ' Hz · ' + steps + ' steps · Drag to seek'}
    >
      <svg
        viewBox="0 0 1000 20"
        preserveAspectRatio="none"
        style={{ width: (100 * steps) / (hz * duration) + '%' }}
        aria-hidden="true"
      >
        <path d={trace.line + 'L1000 20H0Z'} fill="currentColor" fillOpacity=".15" />
        <path
          d={trace.line}
          fill="none"
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
          strokeWidth="1.35"
        />
      </svg>
    </div>
  )
}
const KeyLane = memo(Lane)
function Ruler() {
  const s = useStudio(),
    { duration } = s.doc.timeline
  const w = useRef<HTMLDivElement>(null)
  const counts = [
    0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 2400, 4800, 9600, 19200,
  ]
  const unit =
    counts.find((n) => duration / n <= Math.max(3, (w.current?.clientWidth ?? 760) / 52)) ?? duration / 9
  const seek = useSeek()
  return (
    <div className="ruler" ref={w} onPointerDown={seek} role="group" aria-label="Seek timeline">
      {Array.from({ length: Math.floor(duration / unit) + 1 }, (_, i) => (
        <span key={i} style={{ left: (100 * i * unit) / duration + '%' }}>
          {short(i * unit, 2)}s
        </span>
      ))}
    </div>
  )
}
export function Timeline({ collapse }: { collapse: () => void }) {
  const s = useStudio(),
    { motions: tracks, nodes } = s.doc
  const [only, filter] = useState(false)
  const { selection } = s.doc
  const chosen = useMemo(() => new Set(selection), [selection])
  const rows = useMemo(
    () =>
      tracks
        .filter((m) => !only || chosen.has(m.targetId))
        .sort((a, b) => Number(a.kind === 'explode') - Number(b.kind === 'explode')),
    [tracks, only, chosen],
  )
  const name = useMemo(() => new Map(nodes.map((n) => [n.id, n.name])), [nodes])
  const recording = s.simulation.scene().physics?.bake
  const colors = useMemo(
    () => new Map(recording ? nodes.map((n) => [n.id, resolvedMaterial(s.doc, n)?.color] as const) : []),
    [nodes, recording, s.doc.materials, s],
  )
  const recorded = recording?.tracks.filter((t) => !only || chosen.has(t.targetId)) ?? []
  // The sound strip, recorded bodies and tracks share a 28 px row pitch.
  // Keep the ruler sticky and the playhead at the full height of the score.
  const list = useRef<HTMLDivElement>(null)
  const [offset, scroll] = useState(0),
    [height, resize] = useState(220)
  useLayoutEffect(() => {
    const el = list.current!
    const watch = new ResizeObserver(() => resize(el.clientHeight))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
    scroll(0)
  }, [only, s.doc.id])
  const actorRows = useMemo(
    () => livingRows(s.doc, only),
    [s.doc.nodes, s.doc.assets, s.doc.shots, s.doc.climate, s.doc.timeline, s.doc.selection, only],
  )
  const seek = useSeek()
  const count = rows.length + recorded.length + actorRows.length
  const windowed = count > 60
  const top = offset - 27 - (hasSound(s.doc) ? 28 : 0)
  const first = windowed ? Math.max(0, Math.min(count - 1, Math.floor(top / 28) - 6)) : 0
  const end = windowed ? Math.min(count, Math.ceil((top + height) / 28) + 6) : count
  const selected = s.selected
  const { loopRange, loop, duration } = s.doc.timeline
  return (
    <section className="timeline pane">
      <div className="timelineBar">
        <strong>
          <Clock3 />
          Timeline
        </strong>
        <Transport />
        <div className="timelineEnd">
          <IconButton icon={Layers} label="Game actions" onClick={() => s.show('actions')} />
          <IconButton icon={Clapperboard} label="Shot editor" onClick={() => s.show('shots')} />
          <Menu
            right
            className="addKey"
            label="Add keyframe"
            items={
              selected
                ? [false, true].flatMap((separate) =>
                    (['position', 'rotation', 'scale'] as const).map((prop, i) => ({
                      name: humanize(prop) + (separate ? ' · separate axes' : ''),
                      separator: separate && !i,
                      disabled:
                        separate &&
                        s.doc.motions.some(
                          (m) =>
                            m.kind === 'keys' && !m.axis && m.targetId === selected.id && m.property === prop,
                        ),
                      click: () => insertKeys(s, selected.id, prop, undefined, undefined, separate),
                    })),
                  )
                : [
                    {
                      name: 'Camera position',
                      icon: Camera,
                      click: () =>
                        insertKeys(s, '$camera', 'cameraPosition', undefined, s.view.rig.read().position),
                    },
                    {
                      name: 'Camera target',
                      click: () =>
                        insertKeys(s, '$camera', 'cameraTarget', undefined, s.view.rig.read().target),
                    },
                  ]
            }
          >
            <DiamondPlus />
            <span>Keyframe</span>
          </Menu>
          <IconButton icon={PanelBottomClose} label="Collapse timeline" onClick={collapse} />
        </div>
      </div>
      <div
        className="tracks scroll"
        ref={list}
        onScroll={(e) => {
          if (windowed) scroll(e.currentTarget.scrollTop)
        }}
      >
        <div className="trackRows" style={{ minHeight: '100%' }}>
          <div className="trackHeader">
            <button aria-pressed={only} onClick={() => filter(!only)}>
              {only ? 'Selection' : 'All tracks'} · {count}
              <ChevronDown />
            </button>
            <Ruler />
          </div>
          <SoundLane only={only} />
          {first > 0 && <div aria-hidden style={{ height: first * 28 }} />}
          {actorRows.slice(first, end).map((row) => (
            <LivingLane key={'actor-' + row.id + '-' + row.strip} row={row} seek={seek} />
          ))}
          {recording &&
            recorded
              .slice(Math.max(0, first - actorRows.length), Math.max(0, end - actorRows.length))
              .map((t) => (
                <div
                  key={'physics-' + t.targetId}
                  className={
                    'trackRow physicsTrack' + (s.doc.selection.includes(t.targetId) ? ' current' : '')
                  }
                  style={{ '--trace': colors.get(t.targetId) ?? '#e6b365' } as React.CSSProperties}
                >
                  <div className="trackName">
                    <button
                      onClick={() => {
                        s.select(t.targetId)
                        s.inspect('physics')
                      }}
                    >
                      <Activity />
                      <span>{name.get(t.targetId)}</span>
                      <small>{s.simulation.previewing ? 'Preview' : 'Baked'}</small>
                    </button>
                  </div>
                  <SampleLane values={t.values} hz={recording.hz} duration={s.doc.timeline.duration} />
                </div>
              ))}
          {rows
            .slice(
              Math.max(0, first - recorded.length - actorRows.length),
              Math.max(0, end - recorded.length - actorRows.length),
            )
            .map((m) => {
              const Icon = motions[m.kind]
              return (
                <div
                  key={m.id}
                  className={
                    'trackRow' + (!m.enabled ? ' muted' : '') + (m.id === s.motionId ? ' current' : '')
                  }
                >
                  <div className="trackName">
                    <button onClick={() => s.selectMotion(m.id)}>
                      <Icon />
                      <span>{name.get(m.targetId) ?? 'Camera'}</span>
                      <small>
                        {m.kind === 'keys'
                          ? humanize(m.property) + ' ' + (m.axis?.toUpperCase() ?? 'XYZ')
                          : motionNames[m.kind]}
                      </small>
                    </button>
                    <IconButton
                      label={m.enabled ? 'Disable track' : 'Enable track'}
                      icon={m.enabled ? Eye : EyeOff}
                      onClick={() => s.motion({ ...m, enabled: !m.enabled })}
                    />
                  </div>
                  <KeyLane motion={m} duration={duration} fps={s.doc.timeline.fps} />
                </div>
              )
            })}
          {end < count && <div aria-hidden style={{ height: (count - end) * 28 }} />}
          {!count && !hasSound(s.doc) && (
            <div className="empty tracksEmpty">
              {only
                ? 'No tracks on selection.'
                : 'Add motion to an object, place an actor or record camera keys.'}
            </div>
          )}
          <div
            className="playArea"
            style={count || hasSound(s.doc) ? undefined : { bottom: 'auto', height: 27 }}
          >
            {loop && loopRange && (
              <span
                className="loopSpan"
                style={{
                  left: (100 * loopRange[0]) / duration + '%',
                  right: 100 * (1 - loopRange[1] / duration) + '%',
                }}
              />
            )}
            <Playhead />
          </div>
        </div>
      </div>
    </section>
  )
}
