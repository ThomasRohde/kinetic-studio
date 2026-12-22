import { useState } from 'react'
import { NumberField } from '../../ui/controls'
import { Branches, TreeColours } from './Directing'
import { styleFamily, specimenRecipe } from './scatter'
import { treeSchema, type Terrain, type TreeFamily, type SpeciesStyle } from './schema'

type Props = { terrain: Terrain; busy: boolean; onChange: (terrain: Terrain) => unknown }
const families = {
  birch: 'Silver birch',
  pine: 'Scots pine',
  oak: 'English oak',
}
const controls = [
  ['crown', 'Crown', 0.15, 2, 0.05, '×'],
  ['density', 'Foliage', 0, 2, 0.05, '×'],
  ['height', 'Height', 20, 60000, 100, 'mm'],
  ['diameter', 'Diameter', 1, 4500, 10, 'mm'],
  ['lean', 'Lean', -30, 30, 1, '°'],
  ['taper', 'Taper', 0.25, 2.5, 0.05, ''],
  ['branches', 'Arms', 1, 48, 1, ''],
] as const

/** Work against one member of the shared geometry bank. A change to one
 * property must not bake the random branch angles or a seasonal palette. */
export default function FamilyEditor({ terrain: o, busy, onChange }: Props) {
  const [family, select] = useState<TreeFamily>('birch')
  const [variant, setVariant] = useState(0)
  const style = o.speciesStyles?.[family]
  const tree = treeSchema.parse(specimenRecipe(o, family, variant))
  const label = families[family]
  const update = (patch: SpeciesStyle | null) => onChange(styleFamily(o, family, patch))
  return (
    <fieldset className="lw-family" disabled={busy}>
      <label className="pair">
        Species
        <select
          aria-label="Shared tree species"
          value={family}
          onChange={(e) => select(e.target.value as TreeFamily)}
        >
          {(Object.keys(families) as TreeFamily[]).map((s) => (
            <option key={s} value={s}>
              {families[s]}
              {o.speciesStyles?.[s] ? ' · edited' : ''}
            </option>
          ))}
        </select>
      </label>
      <small>
        Changes apply to all adult {label.toLowerCase()} trees, including pins. Planting sites stay fixed.
      </small>
      <label className="tick">
        <input
          type="checkbox"
          checked={style?.seed !== undefined}
          onChange={(e) => update({ seed: e.target.checked ? o.seed : undefined })}
        />
        Separate shape seed
      </label>
      {style?.seed !== undefined && (
        <label className="pair">
          Seed
          <NumberField
            label={label + ' shape seed'}
            value={style.seed}
            min={0}
            max={2147483647}
            commit={(v) => update({ seed: Math.round(v) })}
          />
        </label>
      )}
      {controls.map(([key, title, min, max, step, suffix]) => (
        <label className="pair" key={key}>
          {title}
          <NumberField
            label={label + ' ' + title.toLowerCase()}
            min={min}
            max={max}
            step={step}
            suffix={suffix}
            value={tree[key]}
            commit={(v) => update({ [key]: key === 'branches' ? Math.round(v) : v })}
          />
        </label>
      ))}
      <label className="pair">
        Leaf
        <select
          aria-label={label + ' leaf shape'}
          value={tree.leafShape}
          onChange={(e) => update({ leafShape: e.target.value as SpeciesStyle['leafShape'] })}
        >
          <option value="natural">Natural</option>
          <option value="round">Round</option>
          <option value="lance">Lance</option>
        </select>
      </label>
      <TreeColours tree={tree} onChange={({ bark, foliage }) => update({ bark, foliage })} />
      <details className="lw-brush-options">
        <summary>Shared branches · {tree.branchEdits.length} edited</summary>
        <small>Compare the three growth variants. An edit affects the same branch number in each.</small>
        <label className="pair">
          Diagram
          <select
            aria-label="Branch diagram variant"
            value={variant}
            onChange={(e) => setVariant(+e.target.value)}
          >
            {[0, 1, 2].map((n) => (
              <option key={n} value={n}>
                Variant {n + 1}
              </option>
            ))}
          </select>
        </label>
        <Branches key={family} tree={tree} onChange={({ branchEdits }) => update({ branchEdits })} />
      </details>
      {family === 'birch' && o.preset === 'industrial' && (
        <small>Track saplings inherit colours only. Their narrow profile protects the gap.</small>
      )}
      <button className="secondary" disabled={!style} onClick={() => update(null)}>
        Reset {label.toLowerCase()}
      </button>
    </fieldset>
  )
}
