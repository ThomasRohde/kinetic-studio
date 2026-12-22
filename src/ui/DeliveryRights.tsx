import { useState } from 'react'
import { deliveryReview, intendedUse } from '../living/delivery'
import { MediaRights } from '../living/assets/MediaRights'
import '../living/assets/media-rights.css'
import { useStudio } from './state'

function saveText(name: string, data: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

export function RightsFiles({ review }: { review: ReturnType<typeof deliveryReview> }) {
  return (
    <div className="row">
      <button className="secondary" onClick={() => saveText('CREDITS.md', review.credits, 'text/markdown')}>
        Credits
      </button>
      <button
        className="secondary"
        onClick={() =>
          saveText('provenance.json', JSON.stringify(review.manifest, null, 2), 'application/json')
        }
      >
        Provenance
      </button>
    </div>
  )
}

interface Props {
  format: string
  profile?: unknown
  includeSound?: unknown
  disabled: boolean
  onEditing: (active: boolean) => void
  onSaved: (projectId: string, revision: number) => void
}

export function DeliveryRights({ format, profile, includeSound, disabled, onEditing, onSaved }: Props) {
  const s = useStudio()
  const [editor, setEditor] = useState<{ id: string; index: number }>()
  function edit(id?: string, index = 0) {
    setEditor(id ? { id, index } : undefined)
    onEditing(!!id)
  }
  const use = intendedUse(format, profile)
  if (!use || !s.doc.assets?.length) return null
  const review = deliveryReview(s.doc, use, { format, profile, includeSound })
  if (!review.included) return null
  const advisory = review.issues.length > 0
  return (
    <details className="workPlan lw-licences" open={review.blocked || !!editor}>
      <summary
        onClick={(event) => {
          if (editor) event.preventDefault()
        }}
      >
        Asset rights ·{' '}
        {review.blocked
          ? use === 'project'
            ? 'Private backup only'
            : 'Check sources'
          : review.included + ' included' + (advisory ? ' · Review' : '')}
      </summary>
      <small>
        {review.included} included · {review.excluded} excluded · {use} delivery
      </small>
      {use === 'project' ? (
        <small>
          Backup retains all originals and their private metadata. Review sharing terms before sending this
          project.
        </small>
      ) : (
        <small>
          Rights follow visible models, active maps and enabled recordings used by this output. Choose Project
          to review all originals.
        </small>
      )}
      {review.manifest.assets.map((a) => {
        const media = s.doc.assets?.find((asset) => asset.id === a.assetId)
        const editable = media && !('model' in media)
        const selected = editor && editor.id === a.assetId
        return (
          <div key={a.assetId} className="media-entry">
            <strong>
              {a.title} · {a.kind}
            </strong>
            {!a.sources.length && <small>No declaration</small>}
            {a.sources.map((v, i) => (
              <small key={i}>
                {v.creator || 'Creator unrecorded'} · {v.license} ·{' '}
                {v.verified && v.evidence ? (
                  <a href={v.evidence} target="_blank" rel="noopener noreferrer">
                    Reviewed evidence
                  </a>
                ) : (
                  'Unverified declaration'
                )}
                {editable && !v.verified && (
                  <button
                    className="secondary"
                    disabled={disabled || !!editor}
                    onClick={() => edit(a.assetId, i)}
                  >
                    Edit source {i + 1}
                  </button>
                )}
              </small>
            ))}
            {review.issues
              .filter((issue) => issue.assetId === a.assetId)
              .map((issue, i) => (
                <small key={i} role={issue.severity === 'block' ? 'alert' : undefined}>
                  {issue.reason} {issue.action}
                </small>
              ))}
            {editable && selected && (
              <MediaRights
                asset={media}
                index={editor.index}
                disabled={disabled}
                cancel={() => edit()}
                saved={(projectId, revision) => {
                  edit()
                  onSaved(projectId, revision)
                }}
              />
            )}
            {editable && !editor && (media.sources?.length ?? 0) < 16 && (
              <button
                className="secondary"
                disabled={disabled}
                onClick={() => edit(a.assetId, media.sources?.length)}
              >
                {a.sources.length ? 'Add another source' : 'Add source'}
              </button>
            )}
            {!editable && a.sources.some((source) => !source.verified) && (
              <small>Edit this model in Living Worlds → Rights.</small>
            )}
          </div>
        )
      })}
      {!editor && <RightsFiles review={review} />}
    </details>
  )
}
