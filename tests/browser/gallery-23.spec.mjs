import { test, expect } from '@playwright/test'
import { button, go, openGallery } from './ui.mjs'

test('Nine examples stay keyboard reachable and FIELD UNIT opens as a fresh copy', async ({ page }, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  const modal = await openGallery(page)
  const first = modal.getByRole('button', { name: /^FIELD UNIT/ })
  const last = modal.getByRole('button', { name: /^Tidal/ })
  const clips = modal.getByRole('link')
  await expect(clips).toHaveCount(3)
  for (const [width, height] of [
    [1480, 940],
    [1366, 768],
    [1024, 720],
    [720, 900],
    [390, 844],
    [360, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await first.focus()
    await expect(first).toBeInViewport({ ratio: 0.98 })
    await page.screenshot({ path: info.outputPath('gallery-' + width + '.jpg'), quality: 92 })
    const measures = await modal.evaluate((d) => {
      const area = d.querySelector('.examples')
      const overflows = Array.from(d.querySelectorAll('.dialogBody,.actions,.examples,button,strong,span'))
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.tagName + ' ' + el.className + ' ' + (el.textContent || '').slice(0, 24))
      return { overflows, hidden: area.scrollHeight - area.clientHeight }
    })
    expect(measures.overflows, String(width)).toEqual([])
    if (width >= 720) expect(measures.hidden, String(width)).toBeLessThan(3)
    await expect(button(modal, 'Start blank')).toBeInViewport({ ratio: 0.98 })
    for (let i = 0; i < 8; i++) await page.keyboard.press('Tab')
    await expect(last).toBeFocused()
    await expect(last).toBeInViewport({ ratio: 0.98 })
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab')
      await expect(clips.nth(i)).toBeFocused()
      await expect(clips.nth(i)).toBeInViewport({ ratio: 0.98 })
    }
  }
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(modal).toHaveCount(0, { timeout: 45000 })
  const inspect = await page.webmcp.callTool('scene_inspect', {})
  expect(inspect).toMatchObject({
    name: 'FIELD UNIT 12 · Sounding ice',
    revision: 0,
    total: 217,
    motionCount: 22,
    timeline: { duration: 16 },
  })
  expect(await page.webmcp.callTool('scene_inspect', { detail: 'mechanics' })).toMatchObject({
    constraints: 7,
    issueCount: 0,
  })
  expect(await page.webmcp.callTool('scene_inspect', { detail: 'assemblies' })).toMatchObject({
    definitions: { total: 3 },
  })
  await page.screenshot({ path: info.outputPath('mobile.jpg'), quality: 92 })
  expect(errors).toEqual([])
})
