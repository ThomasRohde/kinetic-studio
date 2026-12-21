import { NodeChoice } from './NodeChoice'
import { useState, useMemo } from 'react'
import { ArrowUpRight, Boxes, Link2, Unlink, RotateCcw, FlipHorizontal2 } from 'lucide-react'
import { assemblyOwner, masterOf } from '../core/assemblies'
import { plan } from '../core/graph'
import { impact, type Edge } from '../core/impact'
import { type Axis, type Command, type Occurrence, type SceneNode, effectiveGeometry, palette } from '../core'
import { sourceIndex } from '../geometry/patches'
import { useStudio, humanize } from './state'
import { Group, IconButton, NumberField } from './controls'
import './assemblies.css'

function DependencyList({ rows, inputs }: { rows: Edge[]; inputs?: boolean }) {
  const s = useStudio()
  const [offset, set] = useState(0)
  const start = Math.min(offset, Math.max(0, rows.length - 1))
  const names = useMemo(() => new Map(s.doc.nodes.map((n) => [n.id, n.name])), [s.doc.nodes])
  if (!rows.length) return null
  return (
    <div className="dependencyList">
      <div className="row">
        <small>
          {inputs ? 'Uses' : 'Used by'} · {rows.length}
        </small>
        {rows.length > 7 && (
          <div>
            <button disabled={start === 0} onClick={() => set(Math.max(0, start - 7))}>
              Previous
            </button>
            <button disabled={start + 7 >= rows.length} onClick={() => set(start + 7)}>
              Next
            </button>
          </div>
        )}
      </div>
      {rows.slice(start, start + 7).map((edge, i) => {
        const r = inputs ? edge.to : edge.from
        const key =
          r.kind === 'node' || r.kind === 'sound'
            ? r.id
            : r.kind === 'motion'
              ? s.doc.motions.find((m) => m.id === r.id)?.targetId
              : r.kind === 'constraint'
                ? s.doc.constraints?.find((c) => c.id === r.id)?.targetId
                : r.kind === 'attachment'
                  ? s.doc.attachments?.find((a) => a.id === r.id)?.targetId
                  : r.kind === 'assembly'
                    ? s.doc.assemblies?.find((a) => a.id === r.id)?.rootId
                    : undefined
        const jump = key && names.has(key)
        return (
          <button
            className="refLine"
            key={i}
            title={r.kind + ' · ' + r.id}
            disabled={!jump}
            onClick={() => {
              if (key) s.select(key)
            }}
          >
            <span>{r.kind === 'node' ? (names.get(r.id) ?? r.id) : r.id}</span>
            <small>{edge.role}</small>
            {jump && <ArrowUpRight />}
          </button>
        )
      })}
    </div>
  )
}

export function Dependencies({ id }: { id: string }) {
  return (
    <Group title="Dependencies" folded>
      <ImpactView id={id} />
    </Group>
  )
}
function ImpactView({ id }: { id: string }) {
  const s = useStudio()
  const [deep, set] = useState(false)
  const { inputs, uses, affected } = useMemo(
    () => impact(s.doc, [{ kind: 'node', id }], deep),
    [id, s.doc, deep],
  )
  return (
    <>
      <label className="row">
        Include indirect uses
        <input type="checkbox" checked={deep} onChange={(e) => set(e.target.checked)} />
      </label>
      <small>
        {affected ? affected + ' dependent ' + (affected === 1 ? 'item' : 'items') : 'No dependent items'}
      </small>
      <DependencyList rows={inputs} inputs />
      <DependencyList rows={uses} />
    </>
  )
}

