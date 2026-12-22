import { useState } from 'react'
import { Slider } from '../../ui/controls'
import type { Person } from './schema'
import { fitReview } from './wardrobe'

type Props = { options: Person; onChange: (p: Person) => void }
export function WardrobeControls({ options: p, onChange }: Props) {
  const [preview, fit] = useState<number>()
  const person = preview === undefined ? p : { ...p, fit: preview }
  const review = fitReview(person)
  const paints = [
    ['tape', 'Safety tape'],
    ['trousers', 'Trousers'],
    ['gloveColor', 'Gloves'],
    ['bootColor', 'Boots'],
  ] as const
  return (
    <>
      <label className="pair">
        Fabric
        <select
          value={p.textile}
          aria-label="Fabric finish"
          onChange={(e) => onChange({ ...p, textile: e.target.value as Person['textile'] })}
        >
          <option value="canvas">Canvas</option>
          <option value="knit">Knit</option>
          <option value="waxed">Waxed</option>
        </select>
      </label>
      {paints.map(([id, label]) => {
        if ((id === 'gloveColor' && !p.gloves) || (id === 'bootColor' && !p.boots)) return null
        const color = p[id] ?? p.suit
        return (
          <label key={id} className="pair">
            {label}
            <input
              key={color}
              type="color"
              aria-label={label + ' colour'}
              defaultValue={color}
              onBlur={(e) => {
                if (color !== e.target.value) onChange({ ...p, [id]: e.target.value })
              }}
            />
          </label>
        )
      })}
      {p.trousers && (
        <button onClick={() => onChange({ ...p, trousers: undefined })}>Derive trousers from suit</button>
      )}
      <label className="pair">
        Grip
        <select
          aria-label="Grip shape"
          value={p.gripShape}
          onChange={(e) => onChange({ ...p, gripShape: e.target.value as Person['gripShape'] })}
        >
          <option value="round">Round handle</option>
          <option value="point">Point</option>
          <option value="pinch">Precision pinch</option>
        </select>
      </label>
      <label className="tick">
        <input
          type="checkbox"
          checked={p.handProp}
          onChange={(e) => onChange({ ...p, handProp: e.target.checked })}
        />
        Attach instrument case
      </label>
      {p.handProp && (
        <small>
          The right grip owns the case. Use the carry action for two hands, or check the left handle gap under
          Measurements.
        </small>
      )}
      <details>
        <summary>Coverage and attachments</summary>
        {Object.values(review.coverage).map((text) => (
          <p key={text}>{text}</p>
        ))}
        <small>
          {p.helmet ? 'The helmet masks the crown and hair. ' : ''}
          {p.jacket ? 'The jacket masks the top of the bib. ' : ''}
          {p.gloves ? 'The cuffs mask the wrist ends. ' : ''}
          Removing a layer restores its covered faces.
        </small>
      </details>
      <small>
        Preview seam margins before changing Fit. Negative space indicates overlap between the knee pads.
      </small>
      <Slider label="Fit preview" value={person.fit} min={0.96} max={1.12} step={0.001} live commit={fit} />
      <div className="lw-readings">
        <div>
          Shoulder overlap<b>{review.shoulderOverlap.toFixed(1)} mm</b>
        </div>
        <div>
          Cuff margin<b>{review.wristMargin.toFixed(1)} mm</b>
        </div>
        <div>
          Hem overlap<b>{review.hemOverlap.toFixed(1)} mm</b>
        </div>
        <div data-error={review.kneeSpace < 0}>
          Knee space<b>{review.kneeSpace.toFixed(1)} mm</b>
        </div>
      </div>
      {review.warnings.map((text) => (
        <small className="warn" key={text}>
          {text}
        </small>
      ))}
      {preview !== undefined && (
        <div className="row">
          <button
            className="secondary"
            onClick={() => {
              onChange(person)
              fit(undefined)
            }}
          >
            Apply fit
          </button>
          <button onClick={() => fit(undefined)}>Discard</button>
        </div>
      )}
    </>
  )
}
