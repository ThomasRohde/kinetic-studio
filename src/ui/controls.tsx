import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type ButtonHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, X, type LucideIcon } from 'lucide-react'
import { short } from './state'
import type { Vec3 } from '../core'

export function IconButton({
  icon: Icon,
  label,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean }) {
  return (
    <button
      aria-pressed={active}
      aria-label={label}
      title={label}
      {...rest}
      className={'icon ' + (rest.className ?? '')}
    >
      <Icon />
    </button>
  )
}
export type Action = {
  name: string
  icon?: LucideIcon
  key?: string
  click: () => void
  disabled?: boolean
  checked?: boolean
  separator?: boolean
  danger?: boolean
}
export function Menu({
  children,
  items,
  label,
  className = '',
  right = false,
}: {
  children: ReactNode
  items: Action[]
  label: string
  className?: string
  right?: boolean
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, toggle] = useState(false)
  useLayoutEffect(() => {
    if (!open) return
    const el = menu.current!,
      anchor = ref.current!,
      r = anchor.getBoundingClientRect()
    const left = right ? r.right - el.offsetWidth : r.left
    el.style.left = Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, left)) + 'px'
    el.style.top = Math.max(6, Math.min(innerHeight - el.offsetHeight - 6, r.bottom + 6)) + 'px'
    el.querySelector('button')?.focus()
    function close() {
      toggle(false)
    }
    function outside(e: Event) {
      if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) close()
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        anchor.focus()
        close()
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
        buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
      }
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
    }
  }, [open])
  return (
    <>
      <button
        ref={ref}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className={className}
        onClick={() => toggle(!open)}
      >
        {children}
      </button>
      {open &&
        createPortal(
          <div role="menu" ref={menu} className="popover">
            {items.map((a) => (
              <div key={a.name} className={a.separator ? 'separate' : ''}>
                <button
                  role="menuitem"
                  className={(a.danger ? 'danger' : '') + (a.checked ? ' chosen' : '')}
                  disabled={a.disabled}
                  onClick={() => {
                    toggle(false)
                    a.click()
                  }}
                >
                  {a.icon ? <a.icon /> : <i />}
                  {a.name}
                  {a.key && <kbd>{a.key}</kbd>}
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
export function Group({
  title,
  children,
  folded = false,
  aside,
}: {
  title: string
  children: ReactNode
  folded?: boolean
  aside?: ReactNode
}) {
  const [show, toggle] = useState(!folded)
  return (
    <section className="block">
      <div className="groupTitle row">
        <button aria-expanded={show} onClick={() => toggle(!show)}>
          {show ? <ChevronDown /> : <ChevronRight />}
          {title}
        </button>
        {aside}
      </div>
      {show && <div className="fields">{children}</div>}
    </section>
  )
}
export function TextField({
  value,
  label,
  commit,
}: {
  value: string
  label: string
  commit: (v: string) => unknown
}) {
  const [draft, set] = useState(value)
  useEffect(() => set(value), [value])
  return (
    <input
      aria-label={label}
      type="text"
      value={draft}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = value
          e.currentTarget.blur()
          set(value)
        }
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim()
        if (v && v !== value) commit(v)
        set(value)
      }}
    />
  )
}
export function NumberField({
  value,
  mixed = false,
  label,
  commit,
  min = -1e8,
  max = 1e8,
  step = 1,
  prefix,
  suffix,
}: {
  value: number
  mixed?: boolean
  label: string
  min?: number
  max?: number
  step?: number
  prefix?: string
  suffix?: string
  commit: (v: number) => unknown
}) {
  const [draft, set] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const clamp = (n: number) => Math.max(min, Math.min(max, n))
  const change = (v: string) => {
    const n = Number(v)
    if (v.trim() && Number.isFinite(n) && (mixed || Math.abs(value - clamp(n)) > 1e-10)) commit(clamp(n))
    set(undefined)
  }
  return (
    <div className="number">
      {prefix && (
        <span
          className={'scrub ' + prefix.toLowerCase()}
          title={'Drag to adjust ' + label}
          onPointerDown={(e) => {
            e.preventDefault()
            const start = e.clientX
            const handle = e.currentTarget
            handle.setPointerCapture(e.pointerId)
            let out: string | undefined
            handle.onpointermove = (ev) => {
              out = String(short(clamp(value + (ev.clientX - start) * step * (ev.shiftKey ? 0.1 : 1)), 5))
              set(out)
            }
            const finish = () => {
              handle.onpointermove = handle.onlostpointercapture = null
              if (out) change(out)
              else input.current?.focus()
            }
            handle.onlostpointercapture = finish
          }}
        >
          {prefix}
        </span>
      )}
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        aria-label={label}
        title={label}
        value={draft ?? (mixed ? '' : String(short(value, 4)))}
        placeholder={mixed ? 'Mixed' : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = mixed ? '' : String(value)
            e.currentTarget.blur()
            set(undefined)
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            set(
              String(
                short(
                  clamp(
                    Number(draft ?? value) + step * (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1),
                  ),
                  6,
                ),
              ),
            )
          }
        }}
        onBlur={(e) => {
          if (draft !== undefined) change(e.currentTarget.value)
        }}
      />
      {suffix && <small>{suffix}</small>}
    </div>
  )
}
export function Vector({
  value,
  label,
  commit,
  step = 1,
}: {
  value: Vec3
  label: string
  commit: (v: Vec3) => unknown
  step?: number
}) {
  return (
    <div className="vector">
      {['X', 'Y', 'Z'].map((a, i) => (
        <NumberField
          key={a}
          label={label + ' ' + a}
          value={value[i]}
          step={step}
          prefix={a}
          commit={(n) => {
            const copy: Vec3 = [...value]
            copy[i] = n
            commit(copy)
          }}
        />
      ))}
    </div>
  )
}
export function Slider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  commit,
  live,
  suffix = '',
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  suffix?: string
  commit: (n: number) => unknown
  live?: boolean
}) {
  const [draft, set] = useState<number>()
  const current = draft ?? value
  return (
    <label className="slider">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        aria-label={label}
        style={{
          background:
            'linear-gradient(90deg, var(--mint) ' +
            (100 * (current - min)) / (max - min) +
            '%, var(--track) 0)',
        }}
        onChange={(e) => {
          const n = e.currentTarget.valueAsNumber
          if (live) commit(n)
          else set(n)
        }}
        onPointerUp={(e) => {
          if (!live && draft !== undefined) {
            commit(e.currentTarget.valueAsNumber)
            set(undefined)
          }
        }}
        onPointerCancel={() => set(undefined)}
        onKeyUp={() => {
          if (draft !== undefined) {
            commit(draft)
            set(undefined)
          }
        }}
        onBlur={() => {
          if (draft !== undefined) {
            commit(draft)
            set(undefined)
          }
        }}
      />
      <output>
        {short(current, 2)}
        {suffix}
      </output>
    </label>
  )
}
export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // Close while the element is still attached. Native focus restoration
  // otherwise loses the opener when React removes this portal.
  useLayoutEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        // A nested dialog may be a React portal. Only the top dialog
        // owns Escape. Keep the parent and its settings mounted.
        e.stopPropagation()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialogBody">
        <div className="row dialogTitle">
          <h2>{title}</h2>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
