import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  CircleDot,
  Crosshair,
  Ellipsis,
  Eye,
  GitFork,
  Link2,
  Pencil,
  Plus,
  Radius,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { Matrix4, Vector3 } from 'three'
import {
  applyCommands,
  evaluate,
  localMatrix,
  type Axis,
  type Command,
  type SceneDocument,
  type Vec3,
} from '../core'
import { plan } from '../core/graph'
import { constraintReferences, controlPoints, linkCount } from '../mechanics/author'
import { outputs } from '../mechanics/graph'
import {
  attachmentSchema,
  constraintSchema,
  type Anchor,
  type Attachment,
  type Cable,
  type Constraint,
  type Pulley,
} from '../mechanics/schema'
import { socketMatrix, type Reading } from '../mechanics/solve'
import { uid, type Studio } from '../studio'
import { Group, IconButton, Menu, NumberField, Vector } from './controls'
import { short, useStudio } from './state'
import './mechanics.css'

type RecordRow = Constraint | Attachment
type Kind = Constraint['kind'] | 'attachment'
type Pick = { id: string; name?: string }
const names = {
  attachment: 'Attachment',
  aim: 'Aim',
  ik2bone: 'Two-bone IK',
  tether: 'Tether',
  cable: 'Cable',
}
const glyphs = { attachment: CircleDot, aim: Crosshair, ik2bone: GitFork, tether: Link2, cable: Radius }
const kindOf = (r: RecordRow) => ('kind' in r ? r.kind : 'attachment')
const keyOf = (r: RecordRow) => kindOf(r) + '/' + r.id
const origin: Vec3 = [0, 0, 0]
const normal: Vec3 = [0, 0, 1]
const childrenOf = (d: SceneDocument, id: string) => d.nodes.filter((n) => n.parentId === id)
const camera = { id: '$camera', name: 'Camera' }

function template(s: Studio, kind: Kind): RecordRow {
  const d = s.doc
  const targetId = s.selected?.id ?? d.nodes[0]?.id ?? ''
  const id = uid(kind)
  if (kind === 'attachment') return attachmentSchema.parse({ id, targetId, name: 'New attachment' })
  if (kind === 'aim')
    return constraintSchema.parse({ id, kind, targetId: s.selected?.id ?? '$camera', aimAt: [100, 0, 0] })
  if (kind === 'ik2bone') {
    const children = childrenOf(d, targetId)
    const parents = new Set(d.nodes.map((n) => n.parentId))
    const jointId = children.find((n) => parents.has(n.id))?.id ?? children[0]?.id ?? 'unset'
    const endId = childrenOf(d, jointId)[0]?.id ?? 'unset'
    return constraintSchema.parse({
      id,
      kind,
      targetId,
      jointId,
      endId,
      goal: [60, 0, 30],
      pole: [0, 0, 120],
    })
  }
  if (kind === 'tether') return constraintSchema.parse({ id, kind, targetId, from: origin, to: [60, 0, 30] })
  // Create the route and its solids together. An existing part can act as
  // a moving start point, including a named socket on a nested assembly.
  const a = d.attachments?.find((a) => a.targetId === targetId)
  const from = a ? { attachmentId: a.id } : targetId ? { nodeId: targetId } : origin
  return constraintSchema.parse({ id, kind, targetId: uid('route'), from, to: [90, 0, 60] })
}

function Picker({
  label,
  value,
  commit,
  rows,
  empty,
}: {
  label: string
  value: string
  commit: (id: string) => void
  rows?: Pick[]
  empty?: string
}) {
  const s = useStudio()
  const options = rows ?? s.doc.nodes
  const [query, set] = useState<string>()
  const item = options.find((n) => n.id === value)
  const term = query?.trim().toLowerCase()
  const matches = term
    ? options.filter((n) => (n.id + ' ' + (n.name ?? '')).toLowerCase().includes(term))
    : options
  const choose = (id: string) => {
    commit(id)
    set(undefined)
  }
  return (
    <div className="mechPick">
      <div className="pair">
        <span>{label}</span>
        <button
          className="secondary"
          title={value}
          aria-label={label}
          aria-expanded={query !== undefined}
          onClick={() => set(query === undefined ? '' : undefined)}
        >
          <span>{item?.name ?? item?.id ?? empty ?? 'Choose part'}</span>
          <ChevronDown />
        </button>
      </div>
      {query !== undefined && (
        <div className="mechFinder">
          <div className="row">
            <Search />
            <input
              autoFocus
              aria-label={'Search ' + label}
              type="text"
              placeholder="Search names or IDs"
              value={query}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  set(undefined)
                }
                if (e.key === 'Enter' && matches.length) choose(matches[0].id)
              }}
            />
          </div>
          {empty && <button onClick={() => choose('')}>{empty}</button>}
          {matches.slice(0, 20).map((n) => (
            <button key={n.id} aria-pressed={n.id === value} title={n.id} onClick={() => choose(n.id)}>
              <span>{n.name ?? n.id}</span>
              {n.name && <small>{n.id}</small>}
            </button>
          ))}
          {!matches.length ? (
            <small>No matches</small>
          ) : (
            matches.length > 20 && <small>Showing 20 of {matches.length}. Refine the search.</small>
          )}
        </div>
      )}
    </div>
  )
}

