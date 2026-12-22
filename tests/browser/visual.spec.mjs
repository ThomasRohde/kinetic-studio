import { test, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { button, go, download } from './ui.mjs'
import { execFileSync } from 'node:child_process'

test.use({ viewport: { width: 1380, height: 940 } })

// A small linear grid of RGB means is insensitive to minor platform-specific
// differences in edge antialiasing but catches blank, clipped or tinted scenes.
function signature(png) {
  const { data, width, height } = PNG.sync.read(png)
  const w = 18,
    h = 14
  const cells = new Float64Array(w * h * 3)
  const counts = new Uint32Array(w * h)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = Math.floor((x * w) / width) + w * Math.floor((y * h) / height)
      counts[i]++
      for (let k = 0; k < 3; k++) cells[i * 3 + k] += data[4 * (x + y * width) + k]
    }
  return Buffer.from(cells.map((v, i) => Math.round(v / counts[Math.floor(i / 3)])))
}
function error(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return Math.sqrt(sum / a.length)
}

test('Environment, lamp and glow agree on the canvas, worker still and decoded first movie frame', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300))
  })
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?new=1')
  const stamp = ({ projectId, revision }) => ({ projectId, revision })
  const update = async (commands) => {
    const r = await call('scene_apply', { ...stamp(await call('scene_inspect')), commands })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }
  await update([
    {
      op: 'create',
      node: {
        id: 'base',
        name: 'Bezel',
        geometry: { kind: 'source', source: 'frame=box(46,8,22) | bevel(all,1.4)' },
        material: { color: '#465771', metalness: 0.8, roughness: 0.27 },
      },
    },
    {
      op: 'create',
      node: {
        id: 'slot',
        name: 'Diode',
        geometry: { kind: 'box', width: 32, depth: 2, height: 2 },
        position: [0, -4, 0],
        material: { color: '#fafaff', emissive: '#1fddff', emissiveIntensity: 9 },
      },
    },
    { op: 'camera', patch: { target: [0, 0, 0], position: [23, -81, 20], fov: 32 } },
    { op: 'lighting', patch: { background: '#27384b', envIntensity: 0.81, elevation: 47, exposure: 1.04 } },
    { op: 'motion', motion: { id: 'turn', kind: 'spin', targetId: 'base', axis: 'z', speed: 2 } },
    { op: 'timeline', patch: { duration: 1, fps: 5 } },
  ])
  const capture = async (width = 640, height) => {
    const r = await call('scene_capture', { inline: true, width, ...(height ? { height } : {}), time: 0 })
    expect(r.content, JSON.stringify(r).slice(0, 180)).toBeDefined()
    return Buffer.from(r.content.find((v) => v.type === 'image').data, 'base64')
  }
  await button(page, 'Scene').last().click()
  const select = page.getByRole('combobox', { name: 'Environment', exact: true })
  const samples = []
  for (const name of ['studio', 'showroom', 'darkRim', 'warm']) {
    if (name !== 'studio') {
      await select.selectOption(name)
      await expect.poll(async () => (await call('scene_inspect')).lighting.environment).toBe(name)
    }
    samples.push(await capture())
  }
  for (const other of samples.slice(1))
    expect(error(signature(samples[0]), signature(other))).toBeGreaterThan(2)
  await page.getByText('Reflections & glow', { exact: true }).click()
  await page.getByLabel('Bloom', { exact: true }).check()
  await expect.poll(async () => (await call('scene_inspect')).lighting.bloom?.enabled).toBe(true)
  const on = await capture()
  await writeFile(info.outputPath('halo.png'), on)
  const a = PNG.sync.read(samples[3]),
    b = PNG.sync.read(on)
  expect(error(a.data.slice(0, 80), b.data.slice(0, 80))).toBeLessThan(2)
  expect(error(signature(samples[3]), signature(on))).toBeGreaterThan(1)
  const target = signature(on)
  const live = await page.getByLabel('3D viewport').screenshot()
  await writeFile(info.outputPath('visible.png'), live)
  expect(error(target, signature(live)), 'live vs worker').toBeLessThan(8)
  const still = await download(page, info, /Still image/, 1920)
  // Width alone continues to match the live gate. Production presets lock
  // both dimensions, independent of the window. Compare like-for-like.
  const viewer = PNG.sync.read(await capture(1920)),
    screen = PNG.sync.read(live)
  expect(viewer.width).toBe(1920)
  expect(Math.abs(viewer.height - (1920 * screen.height) / screen.width)).toBeLessThanOrEqual(2)
  expect(PNG.sync.read(still.bytes)).toMatchObject({ width: 1920, height: 1080 })
  const master = await capture(1920, 1080)
  expect(error(signature(master), signature(still.bytes)), 'worker vs still').toBeLessThan(1)
  const sample = await capture(640, 360)
  const { dest } = await download(page, info, /Animation MP4/, 640)
  if (process.env.CHECK_FFMPEG) {
    const frame = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      dest,
      '-frames:v',
      '1',
      '-c:v',
      'png',
      '-f',
      'image2pipe',
      '-',
    ])
    expect(PNG.sync.read(frame)).toMatchObject({ width: 640, height: 360 })
    expect(error(signature(sample), signature(frame)), 'worker vs MP4').toBeLessThan(7)
  }
  expect(errors).toEqual([])
})
test('Batched Aria matches independent images after a seek, a pick and a lighting change', async ({
  page,
}, info) => {
  test.setTimeout(120000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 320))
  })
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  await go(page, './?example=aria')
  const { projectId, revision } = await call('scene_inspect')
  const canvas = page.getByLabel('3D viewport')
  const match = async (label) => {
    const { width, height } = await canvas.boundingBox()
    const result = await call('scene_capture', {
      width: Math.round(width),
      height: Math.round(height),
      inline: true,
    })
    const encoded = Buffer.from(result.content.find((b) => b.type === 'image').data, 'base64')
    const live = await canvas.screenshot()
    const a = PNG.sync.read(encoded),
      b = PNG.sync.read(live)
    await writeFile(info.outputPath(label + '.png'), live)
    expect([a.width, a.height]).toEqual([b.width, b.height])
    // Compare the entire instrument, leaving the view controls and activity toast out.
    const top = 4 * a.width * 100
    const err = error(a.data.subarray(top), b.data.subarray(top))
    expect(err, label + ' RGB and alpha error').toBeLessThan(4)
  }
  expect(await call('timeline_control', { projectId, revision, playing: false, time: 2.5 })).toMatchObject({
    ok: true,
  })
  await match('brass')
  await canvas.click()
  await expect.poll(async () => (await call('scene_inspect')).selectedCount).toBe(1)
  await canvas.click({ position: { x: 31, y: 145 } })
  await expect.poll(async () => (await call('scene_inspect')).selectedCount).toBe(0)
  expect(
    await call('scene_apply', {
      projectId,
      revision,
      commands: [
        { op: 'lighting', patch: { environment: 'darkRim' } },
        { op: 'visibility', mode: 'hide', ids: ['key-01', 'key-02'] },
      ],
    }),
  ).toMatchObject({ ok: true })
  await match('rim')
  expect(errors).toEqual([])
})

