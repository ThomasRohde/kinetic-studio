import { test, expect } from '@playwright/test'
import { go } from './ui.mjs'
import { transferImage } from '../../scripts/transfer-image.mjs'
import { selectionJourney } from '../host/phase2.mjs'

async function open(page, info, url) {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page, url)
  await expect.poll(async () => (await page.webmcp.tools()).length).toBeGreaterThanOrEqual(12)
  return {
    page,
    errors,
    callTool: (name, args = {}) => page.webmcp.callTool(name, args),
    out: info.outputPath('studio'),
  }
}
test('A • Agent on a human selection in Atlas', async ({ page }, info) => {
  await page.setViewportSize({ width: 1550, height: 940 })
  const host = await open(page, info, './?example=atlas')
  await selectionJourney(host)
  expect(host.errors).toEqual([])
})
import { textureJourney, driver } from '../host/phase2.mjs'
import { button, field, choose, download, setNumber } from './ui.mjs'
test('B • original ImageGen walnut, direct chunks, picker and a clean profile', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(300000)
  const host = await open(page, info, './?example=tidal')
  const { shot } = driver(host)
  const before = await driver(host).inspect('summary')
  const cancel = new AbortController()
  await expect(
    transferImage({
      callTool: host.callTool,
      file: 'public/textures/walnut.png',
      projectId: before.projectId,
      revision: before.revision,
      signal: cancel.signal,
      onProgress: () => cancel.abort(),
    }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  await expect(page.getByText('Receiving image', { exact: false })).toHaveCount(0)
  expect(await driver(host).inspect('summary')).toMatchObject({ imageCount: 0, revision: before.revision })
  const result = await textureJourney(host)
  await button(page, 'Saved locally · Save checkpoint').click()
  await expect(page.getByText('Saved a local checkpoint')).toBeVisible()
  const file = await download(page, info, /^Project/)
  expect(file.dest.endsWith('.kinetic')).toBe(true)
  expect(file.bytes.subarray(0, 7).toString()).toBe('KINETIC')
  const glb = (await download(page, info, /^3D scene/)).bytes
  const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
  expect(json.images.some((img) => img.mimeType === 'image/png')).toBe(true)
  await button(page, 'Materials & images (M)').click()
  await expect(page.locator('.swatchGrid img')).toHaveCount(18, { timeout: 45000 })
  await shot('02-library')
  await button(page, 'Close library').click()
  expect(host.errors).toEqual([])
  const fresh = await browser.newContext({ viewport: { width: 1480, height: 940 }, reducedMotion: 'reduce' })
  try {
    const reader = await fresh.newPage()
    const again = await open(reader, info, new URL('?new=1', page.url()).href)
    const { inspect, shot } = driver(again)
    expect((await inspect('assets')).assets.total).toBe(0)
    const picker = reader.waitForEvent('filechooser')
    await choose(reader, 'File and projects', 'Import project file')
    await (await picker).setFiles(file.dest)
    await expect(field(reader, 'Texture rotation')).toHaveValue('2', { timeout: 45000 })
    const reopened = await inspect('selection')
    expect(reopened.projectId).not.toBe(result.projectId)
    expect(reopened.items[0].material).toEqual(result.items[0].material)
    expect((await inspect('assets')).assets.items[0].uses).toEqual(['timber'])
    await setNumber(reader, 'Texture rotation', 9)
    await expect.poll(async () => (await inspect('selection')).items[0]?.material?.mapping?.rotation).toBe(9)
    await reader.locator('.saveState.saved').waitFor()
    console.log('Persisting', reopened.projectId, (await inspect('summary')).revision)
    await reader.reload()
    await expect(field(reader, 'Texture rotation')).toHaveValue('9', { timeout: 45000 })
    await field(reader, 'Texture rotation').scrollIntoViewIfNeeded()
    await shot('02-reopened')
    expect(again.errors).toEqual([])
  } finally {
    await fresh.close()
  }
})
import { physicsJourney } from '../host/phase2.mjs'
test('C + D • public rigid-body run, correction, replay, bake and export', async ({ page }, info) => {
  test.setTimeout(180000)
  const host = await open(page, info)
  await physicsJourney(host)
  const glb = (await download(page, info, /^Animated 3D/)).bytes
  const data = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
  expect(data.animations).toHaveLength(1)
  expect(data.animations[0].channels.length).toBeGreaterThanOrEqual(3)
  const json = JSON.parse((await download(page, info, /^Project/)).bytes.toString())
  expect(json.physics.bake.steps).toBe(360)
  expect(json.physics.bake.tracks[0].values).toHaveLength(361 * 7)
  expect(json.motions).toHaveLength(1)
  expect(json.motions[0].targetId).toBe('gate')
  expect(host.errors).toEqual([])
})
