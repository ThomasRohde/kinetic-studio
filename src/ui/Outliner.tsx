import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Box,
  Check,
  CircleAlert,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  History,
  LoaderCircle,
  PanelLeftClose,
  Search,
  Undo2,
  Redo2,
  Layers3,
  Focus,
  MoreHorizontal,
  Trash2,
  Copy,
  Link2,
  ChevronsDownUp,
  ChevronsUpDown,
  Orbit,
} from 'lucide-react'
import type { SceneNode } from '../core'
import type { Studio } from '../studio'
import { useStudio } from './state'
import { IconButton, Menu, type Action } from './controls'
import { nodeIcon } from './icons'
import { SelectionMenu } from './Selection'
import { descendants } from '../core/selection'

export function objectActions(s: Studio, n: SceneNode): Action[] {
  return [
    {
      name: 'Frame selection',
      icon: Focus,
      click: () => s.view.frame(s.doc.selection.includes(n.id) ? s.doc.selection : [n.id]),
      key: 'F',
    },
    { name: 'Select branch', icon: Layers3, click: () => s.store.select(descendants(s.doc, [n.id])) },
    ...(n.parentId ? [{ name: 'Select parent', icon: Box, click: () => s.select(n.parentId!) }] : []),
    { name: 'Duplicate', icon: Copy, click: () => s.duplicate(n), key: 'Ctrl D' },
    ...(!n.living || n.living.kind === 'person' || n.living.kind === 'model'
      ? [{ name: 'Linked copy', icon: Link2, click: () => s.duplicate(n, true) }]
      : []),
    {
      name: n.visible ? 'Hide' : 'Show',
      icon: n.visible ? EyeOff : Eye,
      click: () =>
        s.edit([{ op: 'visibility', ids: [n.id], mode: n.visible ? 'hide' : 'show' }], 'Toggle visibility'),
    },
    {
      name: 'Delete',
      icon: Trash2,
      danger: true,
      separator: true,
      key: 'Del',
      click: () => {
        if (!s.doc.selection.includes(n.id)) s.select(n.id)
        s.show('remove')
      },
    },
  ]
}

const line = 29
const TreeEntry = memo(function TreeEntry({
  n,
  depth,
  hidden,
  root,
  master,
  hasKids,
  expanded,
  selected,
  current,
  animated,
  toggle,
}: {
  n: SceneNode
  depth: number
  hidden: boolean
  root: boolean
  master: boolean
  hasKids: boolean
  expanded: boolean
  selected: boolean
  current: boolean
  animated: boolean
  toggle: (id: string) => void
}) {
  const s = useStudio()
  const Icon = root ? Link2 : master ? Layers3 : nodeIcon(n)
  return (
    <div>
      <div
        role="treeitem"
        aria-level={depth + 1}
        aria-expanded={hasKids ? expanded : undefined}
        aria-selected={selected}
        aria-current={current}
        className={'treeRow' + (!n.visible || hidden ? ' faded' : '')}
        style={{ paddingLeft: 6 + Math.min(depth * 14, 94), height: line }}
      >
        {hasKids ? (
          <IconButton
            className="chev"
            icon={expanded ? ChevronDown : ChevronRight}
            label={(expanded ? 'Collapse ' : 'Expand ') + n.name}
            onClick={() => toggle(n.id)}
          />
        ) : (
          <i className="chev" />
        )}
        <button
          className="nodeName"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('application/x-kinetic', n.id)
          }}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-kinetic')) e.preventDefault()
          }}
          onDrop={(e) => {
            e.preventDefault()
            const id = e.dataTransfer.getData('application/x-kinetic')
            if (id && id !== n.id) void s.reparent(id, n.id)
          }}
          onDoubleClick={() => s.view.frame([n.id])}
          onContextMenu={(e) => {
            e.preventDefault()
            if (!s.doc.selection.includes(n.id)) s.select(n.id)
            e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.click()
          }}
          onClick={(e) => s.select(n.id, e.shiftKey || e.ctrlKey || e.metaKey)}
          title={n.name}
        >
          <Icon
            className={
              root || master ? 'assemblyLink' : n.sourceId ? 'instance' : !n.geometry ? 'folder' : ''
            }
          />
          <span>{n.name}</span>
        </button>
        {animated && <Orbit className="moving" />}
        <Menu right className="icon extra" label={'Options for ' + n.name} items={objectActions(s, n)}>
          <MoreHorizontal />
        </Menu>
        <IconButton
          label={(n.visible ? 'Hide ' : 'Show ') + n.name}
          className="eye"
          icon={n.visible ? Eye : EyeOff}
          onClick={() =>
            s.edit(
              [{ op: 'visibility', ids: [n.id], mode: n.visible ? 'hide' : 'show' }],
              'Toggle visibility',
            )
          }
        />
      </div>
    </div>
  )
})

