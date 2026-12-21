import { test, expect } from '@playwright/test'
import { button, choose, field, go, setNumber } from './ui.mjs'

async function sequence(page) {
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const result = await call('scene_apply', {
    projectId,
    revision,
    label: 'Stage camera sequence',
    commands: [
      { op: 'timeline', patch: { duration: 8 } },
      {
        op: 'create',
        node: {
          id: 'plinth',
          name: 'Display base',
          position: [0, 0, -12],
          geometry: { kind: 'box', width: 92, depth: 48, height: 8 },
          material: { color: '#327279', metalness: 0.35, roughness: 0.5 },
        },
      },
      {
        op: 'create',
        node: {
          id: 'slider',
          name: 'Sliding carriage',
          position: [0, 0, 1],
          geometry: { kind: 'box', width: 18, depth: 36, height: 18 },
          material: { color: '#f5974c', metalness: 0.15, roughness: 0.4 },
        },
      },
      {
        op: 'motion',
        motion: {
          kind: 'oscillate',
          id: 'sweep',
          targetId: 'slider',
          axis: 'x',
          property: 'position',
          amplitude: 33,
          frequency: 0.5,
        },
      },
      {
        op: 'motion',
        motion: {
          kind: 'keys',
          id: 'travel',
          targetId: '$camera',
          property: 'cameraPosition',
          keys: [
            { time: 0, value: [90, -125, 72] },
            { time: 8, value: [-90, -140, 60] },
          ],
        },
      },
    ],
  })
  expect(result).toMatchObject({ ok: true })
  const read = () => call('scene_inspect', { detail: 'shots' })
  const track = async () => (await call('scene_inspect', { detail: 'keys', motionId: 'travel' })).keys.items
  const dialog = page.getByRole('dialog', { name: 'Shot editor' })
  return { dialog, read, track, call }
}

async function rename(scope, label, name) {
  await field(scope, label).fill(name)
  await field(scope, label).press('Enter')
}

async function drag(page, locator, dx, dy = 0) {
  const box = await locator.boundingBox()
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
  await page.mouse.up()
}

