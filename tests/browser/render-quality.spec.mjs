import { test, expect } from '@playwright/test'
import { button, go, setNumber } from './ui.mjs'

test('scene lighting changes quality tiers, manual radius and tone curve and returns to Original', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error' && /shader|framebuffer|gl_invalid/i.test(e.text())) errors.push(e.text())
  })
  await go(page, './?example=atlas')
  await button(page.locator('.inspector'), 'Scene').click()
  const pick = page.getByRole('combobox', { name: 'Render quality', exact: true })
  await expect(pick).toHaveValue('original')
  await pick.selectOption('high')
  const curve = page.getByRole('combobox', { name: 'Tone mapping' })
  await curve.selectOption('neutral')
  const slider = page.getByRole('slider', { name: 'Occlusion' })
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('0.69')
  await page.getByRole('checkbox', { name: 'Automatic radius' }).uncheck()
  await setNumber(page, 'Contact radius', 8.25)
  await page.locator('.renderQuality').scrollIntoViewIfNeeded()
  await expect(page.locator('.saveState.saved')).toBeVisible()
  await page.screenshot({ path: info.outputPath('render-quality.png') })
  const overlap = await page
    .locator('.renderQuality .slider')
    .evaluateAll((rows) =>
      rows.some(
        (row) =>
          row.querySelector('span').getBoundingClientRect().right >
          row.querySelector('input').getBoundingClientRect().left,
      ),
    )
  expect(overlap).toBe(false)
  await pick.selectOption('draft')
  await expect(slider).toHaveCount(0)
  await pick.selectOption('standard')
  await expect(slider).toHaveValue('0.69')
  await expect(curve).toHaveValue('neutral')
  await expect(page.getByRole('textbox', { name: 'Contact radius' })).toHaveValue('8.25')
  await pick.selectOption('original')
  await expect(curve).toHaveCount(0)
  await pick.selectOption('high')
  await expect(curve).toHaveValue('aces')
  await expect(slider).toHaveValue('0.68')
  await expect(page.getByRole('checkbox', { name: 'Automatic radius' })).toBeChecked()
  expect(errors).toEqual([])
})
