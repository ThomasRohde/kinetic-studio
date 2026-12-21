import { useEffect, useLayoutEffect, useRef, useMemo, useState } from 'react'
import {
  Check,
  Search,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  LoaderCircle,
  Columns2,
  Sun,
  Link2,
  ChevronLeft,
} from 'lucide-react'
import { isImage, idSchema, type Material } from '../core'
import { resolvedRegions } from '../core/materials'
import { generateFinish } from '../finishes/generate'
import { finishKinds, finishes, type FinishKind } from '../finishes/schema'
import { thumbnailSize } from '../finishes/types'
import { FinishStage, type StudyShape } from '../render/surfaces/lab'
import { normalizedSurface } from '../render/surfaces/procedural'
import { assignDraft, labTarget, paletteCounts, sampleRecipe, type Destination } from '../surface/lab'
import { errorMessage, uid } from '../studio'
import { IconButton, Modal } from './controls'
import { useStudio, short } from './state'
import { FinishFields } from './FinishFields'
import './finishLab.css'

const thumbs = new Map<FinishKind, string>()
function useLibrary() {
  const [images, show] = useState(() => new Map(thumbs))
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const render = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = thumbnailSize
      const context = canvas.getContext('2d')
      if (!context) return
      for (const kind of finishKinds) {
        if (signal.aborted) break
        if (thumbs.has(kind)) continue
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        if (signal.aborted) break
        try {
          const data = await generateFinish({ kind, seed: 17, resolution: 128 }, signal)
          if (signal.aborted) break
          context.putImageData(new ImageData(data.thumbnail, thumbnailSize, thumbnailSize), 0, 0)
          thumbs.set(kind, canvas.toDataURL())
          show(new Map(thumbs))
        } catch {
          if (signal.aborted) break
        }
      }
    }
    void render()
    return () => controller.abort()
  }, [])
  return images
}

