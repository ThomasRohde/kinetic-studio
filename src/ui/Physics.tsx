import { useState } from 'react'
import {
  Activity,
  Box,
  ChevronRight,
  CirclePlay,
  CopyPlus,
  Link2,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Save,
  StepForward,
  Trash2,
} from 'lucide-react'
import { Vector3 } from 'three'
import {
  evaluate,
  worldMatrices,
  effectiveGeometry,
  type SceneNode,
  type PhysicsBody,
  type PhysicsBodyInput,
  type PhysicsJoint,
  type Vec3,
  type Collider,
  type ColliderInput,
  type Command,
} from '../core'
import { selectedNodes } from '../core/selection'
import type { SimRequest } from '../simulation'
import { type Studio, uid } from '../studio'
import { useStudio, usePlayback, short, humanize } from './state'
import { Group, NumberField, Vector, IconButton } from './controls'

type BodyType = PhysicsBody['type']
function fit(s: Studio, node: SceneNode, kind?: Collider['kind']): ColliderInput {
  const diag = s.model.diagnostics(node.sourceId ?? node.id)
  const g = effectiveGeometry(s.doc, node)
  const shape = kind ?? (g?.kind === 'sphere' ? 'sphere' : g?.kind === 'cylinder' ? 'cylinder' : 'box')
  const size = diag ? (diag.size.map((n) => Math.max(0.01, short(n, 4))) as Vec3) : ([10, 10, 10] as Vec3)
  const offset: Vec3 = diag ? (diag.min.map((n, k) => short((n + diag.max[k]) / 2, 4)) as Vec3) : [0, 0, 0]
  if (shape === 'mesh') return { kind: shape }
  if (shape === 'sphere')
    return {
      kind: shape,
      radius: g?.kind === 'sphere' ? g.radius : Math.max(0.01, Math.max(...size) / 2),
      offset,
    }
  if (shape === 'cylinder')
    return {
      kind: shape,
      radius: g?.kind === 'cylinder' ? g.radius : Math.max(0.01, Math.max(size[0], size[1]) / 2),
      height: size[2],
      offset,
    }
  return { kind: 'box', size, offset }
}
function BodyAssignment() {
  const s = useStudio(),
    doc = s.doc,
    selected = selectedNodes(doc),
    bodies = doc.physics?.bodies ?? []
  const selectedBodies = selected.map((n) => bodies.find((b) => b.targetId === n.id))
  const type = selectedBodies.at(-1)?.type ?? 'none',
    mixed = selectedBodies.some((b) => (b?.type ?? 'none') !== type)
  const change = (next: BodyType | 'none') => {
    const commands: Command[] = []
    for (const node of selected) {
      const body = bodies.find((b) => b.targetId === node.id)
      if (next === 'none') {
        if (body) commands.push({ op: 'removeBody', targetId: node.id })
      } else if (!body)
        commands.push({ op: 'body', body: { targetId: node.id, type: next, colliders: [fit(s, node)] } })
      else if (body.type !== next)
        commands.push({
          op: 'body',
          body: {
            ...body,
            type: next,
            linearVelocity: [0, 0, 0],
            angularVelocity: [0, 0, 0],
            impulse: [0, 0, 0],
          },
        })
    }
    if (commands.length) void s.edit(commands, 'Change ' + commands.length + ' bodies')
  }
  if (!selected.length)
    return (
      <section className="block fields">
        <small>Select a part to assign its body. Choose two bodies to create a joint.</small>
      </section>
    )
  return (
    <section className="block fields">
      <strong className="physTarget" title={s.selected!.name}>
        <Box />
        {selected.length > 1 ? selected.length + ' selected' : s.selected!.name}
      </strong>
      <label className="pair">
        Body type
        <select value={mixed ? 'mixed' : type} onChange={(e) => change(e.target.value as BodyType | 'none')}>
          {mixed && (
            <option value="mixed" disabled>
              Mixed
            </option>
          )}
          <option value="none">None</option>
          <option value="fixed">Fixed</option>
          <option value="dynamic">Dynamic</option>
          <option value="kinematic">Kinematic</option>
        </select>
      </label>
      {selectedBodies.some((b) => !!b) && (
        <small>
          {mixed
            ? 'Type changes affect every selected part.'
            : type === 'fixed'
              ? 'Stays in place during simulation.'
              : type === 'kinematic'
                ? 'Follows authored motion and pushes dynamic bodies.'
                : 'The simulation drives position and rotation.'}
        </small>
      )}
    </section>
  )
}

