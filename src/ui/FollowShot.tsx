import { useId } from 'react'
import type { CameraShot, SceneDocument } from '../core'
import { NumberField, Vector } from './controls'

type Follow = NonNullable<CameraShot['follow']>
export function FollowShot({
  doc,
  follow,
  change,
}: {
  doc: SceneDocument
  follow?: Follow
  change: (f?: Follow) => void
}) {
  const list = useId()
  const subjects = follow?.ids.map((id) => doc.nodes.find((n) => n.id === id)) ?? []
  const canGroup = doc.selection.length > 0 && doc.selection.length <= 8
  const assign = (ids: string[]) =>
    change({
      ids,
      mode: ids.length > 1 ? 'group' : follow?.mode === 'group' ? 'dolly' : (follow?.mode ?? 'dolly'),
    })
  if (!doc.nodes.length) return null
  return (
    <details className="shotFollow" open={!!follow}>
      <summary>
        Track subject <small>{follow ? subjects.map((n) => n?.name).join(' · ') : 'Off'}</small>
      </summary>
      <div className="shotTime">
        <select
          aria-label="Track actor or mechanism"
          value={follow?.ids.length === 1 ? follow.ids[0] : ''}
          onChange={(e) => (e.target.value ? assign([e.target.value]) : change())}
        >
          <option value="">
            {follow && follow.ids.length > 1 ? subjects.length + ' subjects' : 'Choose actor…'}
          </option>
          {doc.nodes
            .filter((n) => n.living || follow?.ids.includes(n.id))
            .map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
        </select>
        <button
          disabled={!canGroup}
          onClick={() => assign(doc.selection)}
          title="Select one to eight parts or actors before opening Shots"
        >
          Use selection
        </button>
      </div>
      {!follow && (
        <small>
          Choose a living subject or select up to eight parts in the viewport before opening Shots.
        </small>
      )}
      {follow && (
        <>
          <div className="shotTime">
            <select
              aria-label="Tracking motion"
              value={follow.mode}
              onChange={(e) => change({ ...follow, mode: e.target.value as Follow['mode'] })}
            >
              <option value="dolly">Travel with</option>
              <option value="aim">Aim only</option>
              <option value="group">Fit group</option>
            </select>
            <select
              id={list}
              aria-label="Tracking anchor"
              value={follow.anchor ?? 'body'}
              onChange={(e) => change({ ...follow, anchor: e.target.value as Follow['anchor'] })}
            >
              <option value="body">Body</option>
              <option value="origin">Origin</option>
              {subjects.every((n) => n?.living?.kind === 'person') &&
                ['Head', 'Hips', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot'].map((j) => (
                  <option value={j} key={j}>
                    {j.replace(/(Left|Right)/, '$1 ')}
                  </option>
                ))}
              {subjects.every((n) => n?.living?.kind === 'mechanism') && (
                <option value="load">Load / wheel</option>
              )}
            </select>
          </div>
          <div className="shotVector">
            <small>Offset</small>
            <Vector
              label="Subject offset in world millimetres"
              value={follow.offset ?? [0, 0, 0]}
              commit={(offset) => change({ ...follow, offset })}
            />
          </div>
          {follow.mode === 'group' && (
            <NumberField
              label="Group padding per subject"
              prefix="Radius"
              suffix="mm"
              min={0}
              max={10000000}
              value={follow.radius ?? 0}
              step={25}
              commit={(r) => change({ ...follow, radius: r || undefined })}
            />
          )}
          <small>
            {follow.mode === 'aim'
              ? 'Eye holds its path.'
              : follow.mode === 'group'
                ? 'Group distance fits all anchors. Radius 0 uses body estimates.'
                : 'The eye travels with the anchor.'}{' '}
            Aim offset uses world mm.
          </small>
          <button onClick={() => change()}>Stop tracking</button>
        </>
      )}
    </details>
  )
}
