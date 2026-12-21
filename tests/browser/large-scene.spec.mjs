import { test, expect } from '@playwright/test'
import { go, button, field } from './ui.mjs'
test.use({
  viewport: { width: 1460, height: 900 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
test('large scene keyboard picker and last timeline row stay reachable through selection changes', async ({
  page,
}, info) => {
  test.setTimeout(80000)
  page.setDefaultTimeout(11000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page)
  const { projectId, revision } = await call('studio_describe')
  const ids = Array.from({ length: 200 }, (_, i) => 'module' + (199 - i))
  const made = await call('scene_apply', {
    projectId,
    revision,
    commands: [
      ...ids.map((id, i) => ({
        op: 'create',
        node: {
          id,
          name: i < 2 ? 'Rotor hub' : i === 199 ? 'Last rotor' : 'Rotor station ' + (199 - i),
          geometry: { kind: 'box', width: 4, height: 3, depth: 5 },
          material: { color: '#196d71' },
          position: [(i % 20) * 7 - 64, Math.floor(i / 20) * 7 - 32, 3],
        },
      })),
      ...[...ids.slice(0, 84), ids.at(-1)].map((targetId, i) => ({
        op: 'motion',
        motion: { id: 'spin' + i, kind: 'spin', targetId, axis: 'z', speed: 12 + i },
      })),
      { op: 'select', ids: ['module0'] },
    ],
  })
  expect(made.ok, JSON.stringify(made).slice(0, 500)).toBe(true)
  await expect(field(page, 'Object name')).toHaveValue('Last rotor')
  const get = async () => (await call('scene_inspect', { detail: 'tree', ids: ['module0'] })).items[0]
  await button(page, 'Parent').click()
  const input = page.getByRole('combobox', { name: 'Search Parent' })
  await expect(input).toBeFocused()
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(36)
  await button(page, 'Next results').click()
  await expect(page.getByText('37–72 of 200')).toBeVisible()
  await input.press('PageUp')
  await input.fill('module1')
  await expect(page.getByRole('listbox').getByRole('option').first()).toHaveAttribute('title', / · module1$/)
  await input.fill('Rotor hub')
  await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(button(page, 'Parent')).toHaveAttribute('title', 'Rotor hub · module198')
  expect((await get()).slice(0, 2)).toEqual(['module0', 'module198'])
  await button(page, 'Parent').click()
  await input.fill('module0')
  await expect(page.getByText('No matching components')).toBeVisible()
  await input.press('Escape')
  await expect(button(page, 'Parent')).toBeFocused()
  await page.getByText('Copy or link material', { exact: true }).click()
  await button(page, 'Material source').click()
  await page.getByRole('combobox', { name: 'Search Material source' }).fill('rotor')
  await page.screenshot({ path: info.outputPath('picker.png') })
  await page.getByRole('listbox').getByRole('option').nth(1).click()
  await expect(button(page, 'Material source')).toHaveAttribute('title', 'Rotor hub · module198')
  expect((await get())[1]).toBe('module198')
  await page.keyboard.press('Control+z')
  await expect(button(page, 'Parent')).toHaveText('Scene root')
  const tracks = page.locator('.tracks')
  expect(await tracks.locator('.trackRow').count()).toBeLessThan(30)
  await tracks.hover()
  await page.mouse.wheel(0, 6400)
  await expect(tracks.getByText('Last rotor', { exact: true })).toBeInViewport()
  await tracks.getByText('Last rotor', { exact: true }).click()
  await button(page, 'All tracks · 85').click()
  await expect(tracks.locator('.trackRow')).toHaveCount(1)
  await expect(tracks.getByText('Last rotor', { exact: true })).toBeInViewport()
  await button(page, 'Selection · 1').click()
  await expect(tracks.getByText('Rotor hub').first()).toBeInViewport()
  expect(errors).toEqual([])
})
