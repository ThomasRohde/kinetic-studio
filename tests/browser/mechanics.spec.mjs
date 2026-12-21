import { test, expect } from '@playwright/test'
import { button, choose, field, go, setNumber } from './ui.mjs'

test.use({
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
const stamp = ({ projectId, revision }) => ({ projectId, revision })
const inspect = (call, args = {}) => call('scene_inspect', { detail: 'mechanics', ...args })
const route = (result, id) => result.items.find((r) => r.type === 'constraint' && r.constraint.id === id)

test('RIGGER • solve the hoist, inspect its graph, catch a bad sheave, change the drum and undo', async ({
  page,
}) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?example=rigger')
  const t = 6.5
  const scene = await inspect(call, { time: t })
  expect(scene).toMatchObject({ ok: true, constraints: 7, attachments: 18, issueCount: 0 })
  const r = route(scene, 'reeving')
  expect(r.dependsOn).toEqual(
    expect.arrayContaining([{ constraintId: 'arm' }, { constraintId: 'keepLevel' }]),
  )
  expect(r.reading).toMatchObject({
    status: 'ok',
    wound: expect.closeTo(-46, 6),
    drumAngle: expect.closeTo(351.414, 3),
  })
  expect(r.reading.contacts).toHaveLength(3)
  expect((await call('timeline_control', { ...stamp(scene), time: t, playing: false })).ok).toBe(true)
  await button(page, 'Motion').click()
  await field(page, 'Find a mechanism or pin').fill('Three-sheave')
  const graph = page.locator('.mechGraph')
  await expect(graph).toContainText('Level head')
  await expect(graph).toContainText('Winding drum')
  await expect(page.locator('.mechRead')).toContainText('351.414 °')
  await button(page.locator('.mechActions'), 'Edit').click()
  const check = button(page.locator('.mechEdit'), 'Check')
  const wheel = page.locator('.mechStation').first()
  await setNumber(wheel, 'Pitch radius', 1)
  await check.click()
  await expect(page.locator('.mechEdit [role="alert"]')).toContainText('larger radius')
  expect((await call('scene_inspect')).revision).toBe(scene.revision)
  await setNumber(wheel, 'Pitch radius', 16)
  await setNumber(page, 'Drum radius', 12)
  await check.click()
  await expect(page.locator('.mechEdit .mechRead')).toContainText('219.634 °')
  await button(page.locator('.mechEdit'), 'Apply').click()
  await expect(page.locator('.mechEdit')).toHaveCount(0)
  const changed = await inspect(call, { ids: ['drum'], time: t })
  expect(route(changed, 'reeving').constraint.winch.radius).toBe(12)
  expect(changed.revision).toBeGreaterThan(scene.revision)
  expect((await call('scene_history', { ...stamp(changed), action: 'undo' })).ok).toBe(false)
  await button(page, 'Undo (Ctrl Z)').click()
  await expect
    .poll(
      async () => route(await inspect(call, { ids: ['drum'], time: t }), 'reeving').constraint.winch.radius,
    )
    .toBe(7.5)
  expect(errors).toEqual([])
})

test('Build from the public mechanics recipe, add a named socket by hand and reject stale edits', async ({
  page,
}) => {
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?new=1')
  const guide = await call('studio_describe', { topic: 'mechanics' })
  const commands = guide.commands
  const apply = { ...stamp(guide), commands }
  const dry = await call('scene_apply', { ...apply, dryRun: true })
  expect(dry, JSON.stringify(dry).slice(0, 400)).toMatchObject({
    ok: true,
    dryRun: true,
    applied: 0,
    revision: guide.revision,
  })
  const made = await call('scene_apply', apply)
  expect(made.ok, JSON.stringify(made).slice(0, 400)).toBe(true)
  const sample = await inspect(call, { time: 2 })
  expect(sample).toMatchObject({ constraints: 4, attachments: 1, issues: [] })
  expect(route(sample, 'hoist').reading.wound).toBeCloseTo(30)
  const selected = await call('scene_apply', { ...stamp(made), commands: [{ op: 'select', ids: ['goal'] }] })
  await button(page, 'Motion').click()
  await choose(page, 'Add mechanism', 'Attachment')
  const draft = page.locator('.mechEdit')
  await field(draft, 'Name').fill('Alignment mark')
  await setNumber(draft, 'Local position · mm X', 8)
  await button(draft, 'Add').click()
  await expect(draft).toHaveCount(0)
  const read = await inspect(call, { ids: ['goal'], time: 2 })
  const pin = read.items.find((row) => row.attachment?.name === 'Alignment mark')
  expect(pin).toMatchObject({
    attachment: { targetId: 'goal' },
    world: { position: [88, 0, 64], axis: [0, 0, 1] },
  })
  const stale = await call('scene_apply', {
    ...stamp(selected),
    commands: [{ op: 'removeAttachment', id: pin.attachment.id }],
  })
  expect(stale).toMatchObject({ ok: false, code: 'stale' })
  expect((await inspect(call)).attachments).toBe(2)
})
