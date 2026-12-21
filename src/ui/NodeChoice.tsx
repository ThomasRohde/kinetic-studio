import { useState, useRef, useEffect, useMemo, useId } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import type { SceneNode } from '../core'
import { plan } from '../core/graph'
import { IconButton, Modal } from './controls'
import { useStudio } from './state'
import './nodeChoice.css'

interface Choice {
  label: string
  value: string
  change: (id: string) => void
  empty?: string
  accept?: (n: SceneNode) => boolean
}
const size = 36
export function NodeChoice({ label, value, change, accept, empty }: Choice) {
  const s = useStudio()
  const [open, show] = useState(false)
  const { nodes } = s.doc
  const picker = useRef<HTMLButtonElement>(null)
  if (nodes.length <= 160)
    return (
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {nodes.map((n) =>
          !accept || accept(n) ? (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ) : null,
        )}
      </select>
    )
  const name = plan(s.doc).nodes.get(value)?.name
  const done = (id?: string) => {
    show(false)
    if (id !== undefined) change(id)
    requestAnimationFrame(() => picker.current?.focus())
  }
  return (
    <>
      <button
        ref={picker}
        type="button"
        className="nodeChoice"
        title={name ? name + ' · ' + value : empty}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => show(true)}
      >
        <span>{name ?? empty ?? 'Choose a component'}</span>
        <ChevronDown />
      </button>
      {open && (
        <NodeList
          label={label}
          value={value}
          change={done}
          empty={empty}
          close={() => done()}
          rows={accept ? nodes.filter(accept) : nodes}
        />
      )}
    </>
  )
}
function NodeList({
  label,
  value,
  change,
  empty,
  close,
  rows,
}: Choice & { close: () => void; rows: SceneNode[] }) {
  const [text, set] = useState('')
  const [cursor, at] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const filtered = useMemo(() => {
    const key = text.trim().toLowerCase()
    const result = key ? rows.filter((n) => (n.name + ' ' + n.id).toLowerCase().includes(key)) : rows
    if (key) result.sort((a, b) => Number(b.id.toLowerCase() === key) - Number(a.id.toLowerCase() === key))
    return empty !== undefined && !key ? [{ name: empty, id: '' }, ...result] : result
  }, [rows, text, empty])
  const index = Math.max(0, Math.min(cursor, filtered.length - 1))
  const start = Math.floor(index / size) * size
  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    list.current?.children[index - start]?.scrollIntoView({ block: 'nearest' })
  }, [index, start, text])
  return (
    <Modal title={'Choose ' + label.toLowerCase()} onClose={close}>
      <div className="nodePicker">
        <div className="row">
          <Search />
          <input
            ref={input}
            role="combobox"
            aria-controls={id}
            aria-expanded={true}
            aria-autocomplete="list"
            aria-activedescendant={filtered.length ? id + '-' + index : undefined}
            type="text"
            value={text}
            placeholder="Search by name or ID"
            aria-label={'Search ' + label}
            onChange={(e) => {
              set(e.target.value)
              at(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'ArrowDown') at(Math.min(index + 1, filtered.length - 1))
              else if (e.key === 'ArrowUp') at(Math.max(0, index - 1))
              else if (e.key === 'PageUp') at(Math.max(0, index - size))
              else if (e.key === 'PageDown') at(Math.min(filtered.length - 1, index + size))
              else if (e.key === 'Enter' && filtered[index]) change(filtered[index].id)
              else return
              e.preventDefault()
            }}
          />
        </div>
        <div id={id} role="listbox" aria-label={label + ' results'} ref={list} className="nodeResults">
          {filtered.slice(start, start + size).map((n, i) => (
            <button
              type="button"
              key={n.id}
              id={id + '-' + (i + start)}
              role="option"
              aria-selected={value === n.id}
              aria-setsize={filtered.length}
              aria-posinset={start + i + 1}
              className={index === start + i ? 'current' : ''}
              title={n.name + (n.id ? ' · ' + n.id : '')}
              tabIndex={-1}
              onClick={() => change(n.id)}
            >
              <span>{n.name}</span>
              <small>{n.id}</small>
            </button>
          ))}
        </div>
        <div className="row">
          <small aria-live="polite">
            {!filtered.length
              ? 'No matching components'
              : start + 1 + '–' + Math.min(start + size, filtered.length) + ' of ' + filtered.length}
          </small>
          <span />
          <IconButton
            icon={ChevronLeft}
            label="Previous results"
            disabled={!start}
            onClick={() => {
              at(start - size)
              input.current?.focus()
            }}
          />
          <IconButton
            icon={ChevronRight}
            label="Next results"
            disabled={start + size >= filtered.length}
            onClick={() => {
              at(start + size)
              input.current?.focus()
            }}
          />
        </div>
      </div>
    </Modal>
  )
}
