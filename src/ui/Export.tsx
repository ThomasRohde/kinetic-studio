import { useState, useRef, useEffect } from 'react'
import { FileJson, Box, Image, Film, AudioLines, Code2, Clapperboard, Download } from 'lucide-react'
import { exportProject } from '../assets'
import { exportSculta } from '../geometry'
import { errorMessage, type Studio, type ExportChoice } from '../studio'
import { stillDimensions } from '../render/preview'
import type { MovieContainer } from '../render/video'
import { baseRate, soundDuration } from '../sound/schema'
import { Modal } from './controls'
import { useStudio } from './state'
import './export.css'

const formats = [
  [
    'project',
    'Project',
    'Kinetic JSON',
    FileJson,
    'Editable solids, hierarchy, materials, lighting, camera, motion, physics and sound. Undo history and recovery copies stay in this browser.',
  ],
  [
    'glb',
    '3D scene',
    'GLB',
    Box,
    'Visible meshes, PBR materials, hierarchy and camera at the playhead. No modeling history.',
  ],
  [
    'animated',
    'Animated 3D',
    'GLB',
    Clapperboard,
    'Visible scene with motion and camera sampled at project fps. Fast spins or stepped keys may need a higher frame rate.',
  ],
  [
    'png',
    'Still image',
    'PNG',
    Image,
    'A clean render of the viewport at the playhead, preserving the current aspect and shading.',
  ],
  [
    'video',
    'Animation',
    'MP4 or WebM',
    Film,
    'One full timeline pass from zero at project fps. Auto tries MP4 first, then WebM. Maximum 1,800 frames.',
  ],
  [
    'wav',
    'WAV',
    'Stereo PCM',
    AudioLines,
    'Stereo mix from zero to the end of the timeline. Extend the timeline to let the last notes ring out.',
  ],
  [
    'sculta',
    'Sculta-Pipe',
    'Source',
    Code2,
    'Editable solid definitions and transforms at this instant. Complex multi-part scripts may need separate export. No timeline or studio lighting.',
  ],
] as const

type Settings = {
  container: MovieContainer
  compact: boolean
  includeSound: boolean
  rate: 44100 | 48000
  bits: 16 | 24
}

