import { NodeChoice } from './NodeChoice'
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
import { RenderQuality } from '../render/lighting/RenderQuality'
import { type Lighting, type SceneNode } from '../core'
import { humanize, useStudio, usePlayback } from './state'
import { SoundPanel } from './Sound'
import { authored, changePose, type Channel } from '../core/author'
import { Group, IconButton, Menu, NumberField, Slider, TextField, Vector } from './controls'
import { LivingFields } from './LivingFields'
import { GeometryPanel } from './Geometry'
import { MotionPanel } from './Motion'
import { Mechanics } from './Mechanics'
import { objectActions } from './Outliner'
import { insertKeys } from './tracks'
import { nodeIcon } from './icons'
import { MultiPanel } from './Selection'

import { MultiFinish } from './Surface'
import { Regions } from './Regions'
import { PhysicsPanel } from './Physics'
import { assemblyOwner } from '../core/assemblies'
import { AssemblyPanel, Dependencies } from './Assemblies'
import { SemanticEditor } from '../interchange/SemanticEditor'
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
  const linked = assemblyOwner(s.doc, n.id)
  if (linked && linked.id !== n.id)
    return (
      <>
        <div className="block fields">
          <div className="nameRow">
            <Icon />
            <strong>{n.name}</strong>
          </div>
          <small className="identifier">{n.id}</small>
        </div>
        <AssemblyPanel node={n} />
        {!group && <Regions key={n.id} node={n} />}
        <Dependencies id={n.id} />
      </>
    )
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
          <NodeChoice
            label="Parent"
            empty="Scene root"
            value={n.parentId ?? ''}
            accept={(o) => o.id !== n.id}
            change={(value) => s.reparent(n.id, value || null)}
          />
        </label>
        <label
          className="tick"
          title="Applies to parent changes here and in the tree. Keyframes and motion stay local to the new parent."
        >
          <input
            type="checkbox"
            checked={s.keepRestPose}
            onChange={(e) => {
              s.keepRestPose = e.target.checked
              s.notify()
            }}
          />
          Keep world rest pose
        </label>
        {s.doc.selection.length > 1 && (
          <small>Editing the last of {s.doc.selection.length} selected objects.</small>
        )}
        {group && !linked && !n.living && (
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
      {n.living ? <LivingFields key={n.id} node={n} recipe={n.living} /> : <AssemblyPanel node={n} />}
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
          <Regions key={n.id} node={n} />
          <MultiFinish nodes={[n]} />
          <GeometryPanel node={n} />
        </>
      )}
      <Dependencies id={n.id} />
      <SemanticEditor studio={s} id={n.id} />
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
function PreviewBudget() {
  const s = useStudio()
  const { playing } = usePlayback()
  return (
    <>
      <label className="pair">
        Playback detail
        <select
          value={s.view.preview}
          onChange={(e) => {
            s.view.setPreview(e.target.value as typeof s.view.preview)
            s.notify()
          }}
        >
          <option value="auto">Adaptive</option>
          <option value="full">Full resolution</option>
          <option value="economy">Economy</option>
        </select>
      </label>
      <p className="hint">
        {playing
          ? s.view.previewScale + '% · ' + s.view.lights.quality.effective + ' lighting'
          : 'Pause for full resolution'}{' '}
        · Film quality is set in Export.
      </p>
    </>
  )
}

function ScenePanel() {
  const s = useStudio(),
    { camera: c, lighting: l, timeline: t } = s.doc
  const light = (patch: Partial<Lighting>) => s.edit([{ op: 'lighting', patch }], 'Adjust lighting')
  const set = (patch: Partial<typeof c>) => s.edit([{ op: 'camera', patch }], 'Edit camera')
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
            ...(['cameraPosition', 'cameraTarget'] as const).map((property, i) => ({
              name: 'Key ' + humanize(property).toLowerCase() + ' · separate axes',
              separator: !i,
              disabled: s.doc.motions.some((m) => m.kind === 'keys' && !m.axis && m.property === property),
              click: () => insertKeys(s, '$camera', property, undefined, undefined, true),
            })),
          ]}
        >
          <Camera />
          Key camera
          <ChevronDown />
        </Menu>
      </Group>
      <Group title="Studio lighting" aside={<Sun />}>
        <label className="pair">
          Environment
          <select
            aria-label="Environment"
            value={l.environment ?? 'studio'}
            onChange={(e) => light({ environment: e.target.value as Lighting['environment'] })}
          >
            <option value="studio">Studio</option>
            <option value="showroom">Showroom</option>
            <option value="darkRim">Dark rim</option>
            <option value="warm">Warm</option>
          </select>
        </label>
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
        <Slider
          label="Elevation"
          min={0}
          max={89}
          step={1}
          suffix="°"
          value={l.elevation ?? 61.5}
          commit={(elevation) => light({ elevation })}
        />
        <Slider
          label="Exposure"
          min={0.05}
          max={5}
          step={0.01}
          value={l.exposure ?? 1.02}
          commit={(exposure) => light({ exposure })}
        />
        <label className="row">
          Cast shadows
          <input type="checkbox" checked={l.shadows} onChange={(e) => light({ shadows: e.target.checked })} />
        </label>
        <details className="surfaceMore">
          <summary>Reflections &amp; glow</summary>
          <Slider
            label="Environment"
            value={l.envIntensity ?? Number((0.94 * l.intensity).toFixed(2))}
            max={Math.max(4, l.envIntensity ?? l.intensity * 0.94)}
            step={0.02}
            commit={(envIntensity) => light({ envIntensity })}
          />
          <label className="row">
            Bloom
            <input
              type="checkbox"
              checked={l.bloom?.enabled ?? false}
              onChange={(e) => light({ bloom: { ...l.bloom, enabled: e.target.checked } })}
            />
          </label>
          {l.bloom?.enabled && (
            <>
              {!s.view.lights.supportsBloom && (
                <small>HDR buffers unavailable. Emission remains visible without bloom.</small>
              )}
              <Slider
                label="Glow strength"
                value={l.bloom.strength ?? 0.26}
                max={1.5}
                commit={(strength) => light({ bloom: { ...l.bloom, enabled: true, strength } })}
              />
              <Slider
                label="Threshold"
                value={l.bloom.threshold ?? 1.5}
                min={0.1}
                max={16}
                step={0.1}
                commit={(threshold) => light({ bloom: { ...l.bloom, enabled: true, threshold } })}
              />
            </>
          )}
        </details>
      </Group>
      <RenderQuality
        lighting={l}
        change={(rendering) =>
          s.edit([{ op: 'lighting', patch: { rendering: rendering ?? null } }], 'Render quality')
        }
      />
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
        <PreviewBudget />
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
        {(['object', 'motion', 'physics', 'sound', 'scene'] as const).map((t) => (
          <button
            key={t}
            data-sound-tab={t === 'sound' ? '' : undefined}
            aria-pressed={s.tab === t}
            onClick={() => s.inspect(t)}
          >
            {humanize(t)}
          </button>
        ))}
        <IconButton label="Collapse inspector" icon={PanelRightClose} onClick={collapse} />
      </div>
      <div className="scroll" key={s.tab + (s.selected?.id ?? '') + s.doc.id}>
        {s.tab === 'sound' ? (
          <SoundPanel />
        ) : s.tab === 'scene' ? (
          <ScenePanel />
        ) : s.tab === 'physics' ? (
          <PhysicsPanel />
        ) : s.tab === 'motion' ? (
          <>
            <MotionPanel />
            <Mechanics />
          </>
        ) : s.doc.selection.length > 1 ? (
          <MultiPanel />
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
