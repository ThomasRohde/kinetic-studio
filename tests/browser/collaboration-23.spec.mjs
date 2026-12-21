import { test, expect } from '@playwright/test'
import { button, choose, field, go, setNumber } from './ui.mjs'

test.use({
  viewport: { width: 1540, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

const stamp = ({ projectId, revision }) => ({ projectId, revision })
const guarded = (read) => ({ ...stamp(read), viewRevision: read.viewRevision })
const motion = { kind: 'link', sourceId: 'roller', targetId: 'idler', id: 'reduce', axis: 'z', ratio: -0.5 }

async function open(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const inspect = (detail = 'summary', query = {}) => call('scene_inspect', { detail, ...query })
  const guide = await call('studio_describe', { topic: 'assemblies' })
  const created = await call('scene_apply', {
    ...stamp(guide),
    commands: [
      ...guide.commands,
      {
        op: 'create',
        node: {
          id: 'idler',
          name: 'Idler',
          position: [-22, 0, 0],
          geometry: { kind: 'cylinder', radius: 11, height: 4 },
        },
      },
      { op: 'motion', motion },
      { op: 'select', ids: ['idler'] },
    ],
  })
  expect(created).toMatchObject({ ok: true, revision: 1 })
  const row = (name) => button(page.getByRole('tree'), name)
  await expect(field(page, 'Object name')).toHaveValue('Idler')
  return { call, inspect, errors, row }
}

test('Human orbit, scrub and selection protect intent while a running take can be inspected', async ({
  page,
}) => {
  const { call, inspect, errors, row } = await open(page)
  const before = await inspect()
  const { x, y, width, height } = await page.getByLabel('3D viewport').boundingBox()
  await page.mouse.move(x + width * 0.4, y + height * 0.42)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.55, y + height * 0.4, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await inspect()).viewRevision).toBeGreaterThan(before.viewRevision)
  const turned = await inspect()
  expect(turned.camera.position).not.toEqual(before.camera.position)
  expect(turned.revision).toBe(before.revision)
  expect(turned.viewRevision).toBeGreaterThan(before.viewRevision)
  expect(await call('camera_control', { ...guarded(before), action: 'frame' })).toMatchObject({
    ok: false,
    code: 'view_changed',
    viewRevision: turned.viewRevision,
  })
  expect((await inspect()).camera).toEqual(turned.camera)
  await setNumber(page, 'Playhead seconds', 2)
  const scrubbed = await inspect()
  expect(scrubbed.viewRevision).toBeGreaterThan(turned.viewRevision)
  expect(await call('timeline_control', { ...guarded(turned), time: 0, playing: true })).toMatchObject({
    ok: false,
    code: 'view_changed',
    viewRevision: scrubbed.viewRevision,
  })
  expect((await inspect()).timeline).toMatchObject({ time: 2, playing: false })
  await row('Front hub').click()
  const picked = await inspect()
  expect(picked).toMatchObject({ selection: ['hub'], revision: before.revision })
  expect(
    await call('scene_apply', {
      ...stamp(picked),
      selectionRevision: scrubbed.selectionRevision,
      commands: [{ op: 'select', ids: ['idler'] }],
    }),
  ).toMatchObject({ ok: false, code: 'selection_changed', selectionRevision: picked.selectionRevision })
  await button(page, 'Play (Space)').click()
  const start = await inspect()
  expect(start.timeline.playing).toBe(true)
  const report = await call('scene_capture', {
    inline: true,
    times: [1, 4],
    views: ['front', 'right'],
    width: 288,
    height: 216,
    inspection: { ids: ['hub'], scope: 'subtrees', context: 'ghost', mode: 'shadedWire' },
  })
  expect(report.content, JSON.stringify(report).slice(0, 400)).toBeDefined()
  const sample = JSON.parse(report.content.find((part) => part.type === 'text').text)
  expect(sample).toMatchObject({
    ...guarded(start),
    selectionRevision: picked.selectionRevision,
    preview: true,
  })
  const check = await call('scene_validate', { times: [0, 2, 4], ground: { ids: ['roller'] } })
  expect(check).toMatchObject({ ok: true, ...guarded(start) })
  await expect.poll(async () => (await inspect()).timeline.time).not.toBe(start.timeline.time)
  const still = await inspect()
  expect(still).toMatchObject({
    ...guarded(start),
    selection: picked.selection,
    timeline: { playing: true },
    camera: start.camera,
  })
  expect(await call('timeline_control', { ...guarded(still), playing: false })).toMatchObject({
    ok: true,
    timeline: { playing: false },
  })
  expect((await inspect()).viewRevision).toBeGreaterThan(still.viewRevision)
  expect(errors).toEqual([])
})

test('Human finish, shared dimensions, driven ratio and project switch each defeat a stale write', async ({
  page,
}) => {
  const { call, inspect, errors, row } = await open(page)
  const before = await inspect()
  const color = field(page, 'Base color hex')
  await color.fill('#19a4bd')
  await color.press('Enter')
  await expect.poll(async () => (await inspect()).revision).toBe(before.revision + 1)
  const painted = await inspect('nodes', { ids: ['idler'] })
  expect(painted.nodes[0].material.color).toBe('#19a4bd')
  expect(
    await call('scene_apply', {
      ...stamp(before),
      commands: [{ op: 'update', id: 'idler', patch: { material: { color: '#121212' } } }],
    }),
  ).toMatchObject({ ok: false, code: 'stale', revision: painted.revision })
  await expect(color).toHaveValue('#19a4bd')
  await row('Front hub').click()
  await expect(page.getByText('1 linked', { exact: true })).toBeVisible()
  await row('Roller').first().click()
  await setNumber(page, 'Height', 6)
  await expect.poll(async () => (await inspect()).revision).toBe(painted.revision + 1)
  const resized = await inspect()
  expect(
    await call('scene_apply', {
      ...stamp(painted),
      commands: [
        { op: 'update', id: 'roller', patch: { geometry: { kind: 'cylinder', radius: 8, height: 3 } } },
      ],
    }),
  ).toMatchObject({ ok: false, code: 'stale', revision: resized.revision })
  for (const [id, size] of [
    ['roller', [16, 16, 6]],
    ['rear:roller', [20, 20, 6]],
  ]) {
    const part = await call('geometry_inspect', { id })
    expect(part).toMatchObject({ ok: true, diagnostics: { size } })
  }
  await row('Idler').click()
  await button(page, 'Motion').click()
  await setNumber(page, 'Ratio', -1.75)
  await expect.poll(async () => (await inspect()).revision).toBe(resized.revision + 1)
  const changed = await inspect('motion', { ids: ['idler'] })
  expect(changed.motions.items).toMatchObject([{ id: 'reduce', ratio: -1.75 }])
  expect(await call('motion_define', { ...stamp(resized), motions: [motion] })).toMatchObject({
    ok: false,
    code: 'stale',
    revision: changed.revision,
  })
  expect(await call('scene_history', { ...stamp(changed), action: 'undo' })).toMatchObject({
    ok: false,
    code: 'history',
  })
  await expect(field(page, 'Ratio')).toHaveValue('-1.75')
  await choose(page, 'File and projects', 'New project')
  await field(page, 'Project name').fill('Revisit later')
  await button(page, 'Create project').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const other = await inspect()
  expect(other).toMatchObject({ name: 'Revisit later', total: 0 })
  expect(other.projectId).not.toBe(changed.projectId)
  expect(
    await call('scene_apply', { ...stamp(changed), commands: [{ op: 'rename', name: 'Old take' }] }),
  ).toMatchObject({ ok: false, code: 'stale', ...stamp(other) })
  expect((await inspect()).name).toBe('Revisit later')
  expect(errors).toEqual([])
})
