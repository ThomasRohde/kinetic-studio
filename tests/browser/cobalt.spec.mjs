import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { button, choose, field, go, download } from './ui.mjs'

test('reopens the project exported from ChatGPT and separates agent calls from undo history', async ({
  page,
}, info) => {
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
  const original = JSON.parse(
    await readFile(new URL('../../docs/examples/Cobalt.kinetic.json', import.meta.url), 'utf8'),
  )
  const inspect = (detail, params = {}) => mcp.callTool('scene_inspect', { detail, ...params })
  const initial = await inspect('summary')
  expect(initial.camera).toEqual(original.camera)
  const pose = await inspect('world', { ids: ['sun', 'carrier'], time: 1, explode: 0 })
  expect(pose.nodes.find((n) => n.id === 'sun').local.rotation[2]).toBeCloseTo(120, 4)
  expect(pose.nodes.find((n) => n.id === 'carrier').local.rotation[2]).toBeCloseTo(30, 4)
  const saved = JSON.parse((await download(page, info, /^Project/)).bytes.toString())
  expect(saved).toMatchObject({
    version: 2,
    selection: original.selection,
    nodes: original.nodes,
    motions: original.motions,
    lighting: original.lighting,
    camera: original.camera,
  })
  expect(saved.id).not.toBe(original.id)
  await mcp.callTool('timeline_control', { projectId, revision, time: 2.55, playing: false, explode: 0 })
  await page.screenshot({ path: info.outputPath('studio/06-cobalt.png') })
  const exportData = (await download(page, info, /^Animated 3D/)).bytes
  const gltf = JSON.parse(exportData.toString('utf8', 20, 20 + exportData.readUInt32LE(12)))
  expect(gltf.cameras).toHaveLength(1)
  expect(gltf.animations[0].channels.length).toBeGreaterThanOrEqual(4)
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
