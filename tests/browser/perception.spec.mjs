import { test, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { go, button } from './ui.mjs'

test.use({
  viewport: { width: 1540, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})
function decode(r) {
  if (!r.content) throw Error(JSON.stringify(r).slice(0, 600))
  const meta = JSON.parse(r.content.find((b) => b.type === 'text').text)
  const png = Buffer.from(r.content.find((b) => b.type === 'image').data, 'base64')
  const { width, height } = PNG.sync.read(png)
  expect([width, height]).toEqual([meta.width, meta.height])
  return { meta, png }
}

test('Printed panel exercise reveals overshoot, then clears it by editing both tracks', async ({
  page,
}, info) => {
  const guide = await readFile(new URL('../../docs/articulation.md', import.meta.url), 'utf8')
  const [commands, view, probe] = Array.from(guide.matchAll(/^```json\r?\n([\s\S]*?)^```/gm), (m) =>
    JSON.parse(m[1]),
  )
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const report = await call('geometry_eval', {
    geometry: commands.find((c) => c.node?.geometry).node.geometry,
  })
  expect(report, JSON.stringify(report)).toMatchObject({ ok: true, diagnostics: { watertight: true } })
  const created = await call('scene_apply', { ...stamp(report), commands })
  expect(created, JSON.stringify(created)).toMatchObject({ ok: true, nodes: 3, motions: 2 })
  const palette = await call('scene_inspect', { detail: 'palette', materialId: 'enamel' })
  expect(palette.users.items).toEqual(['panel-R', 'panel-L'])
  const { meta, png } = decode(await call('scene_capture', view))
  expect(meta.cells).toHaveLength(12)
  await writeFile(info.outputPath('covers.png'), png)
  const check = await call('scene_validate', probe)
  expect(check, JSON.stringify(check)).toMatchObject({ valid: true, ok: true })
  for (const [time, gap] of [
    [0, 1.2],
    [1.52, 26.52],
    [2.5, 25.2],
    [5, 1.2],
  ]) {
    const row = check.spatial.interference.findings.find((r) => r.time === time)
    expect(row.gap).toBeCloseTo(gap, 3)
    expect(row.state).toBe(gap > 26 ? 'detached' : 'clear')
  }
  expect(check.spatial.samples[1].ground.map((g) => g.gap)).toEqual([3, 3])
  const motions = commands.filter((c) => c.op === 'motion').map((c) => c.motion)
  for (const m of motions) m.keys[1].interpolation = 'smooth'
  const fixed = await call('motion_define', { ...stamp(created), motions })
  expect(fixed.ok, JSON.stringify(fixed)).toBe(true)
  const again = await call('scene_validate', { ...probe, times: [...probe.times, 3.48] })
  expect(again.spatial.interference.findings).toHaveLength(probe.times.length + 1)
  for (const row of again.spatial.interference.findings) expect(row.state).toBe('clear')
})

test('Sample mirrored gear and wheel clearance, floor contact and playback state in the worker', async ({
  page,
}) => {
  await go(page, './?new=1')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const { axle } = await call('studio_describe', { topic: 'wheel' })
  const result = await call('scene_apply', {
    ...stamp(await call('scene_inspect')),
    commands: [
      ...axle,
      { op: 'create', node: { id: 'rig', name: 'Box truck', position: [1, 0, 2] } },
      {
        op: 'create',
        node: {
          id: 'A',
          name: 'Drive',
          parentId: 'rig',
          geometry: { kind: 'source', source: 'drive = box(2,4,4) | move(2,0,0)' },
        },
      },
      { op: 'create', node: { id: 'B', name: 'Mate', parentId: 'rig', sourceId: 'A', mirror: 'x' } },
      {
        op: 'motion',
        motion: {
          id: 'move',
          targetId: 'B',
          kind: 'keys',
          property: 'position',
          keys: [
            { time: 0, value: [0, 0, 0] },
            { time: 1, value: [2.7, 0.1, -0.3] },
            { time: 2, value: [-1, 0, 3] },
          ],
          pingPong: { hold: [2, 3], returnEnd: 5 },
        },
      },
      { op: 'select', ids: ['rig'] },
    ],
  })
  expect(result.ok, JSON.stringify(result)).toBe(true)
  const probe = await call('scene_validate', { times: [0, 1.3, 5], ground: { ids: ['wheel-L', 'wheel-R'] } })
  expect(probe.ok, JSON.stringify(probe)).toBe(true)
  for (const sample of probe.spatial.samples) {
    for (const entry of sample.ground) expect(entry.state).toBe('grounded')
  }
  const state = () => call('scene_inspect')
  const before = await state()
  const request = {
    ids: ['rig'],
    times: [0, 1, 2, 4, 5],
    ground: { ids: ['B'] },
    interference: { mode: 'mesh', pairs: [['A', 'B']], clearance: 1, maxGap: 2.1 },
  }
  const check = await call('scene_validate', request)
  expect(check.ok, JSON.stringify(check)).toBe(true)
  expect(check).toMatchObject({ valid: true, solids: 2, spatial: { solids: 2 } })
  const { samples, interference } = check.spatial
  expect(samples.map((s) => s.ground[0].state)).toEqual(['grounded', 'below', 'above', 'below', 'grounded'])
  expect(samples.map((s) => Object.keys(s.counts)[0])).toEqual([
    'clear',
    'intersection',
    'detached',
    'intersection',
    'clear',
  ])
  expect(interference.findings.filter((r) => r.time === 0)[0].gap).toBeCloseTo(2, 4)
  expect(
    (await call('scene_validate', { ...request, interference: { mode: 'mesh', exclude: [['B', 'A']] } }))
      .spatial.interference.total,
  ).toBe(0)
  expect(await state()).toEqual(before)
  expect(await call('scene_validate', { times: [2, 1], ground: { normal: [0, 0, 0] } })).toMatchObject({
    ok: false,
    code: 'invalid',
  })
})

test('A timed angle sheet leaves the lens, canvas, document, selection, history and playhead alone', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  await go(page, './?example=atlas')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const selected = await call('scene_apply', {
    projectId,
    revision,
    commands: [{ op: 'select', ids: ['planet-1'] }],
  })
  expect(selected.ok).toBe(true)
  const scene = () => call('scene_inspect')
  const history = () => call('scene_history')
  const before = await scene(),
    stack = await history()
  const canvas = page.locator('canvas').first()
  await canvas.evaluate((el) => {
    el.dimensionsChanged = 0
    const observer = new MutationObserver((records) => (el.dimensionsChanged += records.length))
    observer.observe(el, { attributes: true, attributeFilter: ['width', 'height'] })
    el.stopObserver = () => observer.disconnect()
  })
  const picture = {
    views: ['iso', 'front', 'top', 'bottom'],
    times: [0, 1.5],
    width: 304,
    height: 246,
    projection: 'orthographic',
    labels: true,
  }
  const text = await call('scene_capture', picture)
  expect(text).toMatchObject({ preview: false, width: 1216, height: 492, columns: 4, rows: 2 })
  expect(text.content).toBeUndefined()
  const shot = decode(await call('scene_capture', { ...picture, inline: true }))
  expect(shot.meta.renderer).toBe('worker')
  expect(shot.meta.cells).toEqual(text.cells)
  expect(shot.meta.cells[7]).toMatchObject({
    cameraSource: 'override',
    view: 'bottom',
    time: 1.5,
    camera: { projection: 'orthographic' },
  })
  await writeFile(info.outputPath('atlas-sheet.png'), shot.png)
  const tight = decode(
    await call('scene_capture', {
      inline: true,
      view: 'top',
      fit: ['planet-1'],
      width: 384,
      height: 384,
      time: 1.6,
    }),
  )
  expect(tight.meta.cells[0].framing.size[0]).toBeLessThan(text.cells[0].framing.size[0])
  expect(await scene()).toEqual(before)
  expect(await history()).toEqual(stack)
  expect(
    await canvas.evaluate((el) => {
      el.stopObserver()
      return el.dimensionsChanged
    }),
  ).toBe(0)
  expect((await call('scene_capture', { views: ['front', 'rear'], times: Array(7).fill(1) })).code).toBe(
    'invalid',
  )
  expect((await call('scene_capture', { fit: ['missing'] })).code).toBe('not_found')
  expect(errors).toEqual([])
})

test('orbit across timed capture retains the complete drag while monitoring sound', async ({ page }) => {
  await go(page, './?example=aria')
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const canvas = page.locator('canvas').first()
  const { x, y, width, height } = await canvas.boundingBox()
  const buttonInBar = (name) => page.locator('.transport').getByRole('button', { name, exact: true })
  await buttonInBar('Enable sound').click()
  await expect
    .poll(async () => (await call('sound_inspect')).playback, { timeout: 45000 })
    .toMatchObject({ audible: true, busy: false })
  await button(page, 'Play (Space)').click()
  const before = await call('scene_inspect')
  const px = x + width * 0.48,
    py = y + height * 0.48
  await page.mouse.move(px, py)
  await page.mouse.down()
  await page.mouse.move(px + 44, py)
  const target = { projectId: before.projectId, revision: before.revision }
  expect(await call('timeline_control', { ...target, time: 0, playing: false })).toMatchObject({
    ok: false,
    code: 'conflict',
  })
  for (const action of [{ action: 'frame' }, { action: 'set', patch: { target: [0, 0, 40] } }])
    expect(await call('camera_control', { ...target, ...action })).toMatchObject({
      ok: false,
      code: 'conflict',
    })
  expect(
    await call('motion_define', {
      ...target,
      motions: [
        {
          id: 'agent-dolly',
          targetId: '$camera',
          kind: 'keys',
          property: 'cameraPosition',
          keys: [{ time: 0, value: [40, 30, 30] }],
        },
      ],
    }),
  ).toMatchObject({ ok: false, code: 'conflict' })
  const picture = decode(
    await call('scene_capture', {
      views: ['front', 'right'],
      times: [0, 1],
      width: 192,
      height: 144,
      inline: true,
    }),
  )
  expect(picture.meta.revision).toBe(before.revision)
  await page.mouse.move(px + 79, py)
  await page.mouse.up()
  const angle = (c) => Math.atan2(...c.position.slice(0, 2).map((v, i) => v - c.target[i]))
  const expected = (2 * Math.PI * 79) / height
  await expect
    .poll(async () => {
      const after = await call('scene_inspect')
      const a = angle(after.camera) - angle(before.camera)
      return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)))
    })
    .toBeCloseTo(expected, 3)
  const state = await call('sound_inspect')
  expect(state.playback).toMatchObject({ playing: true, audible: true })
  expect(state.revision).toBe(before.revision)
  expect(state.selectionRevision).toBe(before.selectionRevision)
})

test('detached renderer works without a worker canvas', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'OffscreenCanvas', { value: undefined })
  })
  await go(page, './?example=atlas')
  const { meta } = decode(
    await page.webmcp.callTool('scene_capture', { inline: true, views: ['front', 'right'], width: 250 }),
  )
  expect(meta.renderer).toBe('detached')
})
