import {
  Camera,
  ChevronDown,
  DiamondPlus,
  Focus,
  MoreHorizontal,
  PanelRightClose,
  Plus,
  RotateCcw,
  Sun,
  BoxSelect,
  Orbit,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Lighting, type Material, type SceneNode } from '../core'
import { humanize, useStudio, usePlayback } from './state'
import { authored, changePose, type Channel } from '../core/author'
import { Group, IconButton, Menu, NumberField, Slider, TextField, Vector } from './controls'
import { GeometryPanel } from './Geometry'
import { MotionPanel } from './Motion'
import { objectActions } from './Outliner'
import { insertKeys } from './tracks'
import { nodeIcon } from './icons'

const finishes: [string, string, number, number][] = [
  ['Silver', '#c3d1db', 0.92, 0.26],
  ['Brass', '#f1b558', 0.89, 0.245],
  ['Copper', '#ce744a', 0.9, 0.28],
  ['Titanium', '#39465b', 0.85, 0.32],
  ['Enamel', '#16ac99', 0.25, 0.25],
  ['Cobalt', '#3159bb', 0.54, 0.25],
  ['Porcelain', '#f1eee8', 0, 0.28],
]
function Color({ value, commit, label }: { value: string; label: string; commit: (c: string) => unknown }) {
  const [draft, set] = useState(value)
  useEffect(() => set(value), [value])
  return (
    <div className="pair">
      <span>{label}</span>
      <div className="color">
        <input
          type="color"
          aria-label={label + ' picker'}
          value={draft}
          onChange={(e) => set(e.target.value)}
          onBlur={() => {
            if (draft !== value) commit(draft)
          }}
        />
        <TextField
          value={draft}
          label={label + ' hex'}
          commit={(v) => commit(v.startsWith('#') ? v : '#' + v)}
        />
      </div>
    </div>
  )
}
function Surface({ node }: { node: SceneNode }) {
  const s = useStudio()
  const mat = node.material ?? { color: '#b5bdcc', metalness: 0.55, roughness: 0.32 }
  const change = (patch: Partial<Material>) =>
    s.patch(node.id, { material: { ...mat, ...patch } }, 'Edit material')
  return (
    <Group
      title="Material"
      aside={
        node.material ? (
          <button
            className="smallButton"
            onClick={() => s.patch(node.id, { material: null }, 'Use source material')}
          >
            Use source
          </button>
        ) : (
          <small>From geometry</small>
        )
      }
    >
      <div className="swatches">
        {finishes.map(([label, color, metalness, roughness]) => (
          <button
            key={label}
            title={label}
            aria-label={label}
            aria-pressed={node.material?.color === color}
            onClick={() => change({ color, metalness, roughness })}
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <Color label="Base color" value={mat.color} commit={(color) => change({ color })} />
      <Slider label="Metalness" value={mat.metalness} commit={(metalness) => change({ metalness })} />
      <Slider label="Roughness" value={mat.roughness} commit={(roughness) => change({ roughness })} />
    </Group>
  )
}
function AnimatedValue({ node, prop }: { node: SceneNode; prop: Channel }) {
  const s = useStudio()
  const { time } = usePlayback()
  const value = authored(s.doc, node, prop, time)
  return (
    <Vector
      label={humanize(prop)}
      value={value}
      step={prop === 'scale' ? 0.02 : prop === 'rotation' ? 1 : 0.2}
      commit={(next) => {
        s.view.control({ time, playing: false })
        const commands = changePose(s.doc, node, prop, time, next)
        if (commands.length) void s.edit(commands, 'Key ' + prop)
      }}
    />
  )
}
function ObjectPanel({ node: n }: { node: SceneNode }) {
  const s = useStudio(),
    Icon = nodeIcon(n)
  const group = !n.geometry && !n.sourceId
  return (
    <>
      <div className="block fields">
        <div className="nameRow">
          <Icon />
          <TextField
            value={n.name}
            label="Object name"
            commit={(name) => s.patch(n.id, { name }, 'Rename object')}
          />
          <Menu className="icon" right label="Object actions" items={objectActions(s, n)}>
            <MoreHorizontal />
          </Menu>
        </div>
        <label className="pair">
          Parent
          <select
            aria-label="Parent"
            value={n.parentId ?? ''}
            onChange={(e) => s.patch(n.id, { parentId: e.target.value || null }, 'Change parent')}
          >
            <option value="">Scene root</option>
            {s.doc.nodes
              .filter((o) => o.id !== n.id)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
          </select>
        </label>
        {s.doc.selection.length > 1 && (
          <small>Editing the last of {s.doc.selection.length} selected objects.</small>
        )}
        {group && (
          <button
            className="secondary"
            onClick={() => {
              s.show('add')
            }}
          >
            <Plus />
            Add to assembly
          </button>
        )}
      </div>
      <Group
        title="Transform"
        aside={
          <IconButton
            label="Reset local transform"
            icon={RotateCcw}
            onClick={() =>
              s.patch(
                n.id,
                { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], pivot: [0, 0, 0] },
                'Reset transform',
              )
            }
          />
        }
      >
        {(['position', 'rotation', 'scale', 'pivot'] as const).map((prop) => {
          const title = humanize(prop)
          const keyed = s.doc.motions.some(
            (m) => m.enabled && m.kind === 'keys' && m.targetId === n.id && m.property === prop,
          )
          return (
            <div className="vecField" key={prop}>
              <div className="row">
                <span>
                  {title} <small>{prop === 'rotation' ? '°' : prop === 'scale' ? '' : 'mm'}</small>
                </span>
                {prop !== 'pivot' && (
                  <IconButton
                    icon={DiamondPlus}
                    label={'Key ' + prop}
                    active={keyed}
                    onClick={() => insertKeys(s, n.id, prop)}
                  />
                )}
              </div>
              {keyed && prop !== 'pivot' ? (
                <AnimatedValue node={n} prop={prop} />
              ) : (
                <Vector
                  label={title}
                  value={n[prop]}
                  step={prop === 'scale' ? 0.02 : prop === 'rotation' ? 1 : 0.2}
                  commit={(v) => s.patch(n.id, { [prop]: v }, 'Edit ' + prop)}
                />
              )}
            </div>
          )
        })}
      </Group>
      {!group && (
        <>
          <Surface node={n} />
          <GeometryPanel node={n} />
        </>
      )}
      <div className="fields">
        <button className="secondary" onClick={() => s.inspect('motion')}>
          <Orbit />
          Edit motion
        </button>
        <small className="identifier" title="Stable object ID">
          {n.id}
        </small>
      </div>
    </>
  )
}
const backgrounds = ['#252f40', '#101419', '#414953', '#74655b', '#bbc8d0', '#f1eee7']
function ScenePanel() {
  const s = useStudio(),
    { camera: c, lighting: l, timeline: t } = s.doc
  const light = (patch: Partial<Lighting>) => s.edit([{ op: 'lighting', patch }], 'Adjust lighting')
  const set = (patch: Partial<typeof c>) => s.run(async () => s.store.setCamera({ ...c, ...patch }))
  return (
    <>
      <Group
        title="Camera"
        aside={<IconButton icon={Focus} label="Frame all" onClick={() => s.view.frame()} />}
      >
        <div className="seg">
          {(['perspective', 'orthographic'] as const).map((projection) => (
            <button
              key={projection}
              aria-pressed={projection === c.projection}
              onClick={() => set({ projection })}
            >
              {humanize(projection)}
            </button>
          ))}
        </div>
        <Slider
          label="Field of view"
          value={c.fov}
          min={5}
          max={150}
          step={1}
          suffix="°"
          commit={(fov) => set({ fov })}
        />
        <div className="vecField">
          <span>
            Position <small>mm</small>
          </span>
          <Vector label="Camera position" value={c.position} commit={(position) => set({ position })} />
        </div>
        <div className="vecField">
          <span>
            Target <small>mm</small>
          </span>
          <Vector label="Camera target" value={c.target} commit={(target) => set({ target })} />
        </div>
        <Menu
          right
          label="Key camera"
          className="secondary"
          items={[
            {
              name: 'Key camera position',
              icon: DiamondPlus,
              click: () => insertKeys(s, '$camera', 'cameraPosition'),
            },
            {
              name: 'Key camera target',
              icon: DiamondPlus,
              click: () => insertKeys(s, '$camera', 'cameraTarget'),
            },
          ]}
        >
          <Camera />
          Key camera
          <ChevronDown />
        </Menu>
      </Group>
      <Group title="Studio lighting" aside={<Sun />}>
        <Slider
          label="Intensity"
          value={l.intensity}
          min={0}
          max={Math.max(l.intensity, 5)}
          step={0.05}
          commit={(intensity) => light({ intensity })}
        />
        <Slider
          label="Azimuth"
          value={((l.azimuth % 360) + 360) % 360}
          min={0}
          max={360}
          step={1}
          suffix="°"
          commit={(azimuth) => light({ azimuth })}
        />
        <label className="row">
          Cast shadows
          <input type="checkbox" checked={l.shadows} onChange={(e) => light({ shadows: e.target.checked })} />
        </label>
      </Group>
      <Group title="Backdrop">
        <div className="swatches backdrops">
          {backgrounds.map((color) => (
            <button
              key={color}
              title={color}
              aria-label={'Backdrop ' + color}
              aria-pressed={color === l.background}
              onClick={() => light({ background: color })}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
        <Color label="Color" value={l.background} commit={(background) => light({ background })} />
      </Group>
      <Group title="Playback">
        <label className="pair">
          Duration
          <NumberField
            label="Duration in seconds"
            min={0.01}
            max={86400}
            value={t.duration}
            suffix="s"
            commit={(duration) => s.edit([{ op: 'timeline', patch: { duration } }], 'Set duration')}
          />
        </label>
        <label className="pair">
          Frame rate
          <NumberField
            label="Frames per second"
            min={1}
            max={240}
            value={t.fps}
            suffix="fps"
            commit={(fps) => s.edit([{ op: 'timeline', patch: { fps } }], 'Set frame rate')}
          />
        </label>
        <label className="row">
          Loop
          <input
            type="checkbox"
            checked={t.loop}
            onChange={(e) => s.edit([{ op: 'timeline', patch: { loop: e.target.checked } }], 'Set loop')}
          />
        </label>
      </Group>
    </>
  )
}
export function Inspector({ collapse }: { collapse: () => void }) {
  const s = useStudio()
  return (
    <aside className="inspector pane">
      <div className="tabs">
        {(['object', 'motion', 'scene'] as const).map((t) => (
          <button key={t} aria-pressed={s.tab === t} onClick={() => s.inspect(t)}>
            {humanize(t)}
          </button>
        ))}
        <IconButton label="Collapse inspector" icon={PanelRightClose} onClick={collapse} />
      </div>
      <div className="scroll" key={s.tab + (s.selected?.id ?? '') + s.doc.id}>
        {s.tab === 'scene' ? (
          <ScenePanel />
        ) : s.tab === 'motion' ? (
          <MotionPanel />
        ) : s.selected ? (
          <ObjectPanel node={s.selected} />
        ) : (
          <div className="empty">
            <BoxSelect />
            <p>Select a part in the viewport or the scene tree.</p>
            <button className="secondary" onClick={() => s.show('add')}>
              <Plus />
              Add object
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
