import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { choose, go } from './ui.mjs'

test('The app offers the Claude plugin that its catalog names', async ({ page }) => {
  await go(page)
  await choose(page, 'File and projects', 'Claude plugin…')
  const modal = page.getByRole('dialog')
  await expect(modal).toContainText('claude plugin install kinetic-studio@kinetic-studio')
  const waiting = page.waitForEvent('download')
  await modal.getByRole('link', { name: /^Download plugin/ }).click()
  const download = await waiting
  expect(download.suggestedFilename()).toBe('kinetic-studio-plugin.zip')
  const catalog = await (await page.request.get('./plugin/marketplace.json')).json()
  const digest = createHash('sha256')
    .update(await readFile(await download.path()))
    .digest('hex')
  expect(catalog.plugins[0].source.sha256).toBe(digest)
})
