import { test, expect } from '@playwright/test'
import { button, go, add, setNumber, field } from './ui.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

const root = process.env.SOURCE_PROOF
async function proof(page, label) {
  if (!root) return
  await mkdir(root, { recursive: true })
  await page.screenshot({ path: root + '/' + label + '.jpg', quality: 94 })
}
test('source diagnostics select the repair, plan and stage a profile without mutating, then patch one parameter', async ({
  page,
}) => {
  test.setTimeout(80000)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page)
  const { geometry } = await call('studio_describe', { topic: 'profiles' })
  await add(page, 'Box')
  const before = await call('studio_describe')
  await button(page, 'Source').click()
  const modal = page.getByRole('dialog')
  const code = field(page, 'Sculta source')
  await button(modal, 'Profiles & materials').click()
  await expect(modal.locator('.sourceGuide')).toContainText('bolt_circle')
  await button(modal, 'Close guide').click()
  await modal.getByLabel('Include all named parts').check()
  await code.fill(geometry.source.replace('ellipse(4, 4', 'ellipse(4, -4'))
  const issue = modal.locator('.sourceIssues .error').first()
  await expect(issue).toContainText('10')
  await issue.click()
  await expect(code).toBeFocused()
  expect(await code.evaluate((el) => el.value.slice(0, el.selectionStart).split('\n').length)).toBe(10)
  await button(modal, 'Validate').click()
  await expect(modal.getByRole('alert')).toBeVisible()
  await expect(issue).toContainText('10')
  await proof(page, 'profile')
  await code.fill(geometry.source.replace(/mat\("gold".+$/, 'mat(materialId="missing")'))
  await expect(modal.getByRole('alert')).toHaveCount(0)
  await expect(issue).toContainText('missing')
  await button(modal, 'Estimate scene').click()
  await expect(modal.getByRole('alert')).toHaveText(/missing/)
  await code.fill(geometry.source)
  await button(modal, 'Estimate scene').click()
  await expect(modal.getByRole('status')).toContainText('1 to compile')
  await expect(modal.getByLabel('Source estimate')).toContainText('profile points')
  await expect(modal.locator('.sourceIssues .error')).toHaveCount(0)
  await proof(page, 'plan')
  await button(modal, 'Validate').click()
  await expect(modal.getByRole('status')).toContainText('Validated')
  expect((await call('studio_describe')).revision).toBe(before.revision)
  for (const [width, height] of [
    [820, 720],
    [390, 824],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(() => modal.locator('.dialogBody').evaluate((e) => e.scrollWidth - e.clientWidth))
      .toBeLessThan(3)
    await button(modal, 'Apply source').scrollIntoViewIfNeeded()
    await proof(page, 'plan-' + width)
  }
  await button(modal, 'Apply source').click()
  await expect(modal).toHaveCount(0)
  await page.setViewportSize({ width: 1490, height: 925 })
  await setNumber(page, 'Parameter width', 71)
  await page.locator('.sourceLine').click()
  await expect(code).toHaveValue(geometry.source.replace('width = 64', 'width = 71'))
  await modal.getByLabel('Go to definition').selectOption({ index: 2 })
  expect(await code.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd))).toContain(
    'param thickness',
  )
  await code.fill(
    geometry.source.replace('width = 64', 'width = 71').replace('thickness = 6', 'thickness = 8'),
  )
  await expect(modal.locator('.sourceFind')).toContainText('Targeted edit')
  await code.press('Control+Enter')
  await expect(modal).toHaveCount(0)
  await expect(field(page, 'Parameter thickness')).toHaveValue('8')
  await page.keyboard.press('Control+z')
  await expect(field(page, 'Parameter thickness')).toHaveValue('6')
  await expect(field(page, 'Parameter width')).toHaveValue('71')
  await proof(page, 'complete')
})

test('warm worker deadline, immediate recovery and rejected multi-solid transaction', async ({ page }) => {
  const log = []
  const call = async (name, args = {}) => {
    const start = performance.now()
    const result = await page.webmcp.callTool(name, args)
    log.push({ name, roundTripMs: +(performance.now() - start).toFixed(2), result })
    return result
  }
  await go(page)
  const box = { kind: 'box', width: 10, depth: 9, height: 8 }
  const geometry = {
    kind: 'source',
    source:
      'outer = revolve([(15,0),(20,2),(18,8),(10,13),(2,15)],segs=1000)\n_inner = revolve([(14.7,-1),(19.7,2),(17.7,8),(9.7,13),(1.7,14.7)],segs=1000)\ncap = outer | cut(_inner)',
  }
  const warm = await call('geometry_eval', { geometry: box })
  expect(warm).toMatchObject({ ok: true })
  const stopped = await call('geometry_eval', { geometry, timeoutMs: 30 })
  const restored = await call('geometry_eval', { geometry: box })
  const rollback = await call('scene_apply', {
    projectId: warm.projectId,
    revision: warm.revision,
    commands: [
      { op: 'create', node: { id: 'valid', name: 'Valid', geometry: box } },
      {
        op: 'create',
        node: {
          id: 'fault',
          name: 'Fault',
          geometry: {
            kind: 'source',
            source: 'profile loop = ellipse(-2,4,36)\ncap = extrude2d(loop,z0=0,z1=1)',
          },
        },
      },
    ],
  })
  const after = await call('scene_inspect', { detail: 'tree' })
  if (root) {
    await mkdir(root, { recursive: true })
    await writeFile(root + '/timeout.json', JSON.stringify(log, null, 2))
  }
  expect(stopped).toMatchObject({
    ok: false,
    code: 'worker_timeout',
    details: { recycled: true, deadlineMs: 30 },
  })
  expect(restored).toMatchObject({ ok: true, revision: warm.revision, diagnostics: { triangles: 12 } })
  expect(rollback).toMatchObject({
    ok: false,
    revision: warm.revision,
    details: { nodeId: 'fault', issues: [{ line: 1 }] },
  })
  expect(after).toMatchObject({ revision: warm.revision, items: [] })
})
