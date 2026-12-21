import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { Studio } from '../studio'
import type { Vec3 } from '../core/schema'
import { Group, IconButton, NumberField, Vector } from '../ui/controls'
import { collisionKinds, semanticSchema, type Semantic } from './schema'

type Write = (patch: Partial<Semantic>) => unknown
type Shape = NonNullable<Semantic['proxies']>[number]
const zero: Vec3 = [0, 0, 0]

function Field({
  label,
  value,
  commit,
  roles = false,
}: {
  label: string
  value?: string
  commit: (v?: string) => unknown
  roles?: boolean
}) {
  const [draft, set] = useState<string>()
  return (
    <label className="pair">
      {label}
      <input
        type="text"
        list={roles ? 'gameRoles' : undefined}
        value={draft ?? value ?? ''}
        maxLength={128}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') set(undefined)
        }}
        onBlur={(e) => {
          const next = e.currentTarget.value.trim() || undefined
          if (next !== value) commit(next)
          set(undefined)
        }}
      />
    </label>
  )
}

function Manual({ studio, id, data, write }: { studio: Studio; id: string; data: Semantic; write: Write }) {
  const [selected, select] = useState(0)
  const shapes = data.proxies ?? []
  const index = Math.max(0, Math.min(shapes.length - 1, selected))
  const item = shapes[index]
  function create(kind: Shape['kind']): Shape {
    const diag = studio.model.diagnostics(id)
    const size = diag ? (diag.size.map((n) => Math.max(1e-5, n)) as Vec3) : ([10, 10, 10] as Vec3)
    const position = diag ? (diag.min.map((x, i) => (x + diag.max[i]) / 2) as Vec3) : zero
    if (kind === 'box') return { kind, size, position }
    if (kind === 'sphere') return { kind, position, radius: Math.max(...size) / 2 }
    const radius = Math.max(size[0], size[1]) / 2
    return kind === 'cylinder'
      ? { kind, radius, height: size[2], position }
      : { kind, radius, length: Math.max(1e-5, size[2] - 2 * radius), position }
  }
  function update(shape: Shape) {
    write({ proxies: shapes.map((m, i) => (i === index ? shape : m)) })
  }
  return (
    <div className="gameManual">
      <div className="row">
        {item ? (
          <select aria-label="Manual proxy" value={index} onChange={(e) => select(+e.target.value)}>
            {shapes.map((p, i) => (
              <option key={i} value={i}>
                {i + 1} · {p.kind}
              </option>
            ))}
          </select>
        ) : (
          <small>Use Physics shapes or add a proxy</small>
        )}
        <IconButton
          icon={Plus}
          label="Add local box proxy"
          disabled={shapes.length >= 32}
          onClick={() => {
            write({ proxies: [...shapes, create('box')] })
            select(shapes.length)
          }}
        />
        {item && (
          <IconButton
            icon={Trash2}
            label="Remove proxy"
            onClick={() =>
              write({ proxies: shapes.length === 1 ? undefined : shapes.filter((_, i) => i !== index) })
            }
          />
        )}
      </div>
      {item && (
        <>
          <label className="pair">
            Proxy shape
            <select
              value={item.kind}
              onChange={(e) =>
                update({
                  ...create(e.target.value as Shape['kind']),
                  position: item.position,
                  rotation: item.rotation,
                })
              }
            >
              {['box', 'sphere', 'capsule', 'cylinder'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {item.kind === 'box' ? (
            <>
              <small>Full size · mm</small>
              <Vector label="Proxy size" value={item.size} commit={(size) => update({ ...item, size })} />
            </>
          ) : (
            <>
              <div className="pair">
                Radius
                <NumberField
                  label="Proxy radius"
                  suffix="mm"
                  min={1e-5}
                  value={item.radius}
                  commit={(radius) => update({ ...item, radius })}
                />
              </div>
              {item.kind === 'capsule' && (
                <div className="pair">
                  Straight span
                  <NumberField
                    label="Proxy span"
                    suffix="mm"
                    min={1e-5}
                    value={item.length}
                    commit={(length) => update({ ...item, length })}
                  />
                </div>
              )}
              {item.kind === 'cylinder' && (
                <div className="pair">
                  Height
                  <NumberField
                    label="Proxy height"
                    suffix="mm"
                    min={1e-5}
                    value={item.height}
                    commit={(height) => update({ ...item, height })}
                  />
                </div>
              )}
            </>
          )}
          <small>Local offset · mm</small>
          <Vector
            label="Proxy offset"
            value={item.position ?? zero}
            commit={(position) => update({ ...item, position })}
          />
          <small>Rotation · XYZ degrees</small>
          <Vector
            label="Proxy rotation"
            value={item.rotation ?? zero}
            commit={(rotation) => update({ ...item, rotation })}
          />
        </>
      )}
    </div>
  )
}

function Custom({ data, write }: { data: Semantic; write: Write }) {
  const custom = data.custom ?? []
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [type, setType] = useState('text')
  const typed = type === 'flag' ? value === 'true' : type === 'number' ? Number(value) : value
  return (
    <details>
      <summary>Custom properties · {custom.length}</summary>
      {custom.map(({ key, value }) => (
        <div key={key} className="row customGameTag">
          <b>{key}</b>
          <span>{String(value)}</span>
          <IconButton
            label={'Remove property ' + key}
            icon={Trash2}
            onClick={() =>
              write({ custom: custom.length === 1 ? undefined : custom.filter((p) => p.key !== key) })
            }
          />
        </div>
      ))}
      <div className="row customGameTag">
        <input
          type="text"
          placeholder="Key"
          aria-label="Custom key"
          maxLength={96}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <select
          aria-label="Custom property type"
          value={type}
          onChange={(e) => {
            setType(e.target.value)
            setValue(e.target.value === 'flag' ? 'true' : '')
          }}
        >
          <option value="text">Text</option>
          <option value="number">Number</option>
          <option value="flag">Boolean</option>
        </select>
      </div>
      <div className="row customGameTag">
        {type === 'flag' ? (
          <select aria-label="Custom value" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        ) : (
          <input
            type={type}
            step={type === 'number' ? 'any' : undefined}
            placeholder="Value"
            aria-label="Custom value"
            maxLength={512}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        )}
        <IconButton
          icon={Plus}
          label="Add custom property"
          disabled={!key || !value || custom.length >= 32}
          onClick={() => {
            const next = [...custom, { key, value: typed }]
            if (write({ custom: next }) !== false) {
              setKey('')
              setValue(type === 'flag' ? 'true' : '')
            }
          }}
        />
      </div>
    </details>
  )
}

export function SemanticEditor({ studio, id }: { studio: Studio; id: string }) {
  const node = studio.doc.nodes.find((n) => n.id === id)
  if (!node) return null
  const data: Semantic = node.semantic ?? {}
  const write: Write = (patch) => {
    const entries = Object.entries({ ...data, ...patch }).filter(([, v]) => v !== undefined)
    const next = semanticSchema.safeParse(Object.fromEntries(entries))
    if (!next.success) {
      studio.message(next.error.issues[0]?.message ?? 'Invalid game property.', true)
      return false
    }
    void studio.patch(id, { semantic: entries.length ? next.data : null }, 'Edit game properties')
    return true
  }
  return (
    <Group title="Game properties" folded>
      <div className="gameProperties" key={id}>
        <Field label="Role" value={data.role} commit={(role) => write({ role })} roles />
        <datalist id="gameRoles">
          {[
            'Door',
            'Switch',
            'Seat',
            'Moving platform',
            'Maintenance access',
            'Audio anchor',
            'Camera anchor',
          ].map((role) => (
            <option key={role} value={role} />
          ))}
        </datalist>
        <Field
          label="Interaction ID"
          value={data.interactionId}
          commit={(interactionId) => write({ interactionId })}
        />
        <label className="pair">
          Keep separate
          <input
            type="checkbox"
            checked={!!data.independent}
            onChange={(e) => write({ independent: e.target.checked || undefined })}
          />
        </label>
        <label className="pair">
          Local point
          <input
            type="checkbox"
            checked={!!data.point}
            onChange={(e) => write({ point: e.target.checked ? zero : undefined })}
          />
        </label>
        {data.point && (
          <Vector label="Interaction point" value={data.point} commit={(point) => write({ point })} />
        )}
        <label className="pair">
          Joint axis
          <input
            type="checkbox"
            checked={!!data.jointAxis}
            onChange={(e) => write({ jointAxis: e.target.checked ? [0, 0, 1] : undefined })}
          />
        </label>
        {data.jointAxis && (
          <Vector label="Joint axis" value={data.jointAxis} commit={(jointAxis) => write({ jointAxis })} />
        )}
        <label className="pair">
          Distance detail
          <select
            value={data.lod ?? ''}
            onChange={(e) => write({ lod: (e.target.value as Semantic['lod']) || undefined })}
          >
            <option value="">Automatic</option>
            <option value="preserve">Always full</option>
            <option value="near">Near only</option>
            <option value="medium">Near + medium</option>
          </select>
        </label>
        <label className="pair">
          Collision
          <select
            value={data.collision ?? ''}
            onChange={(e) => write({ collision: (e.target.value as Semantic['collision']) || undefined })}
          >
            <option value="">Inherit</option>
            <option value="none">Exclude</option>
            {collisionKinds.map((k) => (
              <option key={k} value={k}>
                {k === 'mesh' ? 'Static mesh' : k[0].toUpperCase() + k.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <Field label="Category" value={data.category} commit={(category) => write({ category })} />
        {data.collision === 'manual' && <Manual studio={studio} id={id} data={data} write={write} />}
        <Custom data={data} write={write} />
      </div>
    </Group>
  )
}
