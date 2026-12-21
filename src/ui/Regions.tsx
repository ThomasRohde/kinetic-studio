import { useState } from 'react'
import { RotateCcw, SlidersHorizontal, Paintbrush } from 'lucide-react'
import { palette, type SceneNode } from '../core'
import { resolvedShading, regionMaterial } from '../core/materials'
import { assemblyOwner } from '../core/assemblies'
import { regionAssignment, regionPatch } from '../surface/lab'
import { useStudio } from './state'
import { Group, IconButton, Slider } from './controls'
import './regions.css'

export function Shading({ node }: { node: SceneNode }) {
  const s = useStudio()
  const current = resolvedShading(s.doc, node)
  const mode = current?.mode ?? 'source'
  const value = node.sourceId && !node.shading ? 'inherit' : mode
  return (
    <div className="shadingFields">
      <label className="pair">
        Normals
        <select
          aria-label="Shading normals"
          value={value}
          onChange={(e) => {
            const choice = e.target.value
            s.patch(
              node.id,
              {
                shading:
                  choice === 'inherit'
                    ? null
                    : choice === 'smooth'
                      ? { mode: 'smooth', crease: current?.crease ?? 32 }
                      : { mode: choice as 'flat' | 'source' },
              },
              'Change shading',
            )
          }}
        >
          {node.sourceId && <option value="inherit">Follow source · {mode}</option>}
          <option value="source">As modelled</option>
          <option value="flat">Flat</option>
          <option value="smooth">Smooth</option>
        </select>
      </label>
      {mode === 'smooth' && (
        <Slider
          label="Crease"
          suffix="°"
          value={current?.crease ?? 32}
          step={1}
          max={180}
          commit={(crease) => s.patch(node.id, { shading: { mode: 'smooth', crease } }, 'Set crease angle')}
        />
      )}
    </div>
  )
}

export function Regions({ node }: { node: SceneNode }) {
  const s = useStudio()
  const parts = s.model.diagnostics(node.id)?.regions
  const [filter, search] = useState('')
  const [selected, choose] = useState<string>()
  const [offset, page] = useState(0)
  const doc = s.doc
  if (!parts?.length || (parts.length === 1 && !parts[0].materialId && !node.regions)) return null
  const rows = parts.filter(
    (r) =>
      !filter ||
      (
        r.part +
        ' ' +
        (r.materialId ?? r.native ?? '') +
        ' ' +
        (regionMaterial(doc, node, r.part, r.materialId)?.shared ?? '')
      )
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
  )
  const first = offset >= rows.length ? 0 : offset
  const shown = rows.slice(first, first + 40)
  const active = shown.find((p) => p.part === selected) ?? shown[0]
  const catalog = palette(doc)
  const region = active && { nodeId: node.id, part: active.part, sourceId: active.materialId }
  const link = active && regionAssignment(doc, node, active.part)
  const material = active && regionMaterial(doc, node, active.part, active.materialId)
  const assign = (materialId: string | null) =>
    s.edit([regionPatch(doc, region, materialId)], 'Assign ' + active.part)
  return (
    <Group title="Material regions" aside={<small>{parts.length}</small>}>
      {parts.length > 6 && (
        <input
          type="search"
          aria-label="Find material region"
          placeholder="Find part or finish"
          value={filter}
          onChange={(e) => {
            search(e.target.value)
            page(0)
          }}
        />
      )}
      {active ? (
        <>
          <div key={first} className="regionList scroll" role="group" aria-label="Named parts">
            {shown.map(({ part, materialId, native }, i) => {
              const m = regionMaterial(doc, node, part, materialId)
              const label = m?.shared ?? (m ? 'Local' : (native ?? 'Default'))
              return (
                <button
                  key={part + i}
                  aria-pressed={active.part === part}
                  onClick={() => choose(part)}
                  title={part + ' · ' + label}
                >
                  <i style={{ background: m?.color ?? 'var(--line)' }} />
                  <span>{part}</span>
                  <small>{label}</small>
                </button>
              )
            })}
          </div>
          {rows.length > 40 && (
            <div className="pair">
              <button className="secondary" disabled={!first} onClick={() => page(first - 40)}>
                Previous
              </button>
              <small>
                {first + 1}–{first + shown.length} of {rows.length}
              </small>
              <button
                className="secondary"
                disabled={first + 40 >= rows.length}
                onClick={() => page(first + 40)}
              >
                Next
              </button>
            </div>
          )}
          <div className="regionControl">
            <select
              aria-label={'Material for ' + active.part}
              value={link ?? ''}
              onChange={(e) => assign(e.target.value || null)}
            >
              <option value="">
                {assemblyOwner(doc, node.id)
                  ? 'From master'
                  : node.sourceId && node.inheritMaterial
                    ? 'Follow source'
                    : 'Automatic'}
              </option>
              {[...catalog.keys()].map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
            <IconButton
              icon={RotateCcw}
              label="Reset region assignment"
              disabled={!link}
              onClick={() => assign(null)}
            />
          </div>
          <button className="secondary" onClick={() => s.lab(region)}>
            {material ? <SlidersHorizontal /> : <Paintbrush />}{' '}
            {material ? 'Edit region finish' : 'Create region finish'}
          </button>
          <small className="regionInfo">
            {active.part} ·{' '}
            {material?.shared ?? (material ? 'Local finish' : (active.native ?? 'Sculta default'))}
            {active.materialId && active.materialId !== material?.shared
              ? ' · Source ' + active.materialId
              : ''}
          </small>
        </>
      ) : (
        <small>No matching regions</small>
      )}
    </Group>
  )
}
