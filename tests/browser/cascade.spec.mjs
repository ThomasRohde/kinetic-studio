import { test, expect } from '@playwright/test'
import { driver } from '../host/phase2.mjs'
import { choose, button, go, download } from './ui.mjs'

test('Cascade • gallery, gate contacts, human simulation tools, reruns and exports', async ({
  page,
}, info) => {
  test.setTimeout(300000)
  const errors = [],
    requested = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (req) => requested.push(req.url()))
  await page.setViewportSize({ width: 1550, height: 940 })
  await go(page)
  const host = { page, callTool: (n, a) => page.webmcp.callTool(n, a), out: info.outputPath('studio') }
  const { call, inspect, stamp, shot, row } = driver(host)
  await button(page.locator('footer'), 'Examples').click()
  const modal = page.getByRole('dialog')
  await expect(modal.locator('.examples img')).toHaveCount(5)
  await expect
    .poll(() =>
      modal.locator('.examples img').evaluateAll((imgs) => imgs.every((x) => x.complete && x.naturalWidth)),
    )
    .toBe(true)
  await shot('05-gallery')
  await modal.getByRole('button', { name: /^Cascade/ }).click()
  await expect(modal).toHaveCount(0, { timeout: 45000 })
  await expect(page.getByTitle('Rename project')).toHaveText(/Cascade/)
  const scene = await inspect('summary')
  expect(scene).toMatchObject({ total: 253, imageCount: 1, bodyCount: 18, selectionSetCount: 5 })
  const base = stamp(scene)
  const sample = async (time) =>
    (await inspect('world', { setId: 'marbles', time })).nodes.map((n) => n.worldOrigin)
  const before = await sample(5.5)
  expect(before[0][0]).toBeLessThan(-170)
  const asset = (await inspect('assets')).assets.items[0]
  expect(asset).toMatchObject({ uses: ['deck'], width: 1254, height: 1254 })
  expect((await inspect('assets', { assetId: asset.id })).uses.items[0]).toMatchObject({
    id: 'deck',
    channels: ['baseColor'],
  })
  const shapes = await inspect('colliders', { offset: 265, limit: 2 })
  expect(shapes.colliders).toMatchObject({ total: 268, nextOffset: 267 })
  expect((await inspect('physics')).bodies.items.some((b) => b.colliderCount > 8 && !b.colliders)).toBe(true)
  expect((await inspect('physics', { ids: ['gate'] })).recordedSteps).toBe(3600)
  expect(requested.some((u) => /\/rapier-[^/]+\.js/.test(u))).toBe(false)
  const control = async (action, options = {}) => call('simulation_control', { ...base, action, ...options })
  await call('timeline_control', { ...base, time: 0.15, playing: false })
  await button(page, 'Physics').click()
  await shot('05-cascade')
  await button(page, 'Run').click()
  await expect(button(page, 'Bake')).toBeEnabled({ timeout: 45000 })
  await button(page, 'Pause simulation').click()
  await expect(page.locator('.world b')).toHaveText('Preview')
  await row('Release gate').click()
  await page.getByLabel('Only selected bodies').check()
  const contacts = page
    .locator('.contactTable button')
    .filter({ hasText: /Release gate \/ Vermilion|Vermilion \/ Release gate/ })
  await contacts.first().click()
  await shot('05-gate')
  const original = await control('inspect', { ids: ['gate'] })
  expect(original.contacts.total).toBe(10)
  expect(original.time).toBeCloseTo(0.26, 1)
  await page.getByLabel('Show colliders').check()
  await page.getByLabel('Limit outlines to selection').check()
  expect((await control('inspect')).selectedOnly).toBe(true)
  await shot('05-wire')
  await page.getByLabel('Show colliders').uncheck()
  const curve = page.locator('.simStrip').first()
  const bounds = await curve.boundingBox()
  await curve.click({ position: { x: bounds.width / 2, y: 9 } })
  expect((await control('inspect')).time).toBeCloseTo(7.5, 1)
  await button(page, 'Reset').click()
  await button(page, 'Step').click()
  expect((await control('inspect')).time).toBeCloseTo(1 / 240, 6)
  const samples = []
  for (let i = 0; i < Number(process.env.CASCADE_REPEATS || 3); i++) {
    const run = await control('run', { ids: ['gate'] })
    expect(run.steps).toBe(3600)
    expect(run.contacts.items).toEqual(original.contacts.items)
    expect(run.warnings).toEqual([])
    expect(await sample(5.5)).toEqual(before)
    samples.push(Math.round(run.computeMs))
    await control('reset')
  }
  console.log(
    'Cascade · solver ms',
    JSON.stringify({
      cold: Math.round(original.computeMs),
      warm: samples,
      contacts: original.contactCount,
      steps: original.steps,
    }),
  )
  const v = await control('run')
  expect(v.state).toBe('preview')
  await button(page, 'Bake').click()
  await expect(page.locator('.world b')).toHaveText('Baked')
  expect((await inspect('summary')).revision).toBe(scene.revision + 1)
  expect((await call('scene_validate')).valid).toBe(true)
  await choose(page, 'File and projects', 'About & licenses')
  const stats = Object.fromEntries((await page.locator('.stats span').allInnerTexts()).map((k, i) => [k, i]))
  expect(await page.locator('.stats output').nth(stats['Physics starts']).innerText()).toBe('1')
  await button(page, 'Close').click()
  await page.setViewportSize({ width: 1280, height: 720 })
  await choose(page, 'Selection tools', 'Recall All marbles')
  await button(page, 'Object').click()
  await shot('05-laptop')
  await button(page, 'Materials & images (M)').click()
  await expect(page.locator('.swatchGrid img')).toHaveCount(18, { timeout: 45000 })
  expect(
    await page
      .locator('.swatchGrid .swatch span')
      .evaluateAll((labels) =>
        labels.every((label) => label.clientHeight >= 12 && label.clientHeight >= label.scrollHeight),
      ),
  ).toBe(true)
  await shot('05-materials')
  await button(page, 'Close library').click()
  await page.setViewportSize({ width: 1024, height: 690 })
  await button(page, 'Physics').click()
  await shot('05-compact')
  await page.setViewportSize({ width: 1480, height: 940 })
  const exported = await download(page, info, /^Animated 3D/)
  const data = exported.bytes
  const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)))
  expect(gltf.images.some((img) => img.mimeType === 'image/png')).toBe(true)
  expect(gltf.animations[0].channels.length).toBeGreaterThanOrEqual(10)
  expect(errors).toEqual([])
})
