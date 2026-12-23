import { test, expect } from '@playwright/test'
import { button, choose, go } from './ui.mjs'
import { setTimeout as delay } from 'node:timers/promises'

test('400 parts, asset reuse and bounded history after 104 geometry changes', async ({ page }) => {
  test.setTimeout(300000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page)
  await expect.poll(async () => (await page.webmcp.tools()).length).toBe(19)
  const call = async (name, args = {}) => {
    const value = await page.webmcp.callTool(name, args)
    expect(value.ok, JSON.stringify(value).slice(0, 200)).toBe(true)
    return value
  }
  let { projectId, revision } = await call('studio_describe')
  const apply = async (commands) => {
    const response = await call('scene_apply', { projectId, revision, commands })
    revision = response.revision
  }
  const metrics = async () => {
    await delay(300)
    await choose(page, 'File and projects', 'About & licenses')
    const keys = await page.locator('.stats span').allInnerTexts()
    const values = await page.locator('.stats output').allInnerTexts()
    await button(page, 'Close').click()
    return Object.fromEntries(keys.map((k, i) => [k, Number(values[i])]))
  }
  const geometry = (radius) => ({ kind: 'cylinder', radius, height: 5, segments: 18 })
  const start = performance.now()
  const commands = [{ op: 'create', node: { name: 'Rotor array', id: 'array' } }]
  for (let i = 0; i < 400; i++) {
    commands.push({
      op: 'create',
      node: {
        name: 'Cell ' + i,
        id: 'part' + i,
        parentId: 'array',
        ...(i < 2 ? { geometry: geometry(3 + i * 0.05) } : { sourceId: 'part0' }),
        position: [((i % 20) - 9.5) * 8, (Math.floor(i / 20) - 9.5) * 8, 0],
      },
    })
  }
  commands.push({ op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'array', speed: 22 } })
  await apply(commands)
  const buildMs = performance.now() - start
  await call('camera_control', { projectId, revision, action: 'frame' })
  const before = await metrics()
  expect(before['Distinct assets']).toBe(2)
  expect(before['Scene nodes']).toBe(401)
  await call('timeline_control', { projectId, revision, playing: true })
  const samples = []
  for (let i = 0; i < 104; i++) {
    const t = performance.now()
    await apply([{ op: 'update', id: 'part1', patch: { geometry: geometry(3.1 + i * 0.001) } }])
    samples.push(performance.now() - t)
  }
  const play = await call('scene_inspect', { limit: 1 })
  expect(play.timeline.playing).toBe(true)
  await call('timeline_control', { projectId, revision, playing: false })
  const after = await metrics()
  samples.sort((a, b) => a - b)
  const summary = {
    buildMs: Math.round(buildMs),
    medianMs: Math.round(samples[52]),
    p95Ms: Math.round(samples[98]),
    before,
    after,
  }
  console.log('Native WebMCP scale results', JSON.stringify(summary))
  expect(after['Distinct assets']).toBe(2)
  expect(after['GPU geometries']).toBeGreaterThanOrEqual(2)
  expect(after['GPU geometries']).toBe(before['GPU geometries'])
  expect(after['GPU textures']).toBe(before['GPU textures'])
  expect(after['Geometry workers']).toBe(1)
  expect(after['Worker starts']).toBe(1)
  expect(after['Queued jobs']).toBe(0)
  expect(after.Compiled).toBe(106)
  expect(after['Undo entries']).toBe(80)
  expect(after['History bytes']).toBeLessThanOrEqual(64 * 1024 * 1024)
  expect(errors).toEqual([])
})
