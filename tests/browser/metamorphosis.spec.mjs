import { test, expect } from '@playwright/test'
import { button, go } from './ui.mjs'

test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
test('Metamorphosis • open a fresh copy, inspect the return, change linked lamps and undo', async ({
  page,
}, info) => {
  test.setTimeout(150000)
  const errors = [],
    requested = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => requested.push(req.url()))
  await page.setViewportSize({ width: 1520, height: 940 })
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const inspect = (detail, args = {}) => call('scene_inspect', { detail, ...args })
  await button(page.locator('footer'), 'Examples').click()
  const modal = page.getByRole('dialog')
  await expect(modal.locator('.examples img')).toHaveCount(6)
  await expect
    .poll(() =>
      modal.locator('.examples img').evaluateAll((imgs) => imgs.every((x) => x.complete && x.naturalWidth)),
    )
    .toBe(true)
  await expect(modal.getByRole('link', { name: /Metamorphosis/ })).toHaveAttribute(
    'href',
    /examples\/metamorphosis\.mp4$/,
  )
  await page.screenshot({ path: info.outputPath('gallery.png') })
  await modal.getByRole('button', { name: /Metamorphosis/ }).click()
  await expect(modal).toHaveCount(0, { timeout: 45000 })
  const first = await inspect('tree', { time: 0 })
  expect(first).toMatchObject({ total: 404, nextOffset: 300, tracks: 46, sources: 24, revision: 0 })
  const second = await inspect('tree', { offset: first.nextOffset, time: 10.73 })
  expect(new Set([...first.items, ...second.items].map((r) => r[0])).size).toBe(404)
  expect(second.estimatedBounds.size[2]).toBeGreaterThan(first.estimatedBounds.size[2] * 2.7)
  const posture = (t) => inspect('world', { ids: ['grip1_R', 'pupil', 'sole_L'], time: t })
  const deployed = await posture(10.47)
  expect((await posture(11.53)).nodes.map((n) => n.worldOrigin)).toEqual(
    deployed.nodes.map((n) => n.worldOrigin),
  )
  const mates = await call('scene_validate', {
    times: [0, 5.47, 10, 16.53, 22],
    ground: { ids: ['front_R', 'sole_L'] },
    interference: { mode: 'mesh', pairs: [['front_R', 'arch_R']], clearance: 0.25 },
  })
  expect(mates).toMatchObject({ ok: true, valid: true, solids: 352, triangles: 129354, invalid: 0 })
  expect(mates.spatial.interference.findings).toHaveLength(5)
  for (const sample of mates.spatial.samples) expect(sample.ground[0].state).toBe('grounded')
  expect(mates.spatial.samples[2].ground[1].state).toBe('grounded')
  const sonic = await call('sound_inspect', { detail: 'activity' })
  // Live framing is a single view change. Pause before framing a moving sensor.
  const stamp = { projectId: first.projectId, revision: first.revision }
  await call('timeline_control', { ...stamp, playing: false, time: 11 })
  const framed = await call('camera_control', { ...stamp, action: 'frame', ids: ['neck'] })
  expect(framed.ok).toBe(true)
  const live = await call('scene_capture', { width: 320, height: 240 })
  expect(live).toMatchObject({ actualCamera: framed.camera, cameraSource: 'live', time: 11, revision: 0 })
  const timed = await call('scene_capture', { time: 11, width: 320, height: 240 })
  expect(timed.cameraSource).toBe('track')
  expect(timed.actualCamera).not.toEqual(framed.camera)
  expect((await inspect('summary')).camera).toEqual(framed.camera)
  expect(sonic.events.reduce((a, b) => a + b, 0)).toEqual(371)
  expect((await call('sound_inspect', { detail: 'bindings' })).reviewCount).toBe(0)
  const lamps = () => inspect('palette', { materialId: 'frost' })
  const saved = await lamps()
  expect(saved.users.items).toContain('pupil')
  const { shared, ...settings } = saved.material
  const edit = await call('scene_apply', {
    projectId: first.projectId,
    revision: first.revision,
    commands: [
      { op: 'material', id: shared, replace: true, material: { ...settings, emissive: '#ff3f18' } },
      { op: 'rename', name: 'Rescue unit' },
    ],
  })
  expect(edit).toMatchObject({ ok: true, revision: 1 })
  expect((await lamps()).material.emissive).toBe('#ff3f18')
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await lamps()).material.emissive).toBe(saved.material.emissive)
  await expect(page.getByTitle('Rename project')).toHaveText(/Kestrel/)
  await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 20000 })
  await go(page, './')
  expect(await inspect('summary')).toMatchObject({ projectId: first.projectId, total: 404 })
  expect((await posture(11.53)).nodes.map((n) => n.worldOrigin)).toEqual(
    deployed.nodes.map((n) => n.worldOrigin),
  )
  expect(requested.some((s) => s.endsWith('.mp4'))).toBe(false)
  expect(errors).toEqual([])
})