function Num({
  label,
  value,
  commit,
  suffix = 'mm',
  min,
  max,
  step = 1,
}: {
  label: string
  value: number
  commit: (value: number) => void
  suffix?: string
  min?: number
  max?: number
  step?: number
}) {
  return (
    <label className="pair">
      {label}
      <NumberField {...{ label, value, commit, suffix, min, max, step }} />
    </label>
  )
}

function Triple({ label, value, commit }: { label: string; value: Vec3; commit: (value: Vec3) => void }) {
  return (
    <div className="mechTriple">
      <small>{label}</small>
      <Vector {...{ value, label, commit }} />
    </div>
  )
}

function Toggle({ label, on, commit }: { label: string; on: boolean; commit: (on: boolean) => void }) {
  return (
    <label className="row">
      {label}
      <input type="checkbox" checked={on} onChange={(e) => commit(e.target.checked)} />
    </label>
  )
}

function Options<T extends string>({
  label,
  value,
  options,
  commit,
}: {
  label: string
  value: T
  options: Record<T, string>
  commit: (value: T) => void
}) {
  return (
    <label className="pair">
      {label}
      <select value={value} aria-label={label} onChange={(e) => commit(e.target.value as T)}>
        {(Object.keys(options) as T[]).map((k) => (
          <option key={k} value={k}>
            {options[k]}
          </option>
        ))}
      </select>
    </label>
  )
}

function AnchorField({
  label,
  value,
  commit,
}: {
  label: string
  value: Anchor
  commit: (v: Anchor) => void
}) {
  const s = useStudio()
  const kind = Array.isArray(value)
    ? 'world'
    : 'local' in value
      ? 'local'
      : 'nodeId' in value
        ? 'node'
        : 'socket'
  const first = s.doc.attachments?.[0]
  return (
    <div className="mechAnchor">
      <label className="pair">
        {label}
        <select
          aria-label={label + ' frame'}
          value={kind}
          onChange={(e) => {
            const type = e.target.value
            const point = Array.isArray(value)
              ? value
              : 'local' in value
                ? value.local
                : 'nodeId' in value
                  ? (value.point ?? origin)
                  : origin
            if (type === 'world') commit(point)
            if (type === 'local') commit({ local: point })
            if (type === 'node') commit({ nodeId: s.doc.nodes[0].id, point })
            if (type === 'socket' && first) commit({ attachmentId: first.id })
          }}
        >
          <option value="world">World point</option>
          <option value="local">Local point</option>
          <option value="node" disabled={!s.doc.nodes.length}>
            On part
          </option>
          <option value="socket" disabled={!first}>
            Attachment
          </option>
        </select>
      </label>
      {Array.isArray(value) ? (
        <Vector label={label} value={value} commit={commit} />
      ) : 'local' in value ? (
        <Vector label={label} value={value.local} commit={(local) => commit({ local })} />
      ) : 'nodeId' in value ? (
        <>
          <Picker
            label={label + ' part'}
            value={value.nodeId}
            commit={(nodeId) => commit({ ...value, nodeId })}
          />
          <Triple
            label={label + ' offset'}
            value={value.point ?? origin}
            commit={(point) => commit({ ...value, point })}
          />
        </>
      ) : (
        <Picker
          label={label + ' pin'}
          value={value.attachmentId}
          rows={s.doc.attachments ?? []}
          commit={(attachmentId) => commit({ attachmentId })}
        />
      )}
    </div>
  )
}

function Fold({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="mechFold" open={open}>
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  )
}

const axes = { x: 'X', y: 'Y', z: 'Z' }
type Drive = { targetId: string; axis: Axis; phase: number; referenceLength: number }
function DriveFields({
  drive,
  commit,
  isWheel = false,
}: {
  drive: Drive
  commit: (v: Partial<Drive>) => void
  isWheel?: boolean
}) {
  return (
    <>
      <Picker
        label={isWheel ? 'Shaft' : 'Drum'}
        value={drive.targetId}
        commit={(targetId) => commit({ targetId })}
      />
      <Options label="Spin axis" value={drive.axis} options={axes} commit={(axis) => commit({ axis })} />
      <Num
        label="Zero feed"
        value={drive.referenceLength}
        min={isWheel ? undefined : 0.00001}
        commit={(referenceLength) => commit({ referenceLength })}
      />
      <Num label="Phase" value={drive.phase} suffix="°" commit={(phase) => commit({ phase })} />
    </>
  )
}

