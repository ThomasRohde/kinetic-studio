import { hasSound } from '../sound/schema'
import { useEffect, useState } from 'react'
import { Scan, RefreshCw } from 'lucide-react'
import type { Camera, SceneDocument } from '../core/schema'
import type { Product, Workload } from '../production/jobs'
import { frames } from '../production/framing'
import type { GameOptions } from '../interchange/schema'
import { GameExport } from './GameExport'
import { useStudio } from './state'
import { NumberField } from './controls'
import { ClearanceSetup } from './Clearances'
import { size } from './Jobs'

type Settings = GameOptions & {
  width?: number
  height?: number
  time?: number
  start?: number
  duration?: number
  background?: string
  camera?: Camera
  includeSound?: boolean
  compact?: boolean
  container?: 'auto' | 'mp4' | 'webm'
  quality?: 'draft' | 'standard' | 'high'
  bits?: 16 | 24
  rate?: 44100 | 48000
  ids?: string[]
  stem?: 'machine' | 'direct' | 'room' | 'soundtrack'
}
export function Choice<T extends string | number | boolean>({
  label,
  options,
  value,
  change,
}: {
  label: string
  options: [T, string][]
  value: T
  change: (value: T) => void
}) {
  return (
    <div className="row">
      {label}
      <div className="exportChoice" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button key={text} aria-pressed={key === value} onClick={() => change(key)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

const presets = [
  ['640', 640, 360, 'Preview'],
  ['960', 960, 540, '540p'],
  ['1280', 1280, 720, 'HD'],
  frames[0],
  ['2560', 2560, 1440, 'QHD'],
  ['3840', 3840, 2160, 'UHD'],
  ...frames.slice(1),
  ['4096', 4096, 2160, 'DCI 4K'],
] as const
function Dimensions({ o, patch }: { o: Settings; patch: (p: Settings) => void }) {
  const width = o.width ?? 1920,
    height = o.height ?? Math.max(2, 2 * Math.round((width * 9) / 32))
  const preset = presets.find(([, w, h]) => width === w && height === h)
  const [custom, set] = useState(false)
  return (
    <>
      <label className="row">
        Resolution
        <select
          aria-label="Resolution"
          value={custom || !preset ? 'custom' : preset[0]}
          onChange={(e) => {
            const hit = presets.find((p) => p[0] === e.target.value)
            set(!hit)
            if (hit) patch({ width: hit[1], height: hit[2] })
          }}
        >
          {presets.map(([id, w, h, name]) => (
            <option key={id} value={id}>
              {w} × {h} · {name}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
      </label>
      {(custom || !preset) && (
        <div className="row">
          Size
          <NumberField
            value={width}
            label="Output width"
            suffix="px"
            min={2}
            max={4096}
            step={2}
            commit={(v) => patch({ width: Math.round(v) })}
          />
          ×
          <NumberField
            value={height}
            label="Output height"
            suffix="px"
            min={2}
            max={4096}
            step={2}
            commit={(v) => patch({ height: Math.round(v) })}
          />
        </div>
      )}
    </>
  )
}
function Gate({
  o,
  patch,
  doc,
  video,
}: {
  o: Settings
  patch: (p: Settings) => void
  doc: SceneDocument
  video: boolean
}) {
  const s = useStudio()
  const useTrack = video ? 'Camera track & shots' : 'Authored camera'
  return (
    <details className="gateOptions">
      <summary>Camera &amp; background</summary>
      <div className="row cameraChoices">
        <button aria-pressed={!o.camera} onClick={() => patch({ camera: undefined })}>
          {useTrack}
        </button>
        <button aria-pressed={!!o.camera} onClick={() => patch({ camera: s.view.viewState().camera })}>
          Free lens
        </button>
      </div>
      {!!doc.bookmarks?.length && (
        <div className="cameraChoices">
          {doc.bookmarks.map((mark) => (
            <button
              key={mark.id}
              aria-pressed={JSON.stringify(o.camera) === JSON.stringify(mark.camera)}
              onClick={() => patch({ camera: mark.camera })}
            >
              {mark.name}
            </button>
          ))}
        </div>
      )}
      {o.camera && (
        <small>
          Fixed {o.camera.projection} camera · {+o.camera.fov.toFixed(2)}° field of view
        </small>
      )}
      <div className="row">
        Background
        <div className="cameraChoices">
          <button disabled={!o.background} onClick={() => patch({ background: undefined })}>
            Use scene
          </button>
          <input
            aria-label="Output background"
            type="color"
            value={o.background ?? doc.lighting.background}
            onChange={(e) => patch({ background: e.target.value })}
          />
        </div>
      </div>
    </details>
  )
}
export function SettingsPanel({
  format,
  options,
  change,
  editing,
  estimate,
}: {
  format: Product
  options: Record<string, unknown>
  change: (value: Record<string, unknown>) => void
  editing: (b: boolean) => void
  estimate?: Workload
}) {
  const s = useStudio()
  const d = s.doc,
    o = options as Settings
  const patch = (p: Settings) => change({ ...o, ...p })
  const video = format === 'video',
    wav = format === 'wav',
    png = format === 'png'
  const start = o.start ?? 0,
    duration = o.duration ?? d.timeline.duration - start,
    end = start + duration
  if (format === 'game') return <GameExport studio={s} options={o} change={change} hidePreflight />
  if (format === 'validation') return <ClearanceSetup options={options} change={change} editing={editing} />
  return (
    <div className="exportSettings">
      {(video || png) && <Dimensions o={o} patch={patch} />}
      {(format === 'animated' || video) && (
        <div className="row">
          Frame rate
          <NumberField
            label="Output frame rate"
            value={o.fps ?? d.timeline.fps}
            suffix="fps"
            min={1}
            max={240}
            commit={(fps) => patch({ fps: video ? fps : Math.round(fps) })}
          />
        </div>
      )}
      {(format === 'glb' || format === 'animated') && (
        <div className="row">
          Camera aspect
          <NumberField
            label="Camera aspect"
            value={o.aspect ?? 16 / 9}
            step={0.01}
            min={0.1}
            max={10}
            commit={(aspect) => patch({ aspect })}
          />
        </div>
      )}
      {(video || wav || format === 'cues') && (
        <div className="row gateRange">
          <span>Range</span>
          <NumberField
            value={start}
            label="Output start"
            min={0}
            step={0.1}
            max={Math.max(0, end - 0.001)}
            suffix="s"
            commit={(v) => patch({ start: v, duration: end - v })}
          />
          to
          <NumberField
            value={end}
            label="Output end"
            min={start + 0.001}
            step={0.1}
            max={d.timeline.duration}
            suffix="s"
            commit={(v) => patch({ duration: v - start })}
          />
        </div>
      )}
      {video && (
        <>
          <Choice
            label="Container"
            options={[
              ['auto', 'Auto'],
              ['mp4', 'MP4'],
              ['webm', 'WebM'],
            ]}
            value={o.container ?? 'auto'}
            change={(container) => patch({ container })}
          />
          <Choice
            label="Bitrate"
            options={[
              [false, 'High'],
              [true, 'Compact'],
            ]}
            value={!!o.compact}
            change={(compact) => patch({ compact })}
          />
          <label className="row">
            Include sound{' '}
            <input
              type="checkbox"
              checked={o.includeSound ?? hasSound(d)}
              disabled={!hasSound(d) && !o.includeSound}
              onChange={(e) => patch({ includeSound: e.target.checked })}
            />
          </label>
        </>
      )}
      {png && (
        <div className="row">
          Capture time
          <NumberField
            label="Still time"
            value={o.time ?? s.view.timeline().time}
            suffix="s"
            min={0}
            max={d.timeline.duration}
            step={0.1}
            commit={(time) => patch({ time })}
          />
        </div>
      )}
      {(video || png) && (
        <>
          <Choice
            label="Rendering"
            value={o.quality ?? 'standard'}
            options={[
              ['draft', 'Draft'],
              ['standard', 'Standard'],
              ['high', 'High'],
            ]}
            change={(quality) => patch({ quality })}
          />
          <Gate o={o} patch={patch} doc={d} video={video} />
        </>
      )}
      {wav && (
        <>
          <Choice
            label="Sample rate"
            options={[
              [44100, '44.1 kHz'],
              [48000, '48 kHz'],
            ]}
            value={o.rate ?? 48000}
            change={(rate) => patch({ rate })}
          />
          <Choice
            label="Bit depth"
            options={[
              [16, '16-bit'],
              [24, '24-bit'],
            ]}
            value={o.bits ?? 16}
            change={(bits) => patch({ bits })}
          />
          <label className="row">
            Layer
            <select
              aria-label="Sound layer"
              value={o.stem ?? ''}
              onChange={(e) => patch({ stem: (e.target.value || undefined) as Settings['stem'] })}
            >
              <option value="">Whole mix</option>
              <option value="machine">Machine with room</option>
              <option value="direct">Machine without room</option>
              <option value="room">Room only</option>
              <option value="soundtrack">Soundtrack only</option>
            </select>
          </label>
          <small>Uncompressed stereo PCM · {+duration.toFixed(4)} seconds</small>
        </>
      )}
      {format === 'sculta' && s.doc.selection.length > 0 && (
        <label className="row">
          Limit to selection and children
          <input
            type="checkbox"
            checked={!!o.ids?.length}
            onChange={(e) => patch({ ids: e.target.checked ? d.selection : undefined })}
          />
        </label>
      )}
    </div>
  )
}

export function FramePreview({
  options,
  format,
  enabled,
}: {
  options: Settings
  format: Product
  enabled: boolean
}) {
  const s = useStudio()
  const [still, show] = useState(''),
    [error, fail] = useState(''),
    [iteration, refresh] = useState(0),
    [guides, guide] = useState(s.shotGuides.safe)
  const ratio = (options.width ?? 1920) / (options.height ?? 1080)
  const [pose] = useState(() => s.view.timeline().time)
  const video = format === 'video'
  const t0 = video ? (options.start ?? 0) : 0,
    t1 = video ? t0 + (options.duration ?? s.doc.timeline.duration - t0) : s.doc.timeline.duration
  const [time, seek] = useState(pose)
  const at = Math.min(t1, Math.max(t0, video ? time : (options.time ?? pose)))
  const camera = options.camera,
    background = options.background,
    quality = options.quality
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      fail('')
      try {
        const width = Math.max(2, Math.round(600 * Math.min(1, ratio)))
        const height = Math.max(2, Math.round(600 / Math.max(1, ratio)))
        const blob = await s.view.still(width, signal, {
          thumbnail: true,
          height,
          time: at,
          doc: s.view.sample(),
          camera,
          background,
          quality,
          explode: s.view.timeline().explode,
        })
        if (!signal.aborted) show(URL.createObjectURL(blob))
      } catch (error) {
        if (!signal.aborted) fail(error instanceof Error ? error.message : 'Unable to render preview.')
      }
    }, 130)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [s, enabled, s.doc, at, ratio, camera, background, quality, iteration])
  useEffect(
    () => () => {
      if (still) URL.revokeObjectURL(still)
    },
    [still],
  )
  return (
    <div className="outputPreview">
      <div className="previewMatte">
        {error ? (
          <button onClick={() => refresh(iteration + 1)} title={error}>
            <RefreshCw />
            Retry preview
          </button>
        ) : still ? (
          <div
            className="outputFrame"
            style={{ aspectRatio: ratio, width: 'min(100%, ' + Math.round(244 * ratio) + 'px)' }}
          >
            <img alt="Output framing preview" src={still} />
            {guides && <div className="safeArea" />}
          </div>
        ) : (
          <small>Preparing preview…</small>
        )}
      </div>
      <div className="previewScrub">
        <span>{at.toFixed(2)} s</span>
        {video && (
          <input
            aria-label="Preview movie time"
            type="range"
            min={t0}
            max={t1}
            step={1 / (options.fps ?? s.doc.timeline.fps)}
            value={at}
            onChange={(e) => seek(+e.target.value)}
          />
        )}
        <button
          title="Safe areas at 5% and 10%. Guides stay out of the file."
          aria-pressed={guides}
          onClick={() => guide(!guides)}
        >
          <Scan /> Safe areas
        </button>
      </div>
    </div>
  )
}
