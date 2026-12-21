import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { button, choose, field, go } from './ui.mjs'

test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

test('Retrieve and release files after switching projects while the agent stays scoped to the current project', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const start = await call('scene_inspect', { detail: 'summary' })
  const created = await call('scene_apply', {
    ...stamp(start),
    commands: [
      { op: 'rename', name: 'Dipper mechanism 012' },
      {
        op: 'create',
        node: { id: 'pin', name: 'Pivot', geometry: { kind: 'box', width: 10, depth: 10, height: 10 } },
      },
    ],
  })
  expect(created.ok).toBe(true)
  const job = (doc, action, data = {}) => call('project_export', { ...stamp(doc), action, ...data })
  const project = await job(created, 'start', { format: 'project' })
  const study = await job(created, 'start', {
    format: 'validation',
    options: { cases: { base: { time: 0, ground: { ids: ['pin'], height: -8 } } } },
  })
  for (const result of [project, study]) {
    expect(result.ok, JSON.stringify(result)).toBe(true)
    await expect
      .poll(async () => (await job(created, 'status', { jobId: result.jobId })).status)
      .toBe('complete')
  }
  await choose(page, 'File and projects', 'New project')
  await field(page, 'Project name').fill('Station 4')
  await button(page, 'Create project').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const other = await call('scene_inspect', { detail: 'summary' })
  expect(other.name).toBe('Station 4')
  expect(await job(other, 'list')).toMatchObject({ jobs: [], storage: { items: 2 } })
  for (const action of ['review', 'release', 'status', 'result']) {
    expect(await job(other, action, { jobId: project.jobId })).toMatchObject({ ok: false, code: 'stale' })
  }
  await button(page, 'Export').click()
  const modal = page.getByRole('dialog')
  await button(modal, 'Jobs').click()
  await expect(modal.getByText(/No jobs in this project/)).toBeVisible()
  await button(modal, 'Other projects · 2').click()
  const save = async (name, expected) => {
    const file = page.waitForEvent('download')
    await button(modal, name).click()
    const result = await file
    const path = info.outputPath(result.suggestedFilename())
    await result.saveAs(path)
    expect(result.suggestedFilename()).toBe(expected)
    return JSON.parse(await readFile(path, 'utf8'))
  }
  await expect(button(modal, 'Use settings')).toBeDisabled()
  await expect(modal.getByRole('button', { name: /^Inspect / })).toHaveCount(0)
  const report = await save('Download report', 'Dipper mechanism 012 - clearances r1.json')
  expect(report).toMatchObject({ source: stamp(created), stale: true, coverage: { groundReadings: 1 } })
  await button(modal, 'Release').click()
  await expect(button(modal, 'Other projects · 1')).toBeVisible()
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button(modal, 'Use settings')).toBeDisabled()
    await expect(modal.getByText(/From Dipper mechanism/)).toBeVisible()
    await expect
      .poll(() => modal.locator('.productionBody').evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('jobs-' + width + '.png') })
  }
  const doc = await save('Download', 'Dipper mechanism 012.kinetic.json')
  expect(doc).toMatchObject({ id: created.projectId, revision: 1, name: 'Dipper mechanism 012' })
  await button(modal, 'Release').click()
  await expect(modal.getByText(/No jobs in this project/)).toBeVisible()
  await page.keyboard.press('Escape')
  expect(await job(other, 'list')).toMatchObject({
    jobs: [],
    storage: { items: 0, memoryBytes: 0, fileBytes: 0 },
  })
  expect((await call('scene_inspect', { detail: 'summary' })).name).toBe('Station 4')
  expect(errors).toEqual([])
})