function Properties({ body, node }: { body: PhysicsBody; node: SceneNode }) {
  const s = useStudio(),
    shapes = body.colliders,
    dynamic = body.type === 'dynamic'
  const [index, pick] = useState(0)
  const n = Math.min(index, shapes.length - 1)
  const shape = shapes[n]
  const update = (patch: Partial<PhysicsBodyInput>, label = 'Edit body') =>
    s.edit([{ op: 'body', body: { ...body, ...patch } }], label)
  const write = (c: ColliderInput) =>
    update({ colliders: shapes.map((o, i) => (i === n ? c : o)) }, 'Edit collider')
  const scalar = (
    key: 'mass' | 'friction' | 'restitution' | 'linearDamping' | 'angularDamping',
    label: string,
    max: number,
    min = 0,
  ) => (
    <div className="pair">
      {label}
      <NumberField
        label={label}
        value={body[key]}
        min={min}
        max={max}
        step={key === 'mass' ? 0.001 : 0.01}
        commit={(v) => update({ [key]: v })}
      />
    </div>
  )
  const vector = (key: 'linearVelocity' | 'angularVelocity' | 'impulse', label: string) => (
    <div>
      <small>{label}</small>
      <Vector label={label} value={body[key]} step={1} commit={(v) => update({ [key]: v })} />
    </div>
  )
  return (
    <>
      <Group title="Physical properties">
        {dynamic && scalar('mass', 'Mass · kg', 10000, 0.000001)}
        {scalar('friction', 'Friction', 5)}
        {scalar('restitution', 'Restitution', 1)}
        {dynamic && (
          <label className="tick">
            <input type="checkbox" checked={body.ccd} onChange={(e) => update({ ccd: e.target.checked })} />
            Continuous collisions
          </label>
        )}
      </Group>
      <Group
        title="Collision shapes"
        aside={
          <IconButton
            icon={CopyPlus}
            label="Add collider"
            onClick={async () => {
              if (await update({ colliders: [...shapes, fit(s, node, 'box')] }, 'Add collider'))
                pick(shapes.length)
            }}
          />
        }
      >
        <div className="copyRow">
          <select aria-label="Active collider" value={n} onChange={(e) => pick(+e.target.value)}>
            {shapes.map((c, i) => (
              <option value={i} key={i}>
                {i + 1} of {shapes.length} · {humanize(c.kind)}
              </option>
            ))}
          </select>
          <IconButton
            icon={Trash2}
            label="Remove collider"
            disabled={shapes.length < 2}
            onClick={() => update({ colliders: shapes.filter((_, i) => i !== n) }, 'Remove collider')}
          />
        </div>
        <label className="pair">
          Shape
          <select
            aria-label="Collision shape"
            value={shape.kind}
            onChange={(e) => write(fit(s, node, e.target.value as Collider['kind']))}
          >
            <option value="box">Box</option>
            <option value="sphere">Sphere</option>
            <option value="cylinder">Cylinder · Z</option>
            {body.type === 'fixed' && (node.geometry || node.sourceId) && (
              <option value="mesh">Static mesh</option>
            )}
          </select>
        </label>
        {shape.kind === 'mesh' ? (
          <small>Uses this solid’s triangles. Use boxes or cylinders for moving parts.</small>
        ) : (
          <>
            {shape.kind === 'box' ? (
              <div>
                <small>Dimensions · mm</small>
                <Vector
                  label="Collider size"
                  value={shape.size}
                  step={0.5}
                  commit={(size) => write({ ...shape, size })}
                />
              </div>
            ) : (
              <div className="pair">
                Radius · mm
                <NumberField
                  label="Collider radius"
                  min={0.01}
                  value={shape.radius}
                  step={0.2}
                  commit={(radius) => write({ ...shape, radius })}
                />
              </div>
            )}
            {shape.kind === 'cylinder' && (
              <div className="pair">
                Height · mm
                <NumberField
                  label="Collider height"
                  min={0.01}
                  value={shape.height}
                  step={0.2}
                  commit={(height) => write({ ...shape, height })}
                />
              </div>
            )}
            <div>
              <small>Local offset · mm</small>
              <Vector
                label="Collider offset"
                value={shape.offset}
                step={0.2}
                commit={(offset) => write({ ...shape, offset })}
              />
            </div>
            <div>
              <small>Local rotation · °</small>
              <Vector
                label="Collider rotation"
                value={shape.rotation}
                step={1}
                commit={(rotation) => write({ ...shape, rotation })}
              />
            </div>
            <button
              className="secondary"
              disabled={!node.geometry && !node.sourceId}
              onClick={() => write(fit(s, node, shape.kind))}
            >
              Refit to solid
            </button>
          </>
        )}
      </Group>
      {dynamic && (
        <Group title="Launch & damping" folded>
          {vector('linearVelocity', 'Velocity · mm/s')}
          {vector('angularVelocity', 'Spin · °/s')}
          {vector('impulse', 'Impulse · kg·mm/s')}
          {scalar('linearDamping', 'Linear drag', 100)}
          {scalar('angularDamping', 'Spin drag', 100)}
        </Group>
      )}
    </>
  )
}
function Joints() {
  const s = useStudio(),
    doc = s.doc,
    p = doc.physics!,
    ids = doc.selection
  const list = p.joints.filter((j) => !ids.length || ids.includes(j.a) || ids.includes(j.b))
  const [chosen, set] = useState('')
  const joint = list.find((j) => j.id === chosen) ?? list[0]
  const pair =
    ids.length === 2 &&
    ids.every((id) => p.bodies.some((b) => b.targetId === id)) &&
    p.bodies.some((b) => ids.includes(b.targetId) && b.type === 'dynamic')
  const link = async (kind: PhysicsJoint['kind']) => {
    const [a, b] = ids
    const matrices = worldMatrices(doc, evaluate(doc, 0, 0))
    const ma = matrices.get(a)!,
      mb = matrices.get(b)!
    const pivot = doc.nodes.find((n) => n.id === b)!.pivot
    const point = new Vector3(...pivot).applyMatrix4(mb)
    const anchorA = point.applyMatrix4(ma.clone().invert()).toArray() as Vec3
    const id = uid(kind)
    if (
      await s.edit([{ op: 'joint', joint: { id, kind, a, b, anchorA, anchorB: pivot } }], 'Connect ' + kind)
    )
      set(id)
  }
  const update = (patch: Partial<PhysicsJoint>) =>
    s.edit([{ op: 'joint', joint: { ...joint, ...patch } }], 'Edit ' + joint.kind)
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.name
  return (
    <Group
      title="Joints"
      folded={!list.length && !pair}
      key={+pair}
      aside={<small>{list.length} connected</small>}
    >
      {!pair ? (
        <small>Select two bodies, at least one dynamic, to connect them.</small>
      ) : (
        <>
          <div className="jointActions">
            <button className="secondary" onClick={() => link('hinge')}>
              <Link2 />
              Hinge
            </button>
            <button className="secondary" onClick={() => link('slider')}>
              <Link2 />
              Slider
            </button>
          </div>
          <small>Starts at the active pivot. Align both local axes.</small>
        </>
      )}
      {joint && (
        <>
          <div className="copyRow">
            <select aria-label="Joint" value={joint.id} onChange={(e) => set(e.target.value)}>
              {list.map((j) => (
                <option key={j.id} value={j.id}>
                  {humanize(j.kind)} · {name(j.a)} / {name(j.b)}
                </option>
              ))}
            </select>
            <IconButton
              icon={Trash2}
              label="Remove joint"
              onClick={() => s.edit([{ op: 'removeJoint', id: joint.id }], 'Remove joint')}
            />
          </div>
          {(['anchorA', 'anchorB', 'axis'] as const).map((key, i) => (
            <div key={key}>
              <small>{i === 2 ? 'Local axis' : 'Anchor · ' + name(i === 0 ? joint.a : joint.b)}</small>
              <Vector
                label={key}
                value={joint[key]}
                step={i === 2 ? 0.1 : 0.5}
                commit={(v) => update({ [key]: v })}
              />
            </div>
          ))}
          <label className="tick">
            <input
              type="checkbox"
              checked={!!joint.limits}
              onChange={(e) =>
                update({
                  limits: e.target.checked ? (joint.kind === 'hinge' ? [-90, 90] : [-10, 10]) : undefined,
                })
              }
            />
            Limit travel · {joint.kind === 'hinge' ? '°' : 'mm'}
          </label>
          {joint.limits && (
            <div className="tilePair">
              {joint.limits.map((value, i) => (
                <NumberField
                  key={i}
                  label={i ? 'Upper limit' : 'Lower limit'}
                  value={value}
                  commit={(v) => update({ limits: i ? [joint.limits![0], v] : [v, joint.limits![1]] })}
                />
              ))}
            </div>
          )}
        </>
      )}
    </Group>
  )
}
function Report() {
  const s = useStudio(),
    sim = s.simulation,
    d = s.doc
  const [offset, set] = useState(0)
  const [only, filter] = useState(false)
  const [focused, pick] = useState<number>()
  const r = sim.result
  if (!r) return null
  const names = new Map(d.nodes.map((n) => [n.id, n.name]))
  const contacts = r.contacts.filter(
    (c) => !only || !d.selection.length || d.selection.some((id) => id === c.a || id === c.b),
  )
  const start = Math.min(offset, Math.max(0, 8 * Math.floor((contacts.length - 1) / 8)))
  const page = contacts.slice(start, start + 8)
  const current = focused !== undefined ? contacts[focused] : undefined
  return (
    <Group
      title="Contacts"
      aside={
        <small>
          {r.contactCount} · {Math.round(r.ms)} ms
        </small>
      }
    >
      {r.warnings.map((w, i) => (
        <small key={i} className="warning">
          {w}
        </small>
      ))}
      {d.selection.length > 0 && (
        <label className="tick">
          <input
            type="checkbox"
            checked={only}
            onChange={(e) => {
              filter(e.target.checked)
              set(0)
              pick(undefined)
            }}
          />
          Only selected bodies
        </label>
      )}
      {!page.length && <small>No contacts recorded for this scope.</small>}
      {page.length > 0 && (
        <div className="contactTable">
          {page.map((c, i) => (
            <button
              key={i}
              aria-pressed={focused === i + start}
              onClick={() => {
                pick(i + start)
                s.view.control({ time: c.start, playing: false })
              }}
            >
              <span title={c.a + ' · ' + c.b}>
                {names.get(c.a)} / {names.get(c.b)}
              </span>
              <small>
                {short(c.start, 3)}–{short(c.end, 3)} s
              </small>
            </button>
          ))}
        </div>
      )}
      {current && (
        <small>
          Colliders {current.colliderA + 1} and {current.colliderB + 1}
          {current.point ? ' · ' + current.point.map((n) => short(n, 2)).join(', ') + ' mm' : ''}
        </small>
      )}
      {contacts.length > 8 && (
        <div className="row">
          <button
            onClick={() => {
              set(start - 8)
              pick(undefined)
            }}
            disabled={!start}
          >
            Earlier
          </button>
          <small>
            {start + 1}–{start + page.length} / {contacts.length}
          </small>
          <button
            onClick={() => {
              set(start + 8)
              pick(undefined)
            }}
            disabled={start + 8 >= contacts.length}
          >
            Later
          </button>
        </div>
      )}
      {r.truncated && <small>Showing the first 2,048 contacts.</small>}
      {r.states
        .filter((st) => d.selection.includes(st.targetId))
        .slice(0, 5)
        .map((st) => (
          <div key={st.targetId}>
            <small>{names.get(st.targetId)} · final position</small>
            <br />
            {st.position.map((n) => short(n, 2)).join(', ')} mm
          </div>
        ))}
    </Group>
  )
}

