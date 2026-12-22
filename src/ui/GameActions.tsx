import { useState } from 'react'
import { Copy, Play, Plus, Trash2, X } from 'lucide-react'
import { Modal } from './controls'
import { useStudio } from './state'
import { errorMessage, uid } from '../studio'
import { expanded } from '../interchange/hierarchy'
import { gameActionSchema, type GameAction } from '../interchange/schema'
import type { Job } from '../production/jobs'
import { GameInspector } from './GameInspector'

type Field = GameAction['bindings'][number]['property']
const titles: Record<Field, string> = {
  position: 'Position',
  quaternion: 'Rotation',
  scale: 'Scale',
  deformation: 'Bones & morphs',
}

export function ActionEditor({ close }: { close: () => void }) {
  const s = useStudio()
  const doc = s.doc
  const actions = doc.timeline.actions ?? []
  const initial = () => doc.timeline.loopRange ?? ([0, doc.timeline.duration] as [number, number])
  const next = (): GameAction => ({
    id: uid('action'),
    name: 'Action ' + (actions.length + 1),
    bindings: [],
    rangeSeconds: initial(),
    playback: 'normalized',
    stop: 'hold',
    reference: 'export-start',
  })
  const [stamp, refresh] = useState(s.stamp)
  const [original, choose] = useState(actions[0]?.id ?? '')
  const [draft, set] = useState<GameAction>(() => actions[0] ?? next())
  const [target, pick] = useState(
    doc.selection.at(-1) ?? doc.motions[0]?.targetId ?? doc.nodes[0]?.id ?? '$camera',
  )
  const [field, select] = useState<Field>('position')
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  const [preview, review] = useState<Job>()
  const stale = stamp.expectedProjectId !== doc.id || stamp.expectedRevision !== doc.revision
  const update = (patch: Partial<GameAction>) => {
    set({ ...draft, ...patch })
    fail('')
  }
  function edit(a?: GameAction) {
    choose(a?.id ?? '')
    set(a ?? next())
    fail('')
    refresh(s.stamp)
  }
  function bind(ids: string[], tree = false) {
    const parts = tree ? expanded(doc, ids) : new Set(ids)
    const existing = new Set(draft.bindings.filter((b) => b.property === field).map((b) => b.partId))
    const added = [...parts].filter(
      (id) =>
        !existing.has(id) &&
        (!tree ||
          doc.motions.some((m) => m.targetId === id) ||
          doc.nodes.find((n) => n.id === id)?.living ||
          doc.physics?.bake?.tracks.some((t) => t.targetId === id)),
    )
    if (!added.length) {
      fail('No additional animated targets. Choose a driven part directly or change the property.')
      return
    }
    update({ bindings: [...draft.bindings, ...added.map((partId) => ({ partId, property: field }))] })
  }
  async function save(remove = false) {
    working(true)
    fail('')
    try {
      const action = remove ? undefined : gameActionSchema.parse(draft)
      const changed = actions.flatMap((a) => (a.id !== original ? [a] : action ? [action] : []))
      if (!original && action) changed.push(action)
      await s.store.apply([{ op: 'timeline', patch: { actions: changed } }], {
        ...stamp,
        label: remove ? 'Delete action' : original ? 'Edit action' : 'Create action',
      })
      edit(action ?? changed[0])
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      working(false)
    }
  }
  function play(all: boolean) {
    fail('')
    try {
      review(
        s.production.start('game', {
          profile: 'runtime',
          actionIds: all ? actions.map((a) => a.id) : [original],
        }),
      )
    } catch (e) {
      fail(errorMessage(e))
    }
  }
  return (
    <Modal title="Game actions" wide onClose={close}>
      <div className="gameAuthor">
        <div className="gameRow">
          <label>
            Project action
            <select
              aria-label="Project action"
              value={original}
              onChange={(e) => edit(actions.find((a) => a.id === e.target.value))}
            >
              <option value="">New action</option>
              {actions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => edit()}>
            <Plus />
            New
          </button>
          <button
            disabled={!original}
            onClick={() => {
              choose('')
              update({ id: uid('action'), name: draft.name + ' copy' })
            }}
          >
            <Copy />
            Duplicate
          </button>
          <button disabled={busy || !original || stale} onClick={() => void save(true)}>
            <Trash2 />
            Delete
          </button>
        </div>
        <div className="gameRow">
          <label>
            Name
            <input value={draft.name} onChange={(e) => update({ name: e.target.value })} />
          </label>
          <label>
            Stable ID
            <input readOnly={!!original} value={draft.id} onChange={(e) => update({ id: e.target.value })} />
          </label>
          <label>
            Playback
            <select
              value={draft.playback}
              onChange={(e) => update({ playback: e.target.value as GameAction['playback'] })}
            >
              <option value="normalized">Normalized</option>
              <option value="once">Once</option>
              <option value="loop">Loop</option>
            </select>
          </label>
          <label>
            On stop
            <select
              value={draft.stop}
              onChange={(e) => update({ stop: e.target.value as GameAction['stop'] })}
            >
              <option value="hold">Hold pose</option>
              <option value="rest">Restore export start</option>
            </select>
          </label>
        </div>
        <div className="gameRow">
          {['In (s)', 'Out (s)'].map((name, i) => (
            <label key={name}>
              {name}
              <input
                type="number"
                step="any"
                min={0}
                max={doc.timeline.duration}
                value={draft.rangeSeconds[i]}
                onChange={(e) => {
                  const pair: [number, number] = [...draft.rangeSeconds]
                  pair[i] = Number(e.target.value)
                  update({ rangeSeconds: pair })
                }}
              />
            </label>
          ))}
          <button onClick={() => update({ rangeSeconds: initial() })}>
            {doc.timeline.loopRange ? 'Use loop range' : 'Use timeline'}
          </button>
          {!!doc.shots?.length && (
            <select
              aria-label="Use named shot"
              value=""
              onChange={(e) => {
                const shot = doc.shots?.find((a) => a.id === e.target.value)
                if (shot) update({ rangeSeconds: [shot.start, shot.end] })
              }}
            >
              <option value="">Use shot…</option>
              {doc.shots.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <h3>Bindings · {draft.bindings.length}</h3>
        <small>
          Select a changing property. Use a parent or assembly root to add its animated descendants. Choose
          driven parts directly for constraints.
        </small>
        <div className="gameRow">
          <label>
            Part or assembly
            <select value={target} onChange={(e) => pick(e.target.value)}>
              <option value="$camera">Camera</option>
              {doc.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} · {n.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Property
            <select value={field} onChange={(e) => select(e.target.value as Field)}>
              {Object.entries(titles).map(([v, name]) => (
                <option key={v} value={v}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => bind([target])}>Add part</button>
          <button onClick={() => bind([target], true)}>Add branch</button>
          <button disabled={!doc.selection.length} onClick={() => bind(doc.selection)}>
            Add selection
          </button>
        </div>
        <div className="bindingList">
          {draft.bindings.length
            ? draft.bindings.map((b, i) => (
                <button
                  key={i}
                  title="Remove binding"
                  onClick={() => update({ bindings: draft.bindings.filter((_, k) => k !== i) })}
                >
                  {b.partId} · {titles[b.property]}
                  <X />
                </button>
              ))
            : 'Add at least one binding.'}
        </div>
        {stale && <p role="alert">The source changed. Reselect the current action to refresh it.</p>}
        {error && <pre role="alert">{error}</pre>}
        <div className="actions">
          <button disabled={!original || stale || busy} onClick={() => play(false)}>
            <Play />
            Preview saved action
          </button>
          <button disabled={!actions.length || stale || busy} onClick={() => play(true)}>
            Layer saved actions
          </button>
          <button
            className="primary"
            disabled={busy || stale || !draft.bindings.length}
            onClick={() => void save()}
          >
            {original ? 'Save action' : 'Create action'}
          </button>
        </div>
      </div>
      {preview && <GameInspector job={preview} close={() => review(undefined)} />}
    </Modal>
  )
}