function Wheel({ wheel, commit }: { wheel: Pulley; commit: (value: Pulley) => void }) {
  const s = useStudio()
  const change = (patch: Partial<Pulley>) => commit({ ...wheel, ...patch })
  const shaft = wheel.shaft
  return (
    <>
      <AnchorField label="Center" value={wheel.center} commit={(center) => change({ center })} />
      <Num label="Pitch radius" value={wheel.radius} min={0.00001} commit={(radius) => change({ radius })} />
      <Options
        label="Wrap"
        value={wheel.wrap}
        options={{ ccw: 'Counterclockwise', cw: 'Clockwise' }}
        commit={(wrap) => change({ wrap })}
      />
      <Toggle
        label="Override pin axis"
        on={!!wheel.axis}
        commit={(on) => change({ axis: on ? normal : undefined })}
      />
      {wheel.axis && <Triple label="Pulley axis" value={wheel.axis} commit={(axis) => change({ axis })} />}
      <Toggle
        label="Drive a shaft"
        on={!!shaft}
        commit={(on) =>
          change({
            shaft: on
              ? {
                  targetId: s.doc.nodes[0]?.id ?? '',
                  axis: 'z',
                  phase: 0,
                  referenceLength: 0,
                  referenceAngle: 0,
                }
              : undefined,
          })
        }
      />
      {shaft && (
        <>
          <small>
            Use a separate shaft through the center. Copy entry feed and bearing from the solved route.
          </small>
          <DriveFields drive={shaft} isWheel commit={(patch) => change({ shaft: { ...shaft, ...patch } })} />
          <Num
            label="Bearing"
            value={shaft.referenceAngle}
            min={-360}
            max={360}
            suffix="°"
            commit={(referenceAngle) => change({ shaft: { ...shaft, referenceAngle } })}
          />
        </>
      )}
    </>
  )
}

