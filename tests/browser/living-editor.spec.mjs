import { test, expect } from '@playwright/test'
import { button, field, go, setNumber } from './ui.mjs'

const sizes = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 720],
  [768, 1024],
  [680, 780],
  [412, 860],
  [360, 640],
  [640, 360],
]
const living = (page) => button(page, 'Living Worlds')
const dialog = (page) => page.getByRole('dialog', { name: 'Living Worlds' })
async function open(page) {
  const btn = living(page)
  if (await btn.isVisible()) await btn.click()
  else {
    await button(page, 'File and projects').click()
    await page.getByRole('menuitem', { name: /Living Worlds/ }).click()
  }
  await expect(dialog(page)).toBeVisible()
}
async function place(page, name) {
  await open(page)
  const modal = dialog(page)
  const filter = modal.getByRole('searchbox', { name: 'Find a generator' })
  await filter.fill(name)
  await filter.press('Tab')
  await expect(modal.getByRole('button', { name: new RegExp('^' + name) })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(modal.getByText(/triangles/)).toBeVisible({ timeout: 30000 })
  const add = button(modal, 'Place ' + name)
  await expect(add).toBeEnabled()
  await add.click()
  await expect(modal).toHaveCount(0, { timeout: 30000 })
}
test('Living Worlds fits the screen and supports generator browsing and keyboard focus recovery', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  await open(page)
  const modal = dialog(page)
  await expect(modal.getByText(/triangles/)).toBeVisible()
  await button(modal, 'Toggle preview').click()
  const problems = []
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const add = button(modal, 'Place Maintenance engineer')
    await add.focus()
    await expect(add).toBeInViewport({ ratio: 0.98 })
    const metrics = await modal.evaluate((d) => {
      const clipped = Array.from(
        d.querySelectorAll(
          'button,.dialogBody,.lw-shelf,.lw-detail,.lw-detail span,.lw-shelf small,.lw-turn small',
        ),
      )
        .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent.slice(0, 22))
      const outside = Array.from(document.querySelectorAll('.toolbar button'))
        .filter((el) => {
          const b = el.getBoundingClientRect()
          return b.width > 1 && (b.left < 0 || b.right > innerWidth + 0.5)
        })
        .map((el) => el.getAttribute('aria-label') || el.textContent)
      return { clipped, outside }
    })
    await page.screenshot({ path: info.outputPath('browse-' + width + 'x' + height + '.png') })
    if (metrics.clipped.length || metrics.outside.length) problems.push({ width, ...metrics })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Escape')
  await expect(living(page)).toBeFocused()
  expect(problems).toEqual([])
  expect(errors).toEqual([])
})
test('Stage a valve and engineer, edit a wardrobe and link an independently posed second body', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  await place(page, 'Service platform')
  await place(page, 'Maintenance engineer')
  await expect(field(page, 'Object name')).toHaveValue('Maintenance engineer')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const summary = await call('scene_inspect')
  expect(summary.timeline.duration).toBe(32)
  const id = summary.activeId
  await call('timeline_control', {
    projectId: summary.projectId,
    revision: summary.revision,
    viewRevision: summary.viewRevision,
    time: 15,
    playing: false,
  })
  await expect(page.getByRole('combobox', { name: 'Action', exact: true })).toHaveValue('operator')
  await button(page, 'Workwear').click()
  const helmet = page.getByRole('checkbox', { name: 'Helmet', exact: true })
  await expect(helmet).toBeChecked()
  // Studio commits a wardrobe change after rebuilding the actor. Playwright's
  // uncheck() tests the DOM immediately, before that transaction can finish.
  await helmet.click()
  await expect(helmet).not.toBeChecked()
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(helmet).toBeChecked()
  await page.getByText('Character definition', { exact: true }).click()
  await page.getByLabel('New definition name').fill('Station engineer')
  await button(page, 'Define character').click()
  await expect(page.getByText(/1 linked/)).toBeVisible()
  await button(page, 'Add linked variant').click()
  await expect(page.getByText(/2 linked/)).toBeVisible()
  await setNumber(page, 'Height', 1690)
  const members = (await call('scene_inspect', { detail: 'nodes' })).nodes.filter(
    (n) => n.living?.kind === 'person',
  )
  expect(members).toHaveLength(2)
  expect(members.map((n) => n.living.options.height)).toEqual([1690, 1690])
  expect(members.find((n) => n.id === id).living.options.action).toBe('operator')
  expect(members.find((n) => n.id !== id).living.options.action).not.toBe('operator')
  await button(page, 'Frame selection or scene (F)').click()
  await page.screenshot({ path: info.outputPath('variant.png') })
  await page.getByText(/2 linked/).click()
  await button(page, 'Make independent').click()
  await setNumber(page, 'Height', 1770)
  const updated = (await call('scene_inspect', { detail: 'nodes' })).nodes.filter(
    (n) => n.living?.kind === 'person',
  )
  expect(updated.map((n) => n.living.options.height).sort()).toEqual([1690, 1770])
  expect(errors).toEqual([])
})
test('Thin one patch with the keyboard, prune birch and restore both without a seed change', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  await place(page, 'Autumn crossing')
  await button(page, 'Local planting').click()
  const map = page.getByRole('group', { name: /^Terrain brush/ })
  await button(page, 'Thin').click()
  await expect(map).toHaveAttribute('aria-busy', 'false')
  await map.press('Shift+ArrowLeft')
  await map.press('=')
  await expect(button(page, 'Fit entire terrain')).toHaveText('2×')
  const apply = button(page, 'Apply thinning')
  await expect(apply).toBeEnabled()
  await page.screenshot({ path: info.outputPath('thin.png') })
  await apply.click()
  const remove = button(page, 'Remove last thinning stroke')
  await expect(remove).toBeEnabled()
  await remove.click()
  await expect(remove).toHaveCount(0)
  await page.getByText('Species styling', { exact: true }).click()
  const sample = page.getByRole('checkbox', { name: 'Separate shape seed' })
  // Geometry is staged off the main thread. The previous recipe stays
  // active until the terrain worker returns, even for one toggle.
  await sample.click()
  await expect(sample).toBeChecked()
  await expect(field(page, 'Silver birch shape seed')).toBeVisible()
  await page.getByText(/^Shared branches/).click()
  await button(page, 'Prune').click()
  await expect(button(page, 'Regrow')).toBeEnabled()
  await expect(page.getByText(/^Shared branches/)).toContainText('1 edited')
  await page.screenshot({ path: info.outputPath('pruned.png') })
  await button(page, 'Reset silver birch').click()
  await expect(sample).not.toBeChecked()
  await expect(button(page, 'Prune')).toBeEnabled()
  expect(errors).toEqual([])
})

test('The empty scene exercise previews, seeks to a grip and undoes both objects together', async ({
  page,
}, info) => {
  await go(page)
  await button(page, 'People, nature & models').click()
  const modal = dialog(page)
  await modal.getByRole('checkbox', { name: /Include service platform/ }).check()
  await expect(modal.getByText(/triangles/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('exercise.png') })
  await button(modal, 'Stage valve exercise').click()
  await expect(modal).toHaveCount(0)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const d = await call('scene_inspect')
  expect(d).toMatchObject({ total: 2, soundSources: 2, revision: 1, timeline: { duration: 32, time: 0 } })
  const { projectId, revision } = d
  const pose = await call('timeline_control', { projectId, revision, playing: false, time: 14 })
  expect(pose.ok).toBe(true)
  await expect(page.getByRole('combobox', { name: 'Action', exact: true })).toHaveValue('operator')
  await page.screenshot({ path: info.outputPath('exercise-grip.png') })
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(page.getByText('Empty scene')).toBeVisible()
  expect(await call('scene_inspect')).toMatchObject({ total: 0, soundSources: 0 })
})
