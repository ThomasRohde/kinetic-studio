import { test, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { go, button, field, setNumber } from './ui.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
test.use({
  viewport: { width: 1480, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
const out = process.env.INSPECT_PROOF
const stamp = ({ projectId, revision }) => ({ projectId, revision })
const proof = async (name, data) => {
  if (!out) return
  await mkdir(out, { recursive: true })
  await writeFile(out + '/' + name, data)
}
const shoot = async (page, name, args) => {
  const reply = await page.webmcp.callTool('scene_capture', { inline: true, ...args })
  expect(reply.content, JSON.stringify(reply).slice(0, 800)).toBeDefined()
  const info = JSON.parse(reply.content.find((c) => c.type === 'text').text)
  const bytes = Buffer.from(reply.content.find((c) => c.type === 'image').data, 'base64')
  await proof(name + '.png', bytes)
  await proof(name + '.json', JSON.stringify(info, null, 2))
  const { data, width, height } = PNG.sync.read(bytes)
  expect([width, height]).toEqual([info.width, info.height])
  const pixels = new Map()
  for (let i = 0; i < data.length; i += 4) {
    const rgb = data.readUInt32BE(i) >>> 8
    pixels.set(rgb, (pixels.get(rgb) ?? 0) + 1)
  }
  expect(pixels.size).toBeGreaterThan(30)
  return { info, data, digest: createHash('sha256').update(data).digest('hex'), pixels }
}

test('isolation, sections, fixed lenses and diagnostic modes leave playback and the cached beauty render intact', async ({
  page,
}) => {
  test.setTimeout(110000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 240))
  })
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?example=foundry')
  const s = stamp(await call('studio_describe'))
  const sel = await call('scene_apply', { ...s, commands: [{ op: 'select', ids: ['focus'] }] })
  expect(sel).toMatchObject({ ok: true })
  await call('timeline_control', { ...stamp(sel), time: 1, playing: true })
  const initial = await call('scene_inspect')
  const first = await call('scene_capture', { time: 0 })
  const base = {
    view: 'iso',
    time: 4.7,
    width: 846,
    height: 610,
    labels: true,
    inspection: { ids: ['optics'] },
  }
  const j = await call('scene_capture', { ...base, inline: true, estimate: true })
  expect(j).toMatchObject({ workload: { feasible: true, cells: 1, pixels: 846 * 610 }, preview: false })
  const a = await shoot(page, 'shaded', base)
  const warm = await shoot(page, 'warm', base)
  const different = new Set([a.digest])
  for (const mode of ['shadedWire', 'wireframe', 'normals', 'materials', 'clay']) {
    const b = await shoot(page, mode, { ...base, inspection: { ...base.inspection, mode } })
    expect(b.info.cells[0].camera).toEqual(a.info.cells[0].camera)
    expect(b.info.inspection.mode).toBe(mode)
    if (mode === 'materials') {
      const matched = b.info.inspection.materials.filter(
        (m) => b.pixels.get(parseInt(m.color.slice(1), 16)) > 500,
      )
      expect(matched.length).toBeGreaterThan(4)
    }
    different.add(b.digest)
  }
  const clipped = await shoot(page, 'section', {
    ...base,
    inspection: { ids: ['optics'], mode: 'clay', section: { normal: [-1, 0, 0], offsetMm: 34 } },
  })
  different.add(clipped.digest)
  expect(different.size).toBe(7)
  const after = await shoot(page, 'repeated', base)
  const linked = await shoot(page, 'linked', {
    ...base,
    view: 'front',
    inspection: { ids: ['blade3'], scope: 'linked' },
  })
  expect(linked.info.inspection.focus.count).toBe(8)
  const driven = await shoot(page, 'driven', {
    width: 400,
    height: 310,
    views: ['front', 'iso'],
    times: [4, 5.35, 6.65],
    inspection: {
      ids: 'selection',
      scope: 'driven',
      mode: 'highlight',
      context: 'ghost',
      ghostOpacity: 0.045,
    },
  })
  const { cells, inspection, replay } = driven.info
  expect(inspection.focus.ids).toEqual(expect.arrayContaining(['blade0', 'blade7', 'barrel']))
  expect(cells[4].camera).toEqual(cells[0].camera)
  expect(cells[5].camera).toEqual(cells[1].camera)
  const copy = await shoot(page, 'replay', {
    ...replay,
    inspection: { ids: ['focus'], scope: 'driven', mode: 'highlight', context: 'ghost', ghostOpacity: 0.045 },
    labels: false,
  })
  expect(copy.info.cells.map((c) => c.camera)).toEqual(cells.map((c) => c.camera))
  expect(copy.info.cells.map((c) => c.view)).toEqual(cells.map((c) => c.view))
  await shoot(page, 'peers', {
    ...base,
    view: 'front',
    inspection: {
      mode: 'clearance',
      ids: ['blade0'],
      peers: ['blade1'],
      context: 'ghost',
      ghostOpacity: 0.036,
    },
  })
  expect(await call('scene_capture', { inline: true, inspection: { ids: ['wrongID'] } })).toMatchObject({
    ok: false,
    code: 'not_found',
  })
  expect(
    await call('scene_capture', { inline: true, inspection: { ids: ['barrel'], peers: ['focus'] } }),
  ).toMatchObject({ ok: false, code: 'invalid' })
  const final = await call('scene_inspect')
  expect(final.timeline.playing).toBe(true)
  expect(final.timeline.time).not.toBe(initial.timeline.time)
  for (const key of ['projectId', 'revision', 'selection', 'selectionRevision', 'lighting'])
    expect(final[key]).toEqual(initial[key])
  expect((await call('scene_capture', { time: 0 })).camera).toEqual(first.camera)
  expect(errors).toEqual([])
  // Even back-to-back renders can round the last bit differently under
  // refractive glass. Enforce both a per-channel and a global error limit.
  for (const photo of [warm, after]) {
    expect(photo.info).toEqual(a.info)
    let max = 0,
      sum = 0
    for (let k = 0; k < a.data.length; k++) {
      const e = Math.abs(photo.data[k] - a.data[k])
      max = Math.max(max, e)
      sum += e
    }
    expect(max).toBeLessThanOrEqual(1)
    expect(sum / a.data.length).toBeLessThan(0.001)
  }
  const idCopy = await shoot(page, 'materialRepeat', {
    ...base,
    inspection: { ...base.inspection, mode: 'materials' },
  })
  expect(different.has(idCopy.digest)).toBe(true)
  expect(replay.stage).toBeDefined()
})
const readyPhoto = async (page) => {
  const panel = page.getByRole('dialog')
  await expect(panel.getByRole('link', { name: 'PNG' })).toBeVisible({ timeout: 30000 })
  const img = panel.getByRole('img', { name: 'Current inspection' })
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0)).toBe(true)
}
const inspectProof = async (page, file) => {
  const dialog = page.getByRole('dialog')
  const over = await dialog.evaluate((el) =>
    [el, ...el.querySelectorAll('.dialogBody,.inspectPanel,.inspectSettings,.inspectFoot,.inspectHero')]
      .filter((o) => o.scrollWidth > o.clientWidth + 1)
      .map((o) => [o.className, o.scrollWidth, o.clientWidth]),
  )
  expect(over).toEqual([])
  if (out) await proof(file + '.png', await page.screenshot())
}

