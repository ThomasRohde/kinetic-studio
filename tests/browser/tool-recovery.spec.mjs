import { test, expect } from '@playwright/test'
import { button, go, download, setNumber } from './ui.mjs'

test('An interrupted shot editor request leaves the edited project available for download', async ({
  page,
}, info) => {
  let interrupted = false
  await page.route(/\/Shots(?:-[\w-]+\.js|\.tsx)(?:\?.*)?$/, (route) => {
    interrupted = true
    return route.abort()
  })
  await go(page, './?example=atlas')
  await setNumber(page, 'Frames per second', 18)
  expect(interrupted).toBe(false)
  await button(page, 'Shot editor').click()
  const modal = page.getByRole('dialog')
  await expect(modal.getByRole('alert')).toContainText('could not open')
  expect(interrupted).toBe(true)
  await button(modal, 'Return to Studio').click()
  await expect(modal).toHaveCount(0)
  const json = JSON.parse((await download(page, info, /^Project/)).bytes.toString())
  expect(json.motions).toHaveLength(13)
  expect(json.timeline.fps).toBe(18)
  expect(json.nodes.find((n) => n.id === 'sun').geometry.teeth).toBe(24)
})
