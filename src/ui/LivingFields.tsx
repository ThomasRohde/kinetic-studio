import { lazy, Suspense, useState, useMemo } from 'react'
import { z } from 'zod'
import type { SceneNode, Vec3 } from '../core'
import { isModel } from '../core'
import { uid } from '../studio'
import { definitions, type Character } from '../living/characters'
import { climateSchema, recipes, type Living, windAt } from '../living/schema'
import { groundRecipe } from '../living/nature/schema'
import { linkFor } from '../living/runtime'
import { Group, NumberField, Vector } from './controls'
import { useStudio, usePlayback, humanize, short } from './state'
import './living.css'

const TreeControls = lazy(() =>
  import('../living/nature/Directing').then((m) => ({ default: m.TreeControls })),
)
const HerdControls = lazy(() =>
  import('../living/nature/Directing').then((m) => ({ default: m.HerdControls })),
)
const AnimalControls = lazy(() =>
  import('../living/nature/Directing').then((m) => ({ default: m.AnimalControls })),
)
const TerrainBrush = lazy(() =>
  import('../living/nature/TerrainBrush').then((m) => ({ default: m.TerrainBrush })),
)
const JointControls = lazy(() =>
  import('../living/people/JointControls').then((m) => ({ default: m.JointControls })),
)
const RetargetControls = lazy(() =>
  import('../living/people/RetargetControls').then((m) => ({ default: m.RetargetControls })),
)
const Contacts = lazy(() => import('../living/people/PeopleControls').then((m) => ({ default: m.Contacts })))
const PeopleControls = lazy(() =>
  import('../living/people/PeopleControls').then((m) => ({ default: m.PeopleControls })),
)
type Field = { type?: string; enum?: string[]; minimum?: number; maximum?: number; default?: unknown }
const fields = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { io: 'input' }).properties as Record<string, Field>
const layout: Record<Living['kind'], string[][]> = {
  person: [
    ['Character', 'action', 'rig', 'height', 'stance', 'build', 'showRig'],
    ['Proportions', 'shoulders', 'torso', 'arms', 'legs', 'head', 'face', 'jaw', 'nose', 'cheeks'],
    ['Workwear', 'suit', 'jacket', 'boots', 'gloves', 'helmet', 'helmetColor', 'tool', 'fit'],
    ['Face & hands', 'skin', 'eyes', 'hair', 'hairstyle', 'expression', 'curl', 'variation', 'mirror', 'ik'],
    ['Movement', 'speed', 'offset', 'stride', 'inPlace', 'seed'],
  ],
  mechanism: [['Mechanism', 'kind', 'valveOffset', 'angle', 'railHeight', 'hoistTime']],
  tree: [
    ['Growth', 'species', 'height', 'diameter', 'age', 'season', 'seed', 'quality'],
    ['Crown', 'crown', 'density', 'leafShape', 'lean', 'taper', 'branches', 'windResponse'],
  ],
  terrain: [
    ['Landscape', 'preset', 'width', 'depth', 'relief', 'slope', 'season', 'seed', 'quality'],
    ['Planting', 'trees', 'groundCover', 'rocks', 'spacing', 'pathWidth', 'windResponse'],
    ['Landform', 'smoothing', 'levelWidth', 'levelDepth'],
  ],
  herd: [
    ['Population', 'species', 'count', 'hero', 'seed', 'quality'],
    [
      'Movement',
      'distance',
      'duration',
      'spread',
      'response',
      'synchronized',
      'showContacts',
      'showTrails',
      'hoofOffset',
    ],
  ],
  animal: [
    ['Animal', 'species', 'motion', 'scale', 'quality', 'seed'],
    ['Movement', 'distance', 'duration', 'takeoff', 'climb', 'showContacts', 'showTrails', 'hoofOffset'],
  ],
  model: [
    ['Playback', 'speed', 'loop', 'offset', 'start', 'end'],
    ['Placement', 'scale', 'ground'],
  ],
}
function Control({
  name,
  value,
  field,
  set,
}: {
  name: string
  value: unknown
  field: Field
  set: (v: unknown) => void
}) {
  const label = humanize(name)
  const unit =
    /^(height|diameter|stance|valveOffset|railHeight|stride|width|depth|relief|spacing|distance|climb|pathWidth|levelWidth|levelDepth|hoofOffset)$/.test(
      name,
    )
      ? 'mm'
      : /^(angle|slope|direction|lean)$/.test(name)
        ? '°'
        : /^(duration|takeoff|start|end|offset|hoistTime)$/.test(name)
          ? 's'
          : undefined
  if (field.enum)
    return (
      <label className="pair">
        {label}
        <select aria-label={label} value={String(value)} onChange={(e) => set(e.target.value)}>
          {field.enum.map((k) => (
            <option key={k} value={k}>
              {humanize(k)}
            </option>
          ))}
        </select>
      </label>
    )
  if (typeof value === 'boolean')
    return (
      <label className="tick">
        <input type="checkbox" checked={value} onChange={(e) => set(e.target.checked)} />
        {label}
      </label>
    )
  if (typeof value === 'string' && value.startsWith('#'))
    return (
      <label className="pair">
        {label}
        <input
          type="color"
          defaultValue={value}
          key={value}
          onBlur={(e) => {
            if (e.target.value !== value) set(e.target.value)
          }}
        />
      </label>
    )
  if (typeof value === 'number')
    return (
      <label className="pair">
        {label}
        <NumberField
          value={value}
          label={label}
          min={field.minimum}
          max={field.maximum}
          step={field.type === 'integer' || unit === 'mm' ? 1 : unit === '°' ? 1 : 0.05}
          suffix={unit}
          commit={set}
        />
      </label>
    )
  return null
}
export function Weather() {
  const s = useStudio(),
    c = s.doc.climate ?? climateSchema.parse({}),
    schema = fields(climateSchema)
  const { time } = usePlayback()
  const save = (patch: Partial<typeof c>) =>
    s.edit([{ op: 'climate', climate: { ...c, ...patch } }], 'Change weather')
  return (
    <div className="lw-weather fields">
      <div className="lw-meter">
        <span style={{ transform: 'rotate(' + (c.direction + 180) + 'deg)' }}>↑</span>
        <strong>{windAt(c, time).toFixed(1)} m/s</strong> from {c.direction}° · {time.toFixed(2)} s
      </div>
      <div className="row">
        {[
          ['Calm', 0],
          ['Breeze', 3],
          ['Gusts', 9],
        ].map(([label, v]) => (
          <button key={label} className="secondary" onClick={() => save({ speed: Number(v), keys: [] })}>
            {label}
          </button>
        ))}
      </div>
      <label className="row">
        Horizon
        <select
          value={c.sky ?? 'studio'}
          aria-label="Weather horizon"
          onChange={(e) => save({ sky: e.target.value as typeof c.sky })}
        >
          <option value="studio">Studio</option>
          <option value="sky">Open sky</option>
          <option value="uplands">Wooded ridges</option>
        </select>
      </label>
      {c.sky && c.sky !== 'studio' && (
        <NumberField
          label="Cloud cover"
          prefix="Clouds"
          suffix="%"
          min={0}
          max={100}
          value={100 * (c.clouds ?? 0.52)}
          commit={(v) => save({ clouds: v / 100 })}
        />
      )}
      {['speed', 'direction', 'gust', 'mist'].map((k) => (
        <Control
          key={k}
          name={k}
          field={schema[k]}
          value={c[k as keyof typeof c]}
          set={(v) => save({ [k]: v })}
        />
      ))}
      <small>
        Direction is measured clockwise from north. Key speed at the playhead. Gusts vary the interpolated
        wind.
      </small>
      <button
        className="secondary"
        onClick={() =>
          save({
            keys: [...c.keys.filter((k) => Math.abs(k.time - time) > 0.0001), { time, speed: c.speed }].sort(
              (a, b) => a.time - b.time,
            ),
          })
        }
      >
        Key wind at {short(time)} s
      </button>
      {c.keys.map((k, i) => (
        <div className="row" key={k.time}>
          <button onClick={() => s.view.control({ time: k.time, playing: false })}>{short(k.time)} s</button>
          <NumberField
            label={'Wind ' + i}
            value={k.speed}
            min={0}
            max={35}
            suffix="m/s"
            commit={(v) => save({ keys: c.keys.map((p) => (p === k ? { ...p, speed: v } : p)) })}
          />
          <button onClick={() => save({ keys: c.keys.filter((p) => p !== k) })}>Remove</button>
        </div>
      ))}
    </div>
  )
}
function Rig({
  id,
  recipe,
  change,
}: {
  id: string
  recipe: Living
  change: (p: Record<string, unknown>) => unknown
}) {
  const s = useStudio()
  const [filter, search] = useState(''),
    [selected, pick] = useState(s.joint?.id === id ? s.joint.bone : ''),
    [page, move] = useState(0)
  const { time } = usePlayback()
  const bones: { name: string; parent: string }[] = []
  const actor = s.model.cast.get(id)
  actor?.frame.traverse((o) => {
    if (o.type === 'Bone')
      bones.push({
        name: o.userData.semantic ?? o.userData.sourceName ?? o.name,
        parent: o.parent?.userData.semantic ?? o.parent?.userData.sourceName ?? o.parent?.name ?? '',
      })
  })
  const shown = bones.filter((b) => b.name.toLowerCase().includes(filter.toLowerCase()))
  const options = recipe.kind === 'person' ? recipe.options : undefined
  const pose = options?.pose ?? []
  return (
    <>
      <input
        type="search"
        aria-label="Find a bone"
        placeholder={'Find a bone · ' + bones.length}
        value={filter}
        onChange={(e) => {
          search(e.target.value)
          move(0)
        }}
      />
      <div className="lw-rig">
        {shown.slice(page, page + 12).map((b, i) => (
          <button key={i} aria-pressed={selected === b.name} onClick={() => pick(b.name)}>
            {b.name}
            <small>{b.parent}</small>
          </button>
        ))}
      </div>
      <div className="row">
        <button disabled={page === 0} onClick={() => move(page - 12)}>
          Previous
        </button>
        {shown.length} bones
        <button disabled={page + 12 >= shown.length} onClick={() => move(page + 12)}>
          Next
        </button>
      </div>
      {selected && actor && (
        <Suspense fallback={<small>Inspecting joint…</small>}>
          <JointControls
            root={actor.instance.root}
            selected={selected}
            recipe={recipe}
            duration={s.doc.timeline.duration}
            time={time}
            link={linkFor(actor, s.model.cast)}
            onSeek={(t) => s.view.control({ time: t, playing: false })}
          />
        </Suspense>
      )}
      {selected &&
        options &&
        !/(Fold|Cuff|Grip|Sole|Roll|^Back$|Spanner|InstrumentCase|StormFlap_|ShoulderTag_|Ponytail_)/.test(
          selected,
        ) && (
          <>
            <small>{selected} · XYZ degrees</small>
            <Vector
              label="Joint rotation"
              value={pose.find((p) => p.bone === selected)?.rotation ?? [0, 0, 0]}
              commit={(rotation) =>
                change({ pose: [...pose.filter((p) => p.bone !== selected), { bone: selected, rotation }] })
              }
            />
            <button className="secondary" onClick={() => change({ pose: [] })}>
              Reset joint offsets
            </button>
          </>
        )}
    </>
  )
}
function Witness({ node }: { node: SceneNode }) {
  const s = useStudio(),
    { time } = usePlayback()
  const o = s.model.cast.get(node.id)
  if (!o) return null
  const pose = o.instance.inspect(time, linkFor(o, s.model.cast)) as {
    measurements?: Record<string, number>
    retarget?: { sockets?: { ankle: number }; skipped: string[]; method: string }
    contacts?: { joint: string; gap: number; angle: number; active: boolean; remedy?: string }[]
  }
  return (
    <div className="lw-readings">
      <small>Local pose · {time.toFixed(2)} s</small>
      {Object.entries(pose.measurements ?? {}).map(([k, v]) => (
        <div key={k}>
          {humanize(k)}
          <b>{short(v, 1)} mm</b>
        </div>
      ))}
      {pose.retarget && (
        <>
          <small>{pose.retarget.method}</small>
          {pose.retarget.sockets && (
            <div>
              Ankle above sole<b>{short(pose.retarget.sockets.ankle, 2)} mm</b>
            </div>
          )}
          {pose.retarget.skipped.length > 0 && (
            <small className="warn">Skipped chains · {pose.retarget.skipped.join(', ')}</small>
          )}
        </>
      )}
      {Array.isArray(pose.contacts) &&
        pose.contacts.map((c, i) => (
          <div key={i} title={c.remedy} data-error={c.active && (c.gap > 5 || c.angle > 5)}>
            {c.joint}
            <b>
              {c.active
                ? short(c.gap, 2) + ' mm' + (pose.retarget ? ' · ' + short(c.angle, 1) + '°' : '')
                : 'Free'}
            </b>
          </div>
        ))}
      <details>
        <summary>Pose report</summary>
        <pre>{JSON.stringify(pose, null, 2).slice(0, 6000)}</pre>
      </details>
    </div>
  )
}
function Planting({ node, r }: { node: SceneNode; r: Extract<Living, { kind: 'terrain' }> }) {
  const s = useStudio()
  const patch = (p: Partial<typeof r.options>) => ({ living: { ...r, options: { ...r.options, ...p } } })
  return (
    <Suspense fallback={<small>Mapping terrain…</small>}>
      <TerrainBrush
        terrain={r.options}
        onChange={(options) => s.patch(node.id, patch(options), 'Edit local planting')}
        onPromote={(id) =>
          s.run(async () => {
            const { promoteSpecimen } = await import('../living/nature/scatter')
            const item = promoteSpecimen(r.options, id),
              newId = uid('specimen')
            await s.store.apply(
              [
                { op: 'update', id: node.id, patch: patch({ overrides: item.overrides }) },
                {
                  op: 'create',
                  node: {
                    id: newId,
                    parentId: node.id,
                    name: humanize(item.tree.species ?? 'Tree'),
                    position: item.position as Vec3,
                    rotation: item.rotation as Vec3,
                    scale: item.scale as Vec3,
                    living: { kind: 'tree', options: recipes.tree.parse(item.tree) },
                  },
                },
                { op: 'select', ids: [newId] },
              ],
              { label: 'Promote ' + id, ...s.stamp },
            )
          })
        }
      />
    </Suspense>
  )
}
function FollowGround({
  node,
  r,
  change,
}: {
  node: SceneNode
  r: Living
  change: (p: Record<string, unknown>) => unknown
}) {
  const s = useStudio()
  if (r.kind !== 'animal' && r.kind !== 'herd' && r.kind !== 'person' && r.kind !== 'model') return null
  const terrain = s.doc.nodes.filter((n) => n.living?.kind === 'terrain')
  if (r.kind === 'model' && r.options.retarget) return null
  const walk = r.kind === 'model' ? r.options.traverse : undefined
  const current =
    r.kind === 'person' ? r.options.ground : r.kind === 'model' ? walk?.terrain : r.options.terrain
  if (!terrain.length && !current) return null
  const marker = s.model.cast.get(node.id)?.frame.matrixWorld
  const set = (ground?: typeof current) =>
    r.kind === 'model'
      ? change({
          traverse: ground
            ? { from: [0, 3500], to: [0, -3500], duration: 6, ...walk, terrain: ground }
            : undefined,
        })
      : change(r.kind === 'person' ? { ground } : { terrain: ground })
  return (
    <Group title="Ground contact" folded>
      <small>
        Copy the ground shape at the same origin. Match again after reshaping. The actor keeps an independent
        copy.
      </small>
      {terrain.map((n) => {
        const other = s.model.cast.get(n.id)?.frame.matrixWorld
        const aligned = marker && other && marker.equals(other)
        const next = groundRecipe((n.living as Extract<Living, { kind: 'terrain' }>).options)
        const same = JSON.stringify(current) === JSON.stringify(next)
        return (
          <button key={n.id} className="secondary" disabled={!aligned || same} onClick={() => set(next)}>
            {same && aligned ? 'Matched' : aligned ? 'Match terrain' : 'Align origin first'} · {n.name}
          </button>
        )
      })}
      {current && (
        <button className="secondary" onClick={() => set()}>
          {walk ? 'Remove downhill path' : 'Use flat ground'}
        </button>
      )}
      {walk && (
        <>
          <small>Walk along the Y axis on the matched slope. Set other endpoints in Recipe.</small>
          {(['plant', 'showContacts', 'showTrails'] as const).map((field) => (
            <label className="tick" key={field}>
              <input
                type="checkbox"
                checked={walk[field] ?? field === 'plant'}
                onChange={(e) => change({ traverse: { ...walk, [field]: e.target.checked } })}
              />
              {field === 'plant' ? 'Plant hooves' : humanize(field)}
            </label>
          ))}
          <label className="pair">
            Duration
            <NumberField
              label="Walk duration"
              suffix="s"
              min={0.25}
              max={86400}
              step={0.25}
              value={walk.duration}
              commit={(duration) => change({ traverse: { ...walk, duration } })}
            />
          </label>
        </>
      )}
    </Group>
  )
}
function CharacterDefinition({ node, r }: { node: SceneNode; r: Character }) {
  const s = useStudio()
  const names = useMemo(() => definitions(s.doc), [s.doc])
  const [name, setName] = useState(node.name.slice(0, 64))
  const value = name.trim()
  const peers = names.get(r.definition ?? '') ?? []
  const adopt = (definition?: string) =>
    s.patch(
      node.id,
      { living: { ...r, definition } },
      definition ? 'Link character ' + definition : 'Make character independent',
    )
  return (
    <details className="castIdentity">
      <summary>
        {r.definition ? (
          <>
            <b>{r.definition}</b> · {peers.length} linked
          </>
        ) : (
          'Character definition'
        )}
      </summary>
      <small>
        Link body proportions, face, hair and eyes. Each placement keeps its own outfit, equipment and motion.
      </small>
      {!!names.size && (
        <label className="pair">
          Use body
          <select value={r.definition ?? ''} onChange={(e) => adopt(e.target.value || undefined)}>
            <option value="">Independent</option>
            {[...names].map(([key, rows]) => (
              <option key={key} value={key}>
                {key} · {rows.length}
              </option>
            ))}
          </select>
        </label>
      )}
      {!r.definition && (
        <>
          <label className="pair">
            New name
            <input
              aria-label="New definition name"
              maxLength={64}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button className="secondary" disabled={!value || names.has(value)} onClick={() => adopt(value)}>
            Define character
          </button>
          {names.has(value) && <small>Choose the existing name under Use body to join it.</small>}
        </>
      )}
      <button className="secondary" onClick={() => s.duplicate(node, true)}>
        Add linked variant
      </button>
      <small>
        New variants start at rest beside the original. Recheck reach and fit after changing size.
      </small>
      {peers.length > 1 && (
        <div className="castPeers">
          {peers
            .filter((p) => p.id !== node.id)
            .map((p) => (
              <button key={p.id} title={p.name} onClick={() => s.select(p.id)}>
                {p.name}
              </button>
            ))}
        </div>
      )}
      {r.definition && (
        <button className="secondary" onClick={() => adopt(undefined)}>
          Make independent
        </button>
      )}
    </details>
  )
}
function Performer({
  node,
  recipe,
}: {
  node: SceneNode
  recipe: Extract<Living, { kind: 'person' | 'mechanism' }>
}) {
  const s = useStudio(),
    { time } = usePlayback(),
    o = s.model.cast.get(node.id)
  const c = s.doc.climate
  const weather = useMemo(
    () =>
      c ? { direction: c.direction, key: JSON.stringify(c), sample: (v: number) => windAt(c, v) } : undefined,
    [c],
  )
  return (
    <Suspense fallback={<small>Opening rig…</small>}>
      <PeopleControls
        options={recipe.options}
        time={time}
        duration={s.doc.timeline.duration}
        link={o ? linkFor(o, s.model.cast) : undefined}
        weather={weather}
        onChange={(options) =>
          s.patch(node.id, { living: { ...recipe, options } as Living }, 'Edit ' + node.name)
        }
      />
    </Suspense>
  )
}
export function LivingFields({ node, recipe: r }: { node: SceneNode; recipe: Living }) {
  const s = useStudio()
  const [draft, set] = useState<string>(),
    [error, fail] = useState('')
  const change = (p: Record<string, unknown>) =>
    s.patch(node.id, { living: { ...r, options: { ...r.options, ...p } } as Living }, 'Edit ' + node.name)
  const motions = (species: unknown) =>
    species === 'raven' ? ['idle', 'fly'] : ['idle', 'walk', 'run', 'graze', 'journey']
  const schema = useMemo(() => fields(recipes[r.kind]), [r.kind])
  function fieldChange(k: string, v: unknown) {
    if (k === 'species' && r.kind === 'animal' && !motions(v).includes(r.options.motion))
      return change({ species: v, motion: 'idle' })
    return change({ [k]: v })
  }
  const opt: Record<string, unknown> = { ...r.options }
  const actor = s.model.cast.get(node.id)
  const retarget = r.kind === 'model' ? r.options.retarget : undefined
  const model =
    r.kind === 'model' ? s.doc.assets?.filter(isModel).find((a) => a.id === r.options.assetId) : undefined
  if (model)
    Object.assign(opt, {
      speed: opt.speed ?? 1,
      loop: opt.loop ?? true,
      start: opt.start ?? model.model.clips[Number(opt.clip ?? 0)]?.start,
      offset: opt.offset ?? 0,
      end: opt.end ?? model.model.clips[Number(opt.clip ?? 0)]?.end,
      scale: opt.scale ?? 1,
      ground: opt.ground ?? true,
    })
  return (
    <>
      {layout[r.kind].map(([title, ...keys], index) => (
        <Group title={title} key={title} folded={index > 0}>
          {!index && r.kind === 'person' && <CharacterDefinition key={node.id} node={node} r={r} />}
          {!index && model && (
            <>
              <small>
                {model.name} · {model.model.triangles.toLocaleString()} triangles
              </small>
              {retarget ? (
                <small>Driven by {humanize(retarget.action)}. Adjust the motion under Retarget motion.</small>
              ) : (
                <label className="pair">
                  Clip
                  <select
                    value={Number(opt.clip ?? (model.model.clips.length ? 0 : -1))}
                    onChange={(e) => change({ clip: +e.target.value, start: undefined, end: undefined })}
                  >
                    <option value={-1}>Rest pose</option>
                    {model.model.clips.map((c, i) => (
                      <option key={i} value={i}>
                        {c.name} • {short(c.duration)} s
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {!index && (r.kind === 'person' || (r.kind === 'model' && retarget?.sockets)) && (
            <label className="pair">
              Equipment
              <select
                value={r.mechanismId ?? ''}
                onChange={(e) =>
                  s.patch(node.id, { living: { ...r, mechanismId: e.target.value || undefined } })
                }
              >
                <option value="">Local targets</option>
                {s.doc.nodes
                  .filter((n) => n.living?.kind === 'mechanism')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name} · {n.living?.kind === 'mechanism' && humanize(n.living.options.kind)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {keys
            .filter(
              (k) =>
                schema[k] &&
                !(retarget && index === 0) &&
                !(
                  r.kind === 'mechanism' &&
                  k !== 'kind' &&
                  (k === 'hoistTime') !== (r.options.kind === 'hoist')
                ),
            )
            .map((k) => (
              <Control
                key={k}
                name={k}
                value={opt[k]}
                field={
                  k === 'motion' && r.kind === 'animal'
                    ? { ...schema[k], enum: motions(r.options.species) }
                    : schema[k]
                }
                set={(v) => fieldChange(k, v)}
              />
            ))}
        </Group>
      ))}
      {(r.kind === 'person' || r.kind === 'mechanism') && <Performer node={node} recipe={r} />}
      {r.kind === 'model' && model && model.model.joints.length > 0 && (
        <Suspense fallback={<small>Opening joint map…</small>}>
          <RetargetControls
            options={r.options}
            joints={model.model.joints}
            onChange={(options) =>
              s.patch(
                node.id,
                {
                  living: {
                    ...r,
                    options,
                    mechanismId: options.retarget?.sockets ? r.mechanismId : undefined,
                  },
                },
                'Retarget ' + node.name,
              )
            }
          />
        </Suspense>
      )}
      {r.kind === 'terrain' && (
        <Group title="Local planting" folded>
          <Planting node={node} r={r} />
        </Group>
      )}
      {actor && (r.kind === 'person' || retarget?.sockets) && (
        <Group title="Contact check" folded>
          <Suspense fallback={<small>Opening measurements…</small>}>
            <Contacts doc={s.doc} actor={actor} onSeek={(t) => s.view.control({ time: t, playing: false })} />
          </Suspense>
        </Group>
      )}
      <FollowGround node={node} r={r} change={change} />
      <Suspense fallback={<small>Opening controls…</small>}>
        {r.kind === 'tree' && (
          <TreeControls
            tree={r.options}
            onChange={(options) => s.patch(node.id, { living: { ...r, options } }, 'Edit ' + node.name)}
          />
        )}
        {r.kind === 'herd' && (
          <HerdControls
            herd={r.options}
            onChange={(options) => s.patch(node.id, { living: { ...r, options } }, 'Edit ' + node.name)}
          />
        )}
        {r.kind === 'animal' && (
          <AnimalControls
            animal={r.options}
            onChange={(options) => s.patch(node.id, { living: { ...r, options } }, 'Edit ' + node.name)}
          />
        )}{' '}
      </Suspense>
      {(r.kind === 'person' || r.kind === 'model' || r.kind === 'animal') && (
        <Group title="Rig" key={node.id + '-' + (s.joint?.pick ?? 0)} folded={s.joint?.id !== node.id}>
          <Rig recipe={r} id={node.id} change={change} />
        </Group>
      )}
      <Group title="Measurements" folded={r.kind !== 'person'}>
        <Witness node={node} />
      </Group>
      <Group title="Recipe" folded>
        <small>Advanced options · validated on apply</small>
        <textarea
          className="lw-json"
          aria-label="Living options"
          value={draft ?? JSON.stringify({ ...r.options, bake: undefined }, null, 2)}
          onChange={(e) => set(e.target.value)}
        />
        {error && <small role="alert">{error}</small>}
        <button
          className="secondary"
          onClick={async () => {
            try {
              const options = recipes[r.kind].parse(JSON.parse(draft ?? '{}'))
              if (await s.patch(node.id, { living: { ...r, options } as Living })) {
                set(undefined)
                fail('')
              }
            } catch (e) {
              fail(String(e).slice(0, 350))
            }
          }}
          disabled={!draft}
        >
          Apply options
        </button>
      </Group>
    </>
  )
}
