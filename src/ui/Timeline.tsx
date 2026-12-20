import { useRef, useState, type PointerEvent } from 'react'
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
  PanelBottomClose,
  DiamondPlus,
  Camera,
  Eye,
  EyeOff,
} from 'lucide-react'
import { usePlayback, useStudio, short, humanize } from './state'
import { IconButton, Menu, NumberField } from './controls'
import { motions, motionNames } from './icons'
import { editKey, insertKeys, roundTime } from './tracks'
import type { Motion } from '../core'
import type { Studio } from '../studio'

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
function Lane({ motion: m }: { motion: Motion }) {
  const s = useStudio(),
    doc = s.doc
  const [moving, move] = useState<{ index: number; time: number }>()
  const { duration, fps } = doc.timeline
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
        m.keys.map((k, i) => (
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
        ))
      ) : (
        <div
          className="strip"
          style={{ left: (start / duration) * 100 + '%', width: ((end - start) / duration) * 100 + '%' }}
        >
          {m.kind === 'spin'
            ? m.speed + '°/s'
            : m.kind === 'link'
              ? '× ' + m.ratio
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
function Ruler() {
  const s = useStudio(),
    { duration, fps } = s.doc.timeline
  const w = useRef<HTMLDivElement>(null)
  const counts = [
    0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 2400, 4800, 9600, 19200,
  ]
  const unit =
    counts.find((n) => duration / n <= Math.max(3, (w.current?.clientWidth ?? 760) / 52)) ?? duration / 9
  const seek = (e: PointerEvent<HTMLDivElement>) => {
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
  const rows = tracks
    .filter((m) => !only || s.doc.selection.includes(m.targetId))
    .sort((a, b) => Number(a.kind === 'explode') - Number(b.kind === 'explode'))
  const name = new Map(nodes.map((n) => [n.id, n.name]))
  const selected = s.selected
  return (
    <section className="timeline pane">
      <div className="timelineBar">
        <strong>
          <Clock3 />
          Timeline
        </strong>
        <Transport />
        <div className="timelineEnd">
          <Menu
            right
            className="addKey"
            label="Add keyframe"
            items={
              selected
                ? (['position', 'rotation', 'scale'] as const).map((prop) => ({
                    name: humanize(prop),
                    click: () => insertKeys(s, selected.id, prop),
                  }))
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
      <div className="tracks scroll">
        <div className="trackRows" style={{ minHeight: '100%' }}>
          <div className="trackHeader">
            <button aria-pressed={only} onClick={() => filter(!only)}>
              {only ? 'Selection' : 'All tracks'} · {rows.length}
              <ChevronDown />
            </button>
            <Ruler />
          </div>
          {rows.map((m) => {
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
                        ? humanize(m.property) + ' ' + m.axis.toUpperCase()
                        : motionNames[m.kind]}
                    </small>
                  </button>
                  <IconButton
                    label={m.enabled ? 'Disable track' : 'Enable track'}
                    icon={m.enabled ? Eye : EyeOff}
                    onClick={() => s.motion({ ...m, enabled: !m.enabled })}
                  />
                </div>
                <Lane motion={m} />
              </div>
            )
          })}
          {!rows.length && (
            <div className="empty tracksEmpty">
              {only ? 'No tracks on selection.' : 'Select a solid and add motion, or record camera keys.'}
            </div>
          )}
          <div className="playArea" style={rows.length ? undefined : { bottom: 'auto', height: 27 }}>
            <Playhead />
          </div>
        </div>
      </div>
    </section>
  )
}