type Patch = Extract<Command, { op: 'occurrence' }>['patch']
function OverridePanel({
  o,
  part,
  change,
}: {
  o: Occurrence
  part: SceneNode
  change: (p: Patch) => unknown
}) {
  const s = useStudio()
  const g = effectiveGeometry(s.doc, part)
  const numbers =
    g?.kind === 'source'
      ? sourceIndex(g.source).flatMap((d) =>
          d.parameter && d.value !== undefined ? [[d.name, d.value] as const] : [],
        )
      : Object.entries(g ?? {}).flatMap(([k, v]) => (typeof v === 'number' ? [[k, v] as const] : []))
  const fields = o.parameters?.[part.id] ?? {}
  const controls = s.doc.motions.filter((m) => m.targetId === part.id && 'sourceId' in m)
  return (
    <>
      {g && (
        <label className="pair">
          Finish
          <select
            aria-label="Occurrence finish"
            value={o.materials?.[part.id] ?? ''}
            onChange={(e) => {
              const materials = { ...o.materials }
              if (e.target.value) materials[part.id] = e.target.value
              else delete materials[part.id]
              change({ materials })
            }}
          >
            <option value="">From master</option>
            {[...palette(s.doc)].map(([key]) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="pair">
        Visibility
        <select
          aria-label="Occurrence visibility"
          value={o.visibility?.[part.id] === undefined ? '' : String(o.visibility[part.id])}
          onChange={(e) => {
            const visibility = { ...o.visibility }
            if (e.target.value) visibility[part.id] = e.target.value === 'true'
            else delete visibility[part.id]
            change({ visibility })
          }}
        >
          <option value="">From master</option>
          <option value="true">Show</option>
          <option value="false">Hide</option>
        </select>
      </label>
      {numbers.map(([key, value]) => (
        <div className="overrideLine" key={key}>
          <span>{humanize(key)}</span>
          <NumberField
            label={'Override ' + key}
            value={fields[key] ?? value}
            step={1}
            commit={(v) => change({ parameters: { ...o.parameters, [part.id]: { ...fields, [key]: v } } })}
          />
          <IconButton
            icon={RotateCcw}
            label={'Restore ' + key}
            disabled={fields[key] === undefined}
            onClick={() => {
              const updated = { ...fields },
                parameters = { ...o.parameters }
              delete updated[key]
              if (Object.keys(updated).length) parameters[part.id] = updated
              else delete parameters[part.id]
              change({ parameters })
            }}
          />
        </div>
      ))}
      {controls.map((m) => (
        <label key={m.id} className="pair">
          {humanize(m.kind)} driver
          <NodeChoice
            label={humanize(m.kind) + ' driver'}
            value={o.drivers?.[m.id] ?? ''}
            empty="From master"
            accept={(n) => !n.id.startsWith(o.id + ':')}
            change={(id) => {
              const drivers = { ...o.drivers }
              if (!id) delete drivers[m.id]
              else drivers[m.id] = id
              change({ drivers })
            }}
          />
        </label>
      ))}
    </>
  )
}

export function AssemblyPanel({ node: n }: { node: SceneNode }) {
  const s = useStudio(),
    d = s.doc
  const master = masterOf(d, n.id),
    o = assemblyOwner(d, n.id)
  const copies = d.occurrences?.filter((o) => o.definitionId === master?.id) ?? []
  if (!o && !master) {
    const first = d.occurrences?.find((occurrence) => plan(d).nodes.has(occurrence.id + ':' + n.id))
    const shared = first && (
      <div className="block fields">
        <button
          className="masterPath"
          onClick={() => s.select(first.id + ':' + n.id)}
          title="Inspect a linked use"
        >
          <Boxes />
          <span>Master part</span>
          <small>View a copy</small>
          <ArrowUpRight />
        </button>
        <small>Changes here update linked occurrences. See Dependencies for all uses.</small>
      </div>
    )
    if (n.sourceId || n.geometry) return shared ?? null
    return (
      <>
        {shared}
        <Group title="Reusable assembly" folded>
          <button className="secondary" onClick={() => s.defineAssembly(n)}>
            <Boxes />
            Make master
          </button>
          <small>Reuse this branch with its motion, attachments and rig.</small>
        </Group>
      </>
    )
  }
  if (master)
    return (
      <Group title="Assembly master" aside={<Boxes />}>
        <div className="masterPath">
          <Boxes />
          <span>{n.name}</span>
          <small>{copies.length} linked</small>
        </div>
        <small>Changes to this branch update its linked occurrences.</small>
        <div className="assemblyActions">
          <button className="secondary" onClick={() => s.linkAssembly(n)}>
            <Link2 />
            New occurrence
          </button>
          <IconButton
            label="Create mirrored occurrence"
            icon={FlipHorizontal2}
            onClick={() => s.linkAssembly(n, 'x')}
          />
        </div>
        {!!copies.length && (
          <select
            aria-label="Find occurrence"
            value=""
            onChange={(e) => {
              if (e.target.value) s.select(e.target.value)
            }}
          >
            <option value="">Find occurrence…</option>
            {copies.map((c) => (
              <option key={c.id} value={c.id}>
                {d.nodes.find((n) => n.id === c.id)?.name} · {c.id}
              </option>
            ))}
          </select>
        )}
        {!copies.length && (
          <button onClick={() => s.edit([{ op: 'undefineAssembly', id: master.id }], 'Remove definition')}>
            Stop sharing
          </button>
        )}
      </Group>
    )
  if (!o) return null
  const root = d.assemblies!.find((a) => a.id === o.definitionId)!.rootId
  const original = n.id === o.id ? root : n.id.slice(o.id.length + 1)
  const part = d.nodes.find((node) => node.id === original)!
  const change = (patch: Patch) => s.edit([{ op: 'occurrence', id: o.id, patch }], 'Adjust linked occurrence')
  return (
    <Group title={o.id === n.id ? 'Linked occurrence' : 'Occurrence part'} aside={<Link2 />}>
      <button className="masterPath" onClick={() => s.select(original)} title="Go to master">
        <Link2 />
        <span>{part.name}</span>
        <small>Master</small>
        <ArrowUpRight />
      </button>
      {n.id === o.id ? (
        <>
          <label className="pair">
            Definition
            <select value={o.definitionId} onChange={(e) => change({ definitionId: e.target.value })}>
              {d.assemblies?.map((a) => (
                <option key={a.id} value={a.id}>
                  {d.nodes.find((n) => n.id === a.rootId)?.name}
                </option>
              ))}
            </select>
          </label>
          <label className="pair">
            Mirror
            <select
              aria-label="Mirror occurrence"
              value={o.mirror ?? ''}
              onChange={(e) => change({ mirror: (e.target.value as Axis) || null })}
            >
              <option value="">None</option>
              <option value="x">X plane</option>
              <option value="y">Y plane</option>
              <option value="z">Z plane</option>
            </select>
          </label>
          <div className="pair">
            Drive phase
            <NumberField
              label="Occurrence drive phase"
              value={o.phase ?? 0}
              suffix="°"
              commit={(phase) => change({ phase })}
            />
          </div>
          <small>Select a child to override its finish or dimensions.</small>
          <button
            className="secondary"
            onClick={() =>
              change({ materials: {}, regions: {}, parameters: {}, visibility: {}, drivers: {}, phase: 0 })
            }
          >
            <RotateCcw />
            Reset overrides
          </button>
        </>
      ) : (
        <>
          <button className="secondary" onClick={() => s.select(o.id)}>
            Select occurrence
          </button>
          <small>Only this occurrence will change.</small>
          <OverridePanel o={o} part={part} change={change} />
        </>
      )}
      <button
        className="secondary"
        onClick={() => s.edit([{ op: 'detachAssembly', id: o.id }], 'Make occurrence independent')}
      >
        <Unlink />
        Make independent
      </button>
    </Group>
  )
}
