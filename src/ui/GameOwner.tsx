import { useState } from 'react'
import { semanticSchema } from '../interchange/schema'
import { errorMessage } from '../studio'
import { useStudio } from './state'
import { bound, type Job } from '../production/jobs'

const useKey = 'game.use'

/** Edits apply to the authoring document. Keep the inspected result pinned. */
export function GameOwner({ id, job }: { id: string; job: Job }) {
  const s = useStudio()
  const node = s.doc.nodes.find((n) => n.id === id)
  const [stamp] = useState(s.stamp)
  const [before] = useState(node?.semantic ?? {})
  const [enabled, enable] = useState(before.independent ?? false)
  const [why, explain] = useState(String(before.custom?.find((c) => c.key === useKey)?.value ?? ''))
  const boxes = before.collision === 'manual' ? before.proxies : undefined
  const [sizes, setSizes] = useState(
    () => boxes?.map((b) => (b.kind === 'box' ? b.size.map(String) : [])) ?? [],
  )
  const [busy, working] = useState(false)
  const [error, fail] = useState('')
  const [done, applied] = useState(false)
  if (done)
    return (
      <p role="status">
        Source updated. This file still shows the old revision. Close it and export again to verify the
        change.
      </p>
    )
  if (!node || !bound(job, s.doc)) return null
  async function save() {
    working(true)
    fail('')
    try {
      const custom = before.custom?.filter((c) => c.key !== useKey) ?? []
      if (why.trim()) custom.push({ key: useKey, value: why.trim() })
      const semantic = semanticSchema.parse({
        ...before,
        independent: enabled,
        ...(custom.length || before.custom ? { custom } : {}),
        ...(boxes
          ? { proxies: boxes.map((b, i) => (b.kind === 'box' ? { ...b, size: sizes[i].map(Number) } : b)) }
          : {}),
      })
      await s.store.apply([{ op: 'update', id, patch: { semantic } }], {
        ...stamp,
        label: 'Update game part',
      })
      applied(true)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      working(false)
    }
  }
  return (
    <details>
      <summary>Edit source part</summary>
      <small>Changes apply to {node.name} in one undo step. The exported file stays unchanged.</small>
      <label className="gameRow">
        <input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
        Keep independent for visibility or material changes
      </label>
      <label>
        Intended use
        <input
          type="text"
          maxLength={512}
          placeholder="Replace dial markings at runtime"
          value={why}
          onChange={(e) => explain(e.target.value)}
        />
      </label>
      {boxes?.map(
        (b, i) =>
          b.kind === 'box' && (
            <fieldset key={i}>
              <legend>Box {i + 1} · local full size in mm</legend>
              <div className="gameRow">
                {['X', 'Y', 'Z'].map((axis, n) => (
                  <label key={axis}>
                    {axis}
                    <input
                      type="number"
                      aria-label={'Box ' + (i + 1) + ' size ' + axis}
                      min={0.00001}
                      max={1e8}
                      step="any"
                      value={sizes[i][n]}
                      onChange={(e) =>
                        setSizes(
                          sizes.map((row, k) =>
                            i !== k ? row : row.map((v, j) => (j === n ? e.target.value : v)),
                          ),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ),
      )}
      {error && <pre role="alert">{error}</pre>}
      <button disabled={busy} onClick={save}>
        Apply to source
      </button>
    </details>
  )
}