test('Shot guides survive a dialog change, seed delivery and respect explicit agent settings', async ({
  page,
}) => {
  const { dialog, read, call } = await sequence(page)
  const before = await read()
  await button(page, 'Shot editor').click()
  await dialog.getByLabel('Preview aspect').selectOption('4:3')
  await button(dialog, 'Safe areas').click()
  await button(dialog, 'Rule of thirds').click()
  await page.keyboard.press('Escape')
  await button(page, 'Shot editor').click()
  await expect(dialog.getByLabel('Preview aspect')).toHaveValue('4:3')
  for (const name of ['Safe areas', 'Rule of thirds'])
    await expect(button(dialog, name)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await button(page, 'Export').click()
  const out = page.getByRole('dialog', { name: 'Export' })
  const size = out.getByLabel('Resolution')
  for (const name of [/^Animation MP4/, /^Still image/]) {
    await out.getByRole('button', { name }).click()
    await expect(size).toHaveValue('fourThree')
    await expect(button(out, 'Safe areas')).toHaveAttribute('aria-pressed', 'true')
    const preview = out.getByRole('img', { name: 'Output framing preview' })
    await expect(preview).toBeVisible()
    const box = await preview.boundingBox()
    expect(box.width / box.height).toBeCloseTo(4 / 3, 2)
    await size.selectOption('portrait')
  }
  await page.keyboard.press('Escape')
  const { projectId, revision } = before
  expect(
    await call('project_export', {
      action: 'review',
      projectId,
      revision,
      format: 'png',
      options: { width: 1080, height: 1080 },
    }),
  ).toMatchObject({ ok: true })
  await expect(size).toHaveValue('square')
  await page.keyboard.press('Escape')
  expect(await read()).toMatchObject({ projectId, revision, viewRevision: before.viewRevision })
  await choose(page, 'File and projects', 'New project')
  await button(page, 'Create project').click()
  await button(page, 'Shot editor').click()
  await expect(dialog.getByLabel('Preview aspect')).toHaveValue('16:9')
  await expect(button(dialog, 'Safe areas')).toHaveAttribute('aria-pressed', 'false')
})

test('Compose and review a sequence without changing the existing camera track', async ({ page }, info) => {
  const { dialog, read, track } = await sequence(page)
  const keys = await track()
  await button(page, 'Shot editor').click()
  const preview = dialog.getByRole('img', { name: 'Sequence preview' })
  await expect(preview).toHaveAttribute('data-time', '0', { timeout: 30000 })
  const click = (name) => button(dialog, name).click()
  await click('Add shot')
  await rename(dialog, 'Shot name', 'Opening')
  await expect(button(dialog, 'Select Opening')).toBeVisible()
  await click('Smooth')
  await expect(button(dialog, 'End view')).toHaveAttribute('aria-pressed', 'true')
  await setNumber(dialog, 'Shot field of view', 29)
  await dialog.getByLabel('Set view from').selectOption('track')
  await expect(field(dialog, 'Shot position X')).toHaveValue('0')
  await setNumber(dialog, 'Shot field of view', 29)
  await click('Save view')
  await click('Rename')
  await rename(dialog, 'Bookmark name', 'Medium shot')
  await expect
    .poll(read)
    .toMatchObject({ bookmarks: { items: [{ name: 'Medium shot', camera: { fov: 29 } }] } })
  await click('Start view')
  await click('Duplicate')
  await expect(button(dialog, 'Select Opening copy')).toBeVisible()
  await rename(dialog, 'Shot name', 'Detail')
  await click('Apply')
  await expect(field(dialog, 'Shot field of view')).toHaveValue('29')
  await click('Linear')
  await dialog.getByLabel('Set view from').selectOption('Front')
  await expect.poll(read).toMatchObject({
    shots: {
      items: [
        { name: 'Opening', start: 0, end: 4, transition: 'smooth', to: { fov: 29 } },
        {
          name: 'Detail',
          start: 4,
          end: 8,
          transition: 'linear',
          from: { fov: 29 },
          to: { position: [0, expect.any(Number), -3] },
        },
      ],
    },
  })
  await click('Move shot earlier')
  await expect.poll(read).toMatchObject({
    shots: {
      items: [
        { name: 'Detail', start: 0 },
        { name: 'Opening', start: 4 },
      ],
    },
  })
  await click('Move shot later')
  await click('Start view')
  await click('Dolly in')
  await click('Rule of thirds')
  await click('Safe areas')
  await expect(dialog.locator('.shotThirds')).toBeVisible()
  await expect(dialog.locator('.shotSafe')).toBeVisible()
  await expect(dialog.locator('.shotStrip canvas[aria-busy=false]')).toHaveCount(2)
  await expect(preview).toHaveAttribute('aria-busy', 'false')
  await page.screenshot({ path: info.outputPath('shot-editor.png') })
  await dialog.getByLabel('Preview aspect').selectOption('9:16')
  const box = await preview.boundingBox()
  expect(box.width / box.height).toBeCloseTo(9 / 16, 2)
  const before = (await read()).shots.items[1].from
  await drag(page, preview, 26, 10)
  await expect.poll(async () => (await read()).shots.items[1].from.position).not.toEqual(before.position)
  await click('Undo')
  await expect.poll(async () => (await read()).shots.items[1].from).toEqual(before)
  await click('Redo')
  await click('Cut')
  await expect(button(dialog, 'End view')).toBeDisabled()
  await expect
    .poll(read)
    .toMatchObject({ shots: { items: [{ name: 'Opening' }, { name: 'Detail', transition: 'cut' }] } })
  await click('Delete bookmark')
  await click('Delete shot')
  await expect.poll(read).toMatchObject({ shots: { items: [{ name: 'Opening' }] }, bookmarks: { items: [] } })
  await expect(track()).resolves.toEqual(keys)
  await click('Close')
})

test('Play, split, trim and extend in single undo steps', async ({ page }, info) => {
  const { dialog, read } = await sequence(page)
  await button(page, 'Play (Space)').click()
  await choose(page, 'File and projects', 'Shot editor')
  const click = (name) => button(dialog, name).click()
  await expect(button(dialog, 'Pause preview')).toBeVisible()
  const preview = dialog.getByRole('img', { name: 'Sequence preview' })
  await expect(preview).toHaveAttribute('aria-busy', 'false', { timeout: 30000 })
  const first = await preview.getAttribute('data-time')
  await expect(preview).not.toHaveAttribute('data-time', first)
  await click('Pause preview')
  await click('Return to start')
  await click('Add shot')
  await setNumber(dialog, 'Preview time', 2)
  await click('Split')
  await expect.poll(read).toMatchObject({
    shots: {
      items: [
        { start: 0, end: 2 },
        { start: 2, end: 4 },
      ],
    },
  })
  await expect(button(dialog, 'Select Shot 01 B')).toHaveAttribute('aria-pressed', 'true')
  await setNumber(dialog, 'Shot end', 5)
  await setNumber(dialog, 'Shot start', 3)
  const rail = await dialog.locator('.shotRail').boundingBox()
  const cutIn = button(dialog, 'Trim shot start'),
    cutOut = button(dialog, 'Trim shot end')
  expect(Math.abs((await cutIn.boundingBox()).y - (await cutOut.boundingBox()).y)).toBeLessThan(1)
  await drag(page, cutIn, -rail.width / 8)
  await expect(field(dialog, 'Shot start')).toHaveValue('2')
  await click('Undo')
  await expect(field(dialog, 'Shot start')).toHaveValue('3')
  await click('Redo')
  await expect(field(dialog, 'Shot start')).toHaveValue('2')
  await drag(page, cutOut, (rail.width * 3) / 8)
  await expect(field(dialog, 'Shot end')).toHaveValue('8')
  await click('Extend and duplicate')
  await expect.poll(read).toMatchObject({
    duration: 14,
    shots: {
      items: [
        { start: 0, end: 2 },
        { start: 2, end: 8 },
        { start: 8, end: 14 },
      ],
    },
  })
  await click('Undo')
  await expect.poll(read).toMatchObject({
    duration: 8,
    shots: {
      items: [
        { start: 0, end: 2 },
        { start: 2, end: 8 },
      ],
    },
  })
  await click('Select Shot 01')
  await click('Next frame')
  await expect(field(dialog, 'Preview time')).toHaveValue('0.0333')
  await click('Previous frame')
  await expect(field(dialog, 'Preview time')).toHaveValue('0')
  await click('Play shot')
  await expect(button(dialog, 'Pause shot')).toBeVisible()
  await expect(button(dialog, 'Play shot')).toBeVisible()
  await expect(field(dialog, 'Preview time')).toHaveValue('2')
  await expect(dialog.locator('.shotNow')).toHaveText('Shot 01 · End')
  await click('Select Shot 01 B')
  await setNumber(dialog, 'Shot start', 7)
  await click('Play shot')
  await expect(button(dialog, 'Play shot')).toBeVisible()
  await expect(field(dialog, 'Preview time')).toHaveValue('8')
  await click('Undo')
  await expect(field(dialog, 'Shot start')).toHaveValue('2')
  await setNumber(dialog, 'Preview time', 1.8)
  await click('Play preview')
  await expect(dialog.locator('.shotNow')).toHaveText('Shot 01 B')
  await click('Pause preview')
  await expect(button(dialog, 'Select Shot 01 B')).toHaveAttribute('aria-pressed', 'true')
  await click('Return to start')
  await click('Play preview')
  await expect(button(dialog, 'Pause preview')).toBeVisible()
  await click('Close')
  await expect(button(page, 'Pause (Space)')).toBeVisible()
  await button(page, 'Pause (Space)').click()
  await button(page, 'Shot editor').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dialog.getByLabel('Shot name')).toBeVisible()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(preview).toHaveAttribute('aria-busy', 'false')
  await page.screenshot({ path: info.outputPath('shot-phone.png') })
  await expect
    .poll(() => dialog.locator('.shotEditor').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1)
  await click('Select Shot 01 B')
  await click('Smooth')
  await expect(button(dialog, 'End view')).toHaveAttribute('aria-pressed', 'true')
  await setNumber(dialog, 'Shot field of view', 21)
  await page.screenshot({ path: info.outputPath('shot-phone-settings.png') })
  await click('Close')
})

