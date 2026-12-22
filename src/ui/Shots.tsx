import { memo, useMemo, useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Focus,
  Grid3X3,
  Hand,
  MonitorPlay,
  Orbit,
  Pause,
  Play,
  Plus,
  Redo2,
  Scan,
  Scissors,
  SkipBack,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import {
  cameraAt,
  frameShot,
  evaluate,
  worldMatrices,
  type Camera,
  type CameraShot,
  type Command,
  type SceneDocument,
} from '../core'
import { assemblyBounds } from '../core/bounds'
import { frames, shotSize } from '../production/framing'
import { requireMechanicalPose } from '../mechanics/solve'
import {
  canSplit,
  dollyCamera,
  dragCamera,
  nextShotWindow,
  shotAt,
  splitShot,
  swapShots,
  trimLimits,
  trimShot,
} from '../production/shots'
import { fitCamera, presets } from '../render/lens'
import { errorMessage, uid } from '../studio'
import { Modal, IconButton, NumberField, TextField, Vector } from './controls'
import { useStudio, usePlayback, short } from './state'
import { FollowShot } from './FollowShot'
import './shots.css'

type Lens = 'from' | 'to'
type Edge = 'start' | 'end'
const numberLabel = (n: number) => String(n).padStart(2, '0')
const seconds = (n: number) => short(n, 3) + ' s'
const percent = (n: number) => n * 100 + '%'
const put = (shot: CameraShot): Command => ({ op: 'shot', shot })
const modeOf = (shot: CameraShot) => (shot.to ? (shot.transition ?? 'smooth') : 'cut')

/** One shared thumbnail photographer. Offscreen cards withdraw their jobs
 * and a new preview replaces any unstarted scrub. Aborting every pointer
 * move would throw away the worker's warm model and starve the display. */
type Exposure = (signal: AbortSignal) => Promise<void>
class CaptureQueue {
  private pending = new Set<Exposure>()
  private priority?: Exposure
  private active?: AbortController
  add(job: Exposure, priority: boolean) {
    if (priority) this.priority = job
    else this.pending.add(job)
    queueMicrotask(() => this.drain())
    return () => {
      this.pending.delete(job)
      if (this.priority === job) this.priority = undefined
    }
  }
  private async drain() {
    if (this.active) return
    const job = this.priority ?? this.pending.values().next().value
    if (!job) return
    this.priority = undefined
    this.pending.delete(job)
    this.active = new AbortController()
    try {
      await job(this.active.signal)
    } finally {
      this.active = undefined
      void this.drain()
    }
  }
  abort() {
    this.pending.clear()
    this.priority = undefined
    this.active?.abort()
  }
}

type PictureProps = {
  queue: CaptureQueue
  doc: SceneDocument
  aspect: number
  time?: number
  camera?: Camera
  explode?: number
  thumbnail?: boolean
  adjusting?: boolean
}

function Picture({
  queue,
  doc,
  aspect,
  time,
  camera,
  explode,
  thumbnail = false,
  adjusting = false,
}: PictureProps) {
  const s = useStudio()
  const ref = useRef<HTMLCanvasElement>(null)
  const slate = useRef<HTMLSpanElement>(null)
  const [issue, fail] = useState<string>()
  const [retry, refresh] = useState(0)
  const [visible, show] = useState(!thumbnail)
  const live = time === undefined || adjusting
  const pose = useRef({ time, camera })
  useEffect(() => {
    pose.current = { time, camera }
  }, [time, camera])
  const fixedCamera = live ? undefined : camera
  const fixedTime = live ? undefined : time
  useEffect(() => {
    if (!thumbnail) return
    const canvas = ref.current!
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), {
      rootMargin: '0px 140px',
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [thumbnail])
  useEffect(() => {
    const canvas = ref.current!
    if (!visible) {
      // Offscreen cards retain neither decoded images nor backing stores.
      canvas.width = canvas.height = 1
      return
    }
    let disposed = false,
      timer: number | undefined
    let cancel: () => void
    const longer = thumbnail ? 240 : live ? 560 : 960
    const width = Math.round(longer * Math.min(aspect, 1))
    const height = Math.round(longer / Math.max(aspect, 1))
    const draw: Exposure = async (signal) => {
      const started = performance.now()
      const current = pose.current
      const t = current.time ?? s.view.timeline().time
      try {
        const blob = await s.view.still(width, signal, {
          thumbnail: true,
          height,
          time: t,
          camera: current.camera,
          doc,
          explode,
          quality: live ? 'draft' : 'standard',
        })
        if (disposed || signal.aborted) return
        const bitmap = await createImageBitmap(blob)
        try {
          if (disposed || signal.aborted) return
          if (canvas.width !== width) canvas.width = width
          if (canvas.height !== height) canvas.height = height
          const ctx = canvas.getContext('2d')
          if (!ctx) throw Error('Preview canvas unavailable.')
          ctx.drawImage(bitmap, 0, 0)
          canvas.dataset.time = String(t)
          if (slate.current) slate.current.textContent = seconds(t)
          canvas.setAttribute('aria-busy', 'false')
          fail(undefined)
        } finally {
          bitmap.close()
        }
        if (live)
          timer = window.setTimeout(
            () => {
              cancel = queue.add(draw, true)
            },
            Math.max(12, 65 - (performance.now() - started)),
          )
      } catch (e) {
        if (!disposed && !signal.aborted) {
          canvas.setAttribute('aria-busy', 'false')
          fail(errorMessage(e))
        }
      }
    }
    canvas.setAttribute('aria-busy', 'true')
    fail(undefined)
    cancel = queue.add(draw, !thumbnail)
    return () => {
      disposed = true
      clearTimeout(timer)
      cancel()
    }
  }, [s, doc, queue, aspect, fixedTime, fixedCamera, explode, live, visible, thumbnail, retry])
  return (
    <>
      <canvas ref={ref} aria-label={thumbnail ? 'Shot thumbnail' : 'Sequence preview'} role="img" />
      {!thumbnail && (
        <span className="shotRendering" aria-hidden>
          Rendering…
        </span>
      )}
      {time === undefined && !issue && <span className="shotSlate" ref={slate} />}
      {issue &&
        (thumbnail ? (
          <span className="shotFailure" title={issue}>
            No preview
          </span>
        ) : (
          <div className="shotFailure" role="alert" onPointerDown={(e) => e.stopPropagation()}>
            {issue}
            <button className="secondary" onClick={() => refresh(retry + 1)}>
              Retry preview
            </button>
          </div>
        ))}
    </>
  )
}

/** Bind each gesture to the document revision at pointer-down. Preview
 * local values during the drag, then submit exactly one history entry. */
function gesture<T>(
  e: PointerEvent<HTMLElement>,
  move: (dx: number, dy: number, fine: boolean) => T,
  finish: (value?: T) => void,
) {
  if (e.button !== 0 || !e.isPrimary) return
  e.preventDefault()
  const el = e.currentTarget,
    x = e.clientX,
    y = e.clientY
  let value: T | undefined
  el.setPointerCapture(e.pointerId)
  el.onpointermove = (p) => {
    if (p.pointerId === e.pointerId) value = move(p.clientX - x, p.clientY - y, p.shiftKey)
  }
  el.onpointerup =
    el.onlostpointercapture =
    el.onpointercancel =
      (p) => {
        if (p.pointerId !== e.pointerId) return
        el.onpointermove = el.onpointerup = el.onpointercancel = el.onlostpointercapture = null
        finish(p.type === 'pointerup' && (p.clientX !== x || p.clientY !== y) ? value : undefined)
      }
}

const Strip = memo(function Strip({
  doc,
  aspect,
  queue,
  explode,
  selected,
  pick,
}: Omit<PictureProps, 'time' | 'camera' | 'thumbnail' | 'adjusting'> & {
  selected?: string
  pick: (shot: CameraShot) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = strip.current
    const card = row?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (!row || !card) return
    const x = card.offsetLeft,
      w = card.offsetWidth
    if (x < row.scrollLeft) row.scrollLeft = x
    else if (x + w > row.scrollLeft + row.clientWidth) row.scrollLeft = x + w - row.clientWidth
  }, [selected, doc.shots])
  return (
    <div ref={strip} className="shotStrip" role="group" aria-label="Shot thumbnails">
      {doc.shots?.map((shot, i) => (
        <button
          key={shot.id}
          aria-label={'Select ' + shot.name}
          title={shot.name + ' · ' + seconds(shot.start) + ' – ' + seconds(shot.end)}
          aria-pressed={selected === shot.id}
          onClick={() => pick(shot)}
        >
          <span className="shotStill">
            <Picture
              {...{ doc, aspect, queue, explode }}
              time={shot.start}
              camera={frameShot(doc, shot, shot.start)}
              thumbnail
            />
            <b>{numberLabel(i + 1)}</b>
            <small>{seconds(shot.end - shot.start)}</small>
          </span>
          <span>{shot.name}</span>
        </button>
      ))}
    </div>
  )
})

// The playhead advances at transport speed. The 256 named segments need
// to redraw only when selection, document or an in-progress trim changes.
const Segments = memo(function Segments({
  doc,
  index,
  selected,
  pick,
}: {
  doc: SceneDocument
  index: number
  selected?: CameraShot
  pick: (shot: CameraShot) => void
}) {
  if (!doc.shots?.length) return <span>Camera track</span>
  const { duration } = doc.timeline
  return doc.shots.map((s, i) => {
    const shot = i === index && selected ? selected : s
    return (
      <button
        key={s.id}
        aria-label={'Go to ' + s.name}
        title={s.name + ' · ' + seconds(shot.start) + ' – ' + seconds(shot.end)}
        aria-pressed={index === i}
        style={{
          left: percent(shot.start / duration),
          width: percent((shot.end - shot.start) / duration),
        }}
        onClick={() => pick(shot)}
      >
        <span>
          {numberLabel(i + 1)} &nbsp;{shot.name}
        </span>
      </button>
    )
  })
})

function Ruler({
  doc,
  index,
  seek,
  pick,
  trim,
  preview,
}: {
  doc: SceneDocument
  index: number
  seek: (time: number) => void
  pick: (shot: CameraShot) => void
  trim: (shot: CameraShot, edge: Edge) => void
  preview: (shot?: CameraShot, edge?: Edge) => void
}) {
  const { time } = usePlayback()
  const { duration, fps } = doc.timeline
  const rail = useRef<HTMLDivElement>(null)
  const shots = doc.shots ?? []
  const [ghost, set] = useState<CameraShot>()
  const selected = ghost ?? shots[index]
  function handle(e: PointerEvent<HTMLButtonElement>, edge: Edge) {
    const width = rail.current!.getBoundingClientRect().width
    const before = selected[edge]
    gesture(
      e,
      (dx, _, fine) => {
        const next = trimShot(doc, index, edge, before + (duration * dx) / width, fine)
        set(next)
        preview(next, edge)
        return next
      },
      (next) => {
        set(undefined)
        preview()
        if (next && next[edge] !== before) trim(next, edge)
      },
    )
  }
  return (
    <div className="shotRuler">
      <div className="shotTicks">
        {[0, 1, 2, 3, 4].map((i) => (
          <small key={i}>{seconds((i * duration) / 4)}</small>
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={duration}
        step="any"
        value={time}
        aria-label="Scrub sequence"
        onChange={(e) => seek(e.currentTarget.valueAsNumber)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            seek((Math.round(time * fps) + (e.key === 'ArrowRight' ? 1 : -1)) / fps)
          }
        }}
      />
      <div className="shotRail" ref={rail}>
        <Segments {...{ doc, index, selected, pick }} />
        {selected &&
          (['start', 'end'] as const).map((edge) => (
            <button
              key={edge}
              aria-label={'Trim shot ' + edge}
              className="shotTrim"
              data-edge={edge}
              style={{ left: percent(selected[edge] / duration) }}
              title={'Drag to trim ' + edge + '. Shift for milliseconds.'}
              onPointerDown={(e) => handle(e, edge)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  const step = e.shiftKey ? 0.001 : 1 / fps
                  const next = trimShot(
                    doc,
                    index,
                    edge,
                    selected[edge] + (e.key === 'ArrowLeft' ? -step : step),
                    e.shiftKey,
                  )
                  if (next[edge] !== selected[edge]) trim(next, edge)
                }
              }}
            />
          ))}
        <i style={{ left: percent(time / duration) }} />
      </div>
    </div>
  )
}

