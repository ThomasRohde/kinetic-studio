import type { Lighting } from '../../core/schema'
import { Group, NumberField, Slider } from '../../ui/controls'
import { defaults, type Rendering } from './settings'
import './quality.css'

type Props = {
  lighting: Lighting
  change: (rendering: Rendering | undefined) => void
}

export function RenderQuality({ lighting, change }: Props) {
  const set = lighting.rendering
  const patch = (p: Partial<Rendering>) => {
    if (set) change({ ...set, ...p })
  }
  return (
    <div className="renderQuality">
      <Group title="Render quality">
        <label className="pair">
          Quality
          <select
            aria-label="Render quality"
            value={set?.quality ?? 'original'}
            onChange={(e) => {
              const quality = e.target.value
              change(
                quality === 'original' ? undefined : { ...set, quality: quality as Rendering['quality'] },
              )
            }}
          >
            <option value="original">Original</option>
            <option value="draft">Draft</option>
            <option value="standard">Standard</option>
            <option value="high">High</option>
          </select>
        </label>
        {set ? (
          <>
            <label className="pair">
              Tone mapping
              <select
                aria-label="Tone mapping"
                value={set.toneMapping ?? defaults.toneMapping}
                onChange={(e) => patch({ toneMapping: e.target.value as Rendering['toneMapping'] })}
              >
                <option value="aces">ACES Filmic</option>
                <option value="neutral">Neutral</option>
              </select>
            </label>
            <Slider
              label="Reflection detail"
              value={set.reflection ?? defaults.reflection}
              commit={(reflection) => patch({ reflection })}
            />
            {set.quality === 'draft' ? (
              <small>Draft uses smaller shadows and skips surface contacts.</small>
            ) : (
              <>
                <Slider
                  label="Occlusion"
                  value={set.occlusion ?? defaults.occlusion}
                  commit={(occlusion) => patch({ occlusion })}
                />
                {lighting.shadows ? (
                  <Slider
                    label="Contact shadows"
                    value={set.contactShadows ?? defaults.contactShadows}
                    commit={(contactShadows) => patch({ contactShadows })}
                  />
                ) : (
                  <small>Turn on Cast shadows for directional contacts.</small>
                )}
                <label className="row">
                  Automatic radius
                  <input
                    type="checkbox"
                    checked={set.radiusMm === undefined}
                    onChange={(e) => {
                      const next = { ...set }
                      if (e.target.checked) delete next.radiusMm
                      else next.radiusMm = 5
                      change(next)
                    }}
                  />
                </label>
                {set.radiusMm !== undefined && (
                  <label className="pair">
                    Contact radius
                    <NumberField
                      label="Contact radius"
                      suffix="mm"
                      min={0.00001}
                      step={0.1}
                      value={set.radiusMm}
                      commit={(radiusMm) => patch({ radiusMm })}
                    />
                  </label>
                )}
                <small>Contacts use visible surfaces. Playback may reduce quality to stay responsive.</small>
              </>
            )}
          </>
        ) : (
          <small>Original keeps the existing look. Choose Standard or High for surface contacts.</small>
        )}
      </Group>
    </div>
  )
}
