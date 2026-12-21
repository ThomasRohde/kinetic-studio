import { useState } from 'react'
import { type Material, colorSchema, mapChannels, isImage } from '../core'
import { finishes, weatherStyles, resolveWeather, type Weather, type Procedural } from '../finishes/schema'
import { channels } from '../surface/recipes'
import { normalizedSurface } from '../render/surfaces/procedural'
import { generatedChannels, usesAtlas } from '../finishes/types'
import { useStudio, humanize } from './state'
import { Slider, NumberField, TextField } from './controls'
import { RefreshCw } from 'lucide-react'

function Paint({ label, value, commit }: { label: string; value: string; commit: (value: string) => void }) {
  const [invalid, set] = useState(false)
  const change = (x: string) => {
    const text = x.startsWith('#') ? x : '#' + x
    const result = colorSchema.safeParse(text)
    set(!result.success)
    if (result.success) commit(text)
  }
  return (
    <div className="labPair">
      {label}
      <span className="color">
        <input
          type="color"
          aria-label={label + ' picker'}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
        <TextField key={String(invalid)} value={value} label={label + ' hex'} commit={change} />
      </span>
      {invalid && <small role="alert">Use six hex digits.</small>}
    </div>
  )
}

type Mapping = NonNullable<Material['mapping']>
const layers = [
  'dust',
  'grime',
  'edgeWear',
  'chips',
  'scratches',
  'oxidation',
  'fade',
  'oil',
  'deposits',
] as const
const layerNames = [
  'Dust',
  'Grime',
  'Edge wear',
  'Paint chips',
  'Scratches',
  'Oxidation',
  'Fade',
  'Oil',
  'Deposits',
]
export function FinishFields({
  draft: m,
  set,
  scope,
  tab,
  onPreset,
}: {
  draft: Material
  set: (m: Material) => void
  scope: { box: number; planar: number }
  tab: 'Surface' | 'Age' | 'Mapping'
  onPreset: () => void
}) {
  const s = useStudio()
  const images = s.doc.assets?.filter(isImage) ?? []
  const recipe = m.procedural
  const p = recipe ?? { kind: 'plain' }
  const spec = finishes[p.kind]
  const mapping = normalizedSurface(m).mapping ?? { mode: 'box' }
  const modify = (patch: Partial<Material>) => set({ ...m, ...patch })
  const process = (patch: Partial<Procedural>) => modify({ procedural: { ...p, ...patch } })
  const wear = (patch: Partial<Weather>) => process({ weather: { ...p.weather, ...patch } })
  const weather = resolveWeather(p.weather)
  const uv = mapping.mode === 'uv'
  const atlas = usesAtlas(m)
  const bytes = generatedChannels(m).length * 4 * (atlas ? 6 : 1)
  const cover = (mode: 'box' | 'planar') => Math.ceil(Math.max(1, scope[mode] * 1.1))
  const size = mapping.size ?? (uv ? [1, 1] : [50, 50])
  const shift = mapping.offset ?? [0, 0]
  const project = (fields: Partial<Mapping>) => modify({ mapping: { ...mapping, ...fields } })
  const scalar = (
    property:
      | 'metalness'
      | 'roughness'
      | 'clearcoat'
      | 'clearcoatRoughness'
      | 'opacity'
      | 'ior'
      | 'transmission'
      | 'emissiveIntensity'
      | 'normalScale'
      | 'aoIntensity'
      | 'mapIntensity',
    label: string,
    fallback = 0,
    max = 1,
    min = 0,
  ) => (
    <Slider
      label={label}
      value={m[property] ?? fallback}
      max={max}
      min={min}
      commit={(v) => modify({ [property]: v })}
    />
  )
  return tab === 'Surface' ? (
    <>
      <div className="labSection">
        <h3>{recipe ? spec.name : 'Physical properties'}</h3>
        <Paint label="Base color" value={m.color} commit={(color) => modify({ color })} />
        {scalar('metalness', 'Metalness')}
        {scalar('roughness', 'Roughness')}
        <Slider label="Detail" value={p.detail ?? 1} max={2} commit={(detail) => process({ detail })} />
        <Slider label="Relief" value={p.relief ?? 1} max={2} commit={(relief) => process({ relief })} />
        <div className="labPair">
          <span>Seed</span>
          <div className="labTwin">
            <NumberField
              label="Surface seed"
              min={0}
              max={4294967295}
              value={p.seed ?? 1}
              step={1}
              commit={(n) => process({ seed: Math.round(n) })}
            />
            <button
              className="icon"
              title="Next seed"
              aria-label="Next seed"
              onClick={() => process({ seed: ((p.seed ?? 1) + 1) >>> 0 })}
            >
              <RefreshCw />
            </button>
          </div>
        </div>
        <label className="labPair">
          Resolution
          <select
            value={p.resolution ?? 256}
            onChange={(e) => process({ resolution: Number(e.target.value) as Procedural['resolution'] })}
          >
            {[128, 256, 512, 1024].map((v) => (
              <option key={v} value={v}>
                {v} px · {+((v * v * bytes) / 1048576).toFixed(2)} MiB
              </option>
            ))}
          </select>
        </label>
        {recipe && (
          <button
            className="smallButton"
            onClick={() => {
              const next = { ...m }
              delete next.procedural
              if (next.mapping?.reliefMask) next.mapping = { ...next.mapping, reliefMask: false }
              set(next)
            }}
          >
            Remove generated layers
          </button>
        )}
      </div>
      <div className="labSection">
        <h3>Coat, glass &amp; emission</h3>
        {scalar('clearcoat', 'Clearcoat')}
        {scalar('clearcoatRoughness', 'Coat roughness', m.roughness * 0.5)}
        {scalar('opacity', 'Opacity', 1)}
        {scalar('transmission', 'Transmission')}
        {scalar('ior', 'IOR', 1.5, 2.333, 1)}
        <Paint
          label="Emission"
          value={m.emissive ?? (m.maps?.emissive ? '#ffffff' : '#000000')}
          commit={(emissive) => modify({ emissive })}
        />
        {scalar('emissiveIntensity', 'Glow', 1, 16)}
      </div>
    </>
  ) : tab === 'Age' ? (
    <>
      <div className="labSection">
        <h3>Weathering</h3>
        <div className="seg">
          {weatherStyles.map((style) => (
            <button
              key={style}
              aria-pressed={weather.style === style}
              onClick={() => {
                process({ weather: { style } })
                onPreset()
              }}
            >
              {humanize(style)}
            </button>
          ))}
        </div>
        <Slider label="Age" value={weather.age} commit={(age) => wear({ age })} />
        <Slider label="Scale" value={weather.scale} min={0.25} max={4} commit={(scale) => wear({ scale })} />
        <Paint label="Deposit color" value={weather.color} commit={(color) => wear({ color })} />
        <Slider
          label="Distribution"
          value={weather.distribution}
          commit={(distribution) => wear({ distribution })}
        />
        <Slider
          label="Direction"
          suffix="°"
          value={weather.direction}
          min={-360}
          max={360}
          step={1}
          commit={(direction) => wear({ direction })}
        />
        <Slider
          label="Interaction"
          value={weather.interaction}
          commit={(interaction) => wear({ interaction })}
        />
      </div>
      <div className="labSection">
        <h3>Layers</h3>
        {layers.map((layer, i) => (
          <Slider
            key={layer}
            label={layerNames[i]}
            value={weather[layer]}
            commit={(v) => wear({ [layer]: v })}
          />
        ))}
        <small>
          Zero age keeps your layer settings. Presets replace all nine layers. Adjust surface detail with the
          seed on Surface.
        </small>
      </div>
    </>
  ) : (
    <>
      <div className="labSection">
        <h3>Texture placement</h3>
        <label className="labPair">
          Projection
          <select
            aria-label="Lab projection"
            value={mapping.mode}
            onChange={(e) => {
              const mode = e.target.value as Mapping['mode']
              project({
                mode,
                ...(mapping.reliefMask && (mode === 'planar' || mode === 'box')
                  ? {
                      offset: [0, 0] as [number, number],
                      size: [cover(mode), cover(mode)] as [number, number],
                    }
                  : { reliefMask: false }),
                ...(uv !== (mode === 'uv')
                  ? { size: mode === 'uv' ? [1, 1] : [spec.tileMm, spec.tileMm] }
                  : {}),
              })
            }}
          >
            <option value="box">Box</option>
            <option value="cylindrical">Cylindrical</option>
            <option value="planar">Planar</option>
            <option value="uv">Mesh UV</option>
          </select>
        </label>
        {(mapping.mode === 'cylindrical' || mapping.mode === 'planar') && (
          <label className="labPair">
            Axis
            <select
              value={mapping.axis ?? 'z'}
              onChange={(e) => project({ axis: e.target.value as Mapping['axis'] })}
            >
              {['x', 'y', 'z'].map((a) => (
                <option key={a} value={a}>
                  {a.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="labPair">
          <span>{uv ? 'Tile size' : 'Tile size · mm'}</span>
          <div className="labTwin">
            <NumberField
              label="Tile width"
              prefix="U"
              value={size[0]}
              min={0.001}
              commit={(n) => project({ size: [n, mapping.reliefMask ? n : size[1]] })}
            />
            {!mapping.reliefMask && (
              <NumberField
                label="Tile height"
                prefix="V"
                value={size[1]}
                min={0.001}
                commit={(n) => project({ size: [size[0], n] })}
              />
            )}
          </div>
        </div>
        {!atlas && (
          <div className="labPair">
            <span>Offset · tile</span>
            <div className="labTwin">
              <NumberField
                label="U offset"
                prefix="U"
                value={shift[0]}
                step={0.05}
                commit={(n) => project({ offset: [n, shift[1]] })}
              />
              <NumberField
                label="V offset"
                prefix="V"
                value={shift[1]}
                step={0.05}
                commit={(n) => project({ offset: [shift[0], n] })}
              />
            </div>
          </div>
        )}
        {!mapping.reliefMask && (
          <>
            <div className="labPair">
              <span>Rotation</span>
              <NumberField
                label="Tile rotation"
                value={mapping.rotation ?? 0}
                suffix="°"
                commit={(rotation) => project({ rotation })}
              />
            </div>
            <label className="tick">
              <input
                type="checkbox"
                checked={!!mapping.mirror}
                onChange={(e) => project({ mirror: e.target.checked })}
              />{' '}
              Mirror alternate tiles
            </label>
          </>
        )}
        {!!recipe && (
          <>
            <label className="tick">
              <input
                type="checkbox"
                checked={!!mapping.reliefMask}
                onChange={(e) => {
                  const mode = mapping.mode === 'planar' ? 'planar' : 'box'
                  const span = cover(mode)
                  project(
                    e.target.checked
                      ? {
                          mode,
                          axis: mapping.axis ?? 'z',
                          reliefMask: true,
                          mirror: false,
                          rotation: 0,
                          size: [span, span],
                          offset: [0, 0],
                        }
                      : { reliefMask: false },
                  )
                }}
              />{' '}
              Project wear from geometry
            </label>
            <small>
              {atlas
                ? 'Six depth views, centred on this part. Uses six times the pixels. Hidden surfaces share the outer mask.'
                : mapping.reliefMask
                  ? 'Square planar depth along the local axis. Keep the whole part in one tile. Occluded faces share the front mask.'
                  : 'Use local depth, edges and exposure. Choose Planar for one view or Box for six.'}
            </small>
          </>
        )}
      </div>
      <div className="labSection">
        <h3>Project images</h3>
        {images.length ? (
          mapChannels.map((k) => (
            <label key={k} className="labPair">
              {channels[k]}
              <select
                aria-label={channels[k] + ' image'}
                value={m.maps?.[k] ?? ''}
                onChange={(e) => {
                  const maps = { ...m.maps }
                  if (e.target.value) maps[k] = e.target.value
                  else delete maps[k]
                  modify({ maps: Object.keys(maps).length ? maps : undefined })
                }}
              >
                <option value="">None</option>
                {images.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          ))
        ) : (
          <small>Import images from the material library to combine them with generated layers.</small>
        )}
        {m.maps?.baseColor && scalar('mapIntensity', 'Image mix', 1)}
        {scalar('normalScale', 'Normal scale', recipe ? spec.normalScale : 1, 4)}
        {scalar('aoIntensity', 'AO strength', 1)}
      </div>
    </>
  )
}
