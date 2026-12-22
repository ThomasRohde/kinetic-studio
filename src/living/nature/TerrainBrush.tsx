import { lazy, Suspense, useMemo, useRef, useState, useEffect, type PointerEvent } from 'react'
import { NumberField } from '../../ui/controls'
import { GroundField } from './ground'
import { prepareTerrain } from './prepareTerrain'
import { lockSpecimen, type Layer } from './scatter'
import { recordAt, replant } from './terrainData'
import {
  cartography,
  home,
  mapWidth,
  mapHeight,
  masks,
  nearest,
  paintBase,
  paintZone,
  paintThinning,
  preview,
  recordIndex,
  type Zone,
} from './map'
import {
  segmentCount,
  maxDensitySegments,
  type Terrain,
  type DensityMask,
  type V2,
  type Species,
} from './schema'
import { clamp, DEG, TAU } from './mesh'
import './brush.css'

const FamilyEditor = lazy(() => import('./FamilyEditor'))
type Tool = 'clear' | 'move' | 'relief' | 'thin'
type Props = {
  terrain: Terrain
  onChange: (options: Terrain) => unknown
  onPromote?: (id: string) => unknown
}
const species: Species[] = ['birch', 'pine', 'oak', 'shrub', 'rock', 'grass']
const noRecords = new Float64Array()
export function TerrainBrush({ terrain: o, onChange, onPromote }: Props) {
  const map = useRef<HTMLCanvasElement>(null)
  const [records, save] = useState<{ terrain: Terrain; rows: Float64Array }>()
  const [error, fail] = useState('')
  const [mode, choose] = useState<Tool>('clear')
  const [offset, setOffset] = useState(550)
  const [retain, setRetain] = useState(35)
  const [falloff, setFalloff] = useState(60)
  const [showFamily, setShowFamily] = useState(false)
  const [layer, setLayer] = useState<Zone['layer']>('all')
  const [radius, setRadius] = useState(() => Math.round(Math.min(o.width, o.depth) * 0.04))
  const [path, draw] = useState<V2[]>([[0, 0]])
  const [id, pick] = useState('tree-0')
  const [view, setView] = useState(home)
  const [busy, setBusy] = useState(false)
  const [tune, setTune] = useState<{ angle?: number; scale?: number; species?: Species }>({})
  const moving = mode === 'move',
    shaping = mode === 'relief',
    thinning = mode === 'thin'
  const drag = useRef(false)
  const restore = useRef<string | null>(null)
  const cursor = path[path.length - 1]
  const rows = records?.terrain === o ? records.rows : noRecords
  const ready = !!records && records.terrain === o
  useEffect(() => {
    const abort = new AbortController()
    fail('')
    prepareTerrain(o, abort.signal, true)
      .then((rows) => {
        if (!abort.signal.aborted) save({ terrain: o, rows })
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e instanceof Error ? e.message : String(e))
      })
    return () => abort.abort()
  }, [o])
  const field = useMemo(() => new GroundField(o), [o])
  const proj = useMemo(() => cartography(o, view), [o, view])
  const bg = useMemo(() => paintBase(field, o, rows, proj), [field, o, rows, proj])
  const selected = useMemo(() => {
    const index = recordIndex(rows, id)
    return index < 0 ? undefined : recordAt(rows, index, field)
  }, [rows, id, field])
  useEffect(() => {
    if (restore.current && selected?.id === restore.current && ready && !selected.locked) {
      draw([[selected.x, selected.y]])
      restore.current = null
    }
  }, [selected, ready])
  const zones = useMemo(() => (moving ? [] : masks(path, radius, layer)), [moving, path, radius, layer])
  const mask = useMemo<DensityMask>(
    () => ({ path, radius, layer, retain: retain / 100, falloff: falloff / 100 }),
    [path, radius, layer, retain, falloff],
  )
  const affected = useMemo(
    () => preview(rows, zones, thinning ? { mask, seed: o.seed } : undefined),
    [rows, zones, thinning, mask, o.seed],
  )
  const available = maxDensitySegments - segmentCount(o.densityMasks)
  const allowance = thinning ? available : 64 - o.exclusions.length
  const noHills = shaping && o.hills.length >= 32
  const hill = { center: cursor, radius, delta: offset }
  const elevation =
    shaping && !noHills ? new GroundField({ ...o, hills: [...o.hills, hill] }).sample(...cursor) : undefined
  const dirty =
    selected && (selected.x !== cursor[0] || selected.y !== cursor[1] || Object.keys(tune).length > 0)
  const zoneFull = (mode === 'clear' || thinning) && zones.length > allowance
  const unsupported = moving && !field.inside(...cursor)
  const scale = tune.scale ?? selected?.scale ?? 1
  const invalidScale = moving && (scale < 0.01 || scale > 16)
  const full = moving && o.overrides.length >= 512 && !o.overrides.some((p) => p.id === id)
  const disabled =
    !ready ||
    busy ||
    zoneFull ||
    unsupported ||
    invalidScale ||
    full ||
    noHills ||
    (shaping ? !offset : moving ? !selected || (!dirty && selected.locked) : !affected.cleared)
  const nudge = Math.max(1, Math.round(3 / proj.scale))

  useEffect(() => {
    const ctx = map.current?.getContext('2d')
    if (!ctx) return
    ctx.drawImage(bg, 0, 0)
    const a = proj.x(cursor[0]),
      b = proj.y(cursor[1])
    const ring = (x: number, y: number, r: number, ink: string) => {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, TAU)
      ctx.strokeStyle = ink
      ctx.lineWidth = 3
      ctx.stroke()
    }
    if (moving && selected) {
      const x = proj.x(selected.x),
        y = proj.y(selected.y)
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(a, b)
      ctx.strokeStyle = '#e2f6ec'
      ctx.lineWidth = 2
      ctx.setLineDash([6, 5])
      ctx.stroke()
      ctx.setLineDash([])
      ring(x, y, 9, '#f1f8f2')
    }
    if (thinning) {
      paintThinning(ctx, proj, mask)
      ctx.fillStyle = '#fff1c1'
      const hits = affected.hits ?? []
      const step = Math.max(1, Math.ceil(hits.length / 5000))
      for (let i = 0; i < hits.length; i += step) {
        const j = hits[i]
        ctx.fillRect(proj.x(rows[j]) - 1, proj.y(rows[j + 1]) - 1, 2.25, 2.25)
      }
    } else if (!moving)
      for (const z of zones)
        paintZone(ctx, proj, z, shaping ? (offset > 0 ? '#d2f3be8a' : '#5693cc9c') : '#ffb98972')
    const r = moving ? 14 : Math.max(3, radius * proj.scale)
    ring(a, b, r + 2, '#0c1826b0')
    ring(a, b, r, moving ? '#88ffe3' : thinning ? '#d6c6ff' : '#ffce94')
    if (thinning && falloff > 0 && falloff < 100) ring(a, b, r * (1 - falloff / 100), '#d6c6ff7f')
    ring(a, b, 3, '#ffffff')
  }, [
    bg,
    proj,
    moving,
    selected,
    cursor,
    radius,
    zones,
    shaping,
    offset,
    thinning,
    affected,
    rows,
    mask,
    falloff,
  ])

  function locate(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return proj.world(
      ((e.clientX - rect.left) * mapWidth) / rect.width,
      ((e.clientY - rect.top) * mapHeight) / rect.height,
    )
  }
  function select(index: number) {
    if (index < 0) {
      pick('')
      return
    }
    const s = recordAt(rows, index, field)
    pick(s.id)
    draw([[s.x, s.y]])
    setTune({})
  }
  function changeMode(next: Tool) {
    choose(next)
    if (next === 'relief') setRadius(clamp(radius, 10, 1_000_000))
    if (next === 'move') {
      setLayer('tree')
      select(nearest(rows, cursor, 'tree'))
    } else {
      setLayer('all')
      draw([cursor])
    }
  }
  function zoom(step: number) {
    const next = clamp(view.zoom * step, 1, 16)
    setView(next === 1 ? home : { center: cursor, zoom: next })
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const p = locate(e)
    if (moving || shaping) {
      draw([p])
      return
    }
    draw((existing) => {
      const a = existing[existing.length - 1]
      if (Math.hypot(p[0] - a[0], p[1] - a[1]) < Math.max(radius * 0.5, 4 / proj.scale)) return existing
      return existing.length > allowance ? existing : [...existing, p]
    })
  }
  async function submit(next: Terrain) {
    if (busy) return
    setBusy(true)
    fail('')
    try {
      const result = await onChange(next)
      if (result !== false) {
        setTune({})
        draw([cursor])
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  function apply() {
    if (disabled) return
    if (shaping) return submit({ ...o, hills: [...o.hills, hill] })
    if (thinning) return submit({ ...o, densityMasks: [...(o.densityMasks ?? []), mask] })
    if (!moving) return submit({ ...o, exclusions: [...o.exclusions, ...zones] })
    if (!selected) return
    const edit = lockSpecimen({ ...selected, ...tune, x: cursor[0], y: cursor[1] })
    return submit({ ...o, overrides: [...o.overrides.filter((v) => v.id !== id), edit] })
  }
  function reset() {
    if (moving && selected) {
      draw([[selected.x, selected.y]])
      setTune({})
    } else draw([[0, 0]])
    setView(home)
  }
  return (
    <div className="lw-brush">
      <div className="lw-brush-bar">
        <button disabled={!ready} aria-pressed={mode === 'clear'} onClick={() => changeMode('clear')}>
          Clear
        </button>
        <button disabled={!ready} aria-pressed={thinning} onClick={() => changeMode('thin')}>
          Thin
        </button>
        <button disabled={!ready} aria-pressed={moving} onClick={() => changeMode('move')}>
          Adjust
        </button>
        <button disabled={!ready} aria-pressed={shaping} onClick={() => changeMode('relief')}>
          Shape
        </button>
        <span className="lw-brush-zoom">
          <button aria-label="Zoom out on terrain" onClick={() => zoom(0.5)} disabled={view.zoom === 1}>
            −
          </button>
          <button aria-label="Fit entire terrain" onClick={() => setView(home)}>
            {view.zoom}×
          </button>
          <button aria-label="Zoom in on terrain" onClick={() => zoom(2)} disabled={view.zoom === 16}>
            +
          </button>
        </span>
      </div>
      <canvas
        ref={map}
        width={mapWidth}
        height={mapHeight}
        tabIndex={0}
        role="group"
        aria-label="Terrain brush. Arrows move, Shift moves faster, plus and minus zoom, Enter applies, Escape resets."
        aria-busy={!ready}
        onPointerDown={(e) => {
          if (!ready || busy || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          e.currentTarget.focus({ preventScroll: true })
          const p = locate(e)
          if (moving) select(nearest(rows, p, layer === 'all' ? 'tree' : layer))
          else draw([p])
          drag.current = true
        }}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = false
        }}
        onKeyDown={(e) => {
          const axes: Record<string, V2> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, 1],
            ArrowDown: [0, -1],
          }
          const vector = axes[e.key]
          if (vector) {
            const step = nudge * (e.shiftKey ? 10 : 1)
            draw([
              [
                clamp(cursor[0] + step * vector[0], -o.width / 2, o.width / 2),
                clamp(cursor[1] + step * vector[1], -o.depth / 2, o.depth / 2),
              ],
            ])
          } else if (e.key === '+' || e.key === '=') zoom(2)
          else if (e.key === '-') zoom(0.5)
          else if (e.key === 'Home') setView(home)
          else if (e.key === 'Escape') reset()
          else if (e.key === 'Enter') apply()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      <small>
        {!ready
          ? 'Reading terrain…'
          : shaping
            ? 'Place a hill or hollow. Use negative height to lower the ground.'
            : thinning
              ? 'Click or drag to thin this layer. Gold dots preview removals. Pins are protected.'
              : moving
                ? 'Drag a plant or type an ID. Arrows nudge the target.'
                : 'Click for a circle or drag a path. Zoom around the marker.'}
      </small>
      <div className="lw-brush-grid">
        <NumberField
          label="Brush X in millimetres"
          value={cursor[0]}
          min={-o.width / 2}
          max={o.width / 2}
          prefix="X"
          commit={(x) => draw([[x, cursor[1]]])}
        />
        <NumberField
          label="Brush Y in millimetres"
          value={cursor[1]}
          min={-o.depth / 2}
          max={o.depth / 2}
          prefix="Y"
          commit={(y) => draw([[cursor[0], y]])}
        />
      </div>
      {!shaping && (
        <label className="pair">
          Layer
          <select
            aria-label="Planting layer"
            value={layer}
            onChange={(event) => {
              const choice = event.target.value as Zone['layer']
              setLayer(choice)
              if (moving) select(nearest(rows, cursor, choice as Layer))
            }}
          >
            {!moving && <option value="all">All plants and rocks</option>}
            <option value="tree">Trees</option>
            <option value="rock">Rocks</option>
            <option value="cover">Ground cover</option>
          </select>
        </label>
      )}
      {moving ? (
        <>
          <label className="pair">
            Plant ID
            <input
              type="text"
              value={id}
              onChange={(e) => {
                const value = e.target.value.trim()
                const index = recordIndex(rows, value)
                if (index < 0) pick(value)
                else {
                  const s = recordAt(rows, index, field)
                  setLayer(s.layer)
                  select(index)
                  if (view.zoom > 1) setView({ center: [s.x, s.y], zoom: view.zoom })
                }
              }}
            />
          </label>
          {selected && (
            <>
              <label className="pair">
                Species
                <select
                  aria-label="Plant species"
                  value={tune.species ?? selected.species}
                  onChange={(e) => setTune({ ...tune, species: e.target.value as Species })}
                >
                  {species.map((s) => (
                    <option key={s} value={s}>
                      {s[0].toUpperCase() + s.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="lw-brush-grid">
                <NumberField
                  label="Scale of selected plant"
                  value={tune.scale ?? selected.scale}
                  min={0.01}
                  max={16}
                  step={0.05}
                  suffix="×"
                  commit={(scale) => setTune({ ...tune, scale })}
                />
                <NumberField
                  label="Heading of selected plant"
                  value={(tune.angle ?? selected.angle) / DEG}
                  min={-360}
                  max={360}
                  suffix="°"
                  commit={(angle) => setTune({ ...tune, angle: angle * DEG })}
                />
              </div>
            </>
          )}
        </>
      ) : (
        <label className="pair">
          Radius
          <NumberField
            label={shaping ? 'Landform radius' : thinning ? 'Thinning radius' : 'Clearing radius'}
            value={radius}
            min={shaping ? 10 : 1}
            max={shaping ? 1_000_000 : Math.max(o.width, o.depth)}
            step={100}
            suffix="mm"
            commit={setRadius}
          />
        </label>
      )}
      {thinning && (
        <>
          <label className="pair">
            Retain
            <NumberField
              label="Density retained at centre"
              value={retain}
              min={0}
              max={100}
              step={5}
              suffix="%"
              commit={setRetain}
            />
          </label>
          <label className="pair">
            Falloff
            <NumberField
              label="Soft edge as a fraction of the brush radius"
              value={falloff}
              min={0}
              max={100}
              step={5}
              suffix="%"
              commit={setFalloff}
            />
          </label>
          <small>
            Retain sets the target density at the centre. Falloff softens the outer portion of the radius.{' '}
            {available} of {maxDensitySegments} segments free.
          </small>
        </>
      )}
      {shaping && (
        <label className="pair">
          Height
          <NumberField
            label="Landform height"
            value={offset}
            min={-2_000_000}
            max={2_000_000}
            step={100}
            suffix="mm"
            commit={setOffset}
          />
        </label>
      )}
      {shaping &&
        Math.abs(cursor[0]) - radius < o.levelWidth / 2 &&
        Math.abs(cursor[1]) - radius < o.levelDepth / 2 &&
        !!o.levelDepth &&
        !!o.levelWidth && <small role="alert">This changes a level pad. Recheck equipment contact.</small>}
      <div className="lw-brush-status" aria-live="polite">
        {noHills
          ? 'Remove a landform first.'
          : shaping
            ? 'Preview ' + Math.round(elevation!) + ' mm'
            : zoneFull
              ? thinning
                ? 'Remove a stroke before thinning more.'
                : 'Remove a mask before clearing more.'
              : unsupported
                ? 'Move the pin inside the landscape.'
                : invalidScale
                  ? 'Set a scale between 0.01 and 16 to pin.'
                  : full
                    ? 'Remove an override before pinning another.'
                    : moving
                      ? selected
                        ? dirty
                          ? 'Previewing change'
                          : selected.locked
                            ? 'Pinned'
                            : 'Generated'
                        : 'Choose a visible ID.'
                      : affected.cleared.toLocaleString() +
                        (thinning ? ' to remove' : ' to clear') +
                        (affected.locked ? ' · ' + affected.locked + ' pinned' : '')}
        <span>{Math.round(field.sample(...cursor))} mm high</span>
      </div>
      <div className="lw-brush-grid">
        <button className="primary" disabled={disabled} onClick={apply}>
          {busy
            ? 'Applying…'
            : shaping
              ? 'Apply shape'
              : moving
                ? 'Pin plant'
                : thinning
                  ? 'Apply thinning'
                  : 'Apply clearing'}
        </button>
        <button className="secondary" onClick={reset}>
          Reset preview
        </button>
      </div>
      {mode === 'clear' && (
        <button
          className="secondary"
          disabled={!ready || busy || !affected.cleared}
          onClick={() => {
            try {
              void submit(replant(o, rows, zones))
            } catch (e) {
              fail(e instanceof Error ? e.message : String(e))
            }
          }}
        >
          Replant patch
        </button>
      )}
      {moving && onPromote && (
        <button
          className="secondary"
          disabled={!selected || !!dirty || busy || full}
          onClick={() => onPromote(id)}
        >
          Promote to editable object
        </button>
      )}
      {moving && o.overrides.some((v) => v.id === id) && (
        <button
          disabled={busy}
          onClick={() => {
            restore.current = id
            submit({ ...o, overrides: o.overrides.filter((v) => v.id !== id) })
          }}
        >
          Restore generated plant
        </button>
      )}
      {shaping && o.hills.length > 0 && (
        <button disabled={busy} onClick={() => submit({ ...o, hills: o.hills.slice(0, -1) })}>
          Remove last landform · {o.hills.length}/32
        </button>
      )}
      {mode === 'clear' && o.exclusions.length > 0 && (
        <button disabled={busy} onClick={() => submit({ ...o, exclusions: o.exclusions.slice(0, -1) })}>
          Remove last mask · {o.exclusions.length}/64
        </button>
      )}
      {thinning && !!o.densityMasks?.length && (
        <button
          disabled={busy}
          onClick={() =>
            submit({
              ...o,
              densityMasks: o.densityMasks!.length === 1 ? undefined : o.densityMasks!.slice(0, -1),
            })
          }
        >
          Remove last thinning stroke
        </button>
      )}
      <details className="lw-brush-options" onToggle={(e) => setShowFamily(e.currentTarget.open)}>
        <summary>Species styling</summary>
        {showFamily && (
          <Suspense fallback={<small>Opening species controls…</small>}>
            <FamilyEditor terrain={o} busy={busy} onChange={submit} />
          </Suspense>
        )}
      </details>
      <details className="lw-brush-options">
        <summary>Species mix and ranges</summary>
        <small>Weights are relative. At least one tree family needs positive weight.</small>
        {['Birch', 'Pine', 'Oak'].map((name, i) => (
          <label className="pair" key={name}>
            {name}
            <NumberField
              label={name + ' weight'}
              value={o.speciesWeights[i]}
              min={0}
              max={1}
              step={0.05}
              commit={(v) => {
                const w: Terrain['speciesWeights'] = [...o.speciesWeights]
                w[i] = v
                if (!w.some((x) => x > 0)) return fail('Give at least one tree species a positive weight.')
                return submit({ ...o, speciesWeights: w })
              }}
            />
          </label>
        ))}
        {(['scaleRange', 'rotationRange'] as const).map((key) => {
          const scaling = key === 'scaleRange'
          const label = scaling ? 'Scale' : 'Heading'
          return (
            <div key={key}>
              {label} range
              <div className="lw-brush-grid">
                {[0, 1].map((i) => (
                  <NumberField
                    key={i}
                    label={label + ' endpoint ' + (i + 1)}
                    value={o[key][i]}
                    min={scaling ? 0.05 : -360}
                    max={scaling ? 3 : 360}
                    step={scaling ? 0.05 : 5}
                    suffix={scaling ? '×' : '°'}
                    commit={(v) => {
                      const pair: V2 = [...o[key]]
                      pair[i] = v
                      return submit({ ...o, [key]: pair })
                    }}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </details>
      {error && <small role="alert">{error}</small>}
    </div>
  )
}
