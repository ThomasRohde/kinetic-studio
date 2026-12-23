import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Plus,
  MousePointer2,
  Move3d,
  Rotate3d,
  Scaling,
  Undo2,
  Redo2,
  FilePlus2,
  FolderOpen,
  Save,
  Files,
  Download,
  MonitorPlay,
  Workflow,
  PanelLeft,
  PanelRight,
  PanelBottom,
  Check,
  LoaderCircle,
  AlertTriangle,
  Info,
  Keyboard,
  Box,
  Link2,
  FileUp,
  SquareDashedMousePointer,
  MapPin,
  Leaf,
  SwatchBook,
  Clapperboard,
  MoonStar,
  Plug,
  Square,
} from 'lucide-react'
import { useStudio } from './state'
import { IconButton, Menu, TextField } from './controls'
import type { Studio } from '../studio'
import type { Tool } from '../render/editing'

const transforms = [
  ['select', 'Select (V)', MousePointer2],
  ['marquee', 'Box select (B)', SquareDashedMousePointer],
  ['pin', 'Place a reference pin (I)', MapPin],
  ['translate', 'Move (G)', Move3d],
  ['rotate', 'Rotate (R)', Rotate3d],
  ['scale', 'Scale (S)', Scaling],
] as const

export function present(s: Studio) {
  s.presenting = !s.presenting
  s.view.edit.clean = s.presenting
  s.view.invalidate()
  s.notify()
}
export function choose(s: Studio, t: Tool) {
  s.view.edit.setTool(t)
  s.notify()
}

