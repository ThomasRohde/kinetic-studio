import { deliveryReview, intendedUse } from '../living/delivery'
import { useStudio } from './state'

function saveText(name: string, data: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

export function DeliveryRights({ format, profile }: { format: string; profile?: unknown }) {
  const s = useStudio()
  const use = intendedUse(format, profile)
  if (!use || !s.doc.assets?.some((a) => 'model' in a)) return null
  const review = deliveryReview(s.doc, use)
  return (
    <details className="workPlan lw-licences" open={review.blocked}>
      <summary>
        Model rights ·{' '}
        {review.blocked
          ? use === 'project'
            ? 'Private backup only'
            : 'Check sources'
          : review.included + ' included'}
      </summary>
      <small>
        {review.visible} visible · {review.unused} hidden or unused · {use} delivery
      </small>
      {use === 'project' ? (
        <small>
          Backup retains all originals and their private metadata. Review sharing terms before sending this
          project.
        </small>
      ) : (
        <small>
          Only visible models are included. Hide a model or change its source in Living Worlds to exclude
          restricted bytes.
        </small>
      )}
      {review.manifest.assets.map((a) => (
        <div key={a.assetId}>
          <strong>{a.title}</strong>
          {a.sources.map((v, i) => (
            <small key={i}>
              {v.creator || 'Creator unrecorded'} · {v.license} ·{' '}
              {v.verified ? 'Catalog evidence' : 'Local declaration'}
            </small>
          ))}
        </div>
      ))}
      {!!review.included && (
        <div className="row">
          <button
            className="secondary"
            onClick={() => saveText('CREDITS.md', review.credits, 'text/markdown')}
          >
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
      )}
    </details>
  )
}
