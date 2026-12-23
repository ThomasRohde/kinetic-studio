import { createRoot } from 'react-dom/client'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import { Editor } from './ui/state'
import { Studio } from './studio'
import { Toolbar, choose, present } from './ui/Toolbar'
import { Timeline, play, step } from './ui/Timeline'
import { Outliner } from './ui/Outliner'
import { Inspector } from './ui/Inspector'
import { Overlay, StatusBar } from './ui/Viewport'
import { Dialogs } from './ui/Dialogs'
import '@fontsource-variable/inter'
import './ui.css'
import './ui/layout.css'
import './ui/inspector.css'
import './ui/timeline.css'
import './ui/dialogs.css'
import './ui/unattended.css'
import './ui/selection.css'
import { listenForImages } from './ui/Surface'
import './ui/surface.css'
import './ui/physics.css'

type Side = 'left' | 'right' | 'bottom'
const noop = () => () => {},
  zero = () => 0
function shortcuts(s: Studio) {
  const listener = (e: KeyboardEvent) => {
    if (
      s.loading ||
      s.sheet ||
      (e.altKey && !e.ctrlKey) ||
      document.querySelector('[role=menu]') ||
      (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')
    )
      return
    const cmd = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    if (key === 'escape' && s.presenting) {
      present(s)
      return
    }
    if (key === ' ' && !cmd) {
      e.preventDefault()
      if (!e.repeat) play(s)
      return
    }
    if (!cmd && key === 'p') {
      if (!e.repeat) present(s)
      return
    }
    if (s.presenting) return
    if (cmd) {
      if (key === 'a') s.store.select(s.doc.nodes.map((n) => n.id))
      else if (key === 'i')
        s.store.select(s.doc.nodes.filter((n) => !s.doc.selection.includes(n.id)).map((n) => n.id))
      else if (key === 'z') s.run(() => (e.shiftKey ? s.store.redo() : s.store.undo()))
      else if (key === 'y') s.run(() => s.store.redo())
      else if (key === 'd' && s.selected) s.duplicate(s.selected)
      else if (key === 's') {
        if (e.shiftKey) s.show('saveAs')
        else void s.save()
      } else if (key === 'o') s.show('library')
      else if (key === 'n' && e.altKey) s.show('new')
      else return
    } else {
      switch (key) {
        case 'm':
          s.surfaces()
          break
        case '?':
          s.show('shortcuts')
          break
        case 'escape':
          if (s.view.edit.tool !== 'select') choose(s, 'select')
          else s.select()
          break
        case 'delete':
        case 'backspace':
          if (s.selected) s.show('remove')
          break
        case 'arrowleft':
          step(s, -1)
          break
        case 'arrowright':
          step(s, 1)
          break
        case 'home':
          s.view.control({ time: 0, playing: false })
          break
        case 'end':
          s.view.control({ time: s.doc.timeline.duration, playing: false })
          break
        case 'f':
          s.view.frame(s.doc.selection)
          break
        case 'a':
          s.show('add')
          break
        case 'v':
          choose(s, 'select')
          break
        case 'b':
          choose(s, 'marquee')
          break
        case 'i':
          if (e.shiftKey) s.openInspection()
          else choose(s, 'pin')
          break
        case 'h':
          if (s.selected || e.shiftKey)
            void s.edit(
              [{ op: 'visibility', ids: s.doc.selection, mode: e.shiftKey ? 'all' : 'hide' }],
              e.shiftKey ? 'Show all' : 'Hide selection',
            )
          break
        case 'g':
          choose(s, 'translate')
          break
        case 'r':
          choose(s, 'rotate')
          break
        case 's':
          choose(s, 'scale')
          break
        default:
          return
      }
    }
    e.preventDefault()
  }
  window.addEventListener('keydown', listener)
  const stop = listenForImages(s)
  return () => {
    stop()
    window.removeEventListener('keydown', listener)
  }
}
function App() {
  const ref = useRef<HTMLCanvasElement>(null)
  const [s, set] = useState<Studio>()
  const [error, fail] = useState('')
  const [screen, size] = useState({ w: innerWidth, h: innerHeight })
  // Keep the user's choices per available layout. Opening a narrow browser
  // panel or rotating the device must not forget a desktop inspector.
  const [panes, show] = useState({
    desktop: { left: true, right: true },
    compact: { left: false, right: true },
    mobile: { left: false, right: false },
    tall: true,
    short: false,
  })
  const layout = screen.w < 680 ? 'mobile' : screen.w < 830 ? 'compact' : 'desktop'
  const heightBand = screen.h < 490 ? 'short' : 'tall'
  const shown = { ...panes[layout], bottom: panes[heightBand] }
  const [widths, resize] = useState({
    left: Math.min(278, Math.max(216, innerWidth * 0.174)),
    right: Math.min(316, Math.max(278, innerWidth * 0.211)),
    bottom: Math.min(272, Math.max(178, innerHeight * 0.246)),
  })
  useSyncExternalStore(s?.subscribe ?? noop, s?.snapshot ?? zero)
  useEffect(() => {
    function update() {
      size({ w: innerWidth, h: innerHeight })
    }
    window.addEventListener('resize', update)
    try {
      const studio = new Studio(ref.current!)
      set(studio)
      const detach = shortcuts(studio)
      void studio.start()
      return () => {
        detach()
        studio.dispose()
        window.removeEventListener('resize', update)
      }
    } catch (e) {
      fail(String(e))
      console.error(e)
    }
  }, [])
  const toggle = (side: Side) =>
    show((old) =>
      side === 'bottom'
        ? { ...old, [heightBand]: !old[heightBand] }
        : {
            ...old,
            [layout]: {
              ...(layout === 'desktop' ? old[layout] : { left: false, right: false }),
              [side]: !old[layout][side],
            },
          },
    )
  const panels = { ...shown, toggle }
  const w = screen.w,
    h = screen.h
  const full = s?.presenting
  const narrow = w < 680
  const left = Math.round(Math.min(w < 820 ? 260 : w * 0.255, widths.left))
  const right = Math.round(Math.min(w < 820 ? 300 : w * 0.3 + 30, widths.right))
  const bottom = Math.round(Math.min(h * 0.51, widths.bottom))
  const style = {
    '--left': shown.left && !full && !narrow ? left + 'px' : '0px',
    '--right': shown.right && !full && !narrow ? right + 'px' : '0px',
    '--bottom': shown.bottom && !full ? bottom + 'px' : '0px',
    '--names': Math.max(188, shown.left && !narrow ? left : 226) + 'px',
  } as CSSProperties
  function handle(side: Side) {
    function begin(e: PointerEvent<HTMLDivElement>) {
      e.preventDefault()
      const el = e.currentTarget
      el.setPointerCapture(e.pointerId)
      const adjust = (ev: globalThis.PointerEvent) => {
        const n = side === 'bottom' ? h - ev.clientY - 25 : side === 'left' ? ev.clientX : w - ev.clientX
        const min = side === 'left' ? 174 : side === 'bottom' ? 112 : 254
        resize((old) => ({
          ...old,
          [side]: Math.min(side === 'bottom' ? h * 0.51 : w * 0.38, Math.max(min, n)),
        }))
      }
      el.onpointermove = adjust
      el.onlostpointercapture = () => {
        el.onpointermove = el.onlostpointercapture = null
      }
    }
    return (
      <div
        role="separator"
        aria-label={'Resize ' + side}
        className={'resizer ' + side}
        onPointerDown={begin}
        onDoubleClick={() => toggle(side)}
      />
    )
  }
  return (
    <main className={full ? 'presentation' : ''} style={style}>
      <canvas ref={ref} aria-label="3D viewport" />
      {s ? (
        <Editor.Provider value={s}>
          {!full && (
            <>
              <Toolbar panels={panels} />
              {shown.left && (
                <>
                  <Outliner collapse={() => toggle('left')} />
                  {handle('left')}
                </>
              )}
              {shown.right && (
                <>
                  <Inspector collapse={() => toggle('right')} />
                  {handle('right')}
                </>
              )}
              {shown.bottom && (
                <>
                  <Timeline collapse={() => toggle('bottom')} />
                  {handle('bottom')}
                </>
              )}
              <StatusBar panels={panels} />
            </>
          )}
          <Overlay panels={panels} />
          <Dialogs />
        </Editor.Provider>
      ) : (
        <div className="loading">
          {error
            ? 'WebGL 2 could not start. Enable hardware acceleration and reload. ' + error
            : 'Starting Kinetic Studio…'}
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
