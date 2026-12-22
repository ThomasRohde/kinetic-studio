import { test, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { desktopCollection } from '../../scripts/desk.mjs'
import { go, button, choose } from './ui.mjs'

test('Desktop collection opens only chosen local copies after review through normal importers', async ({
  page,
  request,
}, info) => {
  test.setTimeout(150000)
  const dist = process.env.KINETIC_DIST || 'dist'
  const broken = info.outputPath('bad.json')
  await writeFile(broken, '{"version":1234}')
  const { server, url } = await desktopCollection([
    '--dist',
    dist,
    '--port',
    process.env.KINETIC_COLLECTION_PORT || '5249',
    '--model',
    'public/living/Stag.glb',
    '--project',
    'public/examples/operator.kinetic.json',
    '--project',
    broken,
  ])
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const reads = []
  page.on('request', (req) => {
    if (req.url().includes('/collection/')) reads.push(new URL(req.url()).pathname)
  })
  try {
    expect((await request.get(new URL('collection/list', url).href)).status()).toBe(404)
    await go(page, url)
    expect(new URL(page.url()).hash).toBe('')
    expect(reads).toEqual([])
    await page.webmcp.tools()
    const state = () => page.webmcp.callTool('studio_describe', {})
    const empty = await state()
    expect(empty.nodes).toBe(0)
    const open = () => choose(page, 'File and projects', 'Local collection')
    await open()
    const dialog = page.getByRole('dialog', { name: 'Local collection' })
    const file = (name) => dialog.getByRole('button', { name })
    await expect(file(/Stag.glb/)).toBeVisible()
    expect(reads).toHaveLength(1)
    await page.setViewportSize({ width: 360, height: 640 })
    await expect(file(/Stag.glb/)).toBeInViewport()
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    await page.screenshot({ path: info.outputPath('local-collection.png') })
    await page.setViewportSize({ width: 1440, height: 900 })
    await file(/bad.json/).click()
    await expect(dialog.getByRole('alert')).toBeVisible()
    await file(/Stag.glb/).click()
    const models = page.getByRole('dialog', { name: 'Living Worlds' })
    await expect(models.getByRole('heading', { name: /Stag/ })).toBeVisible()
    const place = button(models, 'Place model')
    await expect(place).toBeEnabled({ timeout: 30000 })
    await place.click()
    await expect(models).toHaveCount(0)
    const changed = await state()
    expect(changed).toMatchObject({ projectId: empty.projectId, nodes: 1, revision: 1 })
    await open()
    await file(/operator.kinetic.json/).click()
    await expect(dialog).toHaveCount(0, { timeout: 45000 })
    await expect.poll(state).toMatchObject({ name: 'THE OPERATOR', nodes: 310, revision: 0 })
    const reopened = await state()
    expect(reopened.projectId).not.toBe(changed.projectId)
    await page.reload()
    await expect(button(page, 'File and projects')).toBeVisible()
    await button(page, 'File and projects').click()
    await expect(page.getByRole('menuitem', { name: /Local collection/ })).toHaveCount(0)
    expect(reads).toHaveLength(5)
    expect(errors).toEqual([])
  } finally {
    await page.close()
    await server.close()
  }
})
