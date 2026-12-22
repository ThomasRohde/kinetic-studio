import { useEffect, useMemo, useState } from 'react'
import type { Group } from 'three'
import { useStudio } from '../../ui/state'
import type { Living } from '../schema'
import { axisFor, canTrace, heatmap, jointInfo, trajectory } from './jointTools'
import { eulerDegrees } from './math'
import { evaluate } from './pose'
import type { MechanismLink } from './targets'

type Props = {
  root: Group
  selected: string
  recipe: Living
  time: number
  duration: number
  link?: MechanismLink
  onSeek?: (time: number) => void
}

export function JointControls({ root, selected, recipe, time, duration, link, onSeek }: Props) {
  const studio = useStudio()
  const info = useMemo(() => jointInfo(root, selected), [root, selected])
  const [axes, showAxes] = useState(false)
  const [weights, showWeights] = useState(false)
  const [vertices, report] = useState(0)
  const [interval, trace] = useState<[number, number]>()
  const person = recipe.kind === 'person' ? recipe.options : undefined
  const traceable = person && canTrace(selected)
  const frameKey = link?.matrix.elements.join(',')
  const invalidate = studio.view.invalidate
  useEffect(() => {
    if (!axes || !info) return
    const dispose = axisFor(info.bone)
    invalidate()
    return () => {
      dispose()
      invalidate()
    }
  }, [axes, info, invalidate])
  useEffect(() => {
    if (!weights || !info) return
    const overlay = heatmap(info.slots)
    report(overlay.count)
    invalidate()
    return () => {
      overlay.dispose()
      invalidate()
    }
  }, [weights, info, invalidate])
  useEffect(() => {
    if (!interval || !traceable || !person) return
    const dispose = trajectory(root, person, selected, interval[0], interval[1], link)
    invalidate()
    return () => {
      dispose()
      invalidate()
    }
  }, [interval, traceable, person, root, selected, frameKey, link?.mechanism, invalidate])
  if (!info || !selected) return null
  const angles = (value: number[]) => value.map((v) => v.toFixed(1) + '°').join(' · ')
  const kind = selected.endsWith('LowerArm') ? 'Hand' : selected.endsWith('LowerLeg') ? 'Foot' : undefined
  const reading =
    kind && person
      ? evaluate(person, time, link).contacts.find(
          (c) => c.joint === selected.replace(/Lower(Arm|Leg)$/, kind),
        )
      : undefined
  const range = kind === 'Hand' ? 148 : 145
  return (
    <>
      <div className="lw-readings">
        <small>{selected} · local XYZ</small>
        {info.rest && (
          <div>
            Bind<b>{angles(info.rest)}</b>
          </div>
        )}
        <div>
          Live<b>{angles(eulerDegrees(info.bone.quaternion))}</b>
        </div>
        {reading && (
          <div data-error={reading.flexion > range + 0.01}>
            Bend
            <b>
              {reading.flexion.toFixed(1)}° / {range}°
            </b>
          </div>
        )}
      </div>
      {info.ambiguous && <small className="warn">Multiple matching names. Displaying the first joint.</small>}
      <div className="row">
        <button aria-pressed={axes} className="secondary" onClick={() => showAxes((v) => !v)}>
          Axes
        </button>
        <button
          aria-pressed={weights}
          className="secondary"
          disabled={!info.slots.length}
          onClick={() => showWeights((v) => !v)}
        >
          Weights
        </button>
        {traceable && (
          <button
            aria-pressed={!!interval}
            className="secondary"
            onClick={() =>
              trace(interval ? undefined : [Math.max(0, time - 1), Math.min(duration, time + 1)])
            }
          >
            Trace
          </button>
        )}
      </div>
      {axes && <small>Joint axes · X red, Y green, Z blue</small>}
      {weights && <small>{vertices.toLocaleString()} weighted vertices · blue 0 to red 1</small>}
      {interval && traceable && (
        <>
          <small>Actor-local path at 30 Hz. Linked origin fixed at the playhead.</small>
          {onSeek && (
            <div className="row">
              {interval.map((t, i) => (
                <button key={i} onClick={() => onSeek(t)}>
                  {i ? 'End' : 'Start'} · {t.toFixed(2)} s
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}
