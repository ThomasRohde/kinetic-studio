import { useEffect, useState } from 'react'
import { BookOpen, ImagePlus, Link2, Unlink, Copy, Images, SlidersHorizontal } from 'lucide-react'
import { paletteCounts } from '../surface/lab'
import { finishes as generated } from '../finishes/schema'
import { normalizedSurface } from '../render/surfaces/procedural'
import { isImage, type Material, type SceneNode, type ImageAsset } from '../core'
import { palette, localCopy, resolvedNode, resolvedMaterial } from '../core/materials'
import { standardSurface } from '../core/selection'
import { channels, type Channel } from '../surface/recipes'
import type { SurfaceEdit } from '../surface/author'
import { uid, type Studio } from '../studio'
import { Group, NumberField, IconButton, Slider } from './controls'
import { useStudio } from './state'

const finishes: [string, string, number, number][] = [
  ['Silver', '#c3d1db', 0.92, 0.26],
  ['Brass', '#f1b558', 0.89, 0.245],
  ['Copper', '#ce744a', 0.9, 0.28],
  ['Titanium', '#39465b', 0.85, 0.32],
  ['Enamel', '#16ac99', 0.25, 0.25],
  ['Cobalt', '#3159bb', 0.54, 0.25],
  ['Porcelain', '#f1eee8', 0, 0.28],
]
type Mapping = NonNullable<Material['mapping']>
const by = <T,>(nodes: SceneNode[], fn: (m: Material) => T) => {
  const values = nodes.map((n) => fn(n.material ?? standardSurface))
  const v = values.at(-1)!
  return { value: v, mixed: values.some((x) => x !== v) }
}
export function Thumb({ asset }: { asset?: ImageAsset }) {
  const s = useStudio()
  const [url, set] = useState<string>()
  useEffect(() => {
    if (!asset) return
    const u = URL.createObjectURL(s.assets.blob(asset))
    set(u)
    return () => URL.revokeObjectURL(u)
  }, [asset, s])
  return asset && url ? <img src={url} alt="" draggable={false} loading="lazy" /> : <ImagePlus />
}
export async function receive(s: Studio, files: File[], slot?: Channel, ids?: string[], replaceId?: string) {
  if (!files.length) return
  const { assets, reused } = await s.workshop.importImages(
    files.map((blob) => ({ blob, name: blob.name })),
    {
      ...s.stamp,
      expectedSelectionRevision: ids ? s.store.selectionRevision : undefined,
    },
    replaceId,
    slot && ids ? { slot, ids } : undefined,
  )
  const id = assets[0].id
  s.selectedImage = id
  if (!ids && !s.sheet) s.surfaces('images', id)
  else if (!ids && s.sheet === 'surfaces') {
    s.surfaceTab = 'images'
    s.notify()
  }
  s.message(
    reused === assets.length
      ? 'Reused existing image'
      : (replaceId ? 'Replaced ' : slot ? 'Mapped ' : 'Imported ') +
          (files.length === 1 ? assets[0].name : files.length + ' images'),
  )
  return id
}

export function listenForImages(s: Studio) {
  const incoming = (files?: FileList | null) => {
    if (!files?.length || s.loading || s.presenting || (s.sheet && s.sheet !== 'surfaces')) return
    if (!s.sheet && files.length === 1 && /\.(kinetic|json)$/i.test(files[0].name)) {
      void s.run(() => s.importFile(files[0]))
      return
    }
    const list = Array.from(files)
    if (!s.sheet && list.some((f) => f.type.startsWith('audio/') || /\.(wav|mp3)$/i.test(f.name))) {
      void s.run(async () => {
        if (list.some((f) => f.type.startsWith('image/')))
          throw Error('Drop recordings and images separately.')
        const { assets, reused } = await s.workshop.importAudio(
          list.map((blob) => ({ blob, name: blob.name })),
          s.stamp,
        )
        s.workshop.chooseAudio?.(assets[0].id)
        s.message(
          reused === assets.length
            ? 'Reused existing recording'
            : 'Imported ' + (assets.length === 1 ? assets[0].name : assets.length + ' recordings'),
        )
      })
      return
    }
    void s.run(() => receive(s, list))
  }
  const drag = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    if (event.type === 'drop') incoming(event.dataTransfer.files)
  }
  const paste = (event: ClipboardEvent) => {
    if (
      !event.clipboardData?.files.length ||
      (event.target as HTMLElement)?.closest?.('input,textarea,[contenteditable=true]')
    )
      return
    event.preventDefault()
    incoming(event.clipboardData.files)
  }
  window.addEventListener('dragover', drag)
  window.addEventListener('drop', drag)
  window.addEventListener('paste', paste)
  return () => {
    window.removeEventListener('paste', paste)
    window.removeEventListener('drop', drag)
    window.removeEventListener('dragover', drag)
  }
}

