import { useState, useRef } from 'react'
import { FileJson, Box, Image, Film, Code2, Clapperboard, Download } from 'lucide-react'
import { exportProject } from '../assets'
import { exportSculta } from '../geometry'
import { errorMessage, type Studio, type ExportChoice } from '../studio'
import { stillDimensions } from '../render/preview'
import { Modal } from './controls'
import { useStudio } from './state'

const formats = [
  [
    'project',
    'Project',
    'Kinetic JSON',
    FileJson,
    'All geometry definitions, hierarchy, materials, lighting, camera and editable motion. Local undo history and recovery copies stay in this browser.',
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
    'A studio render of one timeline pass, without audio, at project fps. Uses the first supported encoder. Maximum 1,800 frames.',
  ],
  [
    'sculta',
    'Sculta-Pipe',
    'Source',
    Code2,
    'Editable solid definitions and transforms at this instant. Complex multi-part scripts may need separate export. No timeline or studio lighting.',
  ],
] as const
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

async function generate(
  s: Studio,
  format: ExportChoice,
  width: number,
  selection: boolean,
  signal: AbortSignal,
  progress: (p: number) => void,
) {
  const { doc } = s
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
    case 'video': {
      const { video } = await import('../render/video')
      if (s.doc !== doc) throw Error('The project changed. Please start the export again.')
      return video(s.view, doc, width, signal, progress)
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
  const [format, pick] = useState<ExportChoice>(s.exportRequest)
  const [error, fail] = useState('')
  const [width, resolution] = useState(format === 'video' ? 1280 : 1920)
  const [selection, limit] = useState(false)
  const [progress, set] = useState<number>()
  const control = useRef<AbortController | null>(null)
  const busy = progress !== undefined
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
    set(0)
    fail('')
    try {
      const { blob, ext } = await generate(s, format, width, selection, controller.signal, set)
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
      <div className="formats">
        {formats.map(([key, label, ext, Icon]) => (
          <button
            disabled={busy}
            key={key}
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
          The .kinetic file includes all {s.doc.assets.length} original images with any embedded metadata,
          including location.
        </small>
      )}
      {(format === 'png' || format === 'video') && (
        <label className="row">
          Resolution
          <select disabled={busy} value={width} onChange={(e) => resolution(+e.target.value)}>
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
        <small>
          {s.doc.timeline.duration} seconds · {s.doc.timeline.fps} fps ·{' '}
          {Math.ceil(s.doc.timeline.duration * s.doc.timeline.fps)} frames
        </small>
      )}
      {error && <pre role="alert">{error}</pre>}
      {busy && <progress value={progress || undefined} max={1} />}
      <div className="actions">
        <button onClick={close}>{busy ? 'Cancel export' : 'Cancel'}</button>
        <button className="primary" disabled={busy} onClick={start}>
          <Download />
          {busy ? 'Preparing…' : 'Download'}
        </button>
      </div>
    </Modal>
  )
}
