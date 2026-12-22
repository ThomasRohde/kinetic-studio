import { useMemo, useState, type PointerEvent } from 'react'
import { Group, NumberField } from '../../ui/controls'
import { branchRules, defaultColors, stemProfile } from './plants'
import { DEG, clamp } from './mesh'
import { Route, type WildlifeOptions } from './paths'
import type { Animal, Herd, Tree, V2 } from './schema'
import './directing.css'

type Change<T> = (settings: T) => unknown
const extent = 2_000_000
type Dial = {
  label: string
  value: number
  commit: (v: number) => unknown
  min?: number
  max?: number
  step?: number
  unit?: string
  caption?: string
}
function Dial({ label, value, commit, min = -extent, max = extent, step = 1, unit = 'mm', caption }: Dial) {
  return (
    <label className="pair">
      {caption ?? label}
      <NumberField
        label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        suffix={unit}
        commit={commit}
      />
    </label>
  )
}
type Picker = { label: string; index: number; total: number; set: (index: number) => void }
function Picker({ label, index, total, set }: Picker) {
  return (
    <div className="lw-dir-picker">
      <button aria-label={'Previous ' + label} disabled={!index} onClick={() => set(index - 1)}>
        −
      </button>
      <select aria-label={label} value={index} onChange={(e) => set(+e.target.value)}>
        {Array.from({ length: total }, (_, i) => (
          <option key={i} value={i}>
            {label} {i}
          </option>
        ))}
      </select>
      <button aria-label={'Next ' + label} disabled={index >= total - 1} onClick={() => set(index + 1)}>
        +
      </button>
    </div>
  )
}
type TreeProps = { tree: Tree; onChange: Change<Tree> }
export function Branches({ tree: o, onChange }: TreeProps) {
  const arms = useMemo(() => branchRules(o), [o])
  const [picked, select] = useState(0)
  const index = Math.min(picked, arms.length - 1)
  const arm = arms[index]
  const edit = o.branchEdits.find((r) => r.index === index)
  const scale = 53 / Math.max(1, ...arms.map((a) => a.length))
  const rest = o.branchEdits.filter((r) => r.index !== index)
  function change(p: Partial<Tree['branchEdits'][number]>) {
    return onChange({ ...o, branchEdits: [...rest, { ...edit, index, ...p }] })
  }
  return (
    <div className="lw-dir">
      <svg
        viewBox="0 0 240 129"
        role="img"
        aria-label="Branch profile and top view. The selected branch is gold."
      >
        <path d="M7 116H108 M58 116V10" stroke="#789088" strokeWidth="2" />
        <circle cx="176" cy="64" r="52" stroke="#556666" strokeDasharray="2 4" fill="none" />
        <path d="M176 10V118M122 64H230" stroke="#425151" />
        {[...arms.filter((a) => a.i !== index), arm].map(({ i, t, a, length, elevation }) => {
          const w = Math.max(2, scale * length),
            y = 116 - t * 106
          const hue = i === index ? '#ffcd85' : length ? '#94c9ad' : '#54625f'
          const r = w * Math.cos(elevation * DEG)
          return (
            <g key={i} stroke={hue} strokeWidth={i === index ? 3 : 1.55} strokeLinecap="round">
              <line
                x1="58"
                y1={y}
                x2={58 + Math.sign(Math.cos(a)) * r * 0.84}
                y2={y - 0.36 * w * Math.sin(elevation * DEG)}
              />
              <line x1="176" y1="64" x2={176 + r * Math.cos(a)} y2={64 - r * Math.sin(a)} />
            </g>
          )
        })}
      </svg>
      <Picker label="Branch" total={arms.length} index={index} set={select} />
      <div className="lw-dir-reading">
        <span>{Math.round(arm.t * 100)}% up stem</span>
        <strong>{arm.length ? Math.round(arm.length) + ' mm' : 'Pruned'}</strong>
      </div>
      <Dial
        label="Branch heading"
        caption="Heading"
        min={-360}
        max={360}
        unit="°"
        value={arm.a / DEG}
        commit={(azimuth) => change({ azimuth })}
      />
      <Dial
        label="Branch elevation"
        caption="Elevation"
        min={-75}
        max={85}
        unit="°"
        value={arm.elevation}
        commit={(elevation) => change({ elevation })}
      />
      <Dial
        label="Branch length factor"
        caption="Reach"
        min={0}
        max={2}
        step={0.05}
        unit="×"
        value={arm.factor}
        commit={(length) => change({ length })}
      />
      <div className="lw-dir-row">
        <button className="secondary" onClick={() => change({ length: arm.length ? 0 : 1 })}>
          {arm.length ? 'Prune' : 'Regrow'}
        </button>
        <button className="secondary" disabled={!edit} onClick={() => onChange({ ...o, branchEdits: rest })}>
          Reset branch
        </button>
      </div>
      <small>Heading starts at +X and turns toward +Y. Reach scales only this branch and its shoots.</small>
    </div>
  )
}
type Stem = NonNullable<Tree['stem']>
function StemEditor({ tree: o, onChange }: TreeProps) {
  const [picked, select] = useState(0)
  const profile = stemProfile(o)
  const s: Stem =
    o.stem ??
    Array.from({ length: 9 }, (_, i) => {
      const t = i / 8,
        p = profile.center(t)
      return [p.x, p.y, p.z, profile.girth(t)]
    })
  const index = Math.min(picked, s.length - 1),
    point = s[index]
  function insert() {
    const k = Math.min(index, s.length - 2)
    const p = s[k].map((x, i) => (x + s[k + 1][i]) / 2) as Stem[number]
    select(k + 1)
    return onChange({ ...o, stem: [...s.slice(0, k + 1), p, ...s.slice(k + 1)] })
  }
  return (
    <div className="lw-dir">
      <small>
        {o.stem
          ? 'Custom points set the stem in local millimetres. Height and age still shape the crown.'
          : 'Edit a point to capture the generated stem. A zero radius closes the tip.'}
      </small>
      <Picker label="Stem point" index={index} set={select} total={s.length} />
      {['X', 'Y', 'Z', 'Radius'].map((name, k) => (
        <Dial
          key={name}
          caption={name}
          label={'Stem ' + name}
          value={point[k]}
          min={k === 3 ? 0 : -extent}
          commit={(value) => {
            const stem = s.slice()
            stem[index] = [...point]
            stem[index][k] = value
            return onChange({ ...o, stem })
          }}
        />
      ))}
      <div className="lw-dir-row">
        <button className="secondary" disabled={s.length >= 64} onClick={insert}>
          Insert point
        </button>
        <button
          className="secondary"
          disabled={s.length <= 2}
          onClick={() => onChange({ ...o, stem: s.filter((_, k) => k !== index) })}
        >
          Remove
        </button>
      </div>
      <button className="secondary" disabled={!o.stem} onClick={() => onChange({ ...o, stem: undefined })}>
        Use generated stem
      </button>
    </div>
  )
}
export function TreeColours({ tree: o, onChange }: TreeProps) {
  const colors = defaultColors(o)
  return (
    <>
      {' '}
      {(['bark', 'foliage'] as const).map((slot) => {
        if (slot === 'bark' && o.species === 'grass') return null
        const label =
          slot === 'bark'
            ? o.species === 'rock'
              ? 'Stone'
              : 'Bark'
            : o.species === 'rock'
              ? 'Moss'
              : 'Foliage'
        const value = o[slot] ?? colors[slot]
        return (
          <div key={slot} className="lw-dir-swatch">
            <label>
              {label}
              <input
                type="color"
                aria-label={label + ' colour'}
                key={value}
                defaultValue={value}
                onBlur={(e) => {
                  if (e.target.value !== value) onChange({ ...o, [slot]: e.target.value })
                }}
              />
            </label>
            <button
              disabled={!o[slot]}
              aria-label={'Restore ' + label + ' colour'}
              onClick={() => onChange({ ...o, [slot]: undefined })}
            >
              Reset
            </button>
          </div>
        )
      })}
      <small>Custom colours stay fixed through seasonal palette changes.</small>
    </>
  )
}

