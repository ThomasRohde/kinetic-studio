import { useEffect, useRef, useState } from 'react'
import {
  Aperture,
  Layers,
  ChevronDown,
  Grid2x2,
  Focus,
  Axis3d,
  UnfoldVertical,
  Boxes,
  Leaf,
  Plus,
  PanelLeftOpen,
  PanelRightOpen,
  PanelBottomOpen,
  MousePointer2,
  Check,
  LoaderCircle,
  CircleAlert,
  Orbit,
  Keyboard,
  Minimize2,
  RotateCcw,
  Workflow,
  X,
  Triangle,
  ListChecks,
  ScanLine,
} from 'lucide-react'
import { Vector3 } from 'three'
import { presets } from '../render/rig'
import { type Shading } from '../render/editing'
import { IconButton, Menu } from './controls'
import { present, type PanelControls } from './Toolbar'
import { play } from './Timeline'
import { usePlayback, useStudio, humanize } from './state'
import { Play, Pause } from 'lucide-react'

function Compass() {
  const s = useStudio()
  const ref = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const { rig } = s.view
    const vector = new Vector3()
    function update() {
      const q = rig.camera.quaternion.clone().invert()
      ref.current?.querySelectorAll('g').forEach((el, i) => {
        vector
          .set(0, 0, 0)
          .setComponent(i % 3, i < 3 ? 1 : -1)
          .applyQuaternion(q)
        const x = vector.x * 23,
          y = -vector.y * 23
        const line = el.querySelector('line')!
        line.setAttribute('x2', String(x))
        line.setAttribute('y2', String(y))
        el.querySelector('circle')!.setAttribute('cx', String(x))
        el.querySelector('circle')!.setAttribute('cy', String(y))
        el.querySelector('text')?.setAttribute('x', String(x))
        el.querySelector('text')?.setAttribute('y', String(y + 3.1))
        el.style.opacity = String(i > 2 ? 0.4 : 1)
      })
    }
    rig.controls.addEventListener('change', update)
    update()
    return () => rig.controls.removeEventListener('change', update)
  }, [s])
  return (
    <svg className="compass" ref={ref} viewBox="-34 -34 68 68" aria-label="View axes">
      {(['Right', 'Back', 'Top', 'Left', 'Front', 'Bottom'] as const).map((p, i) => (
        <g
          key={p}
          style={{ color: ['var(--x)', 'var(--y)', 'var(--z)'][i % 3] }}
          onClick={() => s.view.frame([], p)}
        >
          <title>{p} view</title>
          <line x1="0" y1="0" stroke="currentColor" />
          <circle fill="currentColor" r={i > 2 ? 3 : 7.3} />
          {i < 3 && <text textAnchor="middle">{'XYZ'[i]}</text>}
        </g>
      ))}
    </svg>
  )
}
function Explode() {
  const s = useStudio(),
    v = usePlayback()
  const timed = s.doc.motions.find((m) => m.kind === 'explode' && m.enabled && m.start !== undefined)
  const t =
    timed?.kind === 'explode' && timed.start !== undefined && timed.end !== undefined
      ? Math.min(1, Math.max(0, (v.time - timed.start) / (timed.end - timed.start)))
      : 0
  const value = Math.round(100 * (v.explode ?? t * t * (3 - 2 * t)))
  return (
    <div className="explode glass">
      <button onClick={() => s.view.control({ explode: value > 50 ? 0 : 1 })} title="Toggle exploded view">
        <UnfoldVertical />
        Explode
      </button>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        value={value}
        aria-label="Explode assembly"
        onChange={(e) => s.view.control({ explode: e.target.valueAsNumber / 100 })}
        style={{ background: 'linear-gradient(90deg, var(--mint) ' + value + '%, var(--track) 0)' }}
      />
      <output>{value}%</output>
      {timed && v.explode !== undefined && (
        <IconButton
          label="Use animated offsets"
          icon={RotateCcw}
          onClick={() => s.view.control({ explode: undefined })}
        />
      )}
    </div>
  )
}
function Feedback({ openActivity, logVisible }: { openActivity: () => void; logVisible: boolean }) {
  const s = useStudio()
  const event = s.events.find((e) => e.status === 'running') ?? s.events[0]
  const [dismissed, clear] = useState<string>()
  useEffect(() => {
    if (!event || event.status === 'running') return
    const t = setTimeout(() => clear(event.id), event.status === 'success' ? 3400 : 9000)
    return () => clearTimeout(t)
  }, [event])
  if (s.loading)
    return (
      <div className="loading">
        <LoaderCircle className="spin" />
        Building scene…
      </div>
    )
  return (
    <div className="feedback">
      {s.notice && (
        <button
          className={'toast ' + (s.notice.error ? 'error' : '')}
          role="status"
          onClick={() => {
            s.notice = undefined
            s.notify()
          }}
        >
          {s.notice.error ? <CircleAlert /> : <Check />}
          <span>{s.notice.text}</span>
          <X />
        </button>
      )}
      {event && event.id !== dismissed && !logVisible && !s.presenting && (
        <button className={'toast ' + event.status} onClick={openActivity}>
          <Workflow />
          <span>{event.label}</span>
          {event.status === 'running' ? (
            <LoaderCircle className="spin" />
          ) : event.status === 'error' ? (
            <CircleAlert />
          ) : (
            <Check />
          )}
        </button>
      )}
      {(s.workshop.busy || s.workshop.upload) && (
        <button className="toast" onClick={s.workshop.cancel}>
          <LoaderCircle className="spin" />
          {s.workshop.busy ||
            (s.workshop.upload!.media === 'audio' ? 'Receiving recording · ' : 'Receiving image · ') +
              Math.round((100 * s.workshop.upload!.offset) / s.workshop.upload!.size) +
              '%'}{' '}
          · Cancel
          <X />
        </button>
      )}
      {s.store.busy && !s.workshop.busy && (
        <button className="toast" onClick={() => s.store.cancel()}>
          <LoaderCircle className="spin" />
          Modeling · Cancel
          <X />
        </button>
      )}
    </div>
  )
}
function PresentTools() {
  const s = useStudio(),
    v = usePlayback()
  return (
    <div className="presentTools glass">
      <IconButton
        icon={v.playing ? Pause : Play}
        label={v.playing ? 'Pause' : 'Play'}
        onClick={() => play(s)}
      />
      <IconButton icon={Minimize2} label="Exit presentation (Esc)" onClick={() => present(s)} />
    </div>
  )
}
export function Overlay({ panels }: { panels: PanelControls }) {
  const s = useStudio(),
    edit = s.view.edit
  const [axes, show] = useState(true)
  const patch = (shading: Shading) => {
    edit.shading = shading
    s.view.invalidate()
    s.notify()
  }
  const toggleGrid = () => {
    edit.gridVisible = !edit.gridVisible
    s.view.invalidate()
    s.notify()
  }
  return (
    <div className="overlay">
      {s.presenting ? (
        <PresentTools />
      ) : (
        <>
          <div className="viewBar glass">
            {!panels.left && (
              <IconButton icon={PanelLeftOpen} label="Show outliner" onClick={() => panels.toggle('left')} />
            )}
            <Menu
              label="View presets"
              items={(Object.keys(presets) as (keyof typeof presets)[])
                .map((p) => ({ name: p, click: () => s.view.frame([], p) }))
                .concat([])}
            >
              <Aperture />
              {humanize(s.doc.camera.projection)}
              <ChevronDown />
            </Menu>
            <i className="sep" />
            <Menu
              label="Viewport shading"
              items={[
                ...(['studio', 'wireframe', 'normals'] as const).map((mode) => ({
                  name: humanize(mode),
                  checked: edit.shading === mode,
                  icon: mode === 'studio' ? Layers : mode === 'normals' ? Triangle : Boxes,
                  click: () => patch(mode),
                })),
                {
                  name: 'Inspect model…',
                  key: 'Shift I',
                  icon: ScanLine,
                  separator: true,
                  click: () => s.openInspection(),
                },
              ]}
            >
              <Layers />
              <span>{humanize(edit.shading)}</span>
              <ChevronDown />
            </Menu>
            <IconButton icon={Grid2x2} active={edit.gridVisible} label="Toggle grid" onClick={toggleGrid} />
            <IconButton icon={Axis3d} active={axes} label="Toggle axes" onClick={() => show(!axes)} />
            <IconButton
              icon={Focus}
              label="Frame selection or scene (F)"
              onClick={() => s.view.frame(s.doc.selection)}
            />
          </div>
          {!panels.right && (
            <IconButton
              icon={PanelRightOpen}
              label="Show inspector"
              className="glass openInspector"
              onClick={() => panels.toggle('right')}
            />
          )}
          {axes && <Compass />}
          {s.doc.pins?.length ? (
            <div className="pinLayer">
              {s.doc.pins.map((pin, i) => (
                <button
                  type="button"
                  className="pinMark"
                  key={pin.id}
                  aria-label={pin.name}
                  title={pin.name + ' · ' + pin.targetId}
                  onClick={() => s.show('sets')}
                  ref={(el) => {
                    if (el) {
                      edit.pinLabels.set(pin.id, el)
                      s.view.invalidate()
                    } else edit.pinLabels.delete(pin.id)
                  }}
                >
                  {i + 1}
                </button>
              ))}
            </div>
          ) : null}
          {!panels.bottom && (
            <IconButton
              icon={PanelBottomOpen}
              label="Show timeline"
              className="glass openTimeline"
              onClick={() => panels.toggle('bottom')}
            />
          )}
          {s.doc.motions.some((m) => m.kind === 'explode' && m.enabled) && <Explode />}
          {!s.loading && !s.doc.nodes.length && (
            <div className="start">
              <Boxes />
              <strong>Empty scene</strong>
              <div>
                <button className="primary" onClick={() => s.show('add')}>
                  <Plus />
                  Add object
                </button>
                <button className="secondary" onClick={() => s.show('examples')}>
                  Examples
                </button>
              </div>
              <button className="startWorld" onClick={() => s.show('world')}>
                <Leaf />
                People, nature &amp; models
              </button>
            </div>
          )}
        </>
      )}
      <Feedback
        logVisible={panels.left && s.activity}
        openActivity={() => {
          if (!panels.left) panels.toggle('left')
          s.activity = true
          s.notify()
        }}
      />
    </div>
  )
}
export function StatusBar({ panels }: { panels: PanelControls }) {
  const s = useStudio()
  return (
    <footer className="statusBar">
      <button onClick={() => panels.toggle('left')} title="Toggle scene and activity">
        <Boxes />
        {s.doc.nodes.length} {s.doc.nodes.length === 1 ? 'object' : 'objects'}
      </button>
      <span>mm</span>
      <i className="sep" />
      <span className="orbitHint">
        <Orbit />
        {s.view.edit.tool === 'pin'
          ? 'Click a surface to place a pin · Esc to leave'
          : s.view.edit.tool === 'marquee'
            ? 'Drag across part centers · Shift to add · Esc to leave'
            : 'Drag to orbit · Shift-click to add · Scroll to zoom'}
      </span>
      {s.selected && (
        <span className="statusSelection">
          <MousePointer2 />
          {s.doc.selection.length > 1 ? s.doc.selection.length + ' selected · ' : ''}
          {s.selected.name}
        </span>
      )}
      <div className="spring" />
      <JobStatus />
      <button onClick={() => s.show('examples')}>Examples</button>
      <button onClick={() => s.show('library')} title="Open local projects">
        Local · r{s.doc.revision}
      </button>
      <IconButton label="Keyboard shortcuts (?)" icon={Keyboard} onClick={() => s.show('shortcuts')} />
    </footer>
  )
}
function JobStatus() {
  const s = useStudio()
  const jobs = s.production.jobs.list.filter((j) => j.projectId === s.doc.id)
  const busy =
    jobs.find((j) => j.status === 'running' || j.status === 'cancelling') ??
    jobs.find((j) => j.status === 'queued')
  if (!jobs.length) return null
  return (
    <button
      aria-label="Production jobs"
      className="statusJobs"
      title={busy?.stage ?? 'Review completed files and clearance studies'}
      onClick={() => s.production.show(busy ?? jobs[0])}
    >
      {busy ? <LoaderCircle className="spinning" /> : <ListChecks />}
      {busy ? Math.floor(busy.progress * 100) + '%' : 'Jobs · ' + jobs.length}
    </button>
  )
}
