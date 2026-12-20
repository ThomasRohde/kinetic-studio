import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
export const button = (page, name) => page.getByRole('button', { name, exact: true })
export const field = (page, name) => page.getByRole('textbox', { name, exact: true })
export async function go(page, url = './?new=1') {
  await page.goto(url)
  await button(page, 'File and projects').waitFor()
  await expect(page.locator('.loading')).toHaveCount(0, { timeout: 45000 })
  await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 20000 })
}
export async function choose(page, trigger, item) {
  await button(page, trigger).click()
  await page.getByRole('menuitem', { name: item }).first().click()
}
export async function setNumber(page, label, value) {
  const box = field(page, label)
  await box.fill(String(value))
  await box.press('Enter')
  await expect(box).toHaveValue(String(value))
}
export async function add(page, name) {
  await button(page, 'Add').click()
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  if (name !== 'Sculta-Pipe')
    await expect(field(page, 'Object name')).toHaveValue(
      name === 'Assembly' ? 'Group' : new RegExp('^' + name),
    )
}
export async function download(page, info, format, width) {
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: format }).first().click()
  if (width) await dialog.getByRole('combobox').selectOption(String(width))
  const file = page.waitForEvent('download', { timeout: 60000 })
  await button(page, 'Download').click()
  const result = await Promise.race([
    file,
    dialog
      .getByRole('alert')
      .innerText({ timeout: 61000 })
      .then((text) => {
        throw Error(text)
      }),
  ])
  const dest = info.outputPath(result.suggestedFilename())
  await result.saveAs(dest)
  await expect(dialog).toHaveCount(0)
  const bytes = await readFile(dest)
  return { dest, bytes }
}