test('real first run, project menu and rendered example regressions', async ({ page }, info) => {
  test.setTimeout(180000)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 320))
  })
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  await go(page, './')
  await expect(page.getByTitle('Rename project')).toHaveText(/Atlas/)
  const baselines = new URL('./renders.json', import.meta.url)
  const expected = process.env.UPDATE_RENDERS ? {} : JSON.parse(await readFile(baselines, 'utf8'))
  const capture = async () => {
    const result = await page.webmcp.callTool('scene_capture', { inline: true, width: 640 })
    return Buffer.from(result.content.find((b) => b.type === 'image').data, 'base64')
  }
  for (const [name, count] of [
    ['Atlas', 41],
    ['Meridian', 118],
    ['Tidal', 211],
  ]) {
    if (name !== 'Atlas') {
      await button(page, 'Examples').click()
      await button(page.getByRole('dialog'),'Machines & studies').click()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: new RegExp(name) })
        .click()
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 45000 })
    }
    await expect(page.locator('.outFoot')).toContainText(count + ' objects')
    const shot = await capture()
    await writeFile(info.outputPath(name + '.png'), shot)
    const sig = signature(shot)
    if (process.env.UPDATE_RENDERS) expected[name] = sig.toString('base64')
    else expect(error(sig, Buffer.from(expected[name], 'base64')), name + ' render drift').toBeLessThan(14)
    const desc = await page.webmcp.callTool('studio_describe', {})
    const status = await page.webmcp.callTool('scene_validate', {})
    expect(status.valid, JSON.stringify(status.issues)).toBe(true)
    await page.webmcp.callTool('timeline_control', {
      projectId: desc.projectId,
      revision: desc.revision,
      time: 1.55,
      playing: false,
    })
    expect(error(sig, signature(await capture())), name + ' motion').toBeGreaterThan(1.6)
  }
  if (process.env.UPDATE_RENDERS) await writeFile(baselines, JSON.stringify(expected, null, 2) + '\n')
  expect(errors).toEqual([])
})

test('toolbars and controls remain reachable in narrow windows', async ({ page }) => {
  await go(page, './?example=atlas')
  await page.setViewportSize({ width: 1024, height: 690 })
  await expect(button(page, 'Export')).toBeVisible()
  await expect(button(page, 'Add')).toBeVisible()
  await button(page, 'Collapse inspector').click()
  await button(page, 'Show inspector').click()
  await page.setViewportSize({ width: 590, height: 860 })
  await button(page, 'Show outliner').click()
  await button(page.getByRole('tree'), '24T · Sun gear').click()
  await button(page, 'Show inspector').click()
  await expect(page.getByLabel('Object name')).toHaveValue('24T · Sun gear')
  await button(page, 'Collapse inspector').click()
  await button(page, 'Collapse timeline').click()
  await button(page, 'Show timeline').click()
  await button(page, 'Present (P)').click()
  await button(page, 'Exit presentation (Esc)').click()
})
