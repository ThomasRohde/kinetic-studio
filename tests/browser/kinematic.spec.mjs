import { expect, test } from '@playwright/test'
import { kinematicJourney, tuningJourney } from '../host/acoustics.mjs'
import { go } from './ui.mjs'

// Keep even the user-activation and audio-clock checks device silent.
test.use({
  viewport: { width: 1540, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

async function open(page, info, url) {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page, url)
  await expect
    .poll(async () => (await page.webmcp.tools()).map(({ name }) => name))
    .toEqual(expect.arrayContaining(['sound_inspect', 'sound_render', 'sound_apply']))
  return {
    page,
    errors,
    callTool: (name, args) => page.webmcp.callTool(name, args),
    out: info.outputPath('studio'),
  }
}

test('C • Atlas gear crossings, motor pitch, looping audio clock and seek', async ({ page }, info) => {
  const host = await open(page, info, './?example=atlas')
  await kinematicJourney(host, { mutedBrowser: true })
  expect(host.errors).toEqual([])
})

test('D • hand-select bars, protect stale selections, tune brass, undo and redo', async ({ page }, info) => {
  const host = await open(page, info, './?new=1')
  await tuningJourney(host)
  expect(host.errors).toEqual([])
})
