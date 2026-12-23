import { test, expect } from '@playwright/test'
import { button, go } from './ui.mjs'
const productions = [
  ['The Operator', 'THE OPERATOR', 310, 32, 14, 'lin'],
  ['The Herd', 'THE HERD', 2, 36, 10.75, 'herd'],
  ['Field Station', 'FIELD STATION', 593, 42, 11, 'maya'],
  ['Reclamation', 'RECLAMATION  /  Highline', 729, 78, 74, 'glade'],
]
const sizes = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 720],
  [768, 1024],
  [680, 780],
  [412, 860],
  [360, 640],
]

test('Living Worlds gallery keeps all four editable productions reachable with keyboard and touch', async ({
  page,
}, info) => {
  const requests = []
  page.on('request', (req) => {
    if (/examples\/.*\.kinetic(\.json)?$/.test(req.url())) requests.push(req.url())
  })
  await go(page)
  await button(page.locator('footer'), 'Examples').click()
  const modal = page.getByRole('dialog', { name: 'Examples' })
  await expect(modal.locator('.productionGrid img')).toHaveCount(4)
  await expect
    .poll(() =>
      modal
        .locator('.productionGrid img')
        .evaluateAll((imgs) => imgs.every((x) => x.complete && x.naturalWidth === 800)),
    )
    .toBe(true)
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const first = modal.getByRole('button', { name: /^The Operator/ })
    await first.focus()
    await expect(first).toBeInViewport({ ratio: 0.97 })
    await page.screenshot({ path: info.outputPath('worlds-' + width + '.png') })
    const sizes = await modal.evaluate((d) => {
      const area = d.querySelector('.productionGrid')
      return {
        x: Array.from(d.querySelectorAll('.dialogBody,button,.productionGrid,.productionInfo,strong,span'))
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.tagName + ' ' + el.className),
        hidden: area.scrollHeight - area.clientHeight,
        height: Math.min(...Array.from(area.querySelectorAll('button'), (b) => b.clientHeight)),
      }
    })
    expect(sizes.x, String(width)).toEqual([])
    expect(sizes.height).toBeGreaterThan(80)
    if (width >= 720) expect(sizes.hidden, String(width)).toBeLessThan(3)
    for (const [name] of productions.slice(1)) {
      await page.keyboard.press('Tab')
      const row = modal.getByRole('button', { name: new RegExp('^' + name) })
      await expect(row).toBeFocused()
      await expect(row).toBeInViewport({ ratio: 0.97 })
    }
    await page.keyboard.press('Tab')
    await expect(button(modal, 'Start blank')).toBeFocused()
  }
  expect(requests).toEqual([])
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  await expect(button(page.locator('footer'), 'Examples')).toBeFocused()
})

for (const [title, name, total, duration, time, id] of productions)
  test('Open and seek ' + title + ' as a fresh project', async ({ page }, info) => {
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await go(page)
    const call = (n, args = {}) => page.webmcp.callTool(n, args)
    await button(page.locator('footer'), 'Examples').click()
    const pick = page.getByRole('dialog').getByRole('button', { name: new RegExp('^' + title) })
    await pick.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 45000 })
    const initial = await call('studio_describe')
    expect(initial).toMatchObject({ name, version: '2.5.0', revision: 0, nodes: total })
    const { projectId, revision } = initial
    const seek = await call('timeline_control', { projectId, revision, playing: false, time })
    expect(seek.ok).toBe(true)
    const state = await call('scene_inspect')
    expect(state.timeline.duration).toBe(duration)
    const pose = await call('scene_inspect', { detail: 'living', ids: [id], time })
    expect(pose.items[0].id).toBe(id)
    await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 20000 })
    await page.screenshot({ path: info.outputPath('opened.png') })
    await page.reload()
    await expect(button(page, name)).toBeVisible({ timeout: 45000 })
    expect(await call('studio_describe')).toMatchObject({ name, projectId, nodes: total, revision })
    expect(errors).toEqual([])
  })
