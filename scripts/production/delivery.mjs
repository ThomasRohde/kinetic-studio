/** Collect the actual downloaded file and release each finished job in the UI. */
import { expect } from '@playwright/test'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { button } from '../../tests/browser/ui.mjs'

export function fromStudio(page, call, out, report) {
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  return async function deliver(format, options = {}) {
    const target = stamp(await call('scene_inspect'))
    const task = (action, params) => call('project_export', { ...target, action, ...params })
    const plan = await task('estimate', { format, options })
    expect(plan.estimate.feasible).toBe(true)
    const { jobId } = await task('start', { format, options })
    let last
    await expect
      .poll(
        async () => {
          last = await task('status', { jobId })
          return last.status
        },
        { timeout: format === 'video' ? 600000 : 90000, intervals: [250, 500, 1000, 2000] },
      )
      .toMatch(/^(complete|partial|cancelled|failed)$/)
    expect(last.status, JSON.stringify(last.error)).toBe('complete')
    await task('review', { jobId })
    const dialog = page.getByRole('dialog', { name: 'Export' })
    const download = page.waitForEvent('download')
    await button(dialog, 'Download').click()
    const file = await download
    const path = resolve(out, file.suggestedFilename())
    await file.saveAs(path)
    report.outputs[format] = {
      name: file.suggestedFilename(),
      bytes: (await stat(path)).size,
      elapsedMs: last.elapsedMs,
    }
    console.log(format, report.outputs[format])
    await button(dialog, 'Release').click()
    await expect(button(dialog, 'Release')).toHaveCount(0)
    await button(dialog, 'Done').click()
    return path
  }
}
