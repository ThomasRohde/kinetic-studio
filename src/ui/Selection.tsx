import { useState } from 'react'
import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import {
  CheckCheck,
  Focus,
  Layers,
  EyeOff,
  Eye,
  Copy,
  BoxSelect,
  Scan,
  Box,
  X,
  MapPin,
  Bookmark as Bookmarks,
  Plus,
  ChevronRight,
  MousePointer2,
} from 'lucide-react'
import {
  descendants,
  GroupTransform,
  roots,
  selectedNodes,
  similar,
  solidSelection,
  spatialPin,
  type PivotMode,
} from '../core/selection'
import { evaluate, worldMatrices, type Command, type Vec3 } from '../core'
import { useStudio, short } from './state'
import { IconButton, Menu, Modal, NumberField, Group, Vector, TextField } from './controls'
import { uid, type Studio } from '../studio'
import { MultiFinish } from './Surface'

const visible = (s: Studio, mode: 'hide' | 'show' | 'isolate' | 'all') =>
  s.edit(
    [{ op: 'visibility', ids: s.doc.selection, mode }],
    mode === 'all' ? 'Show all' : mode[0].toUpperCase() + mode.slice(1) + ' selection',
  )
export function SelectionMenu() {
  const s = useStudio(),
    doc = s.doc,
    selected = !!s.selected
  const select = (ids: string[]) => s.store.select(ids)
  return (
    <Menu
      className="icon"
      label="Selection tools"
      items={[
        {
          name: 'Select all',
          icon: CheckCheck,
          click: () => select(doc.nodes.map((n) => n.id)),
          key: 'Ctrl A',
        },
        {
          name: 'Invert selection',
          icon: BoxSelect,
          click: () => select(doc.nodes.filter((n) => !doc.selection.includes(n.id)).map((n) => n.id)),
          key: 'Ctrl I',
        },
        { name: 'Clear selection', icon: X, click: () => select([]), disabled: !selected, key: 'Esc' },
        {
          name: 'Include descendants',
          icon: Layers,
          click: () => select(descendants(doc)),
          disabled: !selected,
        },
        {
          name: 'Select same material',
          separator: true,
          icon: Copy,
          disabled: !selected,
          click: () => select(similar(doc, 'material')),
        },
        {
          name: 'Select same geometry',
          icon: Box,
          disabled: !selected,
          click: () => select(similar(doc, 'geometry')),
        },
        {
          name: 'Select linked instances',
          icon: Layers,
          disabled: !selected,
          click: () => select(similar(doc, 'source')),
        },
        {
          name: 'Frame selection',
          separator: true,
          icon: Focus,
          disabled: !selected,
          click: () => s.view.frame(doc.selection),
          key: 'F',
        },
        { name: 'Isolate selection', icon: Scan, disabled: !selected, click: () => visible(s, 'isolate') },
        {
          name: 'Hide selection',
          icon: EyeOff,
          disabled: !selected,
          click: () => visible(s, 'hide'),
          key: 'H',
        },
        { name: 'Show selection', icon: Eye, disabled: !selected, click: () => visible(s, 'show') },
        { name: 'Show all', icon: Eye, click: () => visible(s, 'all'), key: 'Shift H' },
        { name: 'Selection sets & pins…', separator: true, icon: Bookmarks, click: () => s.show('sets') },
        ...(doc.selectionSets ?? [])
          .slice(0, 6)
          .map((set) => ({ name: 'Recall ' + set.name, icon: ChevronRight, click: () => select(set.ids) })),
      ]}
    >
      <BoxSelect />
    </Menu>
  )
}
export function SelectionSets() {
  const s = useStudio(),
    doc = s.doc,
    [name, rename] = useState('')
  const frame = evaluate(s.view.sample(), s.view.timeline().time, s.view.timeline().explode)
  const matrices = worldMatrices(doc, frame)
  const add = async () => {
    if (!name.trim() || !doc.selection.length) return
    if (
      await s.edit(
        [{ op: 'selectionSet', set: { id: uid('set'), name, ids: doc.selection } }],
        'Save selection set',
      )
    )
      rename('')
  }
  return (
    <Modal title="Selection sets & pins" onClose={() => s.show()}>
      <section className="savedSelections">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <input
            aria-label="Set name"
            type="text"
            value={name}
            onChange={(e) => rename(e.target.value)}
            placeholder="New selection set"
            maxLength={128}
          />
          <button type="submit" className="primary" disabled={!name.trim() || !doc.selection.length}>
            <Plus />
            Save {doc.selection.length}
          </button>
        </form>
        {doc.selectionSets?.map((set) => (
          <div key={set.id} className="row">
            <button
              title="Recall selection"
              onClick={() => {
                s.store.select(set.ids)
                s.show()
              }}
            >
              <Bookmarks />
              {set.name}
            </button>
            <small>{set.ids.length}</small>
            <IconButton
              label={'Replace ' + set.name + ' with current selection'}
              icon={CheckCheck}
              disabled={!doc.selection.length}
              onClick={() =>
                s.edit([{ op: 'selectionSet', set: { ...set, ids: doc.selection } }], 'Update selection set')
              }
            />
            <IconButton
              label={'Remove ' + set.name}
              icon={X}
              onClick={() => s.edit([{ op: 'removeSet', id: set.id }], 'Remove selection set')}
            />
          </div>
        ))}
        {!doc.selectionSets?.length && <p>Select parts and save them together to recall them later.</p>}
        <h3>Surface pins</h3>
        {doc.pins?.map((pin) => {
          const p = spatialPin(pin, matrices.get(pin.targetId)!)
          return (
            <div key={pin.id} className="pinEntry">
              <div className="row">
                <MapPin />
                <TextField
                  label="Pin name"
                  value={pin.name}
                  commit={(name) => s.edit([{ op: 'pin', pin: { ...pin, name } }], 'Rename pin')}
                />
                <IconButton
                  label={'Select target of ' + pin.name}
                  icon={MousePointer2}
                  onClick={() => {
                    s.select(pin.targetId)
                    s.show()
                  }}
                />
                <IconButton
                  label={'Remove ' + pin.name}
                  icon={X}
                  onClick={() => s.edit([{ op: 'removePin', id: pin.id }], 'Remove pin')}
                />
              </div>
              <small className={p.invalidated ? 'invalidPin' : ''}>
                {'worldPoint' in p
                  ? p.targetId + ' · ' + p.worldPoint.map((v) => short(v, 2)).join(', ') + ' mm'
                  : p.reason}
              </small>
            </div>
          )
        })}
        <button
          className="secondary"
          onClick={() => {
            s.view.edit.setTool('pin')
            s.show()
          }}
        >
          <MapPin />
          Place a pin in the viewport
        </button>
      </section>
    </Modal>
  )
}