export function TreeControls(props: TreeProps) {
  const { tree: o } = props
  const canopy = o.species !== 'rock' && o.species !== 'grass'
  return (
    <>
      {canopy && (
        <>
          <Group title="Branches" folded>
            <Branches {...props} />
          </Group>
          <Group title="Stem profile" folded>
            <StemEditor {...props} />
          </Group>
        </>
      )}
      <Group title="Surface colour" folded>
        <TreeColours {...props} />
      </Group>
    </>
  )
}

type AnimalProps = { animal: Animal; onChange: Change<Animal> }
type HerdProps = { herd: Herd; onChange: Change<Herd> }
type PathProps = { options: WildlifeOptions; onPath: (path?: V2[]) => unknown }
function RouteEditor({ options: o, onPath }: PathProps) {
  const herd = 'count' in o
  const [picked, select] = useState(0)
  const [drag, move] = useState<{ index: number; p: V2; pointer: number }>()
  // Keep the framing stable while dragging. The editable path is the
  // formation centre. A member override must never shift its control points.
  const route = useMemo(() => new Route('count' in o ? { ...o, overrides: [] } : o, 0), [o])
  const plan = useMemo(
    () =>
      Array.from({ length: 97 }, (_, i) => {
        const p = route.at((route.length * i) / 96)
        return [p.x, p.y] as V2
      }),
    [route],
  )
  const points = o.path ?? plan.filter((_, i) => !(i % 12))
  const index = Math.min(points.length - 1, drag?.index ?? picked)
  const point = drag?.p ?? points[index]
  const display = drag ? points.map((p, i) => (i === index ? drag.p : p)) : points
  const x = plan.map((p) => p[0]),
    y = plan.map((p) => p[1])
  const cx = (Math.min(...x) + Math.max(...x)) / 2,
    cy = (Math.min(...y) + Math.max(...y)) / 2
  const scale = Math.min(
    215 / Math.max(800, Math.max(...x) - Math.min(...x)),
    147 / Math.max(800, Math.max(...y) - Math.min(...y)),
  )
  const u = (x: number) => 120 + (x - cx) * scale
  const v = (y: number) => 86 - (y - cy) * scale
  function coordinate(e: PointerEvent<SVGSVGElement>): V2 {
    const p = e.currentTarget.createSVGPoint()
    p.x = e.clientX
    p.y = e.clientY
    const q = p.matrixTransform(e.currentTarget.getScreenCTM()!.inverse())
    return [
      clamp(Math.round(cx + (q.x - 120) / scale), -extent, extent),
      clamp(Math.round(cy - (q.y - 86) / scale), -extent, extent),
    ]
  }
  function change(p: V2) {
    return onPath(points.map((q, i) => (i === index ? p : q)))
  }
  function insert() {
    const i = Math.min(index, points.length - 2)
    const p: V2 = [(points[i][0] + points[i + 1][0]) * 0.5, (points[i][1] + points[i + 1][1]) * 0.5]
    select(i + 1)
    return onPath([...points.slice(0, i + 1), p, ...points.slice(i + 1)])
  }
  const obstruction = o.terrain?.obstacle
  const outside = route.field && plan.some((p) => !route.field!.inside(...p))
  const through =
    obstruction && plan.some(([x, y]) => Math.hypot(x - obstruction[0], y - obstruction[1]) < obstruction[2])
  const resting = 'motion' in o && (o.motion === 'idle' || o.motion === 'graze')
  return (
    <div className="lw-dir">
      <svg
        viewBox="0 0 240 172"
        className="lw-dir-path"
        role="img"
        aria-label="Local route. Green marks start and pale blue marks destination."
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const [x, y] = coordinate(e)
          let at = -1,
            r = 15
          for (const [i, p] of points.entries()) {
            const d = Math.hypot(p[0] - x, p[1] - y) * scale
            if (d < r) {
              at = i
              r = d
            }
          }
          if (at < 0) return
          select(at)
          move({ index: at, p: points[at], pointer: e.pointerId })
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (drag?.pointer === e.pointerId) move({ ...drag, p: coordinate(e) })
        }}
        onPointerUp={(e) => {
          if (drag?.pointer !== e.pointerId) return
          if (drag.p !== points[index]) change(coordinate(e))
          move(undefined)
        }}
        onLostPointerCapture={() => move(undefined)}
      >
        <path
          d="M0 43H240M0 86H240M0 129H240 M60 0V172 M120 0V172 M180 0V172"
          stroke="#394a4e"
          strokeWidth=".8"
        />
        {o.terrain && (
          <rect
            stroke="#8eb9ac"
            strokeDasharray="3 4"
            fill="none"
            strokeWidth="1.5"
            x={u(-o.terrain.width / 2)}
            y={v(o.terrain.depth / 2)}
            width={o.terrain.width * scale}
            height={o.terrain.depth * scale}
          />
        )}
        {obstruction && (
          <circle
            cx={u(obstruction[0])}
            cy={v(obstruction[1])}
            r={scale * obstruction[2]}
            fill="#938e7b"
            stroke="#e8dfb8"
          />
        )}
        <polyline
          stroke="#aaddca"
          strokeWidth="2"
          fill="none"
          opacity={drag ? 0.4 : 1}
          points={plan.map(([x, y]) => u(x) + ',' + v(y)).join(' ')}
        />
        {drag && (
          <polyline
            stroke="#ffcd85"
            strokeWidth="1.5"
            strokeDasharray="4 2"
            fill="none"
            points={display.map(([x, y]) => u(x) + ',' + v(y)).join(' ')}
          />
        )}
        {display.map(([x, y], i) => (
          <circle
            key={i}
            cx={u(x)}
            cy={v(y)}
            r={i === index ? 5 : 3.6}
            fill={i === 0 ? '#6ae4c4' : i === display.length - 1 ? '#99ceff' : '#dde9e0'}
            stroke="#122729"
            strokeWidth="1.5"
          />
        ))}
        <circle cx={u(point[0])} cy={v(point[1])} stroke="#ffcd85" strokeWidth="2" fill="none" r="8" />
        <text x="11" y="18" fontSize="10" fill="#b9d1c9">
          +Y ↑
        </text>
        <text x="11" y="160" fontSize="10" fill="#b9d1c9">
          +X →
        </text>
      </svg>
      <div className="lw-dir-reading">
        <span>{o.path ? 'Custom route' : 'Generated route'}</span>
        <strong>{(route.length / 1000).toFixed(2)} m</strong>
      </div>
      <Picker label="Path point" index={index} set={select} total={points.length} />
      <div className="lw-dir-row">
        <NumberField
          label="Path X in millimetres"
          prefix="X"
          min={-extent}
          max={extent}
          value={point[0]}
          step={100}
          commit={(x) => change([x, point[1]])}
        />
        <NumberField
          label="Path Y in millimetres"
          prefix="Y"
          min={-extent}
          max={extent}
          value={point[1]}
          step={100}
          commit={(y) => change([point[0], y])}
        />
      </div>
      <div className="lw-dir-row">
        <button className="secondary" disabled={points.length >= 64} onClick={insert}>
          Insert point
        </button>
        <button
          className="secondary"
          disabled={points.length <= 2}
          onClick={() => onPath(points.filter((_, i) => i !== index))}
        >
          Remove
        </button>
      </div>
      <button
        className="secondary"
        disabled={!o.path}
        onClick={() => {
          select(0)
          onPath()
        }}
      >
        Use generated route
      </button>
      <small>
        Drag a point or enter local millimetres. A custom route takes priority over Distance
        {herd ? ' and automatic obstacle steering' : ''}.
      </small>
      {resting && <small>Resting actors stay at the start. Choose a moving action to travel.</small>}
      {outside && <small role="alert">This route leaves the support surface.</small>}
      {through && o.species !== 'raven' && (
        <small role="alert">The route crosses the obstacle. Move a point to steer around it.</small>
      )}
    </div>
  )
}
function Members({ herd: o, onChange }: HerdProps) {
  const [selected, select] = useState(o.hero)
  const index = Math.min(selected, o.count - 1)
  const route = useMemo(() => new Route(o, index), [o, index])
  const actor = route.actor
  const original = o.overrides.find((r) => r.index === index)
  const rest = o.overrides.filter((r) => r.index !== index)
  const visible = Array.from({ length: o.count }, (_, i) => i).filter(
    (i) => i !== index && !rest.some((r) => r.index === i && r.removed),
  )
  const change = (p: Partial<Herd['overrides'][number]>) => {
    const hero = p.removed && actor.leader ? visible[0] : o.hero
    return onChange({ ...o, hero, overrides: [...rest, { index, removed: false, ...original, ...p }] })
  }
  return (
    <div className="lw-dir">
      <Picker label="Member" index={index} set={select} total={o.count} />
      <div className="lw-dir-reading">
        <span>
          {original?.removed ? 'Hidden' : actor.leader ? 'Hero' : original ? 'Adjusted' : 'Generated'}
        </span>
        <strong>{actor.delay.toFixed(2)} s delay</strong>
      </div>
      {!original?.removed && (
        <>
          <label className="pair">
            Species
            <select
              aria-label="Member species"
              value={actor.species}
              onChange={(e) => change({ species: e.target.value as Herd['species'] })}
            >
              <option value="redDeer">Red deer</option>
              <option value="elk">Elk</option>
            </select>
          </label>
          <Dial
            caption="Across"
            label="Member lateral offset"
            value={actor.lateral}
            step={100}
            commit={(x) => change({ offset: [x, actor.trail] })}
          />
          <Dial
            caption="Ahead"
            label="Member forward offset"
            value={actor.trail}
            step={100}
            commit={(y) => change({ offset: [actor.lateral, y] })}
          />
          <Dial
            caption="Scale"
            label="Member scale"
            min={0.55}
            max={1.5}
            unit="×"
            step={0.05}
            value={actor.scale / (actor.species === 'elk' ? 1.19 : 1)}
            commit={(scale) => change({ scale })}
          />
          <Dial
            caption="Stride"
            label="Member stride phase"
            min={0}
            max={100}
            unit="%"
            step={1}
            value={actor.phase * 100}
            commit={(x) => change({ phase: x / 100 })}
          />
          <button
            className="secondary"
            disabled={actor.leader}
            onClick={() => onChange({ ...o, hero: index })}
          >
            Promote to hero
          </button>
        </>
      )}
      <div className="lw-dir-row">
        <button
          disabled={!original?.removed && !visible.length}
          className="secondary"
          onClick={() => change({ removed: !original?.removed })}
        >
          {original?.removed ? 'Show member' : 'Hide member'}
        </button>
        <button
          className="secondary"
          disabled={!original}
          onClick={() => onChange({ ...o, overrides: rest })}
        >
          Reset
        </button>
      </div>
      <small>
        Hero detail stays high across shots. Promotion preserves the route, stride phase and member ID.
      </small>
      <label className="tick">
        <input
          type="checkbox"
          checked={o.responseDistance !== undefined}
          onChange={(e) => onChange({ ...o, responseDistance: e.target.checked ? 18000 : undefined })}
        />
        Distance-based response
      </label>
      {o.responseDistance !== undefined && (
        <Dial
          caption="Range"
          label="Response distance"
          min={100}
          step={500}
          value={o.responseDistance}
          commit={(responseDistance) => onChange({ ...o, responseDistance })}
        />
      )}
      <small>
        Response is a delay in seconds. Use range to spread the reaction from the front of the formation.
      </small>
    </div>
  )
}
export function HerdControls(props: HerdProps) {
  const { herd: o, onChange } = props
  return (
    <>
      <Group title="Direct a member" folded>
        <Members {...props} />
      </Group>
      <Group title="Formation route" folded>
        <RouteEditor options={o} onPath={(path) => onChange({ ...o, path })} />
      </Group>
    </>
  )
}
export function AnimalControls({ animal: o, onChange }: AnimalProps) {
  return (
    <Group title={o.species === 'raven' ? 'Flight path' : 'Animal route'} folded>
      <RouteEditor options={o} onPath={(path) => onChange({ ...o, path })} />
    </Group>
  )
}
