import { expect, test } from '@playwright/test'
import { marbleJourney, checkMarbleCopy } from '../host/marble.mjs'
import { go, button, choose, download } from './ui.mjs'

test('B • roll, gate, free flight, impact, removal, reset, bake and reopen', async ({
  page,
  browser,
}, info) => {
  const errors = []
  async function open(tab, url) {
    tab.on('pageerror', (e) => errors.push(String(e)))
    await go(tab, url)
    await expect.poll(async () => (await tab.webmcp.tools()).map((t) => t.name)).toContain('sound_render')
    return {
      page: tab,
      callTool: (name, args) => tab.webmcp.callTool(name, args),
      out: info.outputPath('studio'),
    }
  }
  const result = await marbleJourney(await open(page, './?new=1'))
  await button(page, 'Saved locally · Save checkpoint').click()
  await expect(page.getByText('Saved a local checkpoint')).toBeVisible()
  const project = await download(page, info, /^Project/)
  const { physics } = JSON.parse(project.bytes.toString())
  expect(physics.bake.steps).toBe(720)
  expect(physics.bake.acoustic.overflow).toBe(0)
  expect(physics.bake.acoustic.values.length).toBeGreaterThan(0)
  const fresh = await browser.newContext({ viewport: { width: 1480, height: 940 }, reducedMotion: 'reduce' })
  try {
    const reader = await fresh.newPage()
    const again = await open(reader, new URL('?new=1', page.url()).href)
    const chooser = reader.waitForEvent('filechooser')
    await choose(reader, 'File and projects', 'Import project file')
    await (await chooser).setFiles(project.dest)
    await expect.poll(async () => (await again.callTool('sound_inspect', {})).recording).toBe('baked')
    await checkMarbleCopy(again, result)
    expect(errors).toEqual([])
  } finally {
    await fresh.close()
  }
})
