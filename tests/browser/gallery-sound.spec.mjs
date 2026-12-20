import { test, expect } from '@playwright/test'
import { button, go } from './ui.mjs'

test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

test('Aria • open the public instrument, trace a strike and change one voice while preserving the take', async ({
  page,
}, info) => {
  test.setTimeout(180000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await page.setViewportSize({ width: 1720, height: 1030 })
  await go(page, './?example=aria')
  const inventory = await page.webmcp.tools()
  expect(inventory.map((x) => x.name)).toEqual(
    expect.arrayContaining(['sound_inspect', 'sound_render', 'sound_apply']),
  )
  const { projectId, revision, total, soundSources, audioCount } = await call('scene_inspect')
  expect({ total, soundSources, audioCount }).toEqual({ total: 631, soundSources: 31, audioCount: 0 })
  const stamp = { projectId, revision }
  const scope = { detail: 'events', ids: ['bar-d5'] }
  const original = await call('sound_inspect', scope)
  expect(original).toMatchObject({
    ok: true,
    recording: 'baked',
    dropped: 0,
    warnings: [],
    playback: { enabled: false },
  })
  expect(original.items[0].contact).toMatchObject({ tick: 194, a: 'drop-d5', b: 'bar-d5' })
  expect(original.items[0].strikes[0].hz).toBeCloseTo(587.33, 2)
  expect(await call('sound_render', { ...stamp, play: true, duration: 0.1 })).toMatchObject({
    code: 'permission',
  })
  await button(page, 'Sound').first().click()
  const transport = page.locator('.transport')
  await button(transport, 'Enable sound').click()
  await expect(page.locator('.meterRow small')).toHaveText('Listening', { timeout: 45000 })
  const live = await call('sound_inspect')
  expect(live.playback).toMatchObject({
    enabled: true,
    context: 'running',
    meterMode: 'worklet',
    resources: { workers: 1, bufferBytes: 9216000 },
  })
  expect(live.output.peak).toBeGreaterThan(0.1)
  await button(transport, 'Play (Space)').click()
  await expect(page.locator('.meterRow small')).toHaveText('Live stereo')
  await expect(transport.locator('.stereo')).toHaveAttribute('title', /L -?[\d.]+ dB · R -?[\d.]+ dB/)
  await expect(page.locator('.mixChannel .channelMeter i').first()).not.toHaveAttribute(
    'style',
    /scaleX\(0\)/,
  )
  await page.screenshot({ path: info.outputPath('mixer.png') })
  const lane = page.locator('.soundLane')
  const { width } = await lane.boundingBox()
  await lane.click({ position: { x: (width * 3.11667) / 24, y: 12 } })
  await expect(page.locator('.contactReadout')).toContainText('G4')
  await expect(page.locator('.contactReadout')).toContainText('392 Hz')
  await expect(button(transport, 'Play (Space)')).toBeVisible()
  await page.screenshot({ path: info.outputPath('aria.png') })
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(page.getByRole('button', { name: 'Strike', exact: true })).toBeInViewport()
  await page.screenshot({ path: info.outputPath('aria-contact.png') })
  const result = await call('sound_apply', { ...stamp, ids: scope.ids, patch: { note: 'C5' } })
  expect(result).toMatchObject({ ok: true, changed: scope.ids })
  const edited = await call('sound_inspect', scope)
  expect(edited.recording).toBe('baked')
  expect(edited.items.map((h) => h.contact.tick)).toEqual(original.items.map((h) => h.contact.tick))
  expect(edited.items[0].strikes[0].hz).toBeCloseTo(523.25, 2)
  await button(transport, 'Mute sound').click()
  const muted = await call('sound_inspect')
  expect(muted.playback).toMatchObject({ enabled: false, resources: { bufferBytes: 0, monitor: 'off' } })
  expect(errors).toEqual([])
})

test('Listening room • silence until a gesture and interchangeable cues at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.goto('./listen/index.html')
  await expect(page.getByRole('heading', { name: 'Listening room' })).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  expect(await page.locator('audio').evaluateAll((players) => players.every((p) => p.paused))).toBe(true)
  await button(page, 'Hardwood').click()
  const state = (id) =>
    page
      .locator('#' + id)
      .evaluate((p) => ({ paused: p.paused, t: p.currentTime, file: p.getAttribute('src') }))
  await expect.poll(async () => (await state('materials')).t).toBeGreaterThan(4.01)
  await expect.poll(async () => (await state('materials')).paused).toBe(true)
  expect((await state('materials')).t).toBeLessThan(6.6)
  await button(page, 'Motor').click()
  await button(page, 'Faust').click()
  await expect.poll(async () => (await state('engines')).t).toBeGreaterThan(8.06)
  expect((await state('engines')).file).toBe('faust.wav')
  await button(page, 'Play all five').click()
  await expect.poll(async () => (await state('engines')).paused).toBe(true)
})