function SimControls() {
  const s = useStudio(),
    doc = s.doc,
    sim = s.simulation,
    p = doc.physics,
    v = usePlayback()
  const run = (q: SimRequest) => s.run(() => sim.control(q, s.stamp))
  const dynamic = p?.bodies.filter((b) => b.type === 'dynamic').length ?? 0
  const recording = sim.scene().physics?.bake
  const active = p?.enabled && dynamic > 0 && !sim.busy
  const preview = sim.previewing
  const status = sim.busy ? 'Running' : preview ? 'Preview' : recording ? 'Baked' : 'Initial pose'
  const toggle = () =>
    s.edit(
      [{ op: 'physics', patch: { enabled: !p?.enabled } }],
      p?.enabled ? 'Disable physics' : 'Enable physics',
    )
  return (
    <section className="block fields world">
      <div className="row">
        <strong>
          <Activity />
          Physics world
        </strong>
        <input aria-label="Enable physics" type="checkbox" checked={!!p?.enabled} onChange={toggle} />
      </div>
      {!p?.enabled ? (
        <small>
          Enable gravity and contacts. Run from the authored pose, inspect the result, then bake it for
          export.
        </small>
      ) : (
        <>
          <div className="row">
            <small>
              {p.bodies.length} bodies · {dynamic} dynamic · {p.hz} Hz
            </small>
            <b>{status}</b>
          </div>
          <div className="simTransport">
            {sim.busy ? (
              <button className="secondary" onClick={() => run({ action: 'cancel' })}>
                <LoaderCircle className="spin" />
                Cancel
              </button>
            ) : (
              <button
                className="primary"
                disabled={!active}
                onClick={() => run({ action: 'run', play: true })}
              >
                <CirclePlay />
                Run
              </button>
            )}
            <IconButton
              label={v.playing ? 'Pause simulation' : 'Play simulation'}
              icon={v.playing ? Pause : Play}
              disabled={!recording || sim.busy}
              onClick={() => s.view.control({ playing: !v.playing })}
            />
            <IconButton
              label="Step"
              icon={StepForward}
              disabled={!active}
              onClick={() => run({ action: 'step' })}
            />
            <IconButton label="Reset" icon={RotateCcw} onClick={() => run({ action: 'reset' })} />
            <button
              className="secondary"
              disabled={!preview || sim.busy}
              onClick={() => run({ action: 'bake', previewId: sim.previewId })}
            >
              <Save />
              Bake
            </button>
          </div>
          {sim.busy && <progress value={sim.progress} max={1} />}
          {recording ? (
            <div className="row recorded">
              <small>
                {recording.steps} steps · {short(recording.steps / recording.hz, 3)} s ·{' '}
                {preview ? 'unsaved' : 'saved motion'}
              </small>
              {!!p.bake && !preview && (
                <IconButton icon={Trash2} label="Discard bake" onClick={() => run({ action: 'discard' })} />
              )}
            </div>
          ) : !dynamic ? (
            <small>Assign a dynamic body to run the scene.</small>
          ) : null}
          <label className="tick">
            <input
              type="checkbox"
              checked={s.view.showColliders}
              onChange={(e) => run({ action: 'overlay', visible: e.target.checked })}
            />
            Show colliders
          </label>
          {s.view.showColliders && (
            <label className="tick">
              <input
                type="checkbox"
                checked={s.view.selectedColliders}
                onChange={(e) => run({ action: 'overlay', visible: true, selectedOnly: e.target.checked })}
              />
              Limit outlines to selection
            </label>
          )}
          {recording && (
            <small>Editing bodies, their motion, gravity or duration clears the recording.</small>
          )}
        </>
      )}
    </section>
  )
}