function RouteFields({ c, set }: { c: Cable; set: (patch: Partial<Cable>) => void }) {
  const s = useStudio()
  const update = (i: number, item: Cable['via'][number]) =>
    set({ via: c.via.map((v, k) => (k === i ? item : v)) })
  const move = (i: number, dir: number) => {
    const via = [...c.via]
    via.splice(i + dir, 0, ...via.splice(i, 1))
    set({ via })
  }
  const span = c.smooth ? 'smooth' : c.slack ? 'slack' : c.sag ? 'sag' : 'taut'
  const w = c.winch
  return (
    <>
      <AnchorField label="Start" value={c.from} commit={(from) => set({ from })} />
      {c.via.map((p, i) => (
        <div className="mechStation" key={i}>
          <div className="row">
            <strong>
              {'center' in p ? 'Pulley' : 'Guide'} {i + 1}
            </strong>
            <IconButton icon={ArrowUp} label="Move earlier" disabled={!i} onClick={() => move(i, -1)} />
            <IconButton
              icon={ArrowDown}
              label="Move later"
              disabled={i === c.via.length - 1}
              onClick={() => move(i, 1)}
            />
            <IconButton
              icon={X}
              label="Remove guide"
              onClick={() => set({ via: c.via.filter((_, k) => k !== i) })}
            />
          </div>
          {'center' in p ? (
            <Wheel wheel={p} commit={(v) => update(i, v)} />
          ) : (
            <AnchorField label="Guide" value={p} commit={(v) => update(i, v)} />
          )}
        </div>
      ))}
      <div className="row">
        <button
          className="secondary"
          disabled={c.via.length >= 16}
          onClick={() => set({ via: [...c.via, [30, 0, 30]] })}
        >
          <Plus /> Guide
        </button>
        <button
          className="secondary"
          disabled={c.via.length >= 16}
          onClick={() =>
            set({
              via: [...c.via, { center: [30, 0, 30], radius: 10, wrap: 'cw' }],
              sag: 0,
              slack: 0,
              smooth: undefined,
            })
          }
        >
          <Plus /> Pulley
        </button>
      </div>
      <AnchorField label="End" value={c.to} commit={(to) => set({ to })} />
      <Num
        label="Radius"
        value={c.radius}
        min={0.01}
        max={100000}
        step={0.1}
        commit={(radius) => set({ radius })}
      />
      <Num
        label="Segments"
        value={c.segments}
        min={4}
        max={64}
        suffix=""
        commit={(v) => set({ segments: Math.round(v) })}
      />
      <Picker
        label="Material"
        rows={(s.doc.materials ?? []).map((m) => ({ id: m.shared }))}
        value={c.materialId ?? ''}
        empty="Graphite"
        commit={(materialId) => set({ materialId: materialId || undefined })}
      />
      {!c.via.some((p) => 'center' in p) && (
        <>
          <Options
            label="Shape"
            value={span}
            options={{ taut: 'Taut', sag: 'Sag', slack: 'Slack', smooth: 'Hose' }}
            commit={(mode) =>
              set({
                sag: mode === 'sag' ? 10 : 0,
                slack: mode === 'slack' ? 5 : 0,
                smooth: mode === 'smooth' ? true : undefined,
              })
            }
          />
          {span === 'smooth' && (
            <small>Smooth through each guide. Size bends with the guide positions. Length can change.</small>
          )}
          {(span === 'sag' || span === 'slack') && (
            <Num
              label={span === 'sag' ? 'Drop' : 'Extra length'}
              value={c[span]}
              min={0}
              commit={(v) => set({ [span]: v })}
            />
          )}
        </>
      )}
      <Num label="Min bend" value={c.minBend ?? 0} min={0} commit={(v) => set({ minBend: v || undefined })} />
      <Toggle
        label="Drive a winch"
        on={!!w}
        commit={(on) =>
          set({
            winch: on
              ? {
                  targetId: s.doc.nodes[0]?.id ?? '',
                  axis: 'z',
                  phase: 0,
                  radius: 12,
                  direction: 1,
                  referenceLength: 100,
                }
              : undefined,
          })
        }
      />
      {w && (
        <>
          <DriveFields drive={w} commit={(patch) => set({ winch: { ...w, ...patch } })} />
          <Num
            label="Drum radius"
            value={w.radius}
            min={0.00001}
            commit={(radius) => set({ winch: { ...w, radius } })}
          />
          <Toggle
            label="Reverse rotation"
            on={w.direction < 0}
            commit={(on) => set({ winch: { ...w, direction: on ? -1 : 1 } })}
          />
        </>
      )}
    </>
  )
}
function Fields({
  row,
  isNew,
  commit,
}: {
  row: RecordRow
  isNew: boolean
  commit: (row: RecordRow) => void
}) {
  const d = useStudio().doc
  const set = (patch: Partial<RecordRow>) => commit({ ...row, ...patch } as RecordRow)
  return (
    <>
      <label className="pair">
        Name
        <input
          type="text"
          value={row.name ?? ''}
          placeholder={row.id}
          maxLength={128}
          onChange={(e) => set({ name: e.target.value || undefined })}
        />
      </label>
      {!('kind' in row) ? (
        <>
          <Picker label="Parent" value={row.targetId} commit={(targetId) => set({ targetId })} />
          <label className="pair">
            Role
            <input
              type="text"
              value={row.role ?? ''}
              placeholder="e.g. clevis"
              maxLength={64}
              onChange={(e) => set({ role: e.target.value || undefined })}
            />
          </label>
          <Triple label="Local position · mm" value={row.position} commit={(position) => set({ position })} />
          <Triple label="Orientation · °" value={row.rotation} commit={(rotation) => set({ rotation })} />
          <Triple label="Local axis" value={row.axis} commit={(axis) => set({ axis })} />
        </>
      ) : (
        <>
          {row.kind === 'aim' && (
            <>
              <Picker
                label="Aim"
                rows={[camera, ...d.nodes]}
                value={row.targetId}
                commit={(targetId) =>
                  set(
                    targetId === '$camera'
                      ? { targetId, forward: [1, 0, 0], up: normal, localUp: normal, upFrame: 'world' }
                      : { targetId },
                  )
                }
              />
              <AnchorField label="At" value={row.aimAt} commit={(aimAt) => set({ aimAt })} />
              {row.targetId !== '$camera' && (
                <>
                  <Triple label="Local forward" value={row.forward} commit={(forward) => set({ forward })} />
                  <Triple label="Local up" value={row.localUp} commit={(localUp) => set({ localUp })} />
                  <Options
                    label="Up frame"
                    value={row.upFrame}
                    options={{ world: 'World', parent: 'Parent', target: 'Target' }}
                    commit={(upFrame) => set({ upFrame })}
                  />
                  <Triple label="Up direction" value={row.up} commit={(up) => set({ up })} />
                </>
              )}
              <Triple label="Aim offset · °" value={row.offset} commit={(offset) => set({ offset })} />
              <Num
                label="Max angle"
                value={row.maxAngle}
                min={0}
                max={180}
                suffix="°"
                commit={(maxAngle) => set({ maxAngle })}
              />
              <Num
                label="Blend"
                value={row.blend}
                min={0}
                max={1}
                suffix=""
                step={0.05}
                commit={(blend) => set({ blend })}
              />
            </>
          )}
          {row.kind === 'ik2bone' && (
            <>
              <small>
                Choose three parts in a direct parent chain. Their rest pivots determine both lengths.
              </small>
              <Picker
                label="Root"
                value={row.targetId}
                commit={(targetId) => set({ targetId, jointId: '', endId: '' })}
              />
              <Picker
                label="Joint"
                rows={childrenOf(d, row.targetId)}
                value={row.jointId}
                commit={(jointId) => set({ jointId, endId: '' })}
              />
              <Picker
                label="Endpoint"
                rows={childrenOf(d, row.jointId)}
                value={row.endId}
                commit={(endId) => set({ endId })}
              />
              <AnchorField label="Goal" value={row.goal} commit={(goal) => set({ goal })} />
              <Toggle
                label="Bend reference"
                on={!!row.pole}
                commit={(on) => set({ pole: on ? [0, 0, 120] : undefined })}
              />
              {row.pole && <AnchorField label="Pole" value={row.pole} commit={(pole) => set({ pole })} />}
              <Toggle label="Reverse bend" on={row.bend < 0} commit={(on) => set({ bend: on ? -1 : 1 })} />
              <Fold title="Joint limits">
                <Num
                  label="Min flex"
                  value={row.flex[0]}
                  min={0}
                  max={180}
                  suffix="°"
                  commit={(v) => set({ flex: [v, row.flex[1]] })}
                />
                <Num
                  label="Max flex"
                  value={row.flex[1]}
                  min={0}
                  max={180}
                  suffix="°"
                  commit={(v) => set({ flex: [row.flex[0], v] })}
                />
                <Num
                  label="Max swing"
                  value={row.maxSwing}
                  min={0}
                  max={180}
                  suffix="°"
                  commit={(maxSwing) => set({ maxSwing })}
                />
                <Num
                  label="Stretch"
                  value={row.stretch}
                  min={1}
                  max={4}
                  suffix="×"
                  step={0.05}
                  commit={(stretch) => set({ stretch })}
                />
              </Fold>
            </>
          )}
          {row.kind === 'tether' && (
            <>
              <Picker label="Housing" value={row.targetId} commit={(targetId) => set({ targetId })} />
              <Picker
                label="Rod"
                value={row.rodId ?? ''}
                empty="Rigid brace"
                commit={(id) => set({ rodId: id || undefined })}
              />
              <AnchorField label="Start" value={row.from} commit={(from) => set({ from })} />
              <AnchorField label="End" value={row.to} commit={(to) => set({ to })} />
              <Triple label="Forward" value={row.forward} commit={(forward) => set({ forward })} />
              {row.rodId && (
                <>
                  <small>The rod pivot follows the end pin. Build the rod back toward the housing.</small>
                  <Triple
                    label="Rod forward"
                    value={row.rodForward ?? row.forward}
                    commit={(rodForward) => set({ rodForward })}
                  />
                </>
              )}
              <Num label="Minimum" value={row.minimum} min={0} commit={(minimum) => set({ minimum })} />
              <Toggle
                label="Maximum extension"
                on={row.maximum !== undefined}
                commit={(on) => set({ maximum: on ? Math.max(100, row.minimum) : undefined })}
              />
              {row.maximum !== undefined && (
                <Num
                  label="Maximum"
                  value={row.maximum}
                  min={0.00001}
                  commit={(maximum) => set({ maximum })}
                />
              )}
              <Toggle
                label={row.rodId ? 'Set zero stroke' : 'Fixed brace length'}
                on={row.restLength !== undefined}
                commit={(on) => set({ restLength: on ? row.minimum || 60 : undefined })}
              />
              {row.restLength !== undefined && (
                <Num
                  label="Rest length"
                  value={row.restLength}
                  min={0.00001}
                  commit={(restLength) => set({ restLength })}
                />
              )}
            </>
          )}
          {row.kind === 'cable' && (
            <>
              {isNew && <small>A new route group will hold the cable. Add pulleys only on taut spans.</small>}
              <RouteFields c={row} set={set} />
            </>
          )}
        </>
      )}
    </>
  )
}

