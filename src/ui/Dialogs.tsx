import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { ActionEditor } from './GameActions'
import {
  FilePlus2,
  Leaf,
  FolderOpen,
  History,
  Trash2,
  Check,
  ArrowUpRight,
  Save,
  Activity,
  ExternalLink,
  Film,
  Box,
  Workflow,
  Plug,
  SquareDashed,
} from 'lucide-react'
import { createDocument } from '../core'
import { impact } from '../core/impact'
import { films, gallery, worlds } from '../examples'
import { type Summary } from '../projects/library'
import { type Studio, errorMessage } from '../studio'
import { IconButton, Modal } from './controls'
import { shapes } from './icons'
import { humanize, useStudio } from './state'
import { SourceEditor } from './Geometry'
import { ExportDialog } from './Export'
import { UnattendedSession } from './Unattended'
import { ClaudePlugin } from './ClaudePlugin'

const repo = 'https://github.com/ThomasRohde/kinetic-studio'
const localTime = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function ProjectName({ copy }: { copy: boolean }) {
  const s = useStudio()
  const [name, set] = useState(copy ? s.doc.name.slice(0, 120) + ' copy' : 'Untitled')
  const [error, fail] = useState('')
  const submit = async () => {
    if (!name.trim() || s.loading) return
    try {
      if (copy) {
        const current = s.doc
        await s.open({ ...current, name: name.trim(), id: crypto.randomUUID(), revision: 0 }, false, true)
        await s.save()
      } else {
        await s.open(createDocument(name.trim()))
      }
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  return (
    <Modal title={copy ? 'Save as' : 'New project'} onClose={() => s.show()}>
      <label className="fields">
        Project name
        <input
          autoFocus
          maxLength={128}
          type="text"
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
        />
      </label>
      <p>
        {copy
          ? 'Keep a separate editable copy in this browser.'
          : 'Start with an empty workspace. The current project stays in this browser.'}
      </p>
      {error && <pre role="alert">{error}</pre>}
      <div className="actions">
        <button onClick={() => s.show()}>Cancel</button>
        <button className="primary" disabled={!name.trim() || s.loading} onClick={submit}>
          {copy ? <Save /> : <FilePlus2 />}
          {copy ? 'Save copy' : 'Create project'}
        </button>
      </div>
    </Modal>
  )
}
function Library() {
  const s = useStudio()
  const [list, set] = useState<Summary[]>([])
  const [error, fail] = useState('')
  const [confirm, remove] = useState<Summary>()
  const [restore, offer] = useState<typeof s.recoveryTarget>()
  const [loading, busy] = useState(false)
  const refresh = async () => set(await s.library.list())
  useEffect(() => {
    refresh().catch((e) => fail(errorMessage(e)))
  }, [])
  async function open(id: string, kind: 'text' | 'backup' | 'checkpoint' | 'original' = 'text') {
    busy(true)
    fail('')
    offer(undefined)
    try {
      const leaving = s.doc
      if (s.storage !== 'saved' && !(await s.save(false)))
        throw Error('Save as a new project to keep your current work.')
      const project = await s.library.stage(id, kind).catch((e) => {
        offer({ id, kind })
        throw e
      })
      if (leaving !== s.doc)
        throw Error('The current project changed. Review the latest edit before switching.')
      await s.open(
        kind === 'text'
          ? project
          : {
              ...project,
              id: crypto.randomUUID(),
              name: project.name.slice(0, 112) + ' · Recovered',
              revision: 0,
            },
      )
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      busy(false)
    }
  }
  async function discard(project: Summary) {
    try {
      await s.library.remove(project)
      remove(undefined)
      await refresh()
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  return (
    <Modal title="Open project" onClose={() => s.show()}>
      <p>
        Restore a checkpoint, previous autosave or original before migration as a new copy. Export a project
        file for a portable backup.
      </p>
      <div className="library scroll">
        {!list.length && <div className="empty small">No projects saved here yet.</div>}
        {list.map((project) => (
          <div key={project.id} className="project">
            <button className="row" disabled={loading} onClick={() => open(project.id)}>
              <FolderOpen />
              <strong>{project.name}</strong>
              {project.id === s.doc.id && <Check />}
              <ArrowUpRight />
            </button>
            <small>{localTime(project.updated)}</small>
            {confirm === project ? (
              <div className="row">
                <small>Delete project and recovery copies?</small>
                <button onClick={() => remove(undefined)}>Keep</button>
                <button className="danger" onClick={() => discard(project)}>
                  Delete
                </button>
              </div>
            ) : (
              <div className="recovery">
                {project.saved && (
                  <button disabled={loading} onClick={() => open(project.id, 'checkpoint')}>
                    <Save />
                    Checkpoint
                  </button>
                )}
                {project.recovery && (
                  <button disabled={loading} onClick={() => open(project.id, 'backup')}>
                    <History />
                    Previous
                  </button>
                )}
                {project.original && (
                  <button disabled={loading} onClick={() => open(project.id, 'original')}>
                    <History /> Original
                  </button>
                )}
                {project.id !== s.doc.id && (
                  <IconButton
                    className="delete"
                    label={'Delete local ' + project.name}
                    icon={Trash2}
                    onClick={() => remove(project)}
                  />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {error && <pre role="alert">{error}</pre>}
      {error && restore && (
        <button
          className="secondary"
          disabled={loading}
          onClick={() => {
            s.recoveryTarget = restore
            s.show('files')
          }}
        >
          Check original files…
        </button>
      )}
      <div className="actions">
        <button onClick={() => s.show('examples')}>Examples</button>
        <button className="secondary" onClick={() => s.show('new')}>
          <FilePlus2 />
          New project
        </button>
      </div>
    </Modal>
  )
}
function Examples() {
  const s = useStudio()
  const [living, setLiving] = useState(true)
  const [active, highlight] = useState(0)
  const [error, fail] = useState('')
  const [request, setRequest] = useState<AbortController>()
  useEffect(() => () => request?.abort(), [request])
  const start = async (id: string) => {
    const controller = new AbortController()
    setRequest(controller)
    fail('')
    try {
      await s.demo(id, controller.signal)
    } catch (e) {
      if (!controller.signal.aborted) fail(errorMessage(e))
    } finally {
      setRequest(undefined)
    }
  }
  return (
    <Modal title="Examples" wide onClose={() => s.show()}>
      <div role="group" aria-label="Example collection" className="gallerySwitch">
        <button aria-pressed={living} onClick={() => setLiving(true)}>
          Living Worlds
        </button>
        <button aria-pressed={!living} onClick={() => setLiving(false)}>
          Machines &amp; studies
        </button>
        <button
          className="gameExample"
          disabled={s.loading || !!request}
          onClick={() => start('gantry')}
          title="Open the editable gantry with independent game actions"
        >
          Game Ready · Gantry
        </button>
      </div>
      {living ? (
        <div className="productionGrid" role="group" aria-label="Living Worlds productions">
          {worlds.map((w, index) => (
            <button
              key={w.id}
              disabled={s.loading || !!request}
              onClick={() => start(w.id)}
              onFocus={() => highlight(index)}
              onPointerEnter={() => highlight(index)}
              aria-describedby="galleryCue"
            >
              <img
                src={import.meta.env.BASE_URL + 'examples/' + w.id + '.webp'}
                alt=""
                width={800}
                height={450}
              />
              <div className="productionInfo">
                <strong>{w.name}</strong>
                <small>
                  {w.seconds} s · {w.shots} shots
                </small>
                <span>{w.description}</span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="examples">
          {gallery.map((e) => (
            <button key={e.id} disabled={s.loading || !!request} onClick={() => start(e.id)}>
              <img alt="" src={import.meta.env.BASE_URL + 'examples/' + e.id + '.webp'} />
              <strong>{e.name}</strong>
              <span>{e.description}</span>
            </button>
          ))}
        </div>
      )}
      {(s.loading || request) && (
        <p role="status">{s.loading ? 'Building geometry…' : 'Loading project and assets…'}</p>
      )}
      {error && <pre role="alert">{error}</pre>}
      <div className="actions">
        {living ? (
          <p id="galleryCue">{worlds[active].cue}</p>
        ) : (
          films.map(({ id, name, filmSeconds }) => (
            <a
              key={id}
              target="_blank"
              rel="noreferrer"
              href={import.meta.env.BASE_URL + 'examples/' + id + '.mp4'}
            >
              <Film />
              Watch {name} · {filmSeconds} s
            </a>
          ))
        )}
        <button className="secondary" disabled={s.loading || !!request} onClick={() => s.show('new')}>
          <SquareDashed />
          Start blank
        </button>
      </div>
    </Modal>
  )
}
function LeaveUnsaved() {
  const s = useStudio()
  const [error, fail] = useState('')
  return (
    <Modal title="Unsaved changes" onClose={() => s.show()}>
      <p>
        Local storage couldn't save this project. Switching now will discard unsaved changes. Export a project
        file to keep an editable copy.
      </p>
      {error && <pre role="alert">{error}</pre>}
      <div className="actions">
        <button onClick={() => s.show()}>Cancel</button>
        <button
          className="danger"
          disabled={s.loading}
          onClick={() => s.leaveUnsaved().catch((e) => fail(errorMessage(e)))}
        >
          Discard and switch
        </button>
        <button
          className="primary"
          disabled={s.loading}
          onClick={() => {
            s.exportRequest = 'project'
            s.show('export')
          }}
        >
          Export project
        </button>
      </div>
    </Modal>
  )
}
function Add() {
  const s = useStudio()
  const selected = s.sheetSelection.at(-1)
  const canParent = selected && !selected.geometry && !selected.sourceId
  const [nest, toggle] = useState(!!canParent)
  return (
    <Modal title="Add object" onClose={() => s.show()}>
      <div className="primitives">
        {(Object.keys(shapes) as (keyof typeof shapes)[]).map((k) => {
          const Icon = shapes[k]
          return (
            <button
              key={k}
              className={k === 'source' ? 'script' : ''}
              onClick={() => s.create(k, nest ? selected?.id : undefined)}
            >
              <Icon />
              {k === 'source' ? 'Sculta-Pipe' : k === 'group' ? 'Assembly' : humanize(k)}
            </button>
          )
        })}
      </div>
      {selected && (
        <label className="row">
          Parent to {selected.name}
          <input type="checkbox" checked={nest} onChange={(e) => toggle(e.target.checked)} />
        </label>
      )}
      <button className="secondary startWorld" onClick={() => s.show('world')}>
        <Leaf />
        Living Worlds · People, nature &amp; models
      </button>
      <p>New objects start at the local origin. Edit dimensions and add operations in the Object panel.</p>
    </Modal>
  )
}
function ConfirmDelete() {
  const s = useStudio()
  const [stamp] = useState(s.stamp)
  const [error, fail] = useState('')
  const [roots] = useState(() => {
    const ids = new Set(s.sheetSelection.map((o) => o.id))
    const parents = new Map(s.doc.nodes.map((n) => [n.id, n.parentId]))
    return s.sheetSelection.filter((n) => {
      let id = n.parentId
      while (id) {
        if (ids.has(id)) return false
        id = parents.get(id) ?? null
      }
      return true
    })
  })
  const { uses, affected } = impact(
    s.doc,
    roots.map((n) => ({ kind: 'node' as const, id: n.id })),
  )
  const submit = async () => {
    try {
      await s.store.apply(
        roots.map((n) => ({ op: 'remove', id: n.id, propagate: true })),
        { label: 'Delete selection', ...stamp },
      )
      s.show()
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  return (
    <Modal title="Delete selection?" onClose={() => s.show()}>
      <p>
        Remove {roots.map((n) => n.name).join(', ')}, including descendants and dependent motion tracks. You
        can undo this edit.
      </p>
      {affected > 0 && (
        <div className="deleteImpact">
          <strong>
            {affected} dependent {affected === 1 ? 'item' : 'items'} may change
          </strong>
          <p>
            Linked occurrences update with the master. Detach users of shared geometry before deleting its
            source.
          </p>
          {uses.slice(0, 6).map((e, i) => (
            <div className="row" key={i}>
              <span>{e.from.id}</span>
              <small>{e.role}</small>
            </div>
          ))}
          {uses.length > 6 && (
            <small>+{uses.length - 6} more links. See Dependencies in the Object inspector.</small>
          )}
        </div>
      )}
      {error && <pre role="alert">{error}</pre>}
      <div className="actions">
        <button onClick={() => s.show()}>Cancel</button>
        <button className="danger secondary" onClick={submit}>
          <Trash2 />
          Delete
        </button>
      </div>
    </Modal>
  )
}
function Tools() {
  const s = useStudio()
  const { status, count, message } = s.status
  return (
    <Modal title="WebMCP site tools" onClose={() => s.show()}>
      <strong className="integration">
        <Workflow />
        {status === 'ready'
          ? count + ' tools registered'
          : status === 'unsupported'
            ? 'WebMCP is unavailable in this browser'
            : status === 'off'
              ? 'Site tools are off'
              : status === 'registering'
                ? 'Registering…'
                : 'Registration failed'}
      </strong>
      <p>
        {message ||
          'An authorized agent can inspect and edit your scene, capture renders, import assets, simulate physics and render sound. The Sound panel controls whether previews can include your recordings. Review downloads here in the editor.'}
      </p>
      <p>
        Allow tools only for an agent you trust. Edits appear in Activity and share your undo history. This
        setting applies to this tab until reload.
      </p>
      <a href={repo + '/blob/main/docs/agent-guide.md'} target="_blank" rel="noreferrer">
        Agent guide and prompts <ExternalLink />
      </a>
      <button onClick={() => s.show('plugin')}>
        <Plug />
        Use with Claude…
      </button>
      <div className="actions">
        <button
          onClick={() => {
            s.activity = true
            s.show()
          }}
        >
          <Activity />
          Activity
        </button>
        <button className="secondary" onClick={() => s.show('unattended')}>
          Unattended session…
        </button>
        <button
          className="secondary"
          disabled={status === 'unsupported'}
          onClick={() => s.bridge?.setEnabled(status === 'off' || status === 'error')}
        >
          {status === 'off' ? 'Enable tools' : status === 'error' ? 'Retry registration' : 'Disable tools'}
        </button>
      </div>
    </Modal>
  )
}
import { SelectionSets } from './Selection'
const shortcuts = [
  ['Box select · Place a pin', 'B   I'],
  ['Select all · Invert', 'Ctrl A   Ctrl I'],
  ['Hide selection · Show all', 'H   Shift H'],
  ['Extend selection', 'Shift + click'],
  ['Select · Move · Rotate · Scale', 'V   G   R   S'],
  ['Add object', 'A'],
  ['Frame selection or scene', 'F'],
  ['Inspect model · Sections and comparisons', 'Shift I'],
  ['Play or pause', 'Space'],
  ['Previous or next frame', '←   →'],
  ['Go to start or end', 'Home   End'],
  ['Present · Exit', 'P   Esc'],
  ['Materials & images', 'M'],
  ['Duplicate', 'Ctrl D'],
  ['Delete selection', 'Del'],
  ['Undo · Redo', 'Ctrl Z   Ctrl Shift Z'],
  ['Save · Save as', 'Ctrl S   Ctrl Shift S'],
  ['Open project', 'Ctrl O'],
  ['New blank project', 'Ctrl Alt N'],
  ['Orbit · Pan · Zoom', 'Drag   Right-drag   Scroll'],
  ['Scrub a value', 'Drag X, Y, Z'],
  ['Fine adjustment', 'Shift + drag'],
  ['Keyboard shortcuts', '?'],
]
function About({ studio: s }: { studio: Studio }) {
  const stats = s.client.stats(),
    quality = s.view.lights.quality,
    gpu = s.view.renderer.info.memory
  return (
    <>
      <div className="about">
        <img src={import.meta.env.BASE_URL + 'kinetic.svg'} alt="" />
        Kinetic Studio <small>2.6.0</small>
      </div>
      <p>
        Local 3D modeling with Sculta 0.4.7, Three.js r187, Rapier 0.21.0 and SDT. Projects stay in this
        browser unless you export them or authorize a browser agent.
      </p>
      <div className="stats">
        {Object.entries({
          'Scene nodes': s.doc.nodes.length,
          'Distinct assets': s.model.assetCount,
          Triangles: s.model.triangles,
          'Project quality': quality.requested,
          'Viewport quality': quality.effective,
          'Contact field': quality.fieldWidth ? quality.fieldWidth + ' × ' + quality.fieldHeight : 'Off',
          'Shadow map': s.doc.lighting.shadows ? quality.shadowSize + ' px' : 'Off',
          ...(quality.reasons.length ? { 'Quality limits': quality.reasons.join(', ') } : {}),
          'GPU geometries': gpu.geometries,
          'GPU textures': gpu.textures,
          'Texture uploads': s.model.surfaceStats().uploads,
          'Texture pixels': s.model.surfaceStats().texturePixels,
          'Chart and normal bytes': s.model.surfaceStats().chartBytes,
          'Crease variants': s.model.surfaceStats().shaded,
          'Geometry workers': stats.workers,
          'Worker starts': stats.workersStarted,
          'Queued jobs': stats.queued,
          Compiled: stats.completed,
          'Undo entries': s.store.history.length,
          'Sound sources': s.doc.sound?.sources.length ?? 0,
          'Sound workers': s.sound.resources.workers,
          Meter: s.sound.meterMode,
          'Decoded recording bytes': s.assets.decodedAudioBytes,
          'History bytes': s.store.historyBytes,
          'History asset bytes': s.store.historyImageBytes,
          'Image bytes': s.doc.assets?.reduce((n, a) => n + ('width' in a ? a.size : 0), 0) ?? 0,
          'Sample bytes': s.doc.assets?.reduce((n, a) => n + ('duration' in a ? a.size : 0), 0) ?? 0,
          'Mapped shapes': s.model.surfaceStats().charts,
          'Physics workers': s.simulation.client.stats().workers,
          'Physics starts': s.simulation.client.stats().workersStarted,
          'Recorded steps': s.simulation.scene().physics?.bake?.steps ?? 0,
        }).map(([k, v]) => (
          <div className="row" key={k}>
            <span>{k}</span>
            <output>{v}</output>
          </div>
        ))}
      </div>
      <p>Free software under GPL-3.0-or-later, distributed without warranty.</p>
      <div className="row">
        <a href={repo} target="_blank" rel="noreferrer">
          GitHub <ExternalLink />
        </a>
        <a href={import.meta.env.BASE_URL + 'licenses.html'} target="_blank" rel="noreferrer">
          Licenses and source code <ExternalLink />
        </a>
      </div>
    </>
  )
}
const ProjectFiles = lazy(() => import('./ProjectFiles'))
const LocalCollection = lazy(() => import('./LocalCollection'))
const LivingWorlds = lazy(() => import('./LivingWorlds'))
const SurfaceBrowser = lazy(() => import('./SurfaceBrowser'))
const ShotEditor = lazy(() => import('./Shots'))
const FinishLab = lazy(() => import('./FinishLab'))
const Inspection = lazy(() => import('./Inspection'))

// Keep the editor and export controls mounted if an optional editor module
// is interrupted. Never reload this tab automatically. It can own live jobs.
class ToolDialog extends Component<
  { title: string; close: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    const { title, close, children } = this.props
    if (this.state.failed)
      return (
        <Modal title={title} onClose={close}>
          <p role="alert">This tool could not open. Close it to continue editing.</p>
          <p>
            If the connection was interrupted, save your project and download any finished jobs before
            reloading.
          </p>
          <button className="primary" onClick={close}>
            Return to Studio
          </button>
        </Modal>
      )
    return (
      <Suspense
        fallback={
          <Modal title={title} onClose={close}>
            Preparing tools…
          </Modal>
        }
      >
        {children}
      </Suspense>
    )
  }
}
export function Dialogs() {
  const s = useStudio()
  const tool = (title: string, body: ReactNode) => (
    <ToolDialog key={title} title={title} close={() => s.show()}>
      {body}
    </ToolDialog>
  )
  switch (s.sheet) {
    case 'sets':
      return <SelectionSets />
    case 'inspection':
      return tool('Inspect model', <Inspection />)
    case 'weather':
    case 'world':
    case 'models':
      return tool('Living Worlds', <LivingWorlds />)
    case 'surfaces':
      return tool('Materials & images', <SurfaceBrowser />)
    case 'lab':
      return tool('Surface lab', <FinishLab />)
    case 'source': {
      const node = s.sheetSelection.at(-1)
      return node?.geometry ? <SourceEditor node={node} /> : null
    }
    case 'leaveUnsaved':
      return <LeaveUnsaved />
    case 'new':
    case 'saveAs':
      return <ProjectName copy={s.sheet === 'saveAs'} />
    case 'library':
      return <Library />
    case 'files':
      return tool('Project files & recovery', <ProjectFiles />)
    case 'collection':
      return s.collectionKey ? tool('Local collection', <LocalCollection session={s.collectionKey} />) : null
    case 'examples':
      return <Examples />
    case 'add':
      return <Add />
    case 'remove':
      return <ConfirmDelete />
    case 'tools':
      return <Tools />
    case 'plugin':
      return <ClaudePlugin />
    case 'unattended':
      return <UnattendedSession />
    case 'export':
      return <ExportDialog />
    case 'actions':
      return <ActionEditor close={() => s.show()} />
    case 'shots':
      return tool('Shot editor', <ShotEditor />)
    case 'shortcuts':
      return (
        <Modal title="Keyboard shortcuts" onClose={() => s.show()}>
          <div className="shortcutList">
            {shortcuts.map(([name, keys]) => (
              <div key={name} className="row">
                {name}
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
        </Modal>
      )
    case 'about':
      return (
        <Modal title="About & licenses" onClose={() => s.show()}>
          <About studio={s} />
        </Modal>
      )
    default:
      return null
  }
}