function Choice<T extends string | number | boolean>({
  label,
  options,
  value,
  disabled,
  change,
}: {
  label: string
  options: [T, string][]
  value: T
  disabled: boolean
  change: (value: T) => void
}) {
  return (
    <div className="row">
      {label}
      <div className="exportChoice" role="group" aria-label={label}>
        {options.map(([key, text]) => (
          <button key={text} disabled={disabled} aria-pressed={key === value} onClick={() => change(key)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 15000)
}

async function generate(
  s: Studio,
  format: ExportChoice,
  width: number,
  selection: boolean,
  settings: Settings,
  signal: AbortSignal,
  progress: (p: number, stage?: string) => void,
) {
  const { doc } = s
  function mix(rate: Settings['rate'], signal: AbortSignal, progress: (value: number) => void) {
    signal.throwIfAborted()
    if (s.doc !== doc) throw Error('The project changed. Please start the export again.')
    return s.sound.render(doc, { signal, rate, start: 0, duration: doc.timeline.duration, progress })
  }
  if (s.simulation.previewing && format !== 'png')
    throw Error(
      'A physics preview is active. Bake it to include the motion, or reset the preview in Physics before exporting.',
    )
  const { time, explode } = s.view.timeline()
  switch (format) {
    case 'project':
      return exportProject(doc, s.assets)
    case 'glb':
    case 'animated': {
      const { exportGlb } = await import('../render/glb')
      if (s.doc !== doc) throw Error('The project changed. Please start the export again.')
      return {
        blob: await exportGlb(doc, s.model, { animated: format === 'animated', time, explode, signal }),
        ext: 'glb',
      }
    }
    case 'png': {
      const uri = await s.view.capture(width, signal)
      return { blob: await (await fetch(uri, { signal })).blob(), ext: 'png' }
    }
    case 'wav': {
      const { exportWav } = await import('../render/audio')
      const audio = await mix(settings.rate, signal, (p) => progress(p * 0.9, 'Rendering sound'))
      const blob = await exportWav(audio, settings.bits, signal, (p) =>
        progress(0.9 + p * 0.1, 'Writing WAV'),
      )
      return { blob, ext: 'wav' }
    }
    case 'video': {
      const { video } = await import('../render/video')
      if (s.doc !== doc) throw Error('The project changed. Please start the export again.')
      return video(s.view, doc, width, signal, progress, {
        container: settings.container,
        compact: settings.compact,
        sound: settings.includeSound ? (signal, report) => mix(baseRate, signal, report) : undefined,
      })
    }
    case 'sculta': {
      const src = exportSculta(doc, {
        time,
        explode,
        ids: selection ? doc.selection : [],
        diagnostics: s.model.diagnostics,
      })
      return { blob: new Blob([src], { type: 'text/plain;charset=utf-8' }), ext: 'sculta' }
    }
  }
}
export function ExportDialog() {
  const s = useStudio()
  const { duration, fps } = s.doc.timeline
  const hasSources = Boolean(s.doc.sound?.sources.length)
  const [settings, configure] = useState<Settings>({
    container: 'auto',
    compact: false,
    includeSound: hasSources,
    rate: baseRate,
    bits: 16,
  })
  const [format, pick] = useState<ExportChoice>(s.exportRequest)
  const [error, fail] = useState('')
  const [width, resolution] = useState(format === 'video' ? 1280 : 1920)
  const [selection, limit] = useState(false)
  const [progress, set] = useState<{ value: number; stage: string }>()
  const control = useRef<AbortController | null>(null)
  useEffect(() => () => control.current?.abort(), [])
  const busy = progress !== undefined
  const withSound = format === 'wav' || (format === 'video' && settings.includeSound)
  const soundError =
    withSound &&
    (!hasSources
      ? 'Add a source in Sound to export audio.'
      : duration > soundDuration
        ? 'Shorten the timeline to ' + soundDuration + ' seconds to export sound.'
        : '')
  function update(patch: Partial<Settings>) {
    configure({ ...settings, ...patch })
    fail('')
  }
  const close = () => {
    if (control.current) control.current.abort()
    else s.show()
  }
  async function start() {
    if (control.current) return
    const name =
      s.doc.name
        .replace(/[^\p{L}\p{N}\-_. ]+/gu, ' ')
        .trim()
        .slice(0, 100) || 'Kinetic'
    const controller = (control.current = new AbortController())
    set({ value: 0, stage: 'Preparing' })
    fail('')
    try {
      const { blob, ext } = await generate(
        s,
        format,
        width,
        selection,
        settings,
        controller.signal,
        (value, stage = 'Preparing') => set({ value, stage }),
      )
      controller.signal.throwIfAborted()
      download(blob, name + (format === 'animated' ? ' - motion' : '') + '.' + ext)
      s.show()
      s.message('Download prepared · ' + Math.max(0.01, Number((blob.size / 1048576).toFixed(2))) + ' MB')
    } catch (e) {
      if (!controller.signal.aborted) fail(errorMessage(e))
    } finally {
      set(undefined)
      control.current = null
    }
  }
  return (
    <Modal title="Export" onClose={close}>
      <div className="formats exportFormats">
        {formats.map(([key, label, ext, Icon]) => (
          <button
            disabled={busy}
            key={key}
            aria-label={key === 'wav' ? 'WAV' : undefined}
            aria-pressed={format === key}
            onClick={() => {
              pick(key)
              s.exportRequest = key
              fail('')
              if (key === 'video') resolution(1280)
              else resolution(1920)
            }}
          >
            <Icon />
            <strong>{label}</strong>
            <small>{key === 'project' && s.doc.assets?.length ? 'Kinetic package' : ext}</small>
          </button>
        ))}
      </div>
      <p>{formats.find((f) => f[0] === format)![4]}</p>
      {s.simulation.previewing && format !== 'png' && (
        <button
          className="secondary"
          onClick={() => {
            s.show()
            s.inspect('physics')
          }}
        >
          Open Physics to bake or reset the preview
        </button>
      )}
      {format === 'project' && !!s.doc.assets?.length && (
        <small>
          The .kinetic file includes original image and sound files with any embedded metadata, including
          location.
        </small>
      )}
      {(format === 'png' || format === 'video') && (
        <label className="row">
          Resolution
          <select
            disabled={busy}
            value={width}
            onChange={(e) => {
              resolution(+e.target.value)
              fail('')
            }}
          >
            {(format === 'png' ? [960, 1280, 1920, 2560, 3840, 4096] : [640, 960, 1280, 1920]).map((w) => (
              <option key={w} value={w}>
                {format === 'png'
                  ? stillDimensions(w, s.view.rig.aspect).width +
                    ' × ' +
                    stillDimensions(w, s.view.rig.aspect).height
                  : w + ' × ' + Math.max(2, 2 * Math.round(w / s.view.rig.aspect / 2))}
              </option>
            ))}
          </select>
        </label>
      )}
      {format === 'sculta' && s.doc.selection.length > 0 && (
        <label className="row">
          Limit to selection and children
          <input
            disabled={busy}
            type="checkbox"
            checked={selection}
            onChange={(e) => limit(e.target.checked)}
          />
        </label>
      )}
      {format === 'video' && (
        <div className="exportSettings">
          <Choice<MovieContainer>
            label="Container"
            options={[
              ['auto', 'Auto'],
              ['mp4', 'MP4'],
              ['webm', 'WebM'],
            ]}
            disabled={busy}
            value={settings.container}
            change={(container) => update({ container })}
          />
          <Choice
            label="Quality"
            options={[
              [false, 'High'],
              [true, 'Compact'],
            ]}
            disabled={busy}
            value={settings.compact}
            change={(compact) => update({ compact })}
          />
          <label className="row">
            Include sound
            <input
              type="checkbox"
              checked={settings.includeSound}
              disabled={busy || (!hasSources && !settings.includeSound)}
              onChange={(e) => update({ includeSound: e.target.checked })}
            />
          </label>
          <small>
            {duration} s · {fps} fps · {Math.ceil(duration * fps - 1e-8)} frames ·{' '}
            {settings.includeSound
              ? '48 kHz stereo · ' + (settings.compact ? '128' : '192') + '\u00a0kbps'
              : hasSources
                ? 'Silent'
                : 'No sound sources'}
          </small>
        </div>
      )}
      {format === 'wav' && (
        <div className="exportSettings">
          <Choice<Settings['rate']>
            label="Sample rate"
            options={[
              [44100, '44.1 kHz'],
              [48000, '48 kHz'],
            ]}
            disabled={busy}
            value={settings.rate}
            change={(rate) => update({ rate })}
          />
          <Choice<Settings['bits']>
            label="Bit depth"
            options={[
              [16, '16-bit'],
              [24, '24-bit'],
            ]}
            disabled={busy}
            value={settings.bits}
            change={(bits) => update({ bits })}
          />
          <small>
            {duration} s · Uncompressed stereo ·{' '}
            {((duration * settings.rate * settings.bits) / 4e6).toFixed(2)} MB
          </small>
        </div>
      )}
      {withSound && s.doc.sound?.mix?.mute && (
        <small>The master mix is muted. This track will be silent.</small>
      )}
      {(error || soundError) && <pre role="alert">{error || soundError}</pre>}
      {progress && (
        <div className="exportProgress">
          <small className="row">
            <span role="status">{progress.stage}</span>
            {Math.round(100 * progress.value)}%
          </small>
          <progress aria-label="Export progress" value={progress.value || undefined} max={1} />
        </div>
      )}
      <div className="actions">
        <button onClick={close}>{busy ? 'Cancel export' : 'Cancel'}</button>
        <button className="primary" disabled={busy || Boolean(soundError)} onClick={start}>
          <Download />
          {busy ? 'Preparing…' : 'Download'}
        </button>
      </div>
    </Modal>
  )
}