function EditGroup() {
  const s = useStudio(),
    doc = s.doc,
    edit = s.view.edit
  const [pose, setPose] = useState<'move' | 'rotate' | 'scale'>('move')
  const patch = (delta: Vec3) => {
    const timeline = s.view.timeline()
    void s.run(async () => {
      const transform = new GroupTransform(s.view.sample(), timeline.time, timeline.explode, edit.pivot)
      const commands = transform.commands(
        pose === 'move' ? new Vector3(...delta) : new Vector3(),
        pose === 'rotate'
          ? new Quaternion().setFromEuler(new Euler(...(delta.map(MathUtils.degToRad) as Vec3)))
          : new Quaternion(),
        new Vector3().setScalar(pose === 'scale' ? delta[0] : 1),
      )
      if (commands.length)
        await s.store.apply(commands, {
          label: 'Transform ' + transform.parts.length + ' parts',
          expectedRevision: doc.revision,
          expectedProjectId: doc.id,
          expectedSelectionRevision: s.store.selectionRevision,
        })
    })
  }
  return (
    <Group title="Transform together" aside={<small>{roots(doc).length} roots</small>}>
      <div className="seg">
        {(['move', 'rotate', 'scale'] as const).map((mode) => (
          <button key={mode} aria-pressed={mode === pose} onClick={() => setPose(mode)}>
            {mode[0].toUpperCase() + mode.slice(1)}
          </button>
        ))}
      </div>
      {pose !== 'move' && (
        <label className="pair">
          Pivot
          <select
            value={edit.pivot}
            onChange={(e) => {
              edit.pivot = e.target.value as PivotMode
              s.notify()
              s.view.invalidate()
            }}
          >
            <option value="center">Selection center</option>
            <option value="active">Active pivot</option>
            <option value="individual">Each pivot</option>
          </select>
        </label>
      )}
      {pose === 'scale' ? (
        <div className="pair">
          Factor
          <NumberField label="Uniform scale factor" value={1} min={0.001} commit={(v) => patch([v, v, v])} />
        </div>
      ) : (
        <div>
          <small>{pose === 'move' ? 'World offset · mm' : 'World rotation · °'}</small>
          <Vector
            key={pose}
            label={pose === 'move' ? 'World offset' : 'World rotation'}
            value={[0, 0, 0]}
            step={pose === 'move' ? 0.2 : 1}
            commit={patch}
          />
        </div>
      )}
    </Group>
  )
}
export function MultiPanel() {
  const s = useStudio(),
    doc = s.doc,
    sel = selectedNodes(doc),
    active = s.selected!,
    solids = solidSelection(doc)
  const [expanded, toggle] = useState(false)
  const excluded = descendants(doc).length - sel.length
  const includesHidden = sel.some((n) => !n.visible)
  return (
    <div className="multiPanel">
      <section className="selectionSummary fields">
        <div className="row">
          <BoxSelect />
          <strong>{sel.length} selected</strong>
          <div className="spring" />
          <IconButton
            label="Create or recall a selection set"
            icon={Bookmarks}
            onClick={() => s.show('sets')}
          />
          <IconButton label="Isolate selected parts" icon={Scan} onClick={() => visible(s, 'isolate')} />
          <IconButton
            label={includesHidden ? 'Show selected parts' : 'Hide selected parts'}
            icon={includesHidden ? Eye : EyeOff}
            onClick={() => visible(s, includesHidden ? 'show' : 'hide')}
          />
          <IconButton label="Frame selected parts" icon={Focus} onClick={() => s.view.frame(doc.selection)} />
        </div>
        <button className="activePart" onClick={() => toggle(!expanded)} aria-expanded={expanded}>
          <MousePointer2 />
          Active <strong>{active.name}</strong>
          <ChevronRight />
        </button>
        {expanded && (
          <div className="scopeList scroll">
            {sel.map((n) => (
              <div key={n.id} className="row">
                <button
                  title="Make active"
                  onClick={() => s.store.select([...doc.selection.filter((i) => i !== n.id), n.id])}
                >
                  {n.name}
                </button>
                <IconButton icon={X} label={'Deselect ' + n.name} onClick={() => s.select(n.id, true)} />
              </div>
            ))}
          </div>
        )}
        <small>
          {solids.length
            ? 'Finish applies to ' + solids.length + (solids.length === 1 ? ' solid' : ' solids')
            : 'Select solids to edit their finish'}
          {excluded > 0 ? ' · ' + excluded + ' descendants excluded' : ''}
        </small>
      </section>
      {!!solids.length && <MultiFinish nodes={solids} />}
      <EditGroup />
      <Group title="Set local values" folded>
        {(['position', 'rotation', 'scale', 'pivot'] as const).map((prop) => (
          <div key={prop}>
            <small>
              {prop[0].toUpperCase() + prop.slice(1)}{' '}
              {prop === 'rotation' ? '°' : prop === 'scale' ? '' : 'mm'}
            </small>
            <div className="vector">
              {['X', 'Y', 'Z'].map((a, i) => (
                <NumberField
                  key={a}
                  label={'Local ' + prop + ' ' + a}
                  prefix={a}
                  value={active[prop][i]}
                  min={prop === 'scale' ? 0.0001 : undefined}
                  mixed={sel.some((n) => n[prop][i] !== active[prop][i])}
                  commit={(v) => {
                    const changes: Command[] = sel.map((n) => {
                      const vector: Vec3 = [...n[prop]]
                      vector[i] = v
                      return { op: 'update', id: n.id, patch: { [prop]: vector } }
                    })
                    void s.edit(changes, 'Set local ' + prop + ' ' + a)
                  }}
                />
              ))}
            </div>
          </div>
        ))}
        <small>
          Sets the same base value on every selected object. Keyed channels still follow their keys.
        </small>
      </Group>
    </div>
  )
}