export function PhysicsPanel() {
  const s = useStudio(),
    doc = s.doc,
    p = doc.physics,
    body = doc.selection.length === 1 ? p?.bodies.find((b) => b.targetId === s.selected?.id) : undefined
  return (
    <>
      <SimControls />
      {p && (
        <Group title="World settings" folded>
          <div>
            <small>Gravity · mm/s²</small>
            <Vector
              label="Gravity"
              value={p.gravity}
              step={10}
              commit={(gravity) => s.edit([{ op: 'physics', patch: { gravity } }], 'Set gravity')}
            />
          </div>
          <label className="pair">
            Fixed rate
            <select
              value={p.hz}
              onChange={(e) =>
                s.edit(
                  [{ op: 'physics', patch: { hz: +e.target.value as 60 | 120 | 240 } }],
                  'Change simulation rate',
                )
              }
            >
              {[60, 120, 240].map((n) => (
                <option key={n} value={n}>
                  {n} Hz
                </option>
              ))}
            </select>
          </label>
        </Group>
      )}
      <BodyAssignment />
      <Report key={JSON.stringify([doc.selection, s.simulation.previewId])} />
      {body && <Properties node={s.selected!} body={body} />}
      {p && <Joints />}
      {!!p?.bodies.length && (
        <Group title="Bodies" folded={!!body} aside={<small>{p.bodies.length} in world</small>}>
          <div className="contactTable">
            {p.bodies.map((b) => (
              <button
                key={b.targetId}
                aria-pressed={doc.selection.includes(b.targetId)}
                onClick={(e) => s.select(b.targetId, e.shiftKey || e.ctrlKey || e.metaKey)}
              >
                <span>{doc.nodes.find((n) => n.id === b.targetId)?.name}</span>
                <small>{humanize(b.type)}</small>
                <ChevronRight />
              </button>
            ))}
          </div>
        </Group>
      )}
    </>
  )
}
