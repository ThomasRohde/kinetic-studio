import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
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
  expect(first).toMatchObject({ total: 404, nextOffset: 300, tracks: 46, sources: 20, revision: 0 })
  const second = await inspect('tree', { offset: first.nextOffset, time: 10.73 })
  expect(new Set([...first.items, ...second.items].map((r) => r[0])).size).toBe(404)
  expect(second.estimatedBounds.size[2]).toBeGreaterThan(first.estimatedBounds.size[2] * 2.7)
  const posture = (t) => inspect('world', { ids: ['grip1_R', 'pupil', 'sole_L'], time: t })
  const deployed = await posture(10.47)
  expect((await posture(11.53)).nodes.map((n) => n.worldOrigin)).toEqual(
    deployed.nodes.map((n) => n.worldOrigin),
  )
  const guide = await readFile(new URL('../../docs/metamorphosis.md', import.meta.url), 'utf8')
  const plan = JSON.parse(guide.match(/^```json\r?\n([\s\S]*?)^```/m)[1])
  const mates = await call('scene_validate', plan)
  expect(mates).toMatchObject({ ok: true, valid: true, solids: 352, triangles: 129354, invalid: 0 })
  const { findings } = mates.spatial.interference
  expect(findings).toHaveLength(18)
  for (const [tire, housing, gap] of [
    ['front_R', 'arch_R', 1.747],
    ['rear_R', 'shoulder_R', 1.7],
  ]) {
    const poses = findings.filter((f) => f.a === tire && f.b === housing)
    expect(poses.map((f) => f.time).sort((a, b) => a - b)).toEqual(plan.times)
    for (const pose of poses) {
      expect(pose.state).toBe('clear')
      expect(pose.gap).toBeCloseTo(gap, 3)
    }
  }
  for (const { time, ground } of mates.spatial.samples) {
    const [wheel, sole, ...pads] = ground
    const lifted = time === 1.9 || time === 20.44
    expect(wheel.gap).toBeCloseTo(lifted ? 3 : 0, 3)
    if (lifted) expect(pads.map((p) => p.state)).toEqual(['grounded', 'grounded', 'grounded'])
    if (time >= 2.82 && time <= 16.53) expect(sole.state).toBe('grounded')
  }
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
  expect(sonic.events.reduce((a, b) => a + b, 0)).toEqual(0)
  expect(Math.max(...sonic.sustainedSources)).toBeGreaterThan(0)
  expect(await call('sound_inspect', { detail: 'bindings', limit: 40 })).toMatchObject({
    reviewCount: 0,
    total: 20,
    nextOffset: null,
  })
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