export default function FinishLab() {
  const s = useStudio()
  const [session] = useState(() => ({
    doc: s.doc,
    stamp: { ...s.stamp, expectedSelectionRevision: s.store.selectionRevision },
    target: labTarget(s.doc, s.regionTarget),
  }))
  const { doc, stamp, target } = session
  const { initial, active, region, shared, allowLocal, ids } = target
  const stale =
    s.doc.id !== doc.id ||
    s.doc.revision !== doc.revision ||
    s.store.selectionRevision !== stamp.expectedSelectionRevision
  const selected = active ? s.model.parts.get(active.id)?.solid : undefined
  const [destination, setDestination] = useState<Destination>(allowLocal ? 'local' : 'new')
  const [name, rename] = useState(() => uid('finish'))
  const [draft, setDraft] = useState(initial)
  const [filter, search] = useState('')
  const [family, choose] = useState('All')
  const [shape, pick] = useState<StudyShape>(selected ? 'part' : 'collar')
  const [tab, go] = useState<'Surface' | 'Age' | 'Mapping'>('Surface')
  const [compare, toggle] = useState(false)
  const [split, move] = useState(0.5)
  const [angle, turn] = useState(-26)
  const [size, measure] = useState<number[]>([])
  const [busy, work] = useState(false)
  const [pending, prepare] = useState(false)
  const [error, fail] = useState('')
  const [renderError, report] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<FinishStage | undefined>(undefined)
  const running = useRef<AbortController | undefined>(undefined)
  const images = useLibrary()
  const targets = useMemo(() => {
    if (region) return new Set([region.part])
    if (!active) return
    const overrides = resolvedRegions(doc, active)
    if (!overrides) return
    return new Set(
      s.model
        .diagnostics(active.id)
        ?.regions?.filter((r) => !Object.hasOwn(overrides, r.part))
        .map((r) => r.part),
    )
  }, [doc, region, active, s])
  useLayoutEffect(() => {
    if (stale) return
    let stage: FinishStage
    try {
      stage = new FinishStage(canvas.current!, doc.assets?.filter(isImage) ?? [], s.assets.read, selected)
      view.current = stage
    } catch (e) {
      report(errorMessage(e))
      return
    }
    return () => {
      stage.dispose()
      view.current = undefined
    }
  }, [doc, s, selected, stale])
  useEffect(() => () => running.current?.abort(), [])
  const p = draft.procedural
  const splitOn = compare && !!p?.weather
  useEffect(() => {
    const stage = view.current
    if (!stage || stale) return
    const ctl = new AbortController()
    const { signal } = ctl
    prepare(true)
    const timer = setTimeout(() => {
      void stage.set(draft, shape, targets, splitOn, signal).then(
        (dim) => {
          if (!signal.aborted) {
            measure(dim ?? [])
            report('')
            prepare(false)
          }
        },
        (e) => {
          if (!signal.aborted) {
            report(errorMessage(e))
            prepare(false)
          }
        },
      )
    }, 115)
    return () => {
      clearTimeout(timer)
      ctl.abort()
    }
  }, [draft, shape, targets, splitOn, stale])
  useEffect(() => view.current?.wipe(splitOn ? split : 0), [split, splitOn, stale])
  useEffect(() => view.current?.light(angle), [angle, stale])
  const close = () => {
    running.current?.abort()
    s.show()
  }
  const save = async () => {
    if (stale || busy) return
    const ctl = new AbortController()
    running.current = ctl
    fail('')
    work(true)
    try {
      const commands = assignDraft(doc, target, draft, destination, name)
      await s.store.apply(commands, {
        ...stamp,
        label:
          destination === 'edit'
            ? 'Edit ' + shared
            : region
              ? 'Finish ' + region.part
              : 'Apply surface recipe',
        signal: ctl.signal,
      })
      if (s.sheet === 'lab') s.show()
    } catch (e) {
      if (!ctl.signal.aborted) fail(errorMessage(e))
    } finally {
      running.current = undefined
      work(false)
    }
  }
  const visible = finishKinds.filter(
    (k) =>
      k !== 'plain' &&
      (family === 'All' || family === finishes[k].family) &&
      (finishes[k].name + ' ' + finishes[k].family + ' ' + k)
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
  )
  const tile = normalizedSurface(draft).mapping
  const applyNew = (kind: FinishKind) => {
    setDraft(sampleRecipe(kind))
    toggle(false)
    go('Surface')
    fail('')
  }
  const scope = active && s.model.diagnostics(active.id)
  const coverage = scope
    ? {
        planar: Math.max(...scope.min.map(Math.abs), ...scope.max.map(Math.abs)) * 2,
        box: Math.max(...scope.max.map((v, i) => v - scope.min[i])),
      }
    : { box: Math.max(...size, 54), planar: Math.max(...size, 54) }
  const title = region
    ? region.part
    : ids.length > 1
      ? ids.length + ' solids'
      : (active?.name ?? 'Project palette')
  const beside = shared ? (paletteCounts(doc).get(shared) ?? 0) : 0
  const prompt =
    destination === 'edit'
      ? 'Update shared'
      : destination === 'new'
        ? !allowLocal && !region
          ? 'Save material'
          : 'Save & assign'
        : 'Apply finish'
  return (
    <Modal title="Surface lab" wide onClose={close}>
      <div className="labShell">
        <div className="labLibrary">
          <div className="labFilters">
            <label className="search">
              <Search />
              <input
                type="search"
                aria-label="Find a finish"
                placeholder="Find a finish"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <select aria-label="Surface family" value={family} onChange={(e) => choose(e.target.value)}>
              <option value="All">All finishes</option>
              {['Metal', 'Coating', 'Polymer', 'Textile', 'Industrial', 'Weathering'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </div>
          <div className="labGrid scroll">
            {visible.map((kind) => {
              const spec = finishes[kind],
                image = images.get(kind)
              return (
                <button
                  key={kind}
                  aria-pressed={kind === p?.kind}
                  onClick={() => applyNew(kind)}
                  title={spec.name}
                >
                  {image ? <img src={image} alt="" /> : <i style={{ background: spec.color }} />}
                  <span>{spec.name}</span>
                </button>
              )
            })}
            {!visible.length && <small>No matching finishes</small>}
          </div>
        </div>
        <div className="labMain">
          <div className="labTop">
            <div className="seg">
              {(['part', 'collar', 'sphere'] as const).map((x) => (
                <button
                  key={x}
                  aria-pressed={x === shape}
                  disabled={x === 'part' && !selected}
                  onClick={() => {
                    pick(x)
                    view.current?.reset()
                  }}
                >
                  {x === 'part' ? 'Part' : x === 'collar' ? 'Collar' : 'Sphere'}
                </button>
              ))}
            </div>
            <div className="labTools">
              <IconButton icon={ZoomOut} label="Zoom out" onClick={() => view.current?.magnify(0.8)} />
              <IconButton icon={ZoomIn} label="Zoom in" onClick={() => view.current?.magnify(1.25)} />
              <IconButton icon={RotateCcw} label="Reset view" onClick={() => view.current?.reset()} />
            </div>
          </div>
          <div className="labPicture">
            <canvas
              ref={canvas}
              aria-label="Interactive surface preview"
              tabIndex={0}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  view.current?.orbit(e.movementX, e.movementY)
              }}
              onKeyDown={(e) => {
                if (e.key.startsWith('Arrow')) {
                  e.preventDefault()
                  e.stopPropagation()
                  view.current?.orbit(
                    e.key === 'ArrowRight' ? -8 : e.key === 'ArrowLeft' ? 8 : 0,
                    e.key === 'ArrowUp' ? 8 : e.key === 'ArrowDown' ? -8 : 0,
                  )
                }
              }}
            />
            {splitOn && (
              <>
                <span className="labLeft">Clean</span>
                <span className="labRight">Weathered</span>
                <div className="labCut" style={{ left: split * 100 + '%' }} />
                <input
                  aria-label="Comparison position"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={split}
                  onChange={(e) => move(e.target.valueAsNumber)}
                />
              </>
            )}
            {!splitOn && (
              <small className="labSize">
                {size.length ? size.map((x) => short(x, 1)).join(' × ') + ' mm' : ''}
              </small>
            )}
            {pending && !stale && (
              <span className="labProgress">
                <LoaderCircle className="spin" /> Updating
              </span>
            )}
          </div>
          <div className="labLight">
            <label title="Rotate the studio light">
              <Sun />
              <input
                type="range"
                aria-label="Light direction"
                min={-180}
                max={180}
                value={angle}
                onChange={(e) => turn(e.target.valueAsNumber)}
              />
            </label>
            <button
              className="secondary"
              aria-pressed={splitOn}
              disabled={!p?.weather}
              title="Choose a weathering preset on Age first"
              onClick={() => toggle(!compare)}
            >
              <Columns2 /> Compare clean
            </button>
          </div>
          <div className="labCaption">
            <strong>{title}</strong>
            <span>
              {p ? finishes[p.kind].name : 'Physical finish'}
              {tile?.size ? ' · ' + tile.size.join(' × ') + (tile.mode === 'uv' ? ' UV' : ' mm') : ''}
            </span>
            <small>
              {shape === 'part' && targets?.size === 0
                ? 'All regions have explicit assignments. Select a region to change its finish.'
                : 'Drag to rotate. Preview uses studio lighting and tiles up to 256 px.'}
            </small>
          </div>
        </div>
        <div className="labSidebar">
          <div className="seg">
            {(['Surface', 'Age', 'Mapping'] as const).map((name) => (
              <button key={name} onClick={() => go(name)} aria-pressed={name === tab}>
                {name}
              </button>
            ))}
          </div>
          <div className="labFields scroll" key={tab}>
            <FinishFields
              draft={draft}
              set={setDraft}
              scope={coverage}
              tab={tab}
              onPreset={() => {
                toggle(true)
                move(0.5)
              }}
            />
          </div>
        </div>
      </div>
      {(stale || error || renderError) && (
        <p role="alert">
          {stale
            ? 'Selection or project changed. Close the lab and reopen it to use the latest version.'
            : error || renderError}
        </p>
      )}
      <div className="actions labActions">
        {!region && (
          <button className="smallButton labGo" disabled={busy} onClick={() => s.surfaces()}>
            <ChevronLeft /> Library
          </button>
        )}
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            setDraft(initial)
            toggle(false)
          }}
        >
          Reset finish
        </button>
        <div className="labDest">
          {destination === 'edit' && <Link2 />}
          <select
            aria-label="Apply surface to"
            value={destination}
            disabled={busy}
            onChange={(e) => setDestination(e.target.value as Destination)}
          >
            {allowLocal && <option value="local">Selection only</option>}
            <option value="new">New shared finish</option>
            {shared && (
              <option value="edit">
                Edit {shared} · {beside} {beside === 1 ? 'user' : 'users'}
              </option>
            )}
          </select>
          {destination === 'new' && (
            <input
              type="text"
              aria-label="Shared finish ID"
              value={name}
              placeholder="New material ID"
              disabled={busy}
              onChange={(e) => rename(e.target.value)}
              maxLength={96}
            />
          )}
        </div>
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={stale || busy || (destination === 'new' && !idSchema.safeParse(name.trim()).success)}
          onClick={save}
        >
          {busy ? <LoaderCircle className="spin" /> : <Check />}
          {busy ? 'Applying…' : prompt}
        </button>
      </div>
    </Modal>
  )
}