function Readout({ info, time }: { info: Reading; time: number }) {
  const values: [string, number | undefined, string][] = [
    ['Length', info.length, 'mm'],
    ['Stroke', info.stroke, 'mm'],
    ['Error', info.residual, 'mm'],
    ['Angle error', info.angleError, '°'],
    ['Flexion', info.flexion, '°'],
    ['Stretch', info.stretch, '×'],
    ['Take-up', info.wound, 'mm'],
    ['Winch', info.drumAngle, '°'],
    ['Bend radius', info.minBend, 'mm'],
  ]
  return (
    <div className={'mechRead ' + info.status}>
      <div className="row">
        <strong>
          {info.status === 'ok'
            ? info.reachable
              ? 'In reach'
              : 'Solved'
            : info.status === 'warning'
              ? 'Check limits'
              : 'Cannot solve'}
        </strong>
        <small>{short(time)} s</small>
      </div>
      <div className="mechMetrics">
        {values.map(([label, value, unit]) =>
          value === undefined ? null : (
            <div key={label}>
              <small>{label}</small>
              <span title={String(value)}>
                {short(value)} {unit}
              </span>
            </div>
          ),
        )}
      </div>
      {info.messages.map((m, i) => (
        <div key={i}>{m}</div>
      ))}
      {!!info.contacts?.length && (
        <Fold title={'Pulley contacts · ' + info.contacts.length}>
          {info.contacts.map((p) => (
            <div key={p.station}>
              <strong>
                #{p.station} · {short(p.angle, 2)}° wrap
              </strong>
              <div>Feed {short(p.feed)} mm</div>
              {p.bearing !== undefined && <div>Bearing {short(p.bearing)}°</div>}
              {p.shaftAngle !== undefined && <div>Shaft {short(p.shaftAngle)}°</div>}
            </div>
          ))}
        </Fold>
      )}
    </div>
  )
}