export interface PanelControls {
  left: boolean
  right: boolean
  bottom: boolean
  toggle: (side: 'left' | 'right' | 'bottom') => void
}
export function Toolbar({ panels }: { panels: PanelControls }) {
  const s = useStudio(),
    doc = s.doc
  const input = useRef<HTMLInputElement>(null)
  const [rename, setRename] = useState(false)
  const ready = s.status.status === 'ready'
  const tool = s.view.edit.tool
  useEffect(() => {
    if (rename) document.querySelector<HTMLInputElement>('.docTitle input')?.focus()
  }, [rename])
  const save = () => s.save()
  return (
    <header className="toolbar">
      <div className="toolsLeft">
        <Menu
          label="File and projects"
          className="brand"
          items={[
            { name: 'New project', icon: FilePlus2, key: 'Ctrl Alt N', click: () => s.show('new') },
            { name: 'Open project…', icon: FolderOpen, key: 'Ctrl O', click: () => s.show('library') },
            { name: 'Import project file…', icon: FileUp, click: () => input.current?.click() },
            { name: 'Project files & recovery…', icon: Files, click: () => s.show('files') },
            ...(s.collectionKey
              ? [{ name: 'Local collection…', icon: Files, click: () => s.show('collection') }]
              : []),
            { name: 'Living Worlds…', icon: Leaf, click: () => s.show('world') },
            { name: 'Materials & images…', icon: SwatchBook, key: 'M', click: () => s.surfaces() },
            { name: 'Surface lab…', icon: SwatchBook, click: () => s.lab() },
            { name: 'Shot editor…', icon: Clapperboard, click: () => s.show('shots') },
            { name: 'Examples', icon: Box, click: () => s.show('examples') },
            { name: 'Save', icon: Save, key: 'Ctrl S', separator: true, click: save },
            { name: 'Save as…', icon: Files, key: 'Ctrl Shift S', click: () => s.show('saveAs') },
            { name: 'Export…', icon: Download, click: () => s.show('export') },
            {
              name: 'Unattended session…',
              icon: MoonStar,
              checked: s.unattended.active,
              click: () => s.show('unattended'),
            },
            { name: 'Claude plugin…', icon: Plug, click: () => s.show('plugin') },
            {
              name: 'Scene and activity',
              icon: PanelLeft,
              separator: true,
              checked: panels.left,
              click: () => panels.toggle('left'),
            },
            {
              name: 'Inspector',
              icon: PanelRight,
              checked: panels.right,
              click: () => panels.toggle('right'),
            },
            {
              name: 'Timeline',
              icon: PanelBottom,
              checked: panels.bottom,
              click: () => panels.toggle('bottom'),
            },
            {
              name: 'Keyboard shortcuts',
              icon: Keyboard,
              key: '?',
              separator: true,
              click: () => s.show('shortcuts'),
            },
            { name: 'About & licenses', icon: Info, click: () => s.show('about') },
          ]}
        >
          <img src={import.meta.env.BASE_URL + 'kinetic.svg'} width="28" alt="" />
          <span>
            Kinetic <b>Studio</b>
          </span>
          <ChevronDown />
        </Menu>
        <input
          ref={input}
          hidden
          type="file"
          accept=".json,.kinetic"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) s.run(() => s.importFile(f))
            e.target.value = ''
          }}
        />
        <i className="sep" />
        <div className="docTitle" onBlur={() => setRename(false)}>
          {rename ? (
            <TextField
              label="Project name"
              value={doc.name}
              commit={(name) => s.edit([{ op: 'rename', name }], 'Rename project')}
            />
          ) : (
            <button title="Rename project" onClick={() => setRename(true)}>
              {doc.name}
            </button>
          )}
        </div>
        <IconButton
          icon={s.storage === 'saving' ? LoaderCircle : s.storage === 'issue' ? AlertTriangle : Check}
          label={
            s.storage === 'issue'
              ? 'Storage failed. Try saving again'
              : s.storage === 'saving'
                ? 'Saving…'
                : 'Saved locally · Save checkpoint'
          }
          className={'saveState ' + s.storage}
          onClick={save}
        />
      </div>
      <div className="toolsMiddle">
        <IconButton
          icon={Undo2}
          label="Undo (Ctrl Z)"
          disabled={!s.store.canUndo}
          onClick={() => s.run(() => s.store.undo())}
        />
        <IconButton
          icon={Redo2}
          label="Redo (Ctrl Shift Z)"
          disabled={!s.store.canRedo}
          onClick={() => s.run(() => s.store.redo())}
        />
        <i className="sep" />
        {transforms.map(([t, label, Icon]) => (
          <IconButton icon={Icon} key={t} label={label} active={tool === t} onClick={() => choose(s, t)} />
        ))}
        <i className="sep" />
        <button className="add" onClick={() => s.show('add')} title="Add solid or assembly (A)">
          <Plus />
          Add
          <ChevronDown />
        </button>
      </div>
      <div className="toolsRight">
        {s.unattended.active && (
          <button
            className="unattendedStop"
            title={'Unattended session · saves to ' + s.unattended.folderName}
            onClick={() => s.unattended.stop()}
          >
            <Square />
            Stop session
          </button>
        )}
        <button
          className="materialsButton lw-open"
          title="Living Worlds"
          aria-label="Living Worlds"
          onClick={() => s.show('world')}
        >
          <Leaf />
          <span>Living</span>
        </button>
        <button
          className="materialsButton"
          aria-label="Materials & images (M)"
          title="Materials & images (M)"
          onClick={() => s.surfaces()}
        >
          <SwatchBook />
          <span>Materials</span>
        </button>
        <button
          aria-label="Manage site tools"
          title={ready ? s.status.count + ' WebMCP tools registered' : 'WebMCP site tools'}
          className={'siteTools ' + (ready ? 'ready' : '')}
          onClick={() => s.show('tools')}
        >
          {ready ? <Workflow /> : <Link2 />}
          <span>WebMCP</span>
          <i />
        </button>
        <IconButton icon={MonitorPlay} label="Present (P)" onClick={() => present(s)} />
        <button aria-label="Export" className="primary" onClick={() => s.show('export')}>
          <Download /> <span>Export</span>
        </button>
      </div>
    </header>
  )
}