function nextName(rows: { name: string }[], prefix: string) {
  const names = new Set(rows.map((r) => r.name))
  let n = 1
  while (names.has(prefix + ' ' + numberLabel(n))) n++
  return prefix + ' ' + numberLabel(n)
}
function uniqueName(rows: CameraShot[], name: string) {
  return rows.some((row) => row.name === name) ? nextName(rows, name.slice(0, 123)) : name
}

export default function ShotEditor() {
  const s = useStudio()
  const doc = s.doc,
    sample = s.view.sample()
  const { time, playing, explode } = usePlayback()
  const { duration, fps, loop, loopRange } = doc.timeline
  const shots = doc.shots ?? [],
    bookmarks = doc.bookmarks ?? []
  const active = shotAt(doc, time)
  const [selected, select] = useState(active?.id)
  const [lens, setLens] = useState<Lens>('from')
  const [review, setReview] = useState<CameraShot>()
  const [bookmark, chooseBookmark] = useState<string>()
  const [rename, setRename] = useState(false)
  const [error, fail] = useState<string>()
  const [{ gate, safe, thirds }, guide] = useState(s.shotGuides)
  function framing(patch: Partial<typeof s.shotGuides>) {
    s.shotGuides = { ...s.shotGuides, ...patch }
    guide(s.shotGuides)
  }
  const [pan, togglePan] = useState(false)
  const [queue] = useState(() => new CaptureQueue())
  useEffect(() => () => queue.abort(), [queue])
  const [adjust, setAdjust] = useState<{ camera: Camera; time: number }>()
  const [trimming, setTrimming] = useState<CameraShot>()
  const shot = shots.find((row) => row.id === selected) ?? shots[0]
  const index = shots.indexOf(shot),
    next = shots[index + 1],
    previous = shots[index - 1]
  const mark = bookmarks.find((row) => row.id === bookmark) ?? bookmarks[0]
  const mode = shot && modeOf(shot)
  const edge: Lens = mode === 'cut' ? 'from' : lens
  const heldEnd = lens === 'to' && shot && time === shot.end
  const at = heldEnd || edge === 'to' ? shot?.end : shot?.start
  const camera = useMemo(
    () => (shot ? frameShot(sample, shot, at) : doc.camera),
    [sample, shot, at, doc.camera],
  )
  const view = adjust?.camera ?? (!playing && (time === at || heldEnd) ? camera : undefined)
  const outsideLoop = !!(shot && loop && loopRange && (shot.start < loopRange[0] || shot.end > loopRange[1]))
  const size = shotSize(gate)
  const aspect = size.width / size.height
  const stamp = { expectedProjectId: doc.id, expectedRevision: doc.revision }
  const capacity = shots.length < 256
  const insert = capacity && nextShotWindow(doc, time)
  const copy = capacity && shot && nextShotWindow(doc, shot.end, shot.end - shot.start)
  const selectedShot = trimming ?? shot
  const addTitle = (range: ReturnType<typeof nextShotWindow> | false) => {
    if (!capacity) return 'This timeline already contains 256 shots.'
    if (!range) return 'Trim the sequence to make room first.'
    return seconds(range.start) + ' – ' + seconds(range.end) + (range.extend ? ' · Extends the timeline' : '')
  }
  const pick = useCallback(
    (row: CameraShot, end: Lens = 'from') => {
      select(row.id)
      setLens(end)
      s.view.control({ time: end === 'from' ? row.start : row.end, playing: false })
    },
    [s],
  )
  // Review uses the transport clock (including sound), never a wall timer.
  // Watch for loop wrap as well as a direct crossing of the out point.
  useEffect(() => {
    if (!review) return
    let previous = review.start
    const check = () => {
      const state = s.view.timeline()
      const current = s.doc.shots?.includes(review)
      const crossed = state.time >= review.end || state.time < previous
      if (current && state.playing && !crossed) {
        previous = state.time
        return
      }
      stop()
      setReview(undefined)
      if (current && (state.playing || (!loop && state.time === duration && review.end === duration)))
        pick(review, 'to')
    }
    const stop = s.view.subscribe(check)
    check()
    return stop
  }, [review, s, pick, duration, loop])
  function seek(t: number) {
    const row = shotAt(doc, t)
    if (row) select(row.id)
    setLens('from')
    s.view.control({ time: t, playing: false })
  }
  async function submit(label: string, commands: Command[], done?: () => void) {
    fail(undefined)
    try {
      const changed = await s.store.apply(commands, { ...stamp, label })
      if (s.doc === changed) done?.()
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  async function history(direction: 'undo' | 'redo') {
    fail(undefined)
    try {
      const changed = await s.store[direction](stamp)
      if (s.doc === changed) {
        const take = changed.shots?.find((row) => row.id === shot?.id) ?? shotAt(changed, time)
        if (take) pick(take)
        else {
          select(changed.shots?.[0]?.id)
          setLens('from')
          s.view.control({ time, playing: false })
        }
      }
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  function add(duplicate = false, source?: Camera) {
    const range = duplicate ? copy : insert
    if (!range) return
    const { start, end, extend } = range
    const id = uid('shot')
    const row: CameraShot = duplicate
      ? { ...shot, id, start, end, name: uniqueName(shots, shot.name.slice(0, 123) + ' copy') }
      : {
          id,
          start,
          end,
          name: nextName(shots, 'Shot'),
          transition: 'cut',
          from: source ?? view ?? cameraAt(sample, time),
        }
    const batch: Command[] = extend ? [{ op: 'timeline', patch: { duration: end } }] : []
    void submit(duplicate ? 'Duplicate shot' : 'Add shot', [...batch, put(row)], () => pick(row))
  }
  function split() {
    if (!active || !canSplit(active, time)) return
    const halves = splitShot(active, time, uid('shot'))
    halves[1].name = uniqueName(shots, halves[1].name)
    void submit('Split shot', halves.map(put), () => pick(halves[1]))
  }
  function reorder(dir: number) {
    const pair = swapShots(shots, dir < 0 ? index - 1 : index)
    void submit('Reorder shots', pair.map(put), () => pick(pair[dir < 0 ? 0 : 1]))
  }
  function trim(row: CameraShot, side: Edge) {
    void submit('Trim shot ' + side, [put(row)], () => pick(row, side === 'start' ? 'from' : 'to'))
  }
  function trimPreview(row?: CameraShot, side?: Edge) {
    setTrimming(row)
    if (!row || !side) {
      setAdjust(undefined)
      return
    }
    const t = row[side]
    const pose = frameShot(sample, row, t)
    setAdjust({ camera: pose, time: t })
    s.view.control({ time: t, playing: false })
  }
  function setMotion(transition: NonNullable<CameraShot['transition']>) {
    if (mode === transition) return
    const to = transition === 'cut' ? undefined : (shot.to ?? dollyCamera(shot.from, 0.84))
    const row = { ...shot, transition, to }
    void submit('Set shot motion', [put(row)], () => pick(row, to ? 'to' : 'from'))
  }
  function frame(cam: Camera) {
    const row = { ...shot, [edge]: cam }
    if (shot.follow) {
      const offset = cam.target.map(
        (v, i) => v - camera.target[i] + (shot.follow?.offset?.[i] ?? 0),
      ) as Camera['target']
      row.follow = { ...shot.follow, offset }
    }
    // Projection is common to both ends of a continuous move.
    if (row.to) {
      row.from = { ...row.from, projection: cam.projection }
      row.to = { ...row.to, projection: cam.projection }
    }
    void submit('Frame shot ' + (edge === 'from' ? 'start' : 'end'), [put(row)], () => pick(row, edge))
  }
  function fit(selection = false, direction?: readonly number[]) {
    try {
      const pose = evaluate(sample, at, explode)
      requireMechanicalPose(pose, at)
      const matrices = worldMatrices(sample, pose)
      const box = assemblyBounds(sample, matrices, s.model.diagnostics, true).combined(
        selection ? doc.selection : undefined,
      )
      if (box.isEmpty()) throw Error('Show a solid to frame first.')
      frame(fitCamera(camera, aspect, box, direction))
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  function source(value: string) {
    if (value === 'track') frame(cameraAt({ ...sample, shots: undefined }, at))
    else if (value === 'free') frame(s.view.viewState().camera)
    else if (value === 'previous') frame(frameShot(sample, previous, previous.end))
    else if (value === 'next') frame(frameShot(sample, next, next.start))
    else if (value === 'other') frame(frameShot(sample, shot, edge === 'from' ? shot.end : shot.start))
    else if (value === 'selection') fit(true)
    else if (value in presets) fit(false, presets[value as keyof typeof presets])
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!shot || playing) return
    const size = Math.max(1, Math.min(e.currentTarget.clientWidth, e.currentTarget.clientHeight))
    const kind = pan || e.shiftKey ? 'pan' : 'orbit'
    gesture(
      e,
      (dx, dy) => {
        const temp = dragCamera(camera, kind, dx / size, dy / size)
        setAdjust({ camera: temp, time: at })
        return temp
      },
      (cam) => {
        setAdjust(undefined)
        if (cam) frame(cam)
      },
    )
  }
  function saveBookmark() {
    const row = { id: uid('view'), name: nextName(bookmarks, 'View'), camera: view ?? cameraAt(sample, time) }
    void submit('Save camera bookmark', [{ op: 'bookmark', bookmark: row }], () => {
      chooseBookmark(row.id)
      setRename(false)
    })
  }

  return (
    <Modal title="Shot editor" wide onClose={() => s.show()}>
      <div className="shotEditor">
        {error && (
          <div role="alert" className="shotError">
            {error}
            <IconButton icon={X} label="Dismiss shot error" onClick={() => fail(undefined)} />
          </div>
        )}
        <div className={'shotMonitor' + (aspect < 1 ? ' shotPortrait' : '')}>
          <div className="shotTools">
            <span className="shotNow">
              {view && shot
                ? shot.name +
                  ' · ' +
                  (heldEnd || edge === 'to' || (trimming && time === trimming.end) ? 'End' : 'Start')
                : (active?.name ?? 'Camera track')}
            </span>
            <select
              value={gate}
              aria-label="Preview aspect"
              title={
                'Start still and movie exports at ' +
                size.width +
                ' × ' +
                size.height +
                ' while this project is open. Change the size in Export.'
              }
              onChange={(e) => framing({ gate: e.target.value })}
            >
              {frames.map(([, , , , name]) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <IconButton
              icon={Scan}
              label="Safe areas"
              active={safe}
              onClick={() => framing({ safe: !safe })}
            />
            <IconButton
              icon={Grid3X3}
              label="Rule of thirds"
              active={thirds}
              onClick={() => framing({ thirds: !thirds })}
            />
          </div>
          <div className="shotMatte">
            <div
              className={'shotGate' + (shot && !playing ? (pan ? ' panning' : ' rotating') : '')}
              title={
                shot && !playing
                  ? 'Drag to ' +
                    (pan ? 'pan' : 'orbit') +
                    ' the selected ' +
                    (edge === 'to' ? 'end' : 'start') +
                    ' view. Shift-drag to pan.'
                  : undefined
              }
              style={{ aspectRatio: String(aspect), width: 'min(100%, ' + 100 * aspect + 'cqh)' }}
              onPointerDown={drag}
            >
              <Picture
                {...{ queue, doc: sample, aspect, camera: view, explode }}
                time={playing ? undefined : (adjust?.time ?? time)}
                adjusting={!!adjust}
              />
              {safe && <i className="shotSafe" />}
              {thirds && <i className="shotThirds" />}
            </div>
          </div>
          <div className="shotTools shotTransport">
            <IconButton icon={SkipBack} label="Return to start" onClick={() => seek(0)} />
            <IconButton
              icon={ChevronLeft}
              label="Previous frame"
              onClick={() => seek((Math.round(time * fps) - 1) / fps)}
            />
            <IconButton
              className="shotPlay"
              icon={playing ? Pause : Play}
              label={playing ? 'Pause preview' : 'Play preview'}
              onClick={() => {
                setLens('from')
                s.view.control({ playing: !playing })
                // Pause settles the sound clock first. Select the take now
                // on the monitor so the next lens gesture edits that take.
                if (playing) {
                  const stopped = shotAt(doc, s.view.timeline().time)
                  if (stopped) select(stopped.id)
                }
              }}
            />
            <IconButton
              icon={ChevronRight}
              label="Next frame"
              onClick={() => seek((Math.round(time * fps) + 1) / fps)}
            />
            <NumberField
              label="Preview time"
              suffix="s"
              value={time}
              commit={seek}
              min={0}
              max={duration}
              step={1 / fps}
            />
            <small>
              {loop && loopRange
                ? 'Loop ' + seconds(loopRange[0]) + ' – ' + seconds(loopRange[1])
                : fps + ' fps'}
            </small>
            <span className="shotSpacer" />
            {shot && (
              <div className="shotTools">
                <IconButton
                  label="Orbit camera"
                  icon={Orbit}
                  active={!pan}
                  onClick={() => togglePan(false)}
                />
                <IconButton label="Pan camera" icon={Hand} active={pan} onClick={() => togglePan(true)} />
                <IconButton label="Dolly in" icon={ZoomIn} onClick={() => frame(dollyCamera(camera, 0.85))} />
                <IconButton
                  label="Dolly out"
                  icon={ZoomOut}
                  onClick={() => frame(dollyCamera(camera, 1 / 0.85))}
                />
                <IconButton label="Frame all" icon={Focus} onClick={() => fit()} />
              </div>
            )}
          </div>
        </div>
        <div className="shotSettings">
          {shot ? (
            <>
              <div className="shotName">
                <b>{numberLabel(index + 1)}</b>
                <TextField
                  key={shot.id}
                  label="Shot name"
                  value={shot.name}
                  commit={(name) => submit('Rename shot', [put({ ...shot, name })])}
                />
                <small>{seconds(selectedShot.end - selectedShot.start)}</small>
                <IconButton
                  label={review ? 'Pause shot' : 'Play shot'}
                  title={
                    outsideLoop
                      ? 'Shot extends outside the timeline loop. Expand the loop first.'
                      : review
                        ? 'Pause shot'
                        : 'Play this shot once'
                  }
                  icon={review ? Pause : MonitorPlay}
                  active={!!review}
                  disabled={outsideLoop}
                  onClick={() => {
                    if (review) s.view.control({ playing: false })
                    else {
                      setReview(shot)
                      setLens('from')
                      s.view.control({ time: shot.start, playing: true })
                    }
                  }}
                />
              </div>
              <div className="shotTime">
                {(['start', 'end'] as const).map((side) => (
                  <NumberField
                    key={side}
                    prefix={side === 'start' ? 'In' : 'Out'}
                    label={'Shot ' + side}
                    value={selectedShot[side]}
                    suffix="s"
                    step={1 / fps}
                    {...trimLimits(doc, index, side)}
                    commit={(n) => trim({ ...shot, [side]: n }, side)}
                  />
                ))}
              </div>
              <div className="shotChoices" role="group" aria-label="Shot motion">
                {(['cut', 'linear', 'smooth'] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={mode === m}
                    onClick={() => setMotion(m)}
                    title={
                      m === 'cut'
                        ? 'Hold the start view. Switching to Cut removes the end view.'
                        : m === 'linear'
                          ? 'Move at a constant rate.'
                          : 'Ease in and out.'
                    }
                  >
                    {m === 'cut' ? 'Cut' : m === 'linear' ? 'Linear' : 'Smooth'}
                  </button>
                ))}
              </div>
              <FollowShot
                doc={doc}
                follow={shot.follow}
                change={(follow) =>
                  void submit(follow ? 'Track subject' : 'Release subject', [put({ ...shot, follow })], () =>
                    pick(shot, edge),
                  )
                }
              />
              <div className="shotHeading">
                Camera{' '}
                <small>
                  {shot.follow
                    ? 'Tracking'
                    : mode === 'cut'
                      ? 'Fixed view'
                      : mode === 'linear'
                        ? 'Constant speed'
                        : 'Ease in and out'}
                </small>
              </div>
              <div className="shotChoices" role="group" aria-label="Camera endpoints">
                <button aria-pressed={edge === 'from'} onClick={() => pick(shot)}>
                  Start view
                </button>
                <button
                  disabled={mode === 'cut'}
                  title={mode === 'cut' ? 'Choose Linear or Smooth to add an end view.' : undefined}
                  aria-pressed={edge === 'to'}
                  onClick={() => pick(shot, 'to')}
                >
                  End view
                </button>
              </div>
              <select value="" aria-label="Set view from" onChange={(e) => source(e.target.value)}>
                <option value="" disabled>
                  Set view from…
                </option>
                <option value="free">Free camera</option>
                <option value="track">Camera track at {seconds(at)}</option>
                {previous && <option value="previous">Previous shot end</option>}
                {next && <option value="next">Next shot start</option>}
                {mode !== 'cut' && (
                  <option value="other">{edge === 'to' ? 'Start' : 'End'} of this shot</option>
                )}
                <optgroup label="Frame visible geometry">
                  {!!doc.selection.length && <option value="selection">Frame selection</option>}
                  {Object.keys(presets).map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </optgroup>
              </select>
              <div className="shotTime">
                <select
                  aria-label="Shot projection"
                  value={camera.projection}
                  onChange={(e) => frame({ ...camera, projection: e.target.value as Camera['projection'] })}
                >
                  <option value="perspective">Perspective</option>
                  <option value="orthographic">Orthographic</option>
                </select>
                <NumberField
                  prefix="FOV"
                  suffix="°"
                  label="Shot field of view"
                  value={camera.fov}
                  min={5}
                  max={150}
                  step={0.25}
                  commit={(fov) => frame({ ...camera, fov })}
                />
              </div>
              {(['position', 'target'] as const).map((property) => (
                <div className="shotVector" key={property}>
                  <small>{property === 'position' ? 'Eye' : 'Aim'}</small>
                  <Vector
                    label={'Shot ' + property}
                    value={camera[property]}
                    commit={(v) => frame({ ...camera, [property]: v })}
                  />
                </div>
              ))}
            </>
          ) : (
            <div className="shotIntro">
              <Film />
              <h3>Frame your first shot</h3>
              <p>
                Move the playhead to the opening frame, then add a shot. The camera track plays in every gap.
              </p>
              <button className="primary" disabled={!insert} title={addTitle(insert)} onClick={() => add()}>
                <Plus />
                {insert && insert.extend ? 'Extend and add shot' : 'Add shot'}
              </button>
            </div>
          )}

          <div className="shotHeading">
            Bookmarks
            <button
              onClick={saveBookmark}
              disabled={bookmarks.length >= 128}
              title="Save the view at the playhead"
            >
              <BookmarkPlus />
              Save view
            </button>
          </div>
          {mark ? (
            <div className="shotTools">
              {rename ? (
                <>
                  <TextField
                    label="Bookmark name"
                    value={mark.name}
                    commit={(name) =>
                      submit(
                        'Rename camera bookmark',
                        [{ op: 'bookmark', bookmark: { ...mark, name } }],
                        () => setRename(false),
                      )
                    }
                  />
                  <IconButton label="Finish renaming" icon={Check} onClick={() => setRename(false)} />
                </>
              ) : (
                <>
                  <select
                    aria-label="Camera bookmark"
                    value={mark.id}
                    onChange={(e) => chooseBookmark(e.target.value)}
                  >
                    {bookmarks.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                  <button
                    title={shot ? 'Apply to the selected view' : addTitle(insert)}
                    disabled={!shot && !insert}
                    onClick={() => (shot ? frame(mark.camera) : add(false, mark.camera))}
                  >
                    {shot ? 'Apply' : insert && insert.extend ? 'Extend and add' : 'Add with view'}
                  </button>
                  <button onClick={() => setRename(true)}>Rename</button>
                  <IconButton
                    icon={Trash2}
                    label="Delete bookmark"
                    onClick={() => submit('Delete camera bookmark', [{ op: 'removeBookmark', id: mark.id }])}
                  />
                </>
              )}
            </div>
          ) : (
            <small>Save a view to reuse it across shots.</small>
          )}
        </div>
        <div className="shotSequence">
          <div className="shotTools shotActions">
            <strong>Sequence</strong>
            <small>
              {shots.length} {shots.length === 1 ? 'shot' : 'shots'} · {seconds(duration)}
            </small>
            <span className="shotSpacer" />
            {shot && (
              <>
                <button disabled={!insert} className="primary" onClick={() => add()} title={addTitle(insert)}>
                  <Plus />
                  {insert && insert.extend ? 'Extend and add shot' : 'Add shot'}
                </button>
                <button
                  disabled={!capacity || !canSplit(active, time)}
                  title="Split at the playhead"
                  onClick={split}
                >
                  <Scissors />
                  Split
                </button>
                <button disabled={!copy} title={addTitle(copy)} onClick={() => add(true)}>
                  <Copy />
                  {copy && copy.extend ? 'Extend and duplicate' : 'Duplicate'}
                </button>
                <span className="shotBreak" />
                <IconButton
                  label="Move shot earlier"
                  icon={ArrowLeft}
                  disabled={!previous}
                  onClick={() => reorder(-1)}
                />
                <IconButton
                  label="Move shot later"
                  icon={ArrowRight}
                  disabled={!next}
                  onClick={() => reorder(1)}
                />
                <IconButton
                  label="Delete shot"
                  icon={Trash2}
                  onClick={() =>
                    submit('Delete shot', [{ op: 'removeShot', id: shot.id }], () => {
                      select(next?.id ?? previous?.id)
                      setLens('from')
                      s.view.control({ time: shot.start, playing: false })
                    })
                  }
                />
              </>
            )}
            <span className="shotDivider" />
            <IconButton
              label="Undo"
              icon={Undo2}
              disabled={!s.store.canUndo}
              title={'Undo ' + (s.store.history.at(-1)?.label ?? '')}
              onClick={() => history('undo')}
            />
            <IconButton
              label="Redo"
              icon={Redo2}
              disabled={!s.store.canRedo}
              title={'Redo ' + (s.store.future.at(-1)?.label ?? '')}
              onClick={() => history('redo')}
            />
          </div>
          <Ruler {...{ doc, index, seek, pick, trim, preview: trimPreview }} />
          {shot && <Strip {...{ queue, doc: sample, aspect, explode, selected: shot.id, pick }} />}
          {shot && (
            <small className="shotHint">
              Drag the mint handles to trim. Gaps follow the camera track. Drag the preview to frame the
              selected view.
            </small>
          )}
        </div>
      </div>
    </Modal>
  )
}