function EditRecord({
  value,
  isNew,
  close,
}: {
  value: RecordRow
  isNew: boolean
  close: (saved?: RecordRow) => void
}) {
  const s = useStudio()
  const [stamp] = useState(s.stamp)
  const [row, set] = useState(value)
  const [error, warn] = useState<string>()
  const [busy, working] = useState(false)
  const [preview, show] = useState<{ info?: Reading; time: number }>()
  const kind = kindOf(row)
  const replace = (next: RecordRow) => {
    set(next)
    warn(undefined)
    show(undefined)
  }
  const submit = async (save: boolean) => {
    if (busy) return
    const commands: Command[] = []
    if (isNew && kind === 'cable')
      commands.push({ op: 'create', node: { id: row.targetId, name: row.name || 'Cable route' } })
    commands.push(
      'kind' in row ? { op: 'constraint', constraint: row } : { op: 'attachment', attachment: row },
    )
    try {
      working(true)
      warn(undefined)
      const trial = applyCommands(s.doc, commands)
      const { time, explode } = s.view.timeline()
      const info =
        'kind' in row ? evaluate(trial, time, explode).mechanics?.find((r) => r.id === row.id) : undefined
      show({ info, time })
      if (!save || info?.status === 'error') return
      if (await s.edit(commands, (isNew ? 'Add ' : 'Edit ') + names[kind], stamp)) close(row)
      else warn(s.notice?.text ?? 'Could not apply this edit.')
    } catch (error) {
      warn(error instanceof Error ? error.message : String(error))
    } finally {
      working(false)
    }
  }
  return (
    <div className="mechEdit">
      <div className="row">
        <strong>
          {isNew ? 'New' : 'Edit'} {names[kind]}
        </strong>
        <IconButton icon={X} label="Cancel edit" onClick={() => close()} />
      </div>
      <Fields row={row} isNew={isNew} commit={replace} />
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      {!error &&
        preview &&
        (preview.info ? (
          <Readout info={preview.info} time={preview.time} />
        ) : (
          <small>Valid definition</small>
        ))}
      <div className="row mechCommit">
        <button onClick={() => close()} disabled={busy}>
          Cancel
        </button>
        <button className="secondary" onClick={() => submit(false)} disabled={busy}>
          <Eye /> Check
        </button>
        <button className="primary" onClick={() => submit(true)} disabled={busy}>
          <Check /> {isNew ? 'Add' : 'Apply'}
        </button>
      </div>
    </div>
  )
}
function LiveRead({ row, focus }: { row: RecordRow; focus: (r: RecordRow) => void }) {
  const s = useStudio()
  // Sample the readout at the full precision of a seek. During playback
  // update the numbers at a readable cadence without duplicating every
  // viewport transform solve in the inspector.
  useSyncExternalStore(s.view.subscribe, () => {
    const { time, playing, explode } = s.view.timeline()
    return (playing ? 'play' + Math.floor(time * 8) : 'seek' + time) + '/' + explode
  })
  const { time, explode } = s.view.timeline()
  const d = s.view.sample()
  const frame = evaluate(d, time, explode)
  const issue =
    frame.mechanics?.find((m) => m.status === 'error') ?? frame.mechanics?.find((m) => m.status === 'warning')
  const other =
    issue && (!('kind' in row) || issue.id !== row.id) && s.doc.constraints?.find((c) => c.id === issue.id)
  const notice = issue && other && (
    <button className="mechNotice" onClick={() => focus(other)} title={issue.messages[0]}>
      {issue.status === 'error' ? 'Cannot solve' : 'Check'} · {other.name || other.id}
    </button>
  )
  if ('kind' in row) {
    const info = frame.mechanics?.find((m) => m.id === row.id)
    return (
      <>
        {notice}
        {info ? <Readout info={info} time={time} /> : <small>Disabled · rest pose</small>}
      </>
    )
  }
  const { nodes } = plan(d)
  const owner = new Matrix4()
  for (let n = nodes.get(row.targetId); n; n = n.parentId ? nodes.get(n.parentId) : undefined)
    owner.premultiply(localMatrix(frame.transforms.get(n.id)!))
  const m = socketMatrix(row, owner)
  const coordinates = (v: Vector3) =>
    v
      .toArray()
      .map((x) => short(x))
      .join('  ·  ')
  return (
    <>
      {notice}
      <div className="mechRead">
        <div className="row">
          <strong>World pin</strong>
          <small>{short(time)} s</small>
        </div>
        <div>{coordinates(new Vector3().setFromMatrixPosition(m))} mm</div>
        <small>Axis {coordinates(new Vector3(...row.axis).transformDirection(m))}</small>
      </div>
    </>
  )
}

