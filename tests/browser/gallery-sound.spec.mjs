import { test, expect } from '@playwright/test'
import { button, go } from './ui.mjs'

test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

test('Trace a remote actuator, measure quiet hold and return without audio permission', async ({ page }) => {
  await go(page, './?new=1')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const edit = await call('scene_apply', {
    projectId,
    revision,
    commands: [
      { op: 'create', node: { id: 'wing_L', name: 'Wing' } },
      {
        op: 'create',
        node: { id: 'cover_R', name: 'Cover', geometry: { kind: 'box', width: 10, height: 1, depth: 5 } },
      },
      {
        op: 'motion',
        motion: {
          id: 'open',
          kind: 'keys',
          targetId: 'wing_L',
          property: 'position',
          pingPong: { hold: [1, 3], returnEnd: 4 },
          keys: [
            { time: 0, value: [0, 0, 0] },
            { time: 1, value: [100, 0, 0] },
          ],
        },
      },
      { op: 'timeline', patch: { duration: 4, loop: true } },
      { op: 'acousticProfile', id: 'case', patch: { preset: 'aluminum', note: 140 } },
      {
        op: 'sound',
        ids: ['cover_R'],
        patch: {
          profile: 'case',
          bindings: [{ kind: 'travel', axis: 'x', driveId: 'wing_L', reference: 100 }],
        },
      },
      { op: 'mix', patch: { room: 0 } },
    ],
  })
  expect(edit.ok, JSON.stringify(edit)).toBe(true)
  const inspect = (detail, params = {}) => call('sound_inspect', { detail, ...params })
  const compact = await inspect('compact')
  expect(compact).toMatchObject({
    items: [{ id: 'cover_R', preset: 'aluminum', bindings: [['travel', 'wing_L', 'x']] }],
    review: [{ targetId: 'cover_R', driveId: 'wing_L', reason: expect.stringMatching(/Opposite side/) }],
  })
  expect((await inspect('bindings')).items[0].bindings[0].reference).toBe(100)
  const details = await inspect('sources')
  expect(details.items[0].authored).toBeUndefined()
  expect(details.items[0].settings.note).toBe(140)
  expect((await inspect('sources', { includeAuthored: true })).items[0].authored).toMatchObject({
    profile: 'case',
  })
  const schedule = await inspect('activity')
  expect(schedule.sustainedSources[1]).toBe(1)
  expect(schedule.sustainedSources[12]).toBe(0)
  expect(schedule.sustainedSources[22]).toBe(1)
  expect(schedule.energy).toBeUndefined()
  const audio = await call('sound_render', { projectId, revision: edit.revision })
  expect(audio.played).toBe(false)
  expect(audio.energy.peak).toHaveLength(24)
  expect(audio.energy.peak[12]).toBe(0)
  expect(Math.max(...audio.energy.peak)).toBeCloseTo(audio.peak, 5)
  expect(audio.energy.rms[20]).toBeGreaterThan(0.001)
  expect(audio.energy.quiet.some(([a, b]) => a < 1.6 && b > 2.9)).toBe(true)
  expect((await inspect('summary')).playback.enabled).toBe(false)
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
  const activity = await call('sound_inspect', { detail: 'activity' })
  expect(activity.energy.rms).toHaveLength(24)
  expect(Math.max(...activity.energy.peak)).toBeCloseTo(live.output.peak, 5)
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
