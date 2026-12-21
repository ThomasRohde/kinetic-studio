import { test, expect } from '@playwright/test'
import { button, go, choose, setNumber, field } from './ui.mjs'
import { mkdir } from 'node:fs/promises'
test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

const stamp = ({ projectId, revision }) => ({ projectId, revision })
async function proof(page, label) {
  if (!process.env.LAB_PROOF) return
  await mkdir(process.env.LAB_PROOF, { recursive: true })
  await page.screenshot({ path: process.env.LAB_PROOF + '/' + label + '.jpg', quality: 94 })
}
async function ready(page) {
  const lab = page.getByRole('dialog', { name: 'Surface lab' })
  await expect(lab.locator('.labPicture')).toBeVisible()
  await expect(lab.locator('.labProgress')).toHaveCount(0, { timeout: 15000 })
  await expect(lab.getByRole('alert')).toHaveCount(0)
  return lab
}
test('Per-part recipe, wear, named assignment, stage, restore and undo', async ({ page }) => {
  test.setTimeout(80000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 200))
  })
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await page.setViewportSize({ width: 1550, height: 940 })
  await go(page)
  const guide = await call('studio_describe', { topic: 'surfaces' })
  const commands = [
    ...guide.commands,
    { op: 'select', ids: ['gauge'] },
    { op: 'camera', patch: { target: [-19, 0, 0], position: [-3, -48, 118], fov: 36 } },
  ]
  const edit = { ...stamp(guide), commands }
  expect(await call('scene_apply', { ...edit, estimate: true })).toMatchObject({
    revision: 0,
    applied: 0,
    estimate: { newDefinitions: 1, feasible: true },
  })
  expect(await call('scene_apply', { ...edit, dryRun: true })).toMatchObject({ revision: 0, applied: 0 })
  const done = await call('scene_apply', edit)
  expect(done).toMatchObject({ ok: true, revision: 1 })
  const regions = async (id = 'gauge') =>
    (await call('geometry_inspect', { id, detail: 'regions' })).regions.items
  const get = (rows, part) => rows.find((r) => r.part === part)
  expect(get(await regions(), 'caseback')).toMatchObject({ effective: 'oxide' })
  expect(get(await regions('second'), 'bezel')).toMatchObject({ override: 'oxide' })
  await page
    .locator('.regionList')
    .getByRole('button', { name: /caseback/ })
    .click()
  await proof(page, 'assignment')
  await button(page, 'Edit region finish').click()
  const lab = await ready(page)
  await expect(lab.locator('.labGrid img')).toHaveCount(20, { timeout: 25000 })
  await button(lab, 'Painted industrial steel').click()
  await setNumber(lab, 'Surface seed', 824)
  await button(lab, 'Age').click()
  await button(lab, 'Abandoned').click()
  await button(lab, 'Mapping').click()
  await lab.getByLabel('Project wear from geometry').check()
  await expect(lab.getByLabel('Lab projection')).toHaveValue('box')
  await button(lab, 'Age').click()
  await button(lab, 'Collar').click()
  await ready(page)
  await expect(lab.getByLabel('Comparison position')).toBeVisible()
  await lab.getByLabel('Comparison position').fill('0.39')
  await field(lab, 'Shared finish ID').fill('cinder')
  await proof(page, 'lab')
  await button(lab, 'Surface').click()
  await ready(page)
  await proof(page, 'factors')
  await button(lab, 'Mapping').click()
  await button(lab, 'Part').click()
  await ready(page)
  await proof(page, 'projection')
  await button(lab, 'Save & assign').click()
  await expect(lab).toHaveCount(0, { timeout: 16000 })
  const saved = await call('scene_inspect', { detail: 'palette', materialId: 'cinder' })
  expect(saved).toMatchObject({
    revision: 2,
    material: {
      procedural: { kind: 'paintedSteel', seed: 824, weather: { style: 'abandoned' } },
      mapping: { reliefMask: true },
    },
    users: { total: 2 },
  })
  await expect(page.locator('.saveState.saved')).toBeVisible()
  await page.reload()
  await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 20000 })
  expect(get(await regions('second'), 'caseback')).toMatchObject({ effective: 'cinder' })
  expect(get(await regions('second'), 'bezel')).toMatchObject({ effective: 'oxide' })
  await page
    .locator('.regionList')
    .getByRole('button', { name: /caseback/ })
    .click()
  await button(page, 'Edit region finish').click()
  await ready(page)
  await lab.getByLabel('Apply surface to').selectOption('edit')
  await button(lab, 'Age').click()
  await button(lab, 'Factory').click()
  await ready(page)
  await button(lab, 'Update shared').click()
  await expect(lab).toHaveCount(0, { timeout: 16000 })
  expect(await call('scene_inspect', { detail: 'palette', materialId: 'cinder' })).toMatchObject({
    revision: 3,
    material: { procedural: { weather: { style: 'factory' } } },
  })
  await page.keyboard.press('Control+z')
  await expect
    .poll(
      async () =>
        (await call('scene_inspect', { detail: 'palette', materialId: 'cinder' })).material.procedural.weather
          .style,
    )
    .toBe('abandoned')
  const old = await call('studio_describe')
  await page.getByLabel('Shading normals').selectOption('flat')
  await expect
    .poll(async () => (await call('geometry_inspect', { id: 'gauge', detail: 'regions' })).shading.mode)
    .toBe('flat')
  expect(
    await call('scene_apply', {
      ...stamp(old),
      commands: [{ op: 'region', id: 'gauge', part: 'bezel', materialId: null }],
    }),
  ).toMatchObject({ code: 'stale' })
  await choose(page, 'File and projects', 'Surface lab…')
  await ready(page)
  await button(lab, 'Technical fabric').or(button(lab, 'Heavy technical fabric')).first().click()
  await button(lab, 'Sphere').click()
  await ready(page)
  for (const [width, height] of [
    [1000, 720],
    [760, 920],
    [390, 824],
  ]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => lab.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThan(3)
    await proof(page, 'lab-' + width)
  }
  await button(lab, 'Cancel').click()
  expect(errors).toEqual([])
})