function relationships(d: SceneDocument, row: RecordRow) {
  const { mechanics } = plan(d)
  const before: RecordRow[] = [],
    after: RecordRow[] = [],
    parts = new Set<string>()
  const rows = d.constraints ?? []
  const usedBy = (id: string) => rows.filter((r) => constraintReferences(r).attachments.includes(id))
  if ('kind' in row) {
    const focus = mechanics?.operations.find((o) => 'constraint' in o && o.constraint === row)
    if (focus && mechanics) {
      for (const dependency of mechanics.dependencies.get(focus) ?? []) {
        if ('constraint' in dependency) before.push(dependency.constraint)
        else parts.add(dependency.driver.id)
      }
      for (const [operation, depends] of mechanics.dependencies) {
        if (!depends.has(focus)) continue
        if ('constraint' in operation) after.push(operation.constraint)
        else parts.add(operation.driver.id)
      }
    }
    for (const a of controlPoints(row)) {
      if ('attachmentId' in a) before.push(mechanics!.attachments.get(a.attachmentId)!)
      if ('nodeId' in a) parts.add(a.nodeId)
    }
  } else after.push(...usedBy(row.id))
  return { before: [...new Set(before)], after, parts: [...parts] }
}

function RelationshipGraph({ row, focus }: { row: RecordRow; focus: (r: RecordRow) => void }) {
  const s = useStudio()
  const d = s.doc
  const { before, after, parts } = useMemo(() => relationships(d, row), [d, row])
  const nodes = plan(d).nodes
  const cable = 'kind' in row && row.kind === 'cable'
  const drives = 'kind' in row ? outputs(row).slice(cable ? 2 * linkCount(row) - 1 : 0) : []
  const Glyph = glyphs[kindOf(row)]
  const links = (rows: RecordRow[], label: string) =>
    !rows.length ? null : (
      <div className="mechEdges">
        <small>{label}</small>
        {rows.slice(0, 12).map((r) => {
          const Icon = glyphs[kindOf(r)]
          return (
            <button key={keyOf(r)} title={r.id} onClick={() => focus(r)}>
              <Icon />
              <span>{r.name || r.id}</span>
            </button>
          )
        })}
        {rows.length > 12 && <small>+{rows.length - 12} more</small>}
      </div>
    )
  const part = (id: string, caption: string) => (
    <button
      className="mechPart"
      key={id}
      title={id}
      onClick={() => s.select(id === '$camera' ? undefined : id)}
    >
      <Crosshair />
      <span>{nodes.get(id)?.name ?? 'Camera'}</span>
      <small>{caption}</small>
    </button>
  )
  return (
    <div className="mechGraph" aria-label="Mechanical relationships">
      {links(before, 'Inputs')}
      {parts.length > 0 && <div className="mechEdges">{parts.map((id) => part(id, 'Part'))}</div>}
      {(before.length > 0 || parts.length > 0) && <ArrowDown />}
      <div className="mechFocus" title={row.id}>
        <Glyph />
        <span>{row.name || row.id}</span>
        <small>{names[kindOf(row)]}</small>
      </div>
      <ArrowDown />
      <div className="mechEdges">
        {!('kind' in row) && part(row.targetId, row.role || 'Parent')}
        {cable && part(row.targetId, linkCount(row) + ' spans')}
        {drives.map(([id, channels]) =>
          part(
            id,
            id === '$camera'
              ? 'Target'
              : channels
                  .map((c) => (c === 'position' ? 'Move' : c === 'rotation' ? 'Turn' : 'Scale'))
                  .join(' + '),
          ),
        )}
      </div>
      {after.length > 0 && <ArrowDown />}
      {links(after, 'Feeds')}
    </div>
  )
}

