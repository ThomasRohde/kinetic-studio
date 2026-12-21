import { test, expect } from '@playwright/test'

test('standalone runtime player loads, picks, swaps detail and runs a separate motion take', async ({
  page,
}) => {
  const faults = []
  page.on('pageerror', (error) => faults.push(error.message))
  await page.goto('./runtime/')
  await expect(page.getByRole('heading', { name: /Marlow/ })).toBeVisible()
  const canvas = page.locator('#canvas')
  const bounds = await canvas.boundingBox()
  await canvas.click({ position: { x: bounds.width / 2, y: bounds.height * 0.43 } })
  await expect(page.locator('#selected')).toContainText('Studio ID')
  await page.locator('#find').fill('drive')
  await page.locator('#find').press('Enter')
  await page.locator('#find').blur()
  await expect(page.locator('#selected')).toContainText('Flywheel')
  await page.getByRole('button', { name: 'Isolate' }).click()
  await page.getByRole('button', { name: 'Show all' }).click()
  await page.getByRole('button', { name: 'Frame the model' }).click()
  await page.getByRole('combobox', { name: 'Attachment point' }).selectOption('tool-face')
  await expect(page.locator('#position')).toContainText('World')
  const before = await page.locator('#position').textContent()
  await page.getByRole('combobox', { name: 'Animation clip' }).selectOption({ label: 'Tool change' })
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.locator('#position')).not.toHaveText(before)
  for (const name of ['Medium', 'Distant', 'Collision', 'Full']) {
    const button = page.getByRole('button', { name, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('#source')).toContainText(name)
  }
  await page.getByRole('button', { name: 'Camera', exact: true }).click()
  await expect(page.locator('#camera')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#files').setInputFiles({
    name: 'invalid.kinetic.clip.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  })
  await expect(page.locator('#notice')).toContainText('Kinetic motion file')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect(page.locator('#title')).toContainText('Marlow')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: 'Open files' })).toBeInViewport()
  expect(await page.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth)).toBe(
    true,
  )
  expect(faults).toEqual([])
})
