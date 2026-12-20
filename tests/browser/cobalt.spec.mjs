import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { button, choose, field, go } from './ui.mjs'

test('reopens the project exported from ChatGPT and separates agent calls from undo history', async ({
  page,
}) => {
  await go(page)
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (
    await chooser
  ).setFiles(fileURLToPath(new URL('../../docs/examples/Cobalt.kinetic.json', import.meta.url)))
  await expect(field(page, 'Object name')).toHaveValue('24T · Brass sun', { timeout: 30000 })
  const mcp = page.webmcp
  const scene = await mcp.callTool('studio_describe', {})
  expect(scene).toMatchObject({ ok: true, nodes: 31, motions: 12, selection: ['sun'] })
  const { projectId, revision } = scene
  expect(await mcp.callTool('scene_validate', {})).toMatchObject({ valid: true, solids: 29, warnings: 0 })
  const edit = await mcp.callTool('scene_apply', {
    projectId,
    revision,
    label: 'Polish the brass sun',
    commands: [{ op: 'update', id: 'sun', patch: { material: { roughness: 0.14 } } }],
  })
  expect(edit.ok).toBe(true)
  await button(page, 'Activity').click()
  const log = page.locator('.log')
  await expect(log.getByText('Validate scene', { exact: true })).toBeVisible()
  await expect(log.getByText('Polish the brass sun', { exact: true })).toBeVisible()
  await button(page, 'Edit history').click()
  await expect(log.getByText('Validate scene', { exact: true })).toHaveCount(0)
  await expect(log.getByText('Polish the brass sun', { exact: true })).toBeVisible()
  const finish = async () =>
    (await mcp.callTool('scene_inspect', { detail: 'nodes', ids: ['sun'] })).nodes[0].material.roughness
  expect(await finish()).toBe(0.14)
  await button(page, 'Undo last edit').click()
  await expect.poll(finish).toBe(0.27)
  await button(page, 'Redo last edit').click()
  await expect.poll(finish).toBe(0.14)
  await button(page, 'Agent calls').click()
  await expect(log.getByText('Validate scene', { exact: true })).toBeVisible()
})
