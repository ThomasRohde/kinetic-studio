import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { GripVertical, Plus } from 'lucide-react'
import { dropPose, placementTargets, type ModelPlacement, type ModelStageView } from './placement'

type Destination = {
  x: number
  y: number
  inside: boolean
  gridOnly: boolean
  dialog: HTMLDialogElement
  rect: DOMRect
}
type Press = { x: number; y: number; id: number; dragging: boolean }
type Props = {
  stage?: ModelStageView
  disabled: boolean
  text: string
  name: string
  thumbnail?: string
  place: (pose?: ModelPlacement) => void
  fail: (error: string) => void
}

export function PlaceModel({ stage, disabled, text, name, thumbnail, place, fail }: Props) {
  const [target, select] = useState('')
  const [hover, show] = useState<Destination>()
  const press = useRef<Press | undefined>(undefined)
  const consumed = useRef(false)
  const targets = useMemo(() => (stage ? placementTargets(stage) : []), [stage])
  const stop = () => {
    press.current = undefined
    show(undefined)
  }
  const active = !!hover
  useEffect(() => {
    if (!active) return
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      stop()
    }
    window.addEventListener('keydown', cancel, true)
    window.addEventListener('blur', stop)
    return () => {
      window.removeEventListener('keydown', cancel, true)
      window.removeEventListener('blur', stop)
    }
  }, [active])
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0) return
    consumed.current = false
    if (!stage || target) return
    e.currentTarget.setPointerCapture(e.pointerId)
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false }
  }
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId || !stage || disabled) return
    if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 7) return
    const dialog = e.currentTarget.closest('dialog')
    if (!dialog) return
    p.dragging = true
    consumed.current = true
    const rect = stage.canvas.getBoundingClientRect()
    const { clientX: x, clientY: y } = e
    show({
      dialog,
      x,
      y,
      gridOnly: e.shiftKey,
      rect,
      inside: x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom,
    })
  }
  const release = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    stop()
    if (!p.dragging || !stage || disabled) return
    e.preventDefault()
    e.stopPropagation()
    try {
      const pose = dropPose(
        { root: stage.model.root, camera: stage.rig.camera, rect: stage.canvas.getBoundingClientRect() },
        e.clientX,
        e.clientY,
        e.shiftKey,
      )
      if (pose) place(pose)
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Unable to place on that surface.')
    }
  }
  return (
    <>
      {!!targets.length && (
        <select
          className="mb-anchor"
          value={target}
          onChange={(e) => select(e.target.value)}
          aria-label="Placement target"
          disabled={disabled}
          title="Place at a saved surface pin or a named socket on the selected model"
        >
          <option value="">Origin or drag</option>
          {targets.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
      )}
      <button
        className="primary mb-place"
        disabled={disabled}
        title={
          target
            ? 'Place at the selected point'
            : stage
              ? 'Click for the origin or drag onto the stage. Hold Shift to ignore surfaces.'
              : 'Place at the origin'
        }
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onClick={(e) => {
          if (e.detail && consumed.current) {
            consumed.current = false
            return
          }
          try {
            place(target ? targets.find((t) => t.key === target)!.locate() : undefined)
          } catch (error) {
            fail(error instanceof Error ? error.message : 'Unable to place at the selected point.')
          }
        }}
      >
        {stage && !target ? <GripVertical /> : <Plus />}
        {text}
      </button>
      {hover &&
        createPortal(
          <div className="mb-drop-preview" aria-hidden="true">
            <div
              className="mb-drop-frame"
              style={{
                left: hover.rect.left,
                top: hover.rect.top,
                width: hover.rect.width,
                height: hover.rect.height,
              }}
            />
            <div className="mb-drop-cursor" style={{ left: hover.x, top: hover.y }} />
            <div
              className="mb-drop-tip"
              style={{
                left: Math.max(8, Math.min(innerWidth - 262, hover.x + 18)),
                top: hover.y > innerHeight - 100 ? hover.y - 90 : hover.y + 16,
              }}
            >
              {thumbnail && <img src={thumbnail} alt="" />}
              <div>
                <strong>{name}</strong>
                <small>
                  {hover.inside
                    ? hover.gridOnly
                      ? 'Place on grid'
                      : 'Surface or grid · Shift for grid'
                    : 'Release to cancel'}
                </small>
              </div>
            </div>
          </div>,
          hover.dialog,
        )}
    </>
  )
}