function Board() {
  const s = useStudio()
  const d = s.doc
  const [draft, edit] = useState<{ row: RecordRow; isNew: boolean }>()
  const [choice, choose] = useState<string>()
  const [mode, setMode] = useState<'all' | 'related' | 'pins'>()
  const [search, query] = useState('')
  const [count, expand] = useState(12)
  const { rows, related } = useMemo(() => {
    const { nodes, mechanics } = plan(d)
    const rows: RecordRow[] =
      mechanics?.operations.flatMap((o) => ('constraint' in o ? [o.constraint] : [])) ?? []
    rows.push(...(d.constraints ?? []).filter((r) => !r.enabled), ...(d.attachments ?? []))
    const selection = new Set(d.selection)
    for (const id of selection) {
      const parent = nodes.get(id)?.parentId
      if (parent) selection.add(parent)
    }
    if (!selection.size) selection.add('$camera')
    const related = rows.filter((r) => {
      if (selection.has(r.targetId)) return true
      if (!('kind' in r)) return false
      const refs = constraintReferences(r)
      return (
        refs.nodes.some((id) => selection.has(id)) ||
        refs.attachments.some((id) => selection.has(mechanics!.attachments.get(id)!.targetId))
      )
    })
    return { rows, related }
  }, [d])
  const tab = mode ?? (related.length ? 'related' : 'all')
  const visible = (tab === 'related' ? related : tab === 'pins' ? (d.attachments ?? []) : rows).filter((r) =>
    (r.id + ' ' + (r.name ?? '') + ' ' + names[kindOf(r)])
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const row = visible.find((r) => keyOf(r) === choice) ?? visible[0]
  function focus(r: RecordRow) {
    choose(keyOf(r))
    if (!visible.includes(r)) {
      setMode('all')
      query('')
    }
  }
  function change(r: RecordRow) {
    return s.edit(
      ['kind' in r ? { op: 'constraint', constraint: r } : { op: 'attachment', attachment: r }],
      'Edit ' + names[kindOf(r)],
    )
  }
  function add(kind: Kind) {
    edit({ row: template(s, kind), isNew: true })
  }
  if (draft)
    return (
      <EditRecord
        value={draft.row}
        isNew={draft.isNew}
        close={(saved) => {
          edit(undefined)
          if (saved) focus(saved)
        }}
      />
    )
  const source = row && d.occurrences?.find((o) => row.id.startsWith(o.id + ':'))
  const master =
    source && rows.find((r) => kindOf(r) === kindOf(row) && r.id === row.id.slice(source.id.length + 1))
  return (
    <div className="mechBoard">
      <Menu
        label="Add mechanism"
        className="secondary"
        right
        items={(Object.keys(names) as Kind[]).map((k) => ({
          name: names[k],
          icon: glyphs[k],
          click: () => add(k),
          disabled:
            (!d.nodes.length && k !== 'aim' && k !== 'cable') || (k === 'ik2bone' && d.nodes.length < 3),
        }))}
      >
        <Plus /> Add mechanism <ChevronDown />
      </Menu>
      {!rows.length ? (
        <small>Add a pin to a part or connect moving parts with an aim, arm, tether or cable.</small>
      ) : (
        <>
          <div className="seg">
            <button aria-pressed={tab === 'related'} onClick={() => setMode('related')}>
              Related {related.length}
            </button>
            <button aria-pressed={tab === 'all'} onClick={() => setMode('all')}>
              All {rows.length}
            </button>
            <button aria-pressed={tab === 'pins'} onClick={() => setMode('pins')}>
              Pins {d.attachments?.length ?? 0}
            </button>
          </div>
          {(rows.length > 8 || search) && (
            <input
              type="text"
              placeholder="Find a mechanism or pin"
              aria-label="Find a mechanism or pin"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          )}
          {visible.length > 1 && (
            <div className="mechList">
              {visible.slice(0, count).map((r) => {
                const Glyph = glyphs[kindOf(r)]
                return (
                  <button key={keyOf(r)} title={r.id} aria-pressed={row === r} onClick={() => focus(r)}>
                    <Glyph />
                    <span>{r.name || r.id}</span>
                    <small>{'kind' in r && !r.enabled ? 'Off' : names[kindOf(r)]}</small>
                  </button>
                )
              })}
              {visible.length > count && (
                <button onClick={() => expand(count + 24)}>
                  <Ellipsis /> More
                </button>
              )}
            </div>
          )}
          {!row ? (
            <small>No matches. Check All for other parts.</small>
          ) : (
            <>
              <RelationshipGraph row={row} focus={focus} />
              <LiveRead row={row} focus={focus} />
              {master ? (
                <button className="secondary" onClick={() => focus(master)}>
                  Go to master
                </button>
              ) : (
                <div className="row mechActions">
                  {'kind' in row && (
                    <Toggle
                      label="Enabled"
                      on={row.enabled}
                      commit={(enabled) => change({ ...row, enabled })}
                    />
                  )}
                  <button className="secondary" onClick={() => edit({ row, isNew: false })}>
                    <Pencil /> Edit
                  </button>
                  <IconButton
                    label={'Remove ' + names[kindOf(row)]}
                    icon={Trash2}
                    onClick={() =>
                      s.edit(
                        [
                          'kind' in row
                            ? { op: 'removeConstraint', id: row.id }
                            : { op: 'removeAttachment', id: row.id },
                        ],
                        'Remove ' + names[kindOf(row)],
                      )
                    }
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

export function Mechanics() {
  const s = useStudio()
  const count = s.doc.constraints?.length ?? 0
  return (
    <Group
      title="Mechanics"
      folded={!count && !s.doc.attachments?.length}
      aside={
        count > 0 ? (
          <small>
            {count} {count === 1 ? 'constraint' : 'constraints'}
          </small>
        ) : undefined
      }
    >
      <Board />
    </Group>
  )
}
