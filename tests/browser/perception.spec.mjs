import { test, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { go, button } from './ui.mjs'

test.use({
  viewport: { width: 1540, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
function decode(r) {
  if (!r.content) throw Error(JSON.stringify(r).slice(0, 600))
  const meta = JSON.parse(r.content.find((b) => b.type === 'text').text)
  const png = Buffer.from(r.content.find((b) => b.type === 'image').data, 'base64')
  const { width, height } = PNG.sync.read(png)
  expect([width, height]).toEqual([meta.width, meta.height])
  return { meta, png }
}

test('A timed angle sheet leaves the lens, canvas, document, selection, history and playhead alone', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  await go(page, './?example=atlas')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const selected = await call('scene_apply', {
    projectId,
    revision,
    commands: [{ op: 'select', ids: ['planet-1'] }],
  })
  expect(selected.ok).toBe(true)
  const scene = () => call('scene_inspect')
  const history = () => call('scene_history')
  const before = await scene(),
    stack = await history()
  const canvas = page.locator('canvas').first()
  await canvas.evaluate((el) => {
    el.dimensionsChanged = 0
    const observer = new MutationObserver((records) => (el.dimensionsChanged += records.length))
    observer.observe(el, { attributes: true, attributeFilter: ['width', 'height'] })
    el.stopObserver = () => observer.disconnect()
  })
  const picture = {
    views: ['iso', 'front', 'top', 'bottom'],
    times: [0, 1.5],
    width: 304,
    height: 246,
    projection: 'orthographic',
    labels: true,
  }
  const text = await call('scene_capture', picture)
  expect(text).toMatchObject({ preview: false, width: 1216, height: 492, columns: 4, rows: 2 })
  expect(text.content).toBeUndefined()
  const shot = decode(await call('scene_capture', { ...picture, inline: true }))
  expect(shot.meta.renderer).toBe('worker')
  expect(shot.meta.cells).toEqual(text.cells)
  expect(shot.meta.cells[7]).toMatchObject({
    cameraSource: 'override',
    view: 'bottom',
    time: 1.5,
    camera: { projection: 'orthographic' },
  })
  await writeFile(info.outputPath('atlas-sheet.png'), shot.png)
  const tight = decode(
    await call('scene_capture', {
      inline: true,
      view: 'top',
      fit: ['planet-1'],
      width: 384,
      height: 384,
      time: 1.6,
    }),
  )
  expect(tight.meta.cells[0].framing.size[0]).toBeLessThan(text.cells[0].framing.size[0])
  expect(await scene()).toEqual(before)
  expect(await history()).toEqual(stack)
  expect(
    await canvas.evaluate((el) => {
      el.stopObserver()
      return el.dimensionsChanged
    }),
  ).toBe(0)
  expect((await call('scene_capture', { views: ['front', 'rear'], times: Array(7).fill(1) })).code).toBe(
    'invalid',
  )
  expect((await call('scene_capture', { fit: ['missing'] })).code).toBe('not_found')
  expect(errors).toEqual([])
})

test('orbit across timed capture retains the complete drag while monitoring sound', async ({ page }) => {
  await go(page, './?example=aria')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const canvas = page.locator('canvas').first()
  const { x, y, width, height } = await canvas.boundingBox()
  const buttonInBar = (name) => page.locator('.transport').getByRole('button', { name, exact: true })
  await buttonInBar('Enable sound').click()
  await expect
    .poll(async () => (await call('sound_inspect')).playback, { timeout: 45000 })
    .toMatchObject({ audible: true, busy: false })
  await button(page, 'Play (Space)').click()
  const before = await call('scene_inspect')
  const px = x + width * 0.48,
    py = y + height * 0.48
  await page.mouse.move(px, py)
  await page.mouse.down()
  await page.mouse.move(px + 44, py)
  const picture = decode(
    await call('scene_capture', {
      views: ['front', 'right'],
      times: [0, 1],
      width: 192,
      height: 144,
      inline: true,
    }),
  )
  expect(picture.meta.revision).toBe(before.revision)
  await page.mouse.move(px + 79, py)
  await page.mouse.up()
  const angle = (c) => Math.atan2(...c.position.slice(0, 2).map((v, i) => v - c.target[i]))
  const expected = (2 * Math.PI * 79) / height
  await expect
    .poll(async () => {
      const after = await call('scene_inspect')
      const a = angle(after.camera) - angle(before.camera)
      return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
    })
    .toBeCloseTo(expected, 3)
  const state = await call('sound_inspect')
  expect(state.playback).toMatchObject({ playing: true, audible: true })
  expect(state.revision).toBe(before.revision)
  expect(state.selectionRevision).toBe(before.selectionRevision)
})

test('detached renderer works without a worker canvas', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'OffscreenCanvas', { value: undefined })
  })
  await go(page, './?example=atlas')
  const { meta } = decode(
    await page.webmcp.callTool('scene_capture', { inline: true, views: ['front', 'right'], width: 250 }),
  )
  expect(meta.renderer).toBe('detached')
})