function MapRow({
  slot,
  nodes,
  patch,
}: {
  slot: Channel
  nodes: SceneNode[]
  patch: (p: SurfaceEdit) => unknown
}) {
  const s = useStudio(),
    list = s.doc.assets?.filter(isImage) ?? []
  const { value, mixed } = by(nodes, (m) => m.maps?.[slot])
  const [over, set] = useState(false)
  const selected = mixed ? undefined : list.find((a) => a.id === value)
  return (
    <div
      className={'mapRow' + (over ? ' dropping' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          set(true)
        }
      }}
      onDragLeave={() => set(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        set(false)
        void s.run(() =>
          receive(
            s,
            [...e.dataTransfer.files],
            slot,
            nodes.map((n) => n.id),
          ),
        )
      }}
    >
      <button
        aria-label={'Browse ' + channels[slot] + ' images'}
        className="thumb"
        title="Open image library or drop a file"
        onClick={() => s.surfaces('images', selected?.id, slot)}
      >
        <Thumb asset={selected} />
      </button>
      <span>{channels[slot]}</span>
      <select
        aria-label={channels[slot] + ' map'}
        value={mixed ? '$mixed' : (value ?? '')}
        onChange={(e) => {
          const id = e.target.value
          if (id === '$add') s.surfaces('images', undefined, slot)
          else patch({ maps: { [slot]: id || null } })
        }}
      >
        {mixed && (
          <option value="$mixed" disabled>
            Mixed
          </option>
        )}
        <option value="">None</option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        <option value="$add">Import image…</option>
      </select>
    </div>
  )
}
function MappingFields({ nodes, patch }: { nodes: SceneNode[]; patch: (p: SurfaceEdit) => unknown }) {
  const s = useStudio(),
    mapped = s.model.mapping(nodes.at(-1)!.id)
  const mode = by(nodes, (m) => m.mapping?.mode ?? 'box')
  const axis = by(nodes, (m) => m.mapping?.axis ?? 'z')
  const rotate = by(nodes, (m) => m.mapping?.rotation ?? 0)
  const mirror = by(nodes, (m) => m.mapping?.mirror ?? false)
  const uv = mode.value === 'uv'
  const change = (mapping: Partial<Mapping>) => patch({ mapping })
  const pair = (key: 'size' | 'offset', fallback: number, caption: string, step: number) => (
    <div className="pair">
      <span>{caption}</span>
      <div className="tilePair">
        {[0, 1].map((i) => {
          const v = by(nodes, (m) => m.mapping?.[key]?.[i] ?? fallback)
          return (
            <NumberField
              key={i}
              prefix={i ? 'V' : 'U'}
              label={'Texture ' + key + ' ' + (i ? 'V' : 'U')}
              {...v}
              step={step}
              min={key === 'size' ? 0.001 : undefined}
              commit={(next) => {
                // Mixed axes keep their independent values when editing the other one.
                const axis = i ? 'v' : 'u'
                if (nodes.length > 1 && by(nodes, (m) => m.mapping?.[key]?.[1 - i] ?? fallback).mixed) {
                  void s.edit(
                    nodes.map((n) => {
                      const pair: [number, number] = [...(n.material?.mapping?.[key] ?? [fallback, fallback])]
                      pair[i] = next
                      return {
                        op: 'update',
                        id: n.id,
                        patch: {
                          material: { mapping: { mode: 'box', ...n.material?.mapping, [key]: pair } },
                        },
                      }
                    }),
                    'Change ' + key + ' ' + axis,
                  )
                } else {
                  const pair: [number, number] = [
                    ...(nodes.at(-1)!.material?.mapping?.[key] ?? [fallback, fallback]),
                  ]
                  pair[i] = next
                  change({ [key]: pair })
                }
              }}
            />
          )
        })}
      </div>
    </div>
  )
  return (
    <>
      <label className="pair">
        Projection
        <select
          value={mode.mixed ? '' : mode.value}
          onChange={(e) => {
            const mode = e.target.value as Mapping['mode']
            change({ mode, ...(uv !== (mode === 'uv') ? { size: mode === 'uv' ? [1, 1] : [50, 50] } : {}) })
          }}
        >
          {mode.mixed && (
            <option value="" disabled>
              Mixed
            </option>
          )}
          <option value="box">Box</option>
          <option value="planar">Planar</option>
          <option value="cylindrical">Cylindrical</option>
          <option value="uv">Mesh UV</option>
        </select>
      </label>
      {!mode.mixed && (mode.value === 'cylindrical' || mode.value === 'planar') && (
        <div className="pair">
          Axis
          <div className="seg">
            {(['x', 'y', 'z'] as const).map((a) => (
              <button
                key={a}
                aria-pressed={!axis.mixed && axis.value === a}
                onClick={() => change({ axis: a })}
              >
                {a.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}
      {!mode.mixed && pair('size', uv ? 1 : 50, uv ? 'Span · UV' : 'Tile · mm', uv ? 0.05 : 1)}
      <div className="pair">
        Rotation
        <NumberField
          label="Texture rotation"
          {...rotate}
          step={1}
          suffix="°"
          commit={(rotation) => change({ rotation })}
        />
      </div>
      {pair('offset', 0, 'Offset · tile', 0.05)}
      <label className="tick">
        <input
          type="checkbox"
          ref={(el) => {
            if (el) el.indeterminate = mirror.mixed
          }}
          checked={mirror.value}
          onChange={(e) => change({ mirror: e.target.checked })}
        />
        Mirror alternate tiles
      </label>
      {mapped?.fallback && <small>Mesh has no UVs. Using box projection at 50 mm per unit.</small>}
      {mapped?.turns && (
        <small>
          Wrapped {mapped.turns.join(' × ')} around {mapped.circumference?.toFixed(2)} mm
        </small>
      )}
    </>
  )
}

export function MultiFinish({ nodes: parts }: { nodes: SceneNode[] }) {
  const s = useStudio(),
    doc = s.doc,
    nodes = parts.map((n) => resolvedNode(doc, n)),
    ids = nodes.map((n) => n.id)
  const m = nodes.at(-1)?.material ?? standardSurface
  const [sharedEdit, setShared] = useState(false)
  const [copy, setCopy] = useState('')
  const shared = m.shared && nodes.every((n) => n.material?.shared === m.shared) ? m.shared : undefined
  const catalog = palette(doc)
  const [name, setName] = useState('')
  const [unused, setUnused] = useState('')
  const inUse = paletteCounts(doc)
  const spare = [...catalog.keys()].filter((id) => !inUse.has(id))
  const sharing = shared ? (inUse.get(shared) ?? 0) : 0
  const choices = nodes.map((n) =>
    n.inheritMaterial ? '$follow' : (n.material?.shared ?? (n.material ? '$local' : '$native')),
  )
  const mode = choices.every((x) => x === choices[0]) ? choices[0] : ''
  function assign(value: string) {
    if (!value) return
    if (value === '$native') return s.edit([{ op: 'finish', ids, material: null }], 'Use Sculta finishes')
    if (value === '$local' || value === '$follow')
      return s.edit(
        ids.map((id) => ({
          op: 'update',
          id,
          patch: value === '$local' ? { materialId: null } : { inheritMaterial: true },
        })),
        value === '$local' ? 'Detach material' : 'Follow source material',
      )
    return s.edit([{ op: 'finish', ids, materialId: value }], 'Assign ' + value)
  }
  const selected = ids.join()
  useEffect(() => {
    setShared(false)
    setCopy('')
    setName('')
    setUnused('')
  }, [selected, shared])
  const patch = (patch: SurfaceEdit) =>
    s.run(() => s.workshop.apply({ ids, patch, editShared: !!shared && sharedEdit }))
  const color = (key: 'color' | 'emissive', label: string) => {
    const { value, mixed } = by(nodes, (m) => m[key] ?? (m.maps?.emissive ? '#ffffff' : '#000000'))
    const commit = (next: string) => {
      if (next && (mixed || next.toLowerCase() !== value.toLowerCase()))
        void patch({ [key]: next.startsWith('#') ? next : '#' + next })
    }
    return (
      <div className="pair">
        {label}
        <span className="color">
          <input
            type="color"
            aria-label={label + ' picker'}
            defaultValue={value}
            key={value + mixed + doc.revision}
            onBlur={(e) => {
              if (e.target.value.toLowerCase() !== value.toLowerCase()) commit(e.target.value)
            }}
          />
          <input
            type="text"
            key={value + mixed + doc.revision}
            aria-label={label + ' hex'}
            placeholder="Mixed"
            defaultValue={mixed ? '' : value}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = mixed ? '' : value
                e.currentTarget.blur()
              }
            }}
            onBlur={(e) => {
              commit(e.target.value)
              e.target.value = mixed ? '' : value
            }}
          />
        </span>
      </div>
    )
  }
  const scalar = (
    prop:
      | 'metalness'
      | 'roughness'
      | 'mapIntensity'
      | 'normalScale'
      | 'aoIntensity'
      | 'emissiveIntensity'
      | 'clearcoat'
      | 'clearcoatRoughness'
      | 'opacity'
      | 'transmission'
      | 'ior',
    label: string,
    fallback = 1,
    max = 1,
    min = 0,
  ) => {
    const v = by(nodes, (m) => m[prop] ?? fallback)
    return !v.mixed ? (
      <Slider label={label} value={v.value} min={min} max={max} commit={(n) => patch({ [prop]: n })} />
    ) : (
      <div className="pair">
        {label}
        <NumberField
          label={label}
          {...v}
          min={min}
          max={max}
          step={0.01}
          commit={(n) => patch({ [prop]: n })}
        />
      </div>
    )
  }
  const used = nodes.some((n) => Object.keys(n.material?.maps ?? {}).length > 0)
  const procedural = nodes.some((n) => !!n.material?.procedural)
  const mappingNodes = procedural
    ? nodes.map((n) => (n.material?.procedural ? { ...n, material: normalizedSurface(n.material) } : n))
    : nodes
  const mixed = by(nodes, (m) => m.color).mixed
  const original = doc.nodes.find((n) => n.id === copy)
  const source = original && resolvedNode(doc, original)
  return (
    <>
      <Group
        title="Material"
        aside={
          nodes.some((n) => n.material) ? (
            <button
              className="smallButton"
              onClick={() => s.edit([{ op: 'finish', ids, material: null }], 'Use source materials')}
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
              aria-label={label}
              title={label}
              aria-pressed={!mixed && m.color === color}
              style={{ backgroundColor: color }}
              onClick={() =>
                s.edit(
                  [{ op: 'finish', ids, material: { color, roughness, metalness } }],
                  label + ' on ' + ids.length + ' parts',
                )
              }
            />
          ))}
        </div>
        <div className="surfaceActions">
          <button className="secondary" onClick={() => s.surfaces()}>
            <BookOpen />
            Material library
          </button>
          <button className="secondary" onClick={() => s.surfaces('images')}>
            <Images />
            Images
          </button>
        </div>
        <label className="pair">
          Finish
          <select aria-label="Finish assignment" value={mode} onChange={(e) => assign(e.target.value)}>
            {!mode && <option value="">Mixed</option>}
            <option value="$native">From geometry</option>
            {nodes.every((n) => n.sourceId) && <option value="$follow">Follow source</option>}
            {nodes.some((n) => n.material) && (
              <option value="$local">{mode === '$local' ? 'Local' : 'Detach locally'}</option>
            )}
            {catalog.size > 0 && (
              <optgroup label="Shared materials">
                {[...catalog.keys()].map((id) => (
                  <option value={id} key={id}>
                    {id}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button className="secondary labShortcut" onClick={() => s.lab()}>
          <SlidersHorizontal /> <span>Surface lab</span>
          <small>{m.procedural ? generated[m.procedural.kind].name : 'Textures & wear'}</small>
        </button>
        {shared && (
          <label className="tick">
            <input type="checkbox" checked={sharedEdit} onChange={(e) => setShared(e.target.checked)} />
            Edit shared values on all {sharing} parts
          </label>
        )}
        {color('color', 'Base color')}
        {scalar('metalness', 'Metalness')}
        {scalar('roughness', 'Roughness')}
        <details className="surfaceMore">
          <summary>Coat, glass &amp; emission</summary>
          {scalar('clearcoat', 'Clearcoat', 0)}
          {scalar('clearcoatRoughness', 'Coat roughness', m.roughness * 0.5)}
          {scalar('opacity', 'Opacity')}
          {scalar('transmission', 'Transmission', 0)}
          {scalar('ior', 'IOR', 1.5, 2.333, 1)}
          {color('emissive', 'Emission')}
          {scalar('emissiveIntensity', 'Glow', 1, 16)}
        </details>
        <details className="surfaceMore">
          <summary>Copy or link material</summary>
          <div className="copyRow">
            <input
              aria-label="New material ID"
              placeholder="New material ID"
              maxLength={96}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="smallButton"
              disabled={!name || catalog.has(name)}
              title="Save the active finish and link the selection"
              onClick={() =>
                s.edit(
                  [
                    { op: 'material', id: name, material: localCopy(m)! },
                    { op: 'finish', ids, materialId: name },
                  ],
                  'Define ' + name,
                )
              }
            >
              Save &amp; link
            </button>
          </div>
          {spare.length > 0 && (
            <div className="copyRow">
              <select
                aria-label="Unused materials"
                value={unused}
                onChange={(e) => setUnused(e.target.value)}
              >
                <option value="">Unused materials…</option>
                {spare.map((id) => (
                  <option value={id} key={id}>
                    {id}
                  </option>
                ))}
              </select>
              <button
                className="smallButton"
                disabled={!spare.includes(unused)}
                onClick={() => s.edit([{ op: 'removeMaterial', id: unused }], 'Remove ' + unused)}
              >
                Remove
              </button>
            </div>
          )}
          <div className="copyRow">
            <select
              aria-label="Material source"
              value={source ? copy : ''}
              onChange={(e) => setCopy(e.target.value)}
            >
              <option value="">Choose a source…</option>
              {doc.nodes
                .filter((n) => (n.sourceId || n.geometry) && resolvedMaterial(doc, n))
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
            <IconButton
              icon={Copy}
              label="Copy material"
              disabled={!source?.material}
              onClick={() => s.run(() => s.workshop.apply({ ids, copyFrom: copy }))}
            />
            <IconButton
              icon={Link2}
              label="Share material with source"
              disabled={!source?.material}
              onClick={() =>
                s.run(() =>
                  s.workshop.apply({
                    ids: [...new Set([...ids, copy])],
                    copyFrom: copy,
                    shareAs: source?.material?.shared ?? uid('finish'),
                  }),
                )
              }
            />
          </div>
          {shared && (
            <button
              className="secondary"
              onClick={() => s.run(() => s.workshop.apply({ ids, copyFrom: ids[0] }))}
            >
              <Unlink />
              Detach selection
            </button>
          )}
        </details>
      </Group>
      <Group
        title="Texture maps"
        folded={!used}
        key={used ? 'mapped' : 'plain'}
        aside={
          <IconButton icon={Images} label="Browse project images" onClick={() => s.surfaces('images')} />
        }
      >
        {(Object.keys(channels) as Channel[]).map((slot) => (
          <MapRow key={slot} slot={slot} nodes={nodes} patch={patch} />
        ))}
        {nodes.some((n) => n.material?.maps?.baseColor) && scalar('mapIntensity', 'Image mix')}
        {nodes.some((n) => n.material?.maps?.normal) && scalar('normalScale', 'Relief', 1, 4)}
        {nodes.some((n) => n.material?.maps?.ao) && scalar('aoIntensity', 'AO strength')}
      </Group>
      {(used || procedural) && (
        <Group title="Mapping">
          {mappingNodes.some((n) => n.material?.mapping?.reliefMask) ? (
            <button className="secondary" onClick={() => s.lab()}>
              Edit projected wear in Surface lab
            </button>
          ) : (
            <MappingFields nodes={mappingNodes} patch={patch} />
          )}
        </Group>
      )}
    </>
  )
}