function SceneTree() {
  const s = useStudio(),
    doc = s.doc
  const [query, filter] = useState('')
  const [folded, set] = useState<Set<string>>(
    () => new Set(doc.nodes.filter((n) => !!n.parentId).map((n) => n.id)),
  )
  const tree = useRef<HTMLDivElement>(null)
  const { children, byId } = useMemo(() => {
    const children = new Map<string | null, SceneNode[]>(),
      byId = new Map<string, SceneNode>()
    for (const n of doc.nodes) {
      const list = children.get(n.parentId) ?? []
      list.push(n)
      children.set(n.parentId, list)
      byId.set(n.id, n)
    }
    return { children, byId }
  }, [doc.nodes])
  const moving = useMemo(
    () => new Set(doc.motions.filter((m) => m.enabled && m.kind !== 'explode').map((m) => m.targetId)),
    [doc.motions],
  )
  const selectedIds = useMemo(() => new Set(doc.selection), [doc.selection])
  const roots = useMemo(() => new Set(doc.occurrences?.map((o) => o.id)), [doc.occurrences])
  const masters = useMemo(() => new Set(doc.assemblies?.map((a) => a.rootId)), [doc.assemblies])
  type Row = { n: SceneNode; depth: number; hidden: boolean }
  const rows = useMemo(() => {
    if (query) {
      const q = query.toLowerCase()
      return doc.nodes
        .filter((n) => (n.name + ' ' + n.id).toLowerCase().includes(q))
        .map((n) => ({ n, depth: 0, hidden: false }))
    }
    const result: Row[] = []
    const pending: Row[] = (children.get(null) ?? []).map((n) => ({ n, depth: 0, hidden: false })).reverse()
    while (pending.length) {
      const r = pending.pop()!
      result.push(r)
      if (folded.has(r.n.id)) continue
      const kids = children.get(r.n.id) ?? []
      for (let i = kids.length - 1; i >= 0; i--)
        pending.push({ n: kids[i], depth: r.depth + 1, hidden: r.hidden || !r.n.visible })
    }
    return result
  }, [children, folded, query, doc.nodes])
  const [height, resize] = useState(600)
  const [top, scroll] = useState(0)
  useLayoutEffect(() => {
    const el = tree.current!
    const obs = new ResizeObserver(() => resize(el.clientHeight))
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  const virtual = rows.length > 120
  const start = virtual ? Math.min(rows.length - 1, Math.max(0, Math.floor(top / line) - 8)) : 0
  const end = virtual ? Math.min(rows.length, Math.ceil((top + height) / line) + 8) : rows.length
  const toggle = useCallback(
    (id: string) =>
      set((current) => {
        const copy = new Set(current)
        if (copy.has(id)) copy.delete(id)
        else copy.add(id)
        return copy
      }),
    [],
  )
  const sel = s.selected
  const reveal = useRef(false)
  useLayoutEffect(() => {
    if (!sel) return
    let expanded: Set<string> | undefined
    let n: SceneNode | undefined = sel
    while (n?.parentId) {
      if (folded.has(n.parentId)) {
        expanded ??= new Set(folded)
        expanded.delete(n.parentId)
      }
      const id: string = n.parentId
      n = byId.get(id)
    }
    reveal.current = true
    if (expanded) set(expanded)
  }, [doc.selection])
  useLayoutEffect(() => {
    if (!reveal.current || !sel || !tree.current) return
    const i = rows.findIndex((r) => r.n === sel)
    const el = tree.current
    if (i === -1) return
    reveal.current = false
    // Avoid a synchronous layout read on every selection while the inspector mounts.
    if (i * line < top || (i + 1) * line > top + height) {
      const target = Math.max(0, Math.min(rows.length * line - height, i * line - height / 2))
      el.scrollTop = target
      scroll(target)
    }
  }, [rows, sel, doc.selection])
  return (
    <>
      <div className="filterRow">
        <label className="search">
          <Search />
          <input
            placeholder="Find objects"
            type="search"
            value={query}
            onChange={(e) => {
              if (tree.current) tree.current.scrollTop = 0
              scroll(0)
              filter(e.target.value)
            }}
          />
        </label>
        <SelectionMenu />
        <IconButton
          icon={folded.size ? ChevronsUpDown : ChevronsDownUp}
          label={folded.size ? 'Expand all' : 'Collapse all'}
          onClick={() => set(folded.size ? new Set() : new Set(doc.nodes.map((n) => n.id)))}
        />
      </div>
      <div
        className="tree scroll"
        ref={tree}
        aria-multiselectable="true"
        role="tree"
        tabIndex={0}
        onScroll={(e) => {
          scroll(e.currentTarget.scrollTop)
        }}
        onKeyDown={(e) => {
          if (
            !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) ||
            !rows.length
          )
            return
          e.stopPropagation()
          e.preventDefault()
          const index = rows.findIndex((r) => r.n === sel)
          if (sel && e.key === 'ArrowLeft') {
            if (children.has(sel.id) && !folded.has(sel.id)) toggle(sel.id)
            else if (sel.parentId) s.select(sel.parentId)
          } else if (sel && e.key === 'ArrowRight') {
            const kids = children.get(sel.id)
            if (kids && folded.has(sel.id)) toggle(sel.id)
            else if (kids?.length) s.select(kids[0].id)
          } else
            s.select(
              rows[
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? rows.length - 1
                    : Math.max(0, Math.min(rows.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1)))
              ].n.id,
            )
          tree.current?.focus({ preventScroll: true })
        }}
        aria-label="Scene hierarchy"
        onClick={(e) => {
          if (e.target === e.currentTarget) s.select()
        }}
      >
        {rows.length ? (
          <>
            {start > 0 && <div aria-hidden style={{ height: start * line }} />}
            {rows.slice(start, end).map(({ n, depth, hidden }) => (
              <TreeEntry
                key={n.id}
                n={n}
                depth={depth}
                hidden={hidden}
                root={roots.has(n.id)}
                master={masters.has(n.id)}
                hasKids={!query && children.has(n.id)}
                expanded={!folded.has(n.id)}
                selected={selectedIds.has(n.id)}
                current={sel?.id === n.id}
                animated={moving.has(n.id)}
                toggle={toggle}
              />
            ))}
            {end < rows.length && <div aria-hidden style={{ height: (rows.length - end) * line }} />}
          </>
        ) : (
          <div className="empty small">{query ? 'No matches' : 'Add an object or open Living Worlds.'}</div>
        )}
      </div>
      <div className="outFoot row">
        <span>
          <Box />
          {doc.nodes.length} {doc.nodes.length === 1 ? 'object' : 'objects'}
        </span>
        <span>{s.model.triangles.toLocaleString('en-US')} tris</span>
      </div>
    </>
  )
}
function ActivityLog() {
  const s = useStudio()
  const [history, switchView] = useState(false)
  return (
    <>
      <div className="logSwitch">
        <button aria-pressed={!history} onClick={() => switchView(false)}>
          Agent calls
        </button>
        <button aria-pressed={history} onClick={() => switchView(true)}>
          Edit history
        </button>
      </div>
      {!history ? (
        <>
          <div className="logHeading row">
            <span>
              {s.events.length} recent {s.events.length === 1 ? 'call' : 'calls'}
            </span>
            <button onClick={() => s.show('tools')}>Site tools</button>
          </div>
          <div className="scroll log" key="calls">
            {s.events.length === 0 && (
              <div className="empty small">
                Agent operations appear here. Your project stays editable during modeling.
              </div>
            )}
            {s.events.map((e) => (
              <div key={e.id} className={'event ' + e.status}>
                {e.status === 'success' ? (
                  <Check />
                ) : e.status === 'running' ? (
                  <LoaderCircle className="spin" />
                ) : (
                  <CircleAlert />
                )}
                <div>
                  <strong>{e.label}</strong>
                  <small>
                    {e.tool} ·{' '}
                    {e.status === 'error'
                      ? 'failed'
                      : e.elapsedMs === undefined
                        ? 'running'
                        : e.elapsedMs >= 1000
                          ? (e.elapsedMs / 1000).toFixed(1) + ' s'
                          : e.elapsedMs + ' ms'}
                  </small>
                  {e.objects?.length === 1 ? (
                    <small className="logObject">{e.objects[0]}</small>
                  ) : (
                    e.objects && (
                      <details>
                        <summary>{e.objects.length > 20 ? '20+' : e.objects.length} objects in batch</summary>
                        {e.objects.map((name, i) => (
                          <small key={i}>{name}</small>
                        ))}
                      </details>
                    )
                  )}
                  {e.message && <small>{e.message}</small>}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="logHeading row">
            <span>
              {s.store.history.length} {s.store.history.length === 1 ? 'edit' : 'edits'}
            </span>
            <div>
              <IconButton
                icon={Undo2}
                disabled={!s.store.canUndo}
                onClick={() => s.run(() => s.store.undo())}
                label="Undo last edit"
              />
              <IconButton
                icon={Redo2}
                disabled={!s.store.canRedo}
                onClick={() => s.run(() => s.store.redo())}
                label="Redo last edit"
              />
            </div>
          </div>
          <div className="scroll log" key="edits">
            {!s.store.history.length && <div className="empty small">No edits yet</div>}
            {s.store.history
              .slice()
              .reverse()
              .map((e) => (
                <div className="event" key={e.revision}>
                  <History />
                  <div>
                    <strong>{e.label}</strong>
                    <small>
                      {e.actor === 'agent' ? 'Agent' : e.actor === 'human' ? 'You' : 'Studio'} · r{e.revision}
                    </small>
                  </div>
                </div>
              ))}
          </div>
        </>
      )}
    </>
  )
}
export function Outliner({ collapse }: { collapse: () => void }) {
  const s = useStudio()
  const active = s.events.some((e) => e.status === 'running')
  return (
    <aside className="outliner pane">
      <div className="tabs">
        <button
          aria-pressed={!s.activity}
          onClick={() => {
            s.activity = false
            s.notify()
          }}
        >
          <Layers3 />
          Scene
        </button>
        <button
          aria-pressed={s.activity}
          onClick={() => {
            s.activity = true
            s.notify()
          }}
        >
          <Activity />
          Activity{active && <i className="pulse" />}
        </button>
        <IconButton label="Collapse outliner" icon={PanelLeftClose} onClick={collapse} />
      </div>
      {s.activity ? <ActivityLog /> : <SceneTree key={s.doc.id} />}
    </aside>
  )
}