test('Keep a long sequence bounded through scrubbing, edits and immediate reopen', async ({ page }) => {
  const { dialog, call, read } = await sequence(page)
  const from = { projection: 'perspective', position: [0, -100, 0], target: [0, 0, 0], fov: 36 }
  const { projectId, revision } = await call('scene_inspect')
  const result = await call('scene_apply', {
    projectId,
    revision,
    label: 'Build long sequence',
    commands: [
      { op: 'timeline', patch: { duration: 256 } },
      ...Array.from({ length: 256 }, (_, i) => ({
        op: 'shot',
        shot: {
          id: 'cut-' + i,
          name: 'Take ' + (i + 1),
          start: i,
          end: i + 1,
          from,
          transition: 'cut',
        },
      })),
    ],
  })
  expect(result).toMatchObject({ ok: true })
  const open = () => button(page, 'Shot editor').click()
  await open()
  const click = (name) => button(dialog, name).click()
  const allocated = dialog.locator('.shotStrip canvas:not([width="1"])')
  const preview = dialog.getByRole('img', { name: 'Sequence preview' })
  await expect(button(dialog, 'Add shot')).toBeDisabled()
  await expect(button(dialog, 'Select Take 1').getByRole('img')).toHaveAttribute('data-time', '0', {
    timeout: 30000,
  })
  await expect.poll(() => allocated.count()).toBeLessThan(12)
  await setNumber(dialog, 'Preview time', 255)
  await expect(button(dialog, 'Select Take 256')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(dialog, 'Select Take 256').getByRole('img')).toHaveAttribute('data-time', '255')
  await expect(button(dialog, 'Select Take 1').getByRole('img')).toHaveAttribute('width', '1')
  await expect.poll(() => allocated.count()).toBeLessThan(12)
  await click('Smooth')
  const y = field(dialog, 'Shot position Y')
  await y.fill('100')
  await y.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('passes through')
  await expect(y).toHaveValue('-84')
  await click('Dismiss shot error')
  await dialog.getByLabel('Preview aspect').selectOption('9:16')
  await dialog.getByLabel('Preview aspect').selectOption('1:1')
  await expect(preview).toHaveAttribute('height', '960')
  await expect(preview).toHaveAttribute('width', '960')
  await click('Close')
  await open()
  await expect(preview).toHaveAttribute('data-time', '256', { timeout: 30000 })
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect((await read()).shots.total).toBe(256)
  await click('Close')
})