test('study review measures the same solids after a correction and compares a pinned pose', async ({
  page,
}) => {
  test.setTimeout(110000)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page)
  const geometry = { kind: 'box', width: 10, height: 10, depth: 10 }
  const create = (id, name, x, y, z, g = geometry) => ({
    op: 'create',
    node: { id, name, parentId: 'guide', geometry: g, position: [x, y, z] },
  })
  const created = await call('scene_apply', {
    ...stamp(await call('scene_inspect')),
    commands: [
      { op: 'create', node: { id: 'guide', name: 'Guide assembly' } },
      create('slider', 'Slide', 0, 0, 5),
      create('stop', 'End stop', 9, 1, 6),
      create('bed', 'Bed', 0, 0, -1, { ...geometry, width: 80, depth: 18, height: 2 }),
      { op: 'select', ids: ['bed'] },
    ],
  })
  expect(created.ok, JSON.stringify(created)).toBe(true)
  const job = (action, data = {}) => call('project_export', { ...stamp(created), action, ...data })
  const running = await job('start', {
    format: 'validation',
    options: {
      cases: {
        fit: {
          time: 2,
          ground: { ids: ['bed'], height: -1 },
          interference: { mode: 'mesh', clearance: 2, pairs: [['slider', 'stop']] },
        },
      },
    },
  })
  expect(running.ok, JSON.stringify(running)).toBe(true)
  const { jobId } = running
  await expect.poll(async () => (await job('status', { jobId })).status).toBe('complete')
  await job('review', { jobId })
  const dialog = page.getByRole('dialog')
  await button(page, 'Inspect bed at 2 s').click()
  await readyPhoto(page)
  await expect(dialog.getByLabel('Sampled reading')).toContainText('Ground · -1 mm')
  await inspectProof(page, 'ground')
  await button(page, 'Back to study').click()
  const inspect = button(page, 'Inspect slider and stop at 2 s')
  await inspect.click()
  await readyPhoto(page)
  await expect(dialog.getByLabel('Sampled reading')).toContainText('0 mm')
  await dialog.getByLabel('Focus on').selectOption({ label: 'Their assemblies' })
  await readyPhoto(page)
  await expect(dialog).toContainText('3 in focus')
  await dialog.getByLabel('Focus on').selectOption({ label: 'Reported solids' })
  await button(dialog, 'Ghost').click()
  await readyPhoto(page)
  await expect(dialog).toContainText('2 in focus · 1 in context')
  await inspectProof(page, 'before')
  const unchanged = await call('scene_inspect')
  expect(unchanged.selection).toEqual(['bed'])
  expect(unchanged.timeline.time).toBe(0)
  await button(dialog, 'Keep as before').click()
  await button(dialog, 'Jump to pose').click()
  await expect(dialog).toHaveCount(0)
  const jump = await call('scene_inspect')
  expect(jump.timeline.time).toBe(2)
  expect(jump.selection).toEqual(['slider', 'stop'])
  const fixed = await call('scene_apply', {
    ...stamp(jump),
    commands: [{ op: 'update', id: 'stop', patch: { position: [14, 1, 6] } }],
  })
  expect(fixed.ok, JSON.stringify(fixed)).toBe(true)
  await page.keyboard.press('Shift+i')
  await button(dialog, 'Check same solids').click()
  await inspect.click({ timeout: 20000 })
  await expect(dialog.getByLabel('Sampled reading')).toContainText('4 mm')
  await button(dialog, 'Match reference').click()
  await readyPhoto(page)
  await expect(dialog.getByRole('img', { name: 'Before correction' })).toBeVisible()
  await expect(dialog.getByText('Now · r' + fixed.revision + ' · 4 mm')).toBeVisible()
  await inspectProof(page, 'after')
  await page.keyboard.press('Escape')
  expect((await call('scene_inspect')).revision).toBe(fixed.revision)
})

