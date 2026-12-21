import { useState, useEffect } from 'react'
import { ClipboardList, MapPin } from 'lucide-react'
import { SceneError } from '../core/errors'
import { type GeometryIssue, geometryIssues } from '../geometry/protocol'
import { profilesGuide } from '../geometry/profiles'
import { solidWork } from '../production/edits'
import { palette, type SceneDocument } from '../core'
import { readRegions } from '../geometry/regions'
import './source.css'

type Estimate = ReturnType<typeof solidWork>
type Reading = { text: string; scene: boolean; estimate?: Estimate; issues: GeometryIssue[]; error?: string }
export function reportedIssues(e: unknown): GeometryIssue[] {
  if (e instanceof SceneError && Array.isArray(e.details?.issues)) return e.details.issues
  return geometryIssues(e) ?? []
}

function analyze(doc: SceneDocument, text: string, scene: boolean): Reading {
  const result: Reading = { text, scene, issues: [] }
  try {
    result.estimate = solidWork({ kind: 'source', source: text, scene })
    result.issues = [...result.estimate.issues]
    for (const { id, line, column, offset, end } of readRegions(text)) {
      if (!palette(doc).has(id))
        result.issues.push({
          severity: 'error',
          code: 'missing_material',
          line,
          column,
          offset,
          end,
          message: 'Unknown project material “' + id + '”.',
          repair: 'Choose an existing shared material or define it before assigning it here.',
        })
      if (result.issues.length >= 12) break
    }
  } catch (e) {
    const issues = reportedIssues(e)
    if (issues.length) result.issues.push(...issues)
    else result.error = e instanceof Error ? e.message : 'Review the expression and validate it.'
  }
  return result
}
export function SourceAnalysis({
  doc,
  text,
  scene,
  kernel,
  jump,
}: {
  doc: SceneDocument
  text: string
  scene: boolean
  kernel: GeometryIssue[]
  jump: (i: GeometryIssue) => void
}) {
  const [values, set] = useState<Reading>()
  useEffect(() => {
    const timer = setTimeout(() => set(analyze(doc, text, scene)), 160)
    return () => clearTimeout(timer)
  }, [doc, text, scene])
  const reading = values?.scene === scene && values.text === text ? values : undefined
  const cost = reading?.estimate
  const issues = kernel.length ? kernel : (reading?.issues ?? [])
  const note = reading?.error ?? (cost && !cost.feasible && !issues.length ? cost.blockers[0] : undefined)
  return (
    <>
      <div className="sourceNumbers" aria-label="Source estimate">
        {cost ? (
          <>
            <span>
              <b>{cost.parts.toLocaleString()}</b> {cost.parts === 1 ? 'part' : 'parts'}
            </span>
            {cost.profilePoints > 0 && (
              <span>
                <b>{cost.profilePoints.toLocaleString()}</b> profile points
              </span>
            )}
            {cost.booleans > 0 && (
              <span>
                <b>{cost.booleans}</b> {cost.booleans === 1 ? 'boolean' : 'booleans'}
              </span>
            )}
            {cost.copies > 1 && (
              <span>
                <b>{cost.copies}</b> copies
              </span>
            )}
            <span>
              {cost.triangles !== null ? (
                <>
                  <b>
                    {cost.confidence === 'estimate' ? '≈ ' : ''}
                    {cost.triangles.toLocaleString()}
                  </b>{' '}
                  triangles
                </>
              ) : (
                'Triangle count needs modelling'
              )}
            </span>
            <span title="Expanded program size">
              <b>{cost.expandedSourceBytes.toLocaleString()}</b> bytes
            </span>
          </>
        ) : reading ? (
          <span>Check source</span>
        ) : (
          <span>Estimating…</span>
        )}
      </div>
      {note && <small className="warn">{note}</small>}
      {!!issues.length && (
        <div
          className="sourceIssues scroll"
          role={kernel.length ? 'alert' : 'group'}
          aria-label="Source diagnostics"
        >
          {issues.slice(0, 12).map((i, n) => (
            <button
              key={n}
              className={i.severity}
              onClick={() => jump(i)}
              title="Select source at this location"
            >
              <span>
                <MapPin />
                {i.line} · {i.column}
              </span>
              <span>
                <b>{i.message}</b> {i.repair}
              </span>
            </button>
          ))}
          {!!cost && cost.issueCount > 12 && (
            <small>Showing the first 12 of {cost.issueCount}. Resolve these to refresh.</small>
          )}
        </div>
      )}
    </>
  )
}

const guide = profilesGuide()
export function SourceHelp({ doc }: { doc: SceneDocument }) {
  const [open, show] = useState(false)
  const shared = [...palette(doc).keys()]
  return (
    <>
      <button className="secondary" aria-expanded={open} onClick={() => show(!open)}>
        <ClipboardList /> Profiles & materials
      </button>
      {open && (
        <div className="sourceGuide scroll">
          <strong>Reusable sections</strong>
          <p>{guide.syntax}</p>
          <code>{guide.geometry.source}</code>
          {guide.helpers.map((row) => (
            <p key={row}>{row}</p>
          ))}
          <strong>Named finishes</strong>
          <code>{'cover = box(24,18,4) | mat(materialId="' + (shared[0] ?? 'steel') + '")'}</code>
          <p>
            {shared.length
              ? 'Available finishes include ' + shared.slice(0, 10).join(', ') + '.'
              : 'Save a shared material in Surface lab before using its ID.'}{' '}
            Named region assignments in the inspector take priority over a whole-object finish, then source
            materials.
          </p>
          <button className="secondary" onClick={() => show(false)}>
            Close guide
          </button>
        </div>
      )}
    </>
  )
}
