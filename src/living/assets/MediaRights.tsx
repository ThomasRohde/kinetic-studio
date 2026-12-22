import { useState } from 'react'
import { allDeliveries } from './catalog'
import { localSource } from './rights'
import { mediaSourceSchema, type Delivery, type MediaSource } from './schema'
import type { AudioAsset, ImageAsset } from '../../core/schema'
import { useStudio } from '../../ui/state'

type Media = AudioAsset | ImageAsset
const purposes: Record<Delivery, string> = {
  render: 'Rendered work',
  project: 'Editable projects',
  model: 'Reusable models',
  animation: 'Animation files',
  game: 'Game assets',
  app: 'App distribution',
}

export function MediaRights({
  asset,
  index,
  disabled,
  cancel,
  saved,
}: {
  asset: Media
  index: number
  disabled: boolean
  cancel: () => void
  saved: (projectId: string, revision: number) => void
}) {
  const studio = useStudio()
  const [stamp] = useState(studio.stamp)
  const [draft, setDraft] = useState<MediaSource>(
    () => asset.sources?.[index] ?? localSource(asset.name, asset.hash),
  )
  const [saving, setSaving] = useState(false)
  const [error, fail] = useState('')
  function update(patch: Partial<MediaSource>) {
    setDraft({ ...draft, ...patch })
    fail('')
  }
  async function save() {
    const originalHash = draft.originalHash.trim().toLowerCase()
    const derivatives = new Set(draft.derivatives)
    if (originalHash !== asset.hash) derivatives.add(asset.hash)
    derivatives.delete(originalHash)
    const result = mediaSourceSchema.safeParse({
      ...draft,
      originalHash,
      derivatives: [...derivatives],
      changes: draft.changes.map((line) => line.trim()).filter(Boolean),
    })
    if (!result.success) {
      const problem = result.error.issues[0]
      fail(
        problem.path[0] === 'originalHash'
          ? 'Use the 64 hexadecimal digits of the original SHA-256 digest.'
          : problem.path.join(' · ') + ' — ' + problem.message,
      )
      return
    }
    const sources = [...(asset.sources ?? [])]
    sources[index] = result.data
    setSaving(true)
    const ok = await studio.edit([{ op: 'asset', asset: { ...asset, sources } }], 'Edit media rights', stamp)
    setSaving(false)
    if (ok) saved(stamp.expectedProjectId, stamp.expectedRevision + 1)
    else fail('Could not save this declaration. Check the project and reopen Export if it changed.')
  }
  return (
    <div className="media-rights">
      <small>
        Source {index + 1} · Your declaration remains unverified. Keep private details out of public credit
        fields.
        {studio.doc.version < 5 && ' Saving upgrades this project to format 5.'}
      </small>
      <fieldset disabled={disabled || saving}>
        <label>
          Licence
          <select
            value={draft.license}
            onChange={(e) => {
              const license = e.target.value as MediaSource['license']
              update({
                license,
                allowed: license === 'restricted' || license === 'unknown' ? [] : [...allDeliveries],
              })
            }}
          >
            <option value="unknown">Unknown</option>
            <option value="original">My original work</option>
            <option value="CC0-1.0">CC0 1.0</option>
            <option value="CC-BY-4.0">CC BY 4.0</option>
            <option value="restricted">Limited uses</option>
          </select>
        </label>
        <label>
          Title
          <input maxLength={128} value={draft.title} onChange={(e) => update({ title: e.target.value })} />
        </label>
        <label>
          Creator
          <input
            maxLength={512}
            value={draft.creator}
            onChange={(e) => update({ creator: e.target.value })}
          />
        </label>
        <label>
          Provider
          <input
            maxLength={128}
            value={draft.provider}
            onChange={(e) => update({ provider: e.target.value })}
          />
        </label>
        <label>
          Date acquired
          <input type="date" value={draft.acquired} onChange={(e) => update({ acquired: e.target.value })} />
        </label>
        <label>
          Credit text
          <textarea
            rows={2}
            maxLength={1200}
            value={draft.attribution}
            onChange={(e) => update({ attribution: e.target.value })}
          />
        </label>
        <label>
          Changes, one per line
          <textarea
            rows={2}
            maxLength={8224}
            value={draft.changes.join('\n')}
            onChange={(e) => update({ changes: e.target.value.split('\n') })}
          />
        </label>
        <strong>Project records only</strong>
        <small>
          Source identifiers and these two links stay out of public reports. Add required links to the credits
          before sharing.
        </small>
        <label>
          Source identifier
          <input
            maxLength={256}
            value={draft.identifier}
            onChange={(e) => update({ identifier: e.target.value })}
          />
        </label>
        <label>
          Source URL
          <input maxLength={1024} value={draft.url} onChange={(e) => update({ url: e.target.value })} />
        </label>
        <label>
          Licence evidence
          <input
            maxLength={1024}
            value={draft.evidence}
            onChange={(e) => update({ evidence: e.target.value })}
          />
        </label>
        <details>
          <summary>Original and derivative hashes</summary>
          <small>Imported SHA-256 · {asset.hash}</small>
          <label>
            Original SHA-256
            <input
              maxLength={64}
              value={draft.originalHash}
              onChange={(e) => update({ originalHash: e.target.value })}
            />
          </label>
          <small>
            If different, the imported hash is recorded as a derivative. Describe the changes above.
          </small>
        </details>
        <strong>Permitted uses</strong>
        <div className="media-permissions">
          {allDeliveries.map((key) => (
            <label key={key}>
              <input
                type="checkbox"
                disabled={draft.license === 'unknown'}
                checked={draft.allowed.includes(key)}
                onChange={(event) =>
                  update({
                    allowed: event.target.checked
                      ? [...draft.allowed, key]
                      : draft.allowed.filter((x) => x !== key),
                  })
                }
              />
              {purposes[key]}
            </label>
          ))}
        </div>
      </fieldset>
      {error && <small role="alert">{error}</small>}
      <div className="row">
        <button className="secondary" disabled={saving} onClick={cancel}>
          Discard
        </button>
        <button className="primary" disabled={disabled || saving} onClick={() => void save()}>
          Save source
        </button>
      </div>
    </div>
  )
}