test('human inspection isolates a mechanism, labels a contact sheet and clips a pose at narrow widths', async ({
  page,
}) => {
  test.setTimeout(110000)
  await go(page, './?example=foundry')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const selected = await call('scene_apply', {
    ...stamp(await call('studio_describe')),
    commands: [{ op: 'select', ids: ['optics'] }],
  })
  await call('timeline_control', { ...stamp(selected), playing: true, time: 1 })
  await button(page, 'Viewport shading').click()
  await page.getByRole('menuitem', { name: /Inspect model/ }).click()
  const d = page.getByRole('dialog', { name: 'Inspect model' })
  await d.getByLabel('Inspection mode').selectOption('clay')
  await button(d, 'Section X').click()
  await button(d, 'Reverse cut').click()
  await expect(field(d, 'Section position')).toBeVisible()
  await setNumber(d, 'Section position', -34)
  await readyPhoto(page)
  for (const [width, height] of [
    [1480, 940],
    [1024, 690],
    [778, 910],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await inspectProof(page, 'panel-' + width)
  }
  await page.setViewportSize({ width: 1480, height: 940 })
  await button(d, 'Section Off').click()
  await d.getByLabel('Inspection mode').selectOption('materials')
  await d.getByLabel('View angle').selectOption('sheet')
  await button(d, 'Three poses').click()
  await readyPhoto(page)
  await expect(d).toContainText('1440 × 1320 px')
  const picture = d.getByRole('img', { name: 'Current inspection' })
  const box = await picture.boundingBox()
  const scale = Math.min(box.width / 1440, box.height / 1320)
  await picture.click({ position: { x: box.width / 2 - 360 * scale, y: box.height / 2 - 440 * scale } })
  await expect(d.getByRole('status')).toHaveText(/smoke|bone|cyan|mirror|blued/)
  await expect(d.getByText(/· \d+ assignments?/)).toBeVisible()
  await inspectProof(page, 'sheet')
  const download = page.waitForEvent('download')
  await d.getByRole('link', { name: 'PNG' }).click()
  const bytes = await (await download).createReadStream()
  const { width, height } = PNG.sync.read(Buffer.concat(await Array.fromAsync(bytes)))
  expect([width, height]).toEqual([1440, 1320])
  await button(d, 'Done').click()
  const current = await call('scene_inspect')
  expect(current.timeline.playing).toBe(true)
  expect(current.selection).toEqual(['optics'])
  expect(current.revision).toBe(selected.revision)
})
