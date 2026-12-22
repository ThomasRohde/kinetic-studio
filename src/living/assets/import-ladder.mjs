// Isolated engineering run. Use a built preview and an explicitly prepared,
// local collection. Never opens an existing browser profile or private project.
import { chromium } from 'playwright'
import { expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import { cpus, totalmem } from 'node:os'
import { button, choose, download, go } from '../../../tests/browser/ui.mjs'
import { ridge } from './prepare-scale.mjs'

const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/kinetic-studio/'
const corpus = process.env.KINETIC_MODEL_CORPUS
const out = resolve(process.env.STUDIO_OUT ?? '.test/import-ladder')
const isolate = process.argv.includes('--isolate')
const pressure = process.argv.includes('--pressure') || isolate
const quick = process.argv.includes('--quick') || pressure
if (!base.startsWith('http://127.0.0.1:') || !corpus)
  throw Error('Use a local STUDIO_URL and set KINETIC_MODEL_CORPUS to the prepared samples.')
await mkdir(out, { recursive: true })
const fixtures = pressure ? ['Ridge'] : ['WaterBottle', 'RobotExpressive', 'Ridge']
const source = (key) => resolve(fixtures.includes(key) && key !== 'Ridge' ? corpus : out, key + '.glb')
await writeFile(source('Ridge'), ridge())
await writeFile(source('RidgeB'), ridge(383))
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  headless: true,
  args: ['--enable-features=WebMCP', '--mute-audio', '--enable-unsafe-swiftshader'],
})
const report = {
  started: new Date().toISOString(),
  quick,
  version: browser.version(),
  processor: cpus()[0]?.model,
  ram: totalmem(),
  cases: [],
  errors: [],
  warnings: [],
}
const log = (...args) => console.log(new Date().toISOString(), ...args)
const now = () => performance.now()
const summary = (list) => {
  const sorted = list.slice().sort((a, b) => a - b)
  const q = (f) => Number(sorted[Math.ceil(sorted.length * f) - 1]?.toFixed(2))
  return { n: list.length, p50: q(0.5), p95: q(0.95), max: q(1) }
}
const save = () => writeFile(join(out, 'measurements.json'), JSON.stringify(report, null, 2))
let page

async function run(key, pass) {
  page = await browser.newPage({
    viewport: { width: 2475, height: 1378 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) report.warnings.push(m.text().slice(0, 200))
  })
  page.setDefaultTimeout(30_000)
  const session = await page.context().newCDPSession(page)
  const memory = async () => {
    await session.send('HeapProfiler.collectGarbage')
    const { usedSize, backingStorageSize } = await session.send('Runtime.getHeapUsage')
    const { documents, nodes, jsEventListeners } = await session.send('Memory.getDOMCounters')
    return {
      js: usedSize,
      backing: backingStorageSize,
      documents,
      nodes,
      jsEventListeners,
      workers: page.workers().length,
    }
  }
  // Instrument browser APIs only. Neither scene data nor tool replies are
  // replaced. The counter includes shadows, overlays and compositing passes.
  await page.addInitScript(() => {
    let previous = 0,
      start = 0,
      draws = 0,
      triangles = 0,
      renderer = ''
    const frames = []
    const proto = WebGL2RenderingContext.prototype
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const original = proto[k]
      proto[k] = function (...args) {
        if (this.canvas.isConnected && !this.canvas.closest('dialog') && this.canvas.width > 1100) {
          if (!draws) start = performance.now()
          draws++
          if (args[0] === this.TRIANGLES) {
            const count = k.startsWith('drawElements') ? args[1] : args[2]
            triangles += (count / 3) * (k.endsWith('Instanced') ? args.at(-1) : 1)
          }
          if (!renderer) {
            const info = this.getExtension('WEBGL_debug_renderer_info')
            renderer = info
              ? this.getParameter(info.UNMASKED_RENDERER_WEBGL)
              : this.getParameter(this.RENDERER)
          }
        }
        return original.apply(this, args)
      }
    }
    function frame(t) {
      if (draws) frames.push({ t, dt: t - previous, start, draws, triangles })
      previous = t
      start = draws = triangles = 0
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    window.readImportFrames = () => ({ renderer, frames: frames.splice(0), ms: performance.now() })
  })
  const read = () => page.evaluate(() => window.readImportFrames())
  const paint = () =>
    page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  await go(page, base + '?new=1')
  const call = async (name, args = {}) => {
    const value = await page.webmcp.callTool(name, args)
    expect(value.ok, JSON.stringify(value).slice(0, 300)).toBe(true)
    return value
  }
  const stamp = async () => {
    const { projectId, revision, selectionRevision } = await call('scene_inspect')
    return { projectId, revision, selectionRevision }
  }
  const apply = async (commands) => call('scene_apply', { ...(await stamp()), commands })
  const modal = page.getByRole('dialog', { name: 'Living Worlds' })
  const control = (name) => button(modal, name)
  const open = async () => {
    await button(page, 'Living Worlds').click()
    await control('Models').click()
    await expect(modal.getByRole('button', { name: /Place (model|linked copy)/ })).toBeEnabled({
      timeout: 30000,
    })
  }
  const pick = async (label) => {
    const chooser = page.waitForEvent('filechooser')
    await control(label).click()
    return chooser
  }
  // Playwright's FileChooser owns a remote ElementHandle. Release it once
  // the change event has been dispatched so the test itself cannot keep
  // the input and its entire detached modal alive across pressure cycles.
  const supply = async (c, file) => {
    try {
      await c.setFiles(file)
    } finally {
      await c.element().dispose()
    }
  }
  const ready = async () => {
    await expect(modal).toHaveCount(0)
    await expect(page.getByRole('tree').getByRole('button', { name: key + '.glb', exact: true })).toHaveCount(
      1,
      { timeout: 30000 },
    )
    await expect(page.locator('.loading')).toHaveCount(0, { timeout: 30000 })
    await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 30000 })
  }
  const row = { key, pass, warmup: pass === 0 && !quick, bytes: (await readFile(source(key))).byteLength }
  report.cases.push(row)
  await open()
  if (key === 'Ridge') {
    const c = await pick('Import GLB or glTF')
    await supply(c, source(key))
    const cancel = control('Cancel model import')
    await cancel.waitFor()
    const begin = now()
    await cancel.click()
    await expect(cancel).toHaveCount(0)
    row.cancelMs = now() - begin
    await expect(modal.getByRole('heading', { name: 'Stag', exact: true })).toBeVisible()
  }
  const chooser = await pick('Import GLB or glTF')
  const start = now()
  await supply(chooser, source(key))
  await modal.getByRole('heading', { name: key + '.glb', exact: true }).waitFor()
  row.preflightMs = now() - start
  await expect(control('Place model')).toBeEnabled({ timeout: 30000 })
  row.previewMs = now() - start
  if (key !== 'WaterBottle') {
    await control('Rights').click()
    await modal
      .getByRole('combobox', { name: 'Licence', exact: true })
      .selectOption(key === 'Ridge' ? 'original' : 'CC0-1.0')
    await modal
      .getByRole('textbox', { name: 'Creator', exact: true })
      .fill(key === 'Ridge' ? 'Kinetic Studio fixture' : 'Quaternius and Don McCurdy')
    await control('Inspect').click()
  }
  const { ms } = await read()
  const t = now()
  await control('Place model').click()
  await expect(modal).toHaveCount(0)
  row.placeMs = now() - t
  await expect(page.getByRole('textbox', { name: 'Object name', exact: true })).toHaveValue(key + '.glb')
  row.editableMs = now() - t
  await ready()
  const state = await call('scene_inspect')
  row.editableSavedMs = now() - t
  expect(state.total).toBe(1)
  await paint()
  const { frames, renderer } = await read()
  report.renderer = renderer
  row.nodes = state.total
  row.visible = state.nodes.filter((n) => n.visible).length
  for (let i = 0; i < 3; i++) {
    const buffer = await page
      .locator('canvas')
      .first()
      .evaluate((c) => [c.width, c.height])
    if (buffer[0] === 1920 && buffer[1] === 1080) {
      row.buffer = buffer
      break
    }
    const size = page.viewportSize()
    await page.setViewportSize({
      width: size.width + 1920 - buffer[0],
      height: size.height + 1080 - buffer[1],
    })
    await paint()
  }
  expect(row.buffer).toEqual([1920, 1080])
  if (pass === 0) await page.screenshot({ path: join(out, key + '.png') })
  const project = await download(page, { outputPath: () => join(out, key + '.kinetic') }, /^Project/)
  const data = project.bytes
  const doc = JSON.parse(data.toString('utf8', 16, 16 + data.readUInt32LE(12)))
  const asset = doc.assets[0]
  expect(asset.hash).toBe(
    createHash('sha256')
      .update(await readFile(source(key)))
      .digest('hex'),
  )
  const {
    nodes,
    triangles,
    vertices,
    bones,
    skins,
    meshes,
    materials,
    resolution,
    textures,
    pixels,
    memory: estimate,
  } = asset.model
  row.firstDrawMs = frames.find((f) => f.start >= ms && f.triangles >= triangles)?.start - ms
  expect(row.firstDrawMs).toBeGreaterThan(0)
  row.model = {
    hash: asset.hash,
    nodes,
    triangles,
    vertices,
    bones,
    skins,
    meshes,
    materials,
    resolution,
    textures,
    pixels,
    estimate,
  }
  row.projectBytes = data.length
  const reopen = async () => {
    const c = page.waitForEvent('filechooser')
    await choose(page, 'File and projects', 'Import project file')
    const pick = await c
    const before = (await stamp()).projectId
    const t = now()
    await supply(pick, project.dest)
    await expect.poll(async () => (await stamp()).projectId, { timeout: 30000 }).not.toBe(before)
    await ready()
    return now() - t
  }
  row.reopenMs = await reopen()
  log(
    key,
    'pass',
    pass,
    'preview / placement / warm reopen',
    Math.round(row.previewMs),
    Math.round(row.editableSavedMs),
    Math.round(row.reopenMs),
  )
  if (isolate) {
    row.baseline = await memory()
    for (const mode of ['library', 'generate', 'models', 'relink', 'project']) {
      const samples = []
      for (let i = 0; i < 5; i++) {
        if (mode === 'project') await reopen()
        else {
          if (mode === 'library') await button(page, 'File and projects').click()
          else if (mode === 'generate') {
            await button(page, 'Living Worlds').click()
            await modal.locator('canvas').waitFor()
            await paint()
          } else {
            await open()
            if (mode === 'relink') {
              const c = await pick('Reimport')
              await supply(c, source('RidgeB'))
              await modal.getByRole('heading', { name: 'RidgeB.glb', exact: true }).waitFor()
              await control('Discard replacement').click()
            }
          }
          await page.keyboard.press('Escape')
          await expect(modal).toHaveCount(0)
        }
        await paint()
        samples.push(await memory())
      }
      row[mode] = samples
      log(mode, 'retained', samples[4])
      await save()
    }
    await page.close()
    return
  }
  if (pass === 0 && !quick) {
    await page.close()
    return
  }
  const id = (await call('scene_inspect')).nodes[0].id
  await apply([{ op: 'motion', motion: { id: 'test-spin', targetId: id, kind: 'spin', speed: 22 } }])
  for (const quality of ['default', 'draft']) {
    if (quality === 'draft') await apply([{ op: 'lighting', patch: { rendering: { quality: 'draft' } } }])
    const seek = [],
      select = [],
      edit = []
    for (let i = 0; i < (quick ? 2 : 8); i++) {
      const { projectId, revision } = await stamp()
      let earlier = now()
      await call('timeline_control', { projectId, revision, time: i * 0.17, playing: false })
      seek.push(now() - earlier)
      const args = await stamp()
      earlier = now()
      await call('scene_apply', { ...args, commands: [{ op: 'select', ids: i % 2 ? [id] : [] }] })
      select.push(now() - earlier)
      const next = await stamp()
      earlier = now()
      await call('scene_apply', {
        ...next,
        commands: [{ op: 'update', id, patch: { rotation: [0, 0, (i % 2) * 10] } }],
      })
      edit.push(now() - earlier)
    }
    await apply([{ op: 'select', ids: [] }])
    const { projectId, revision } = await stamp()
    await call('timeline_control', { projectId, revision, time: 0, playing: true })
    await paint()
    await read()
    await page.waitForTimeout(quick ? 800 : 2500)
    const result = await read()
    await call('timeline_control', { projectId, revision, playing: false })
    const frames = result.frames
    if (frames.length < 2)
      throw Error('Insufficient rendered frames in the measurement window (' + frames.length + ').')
    const duration = frames.at(-1).t - frames[0].t
    row[quality] = {
      seek: summary(seek),
      select: summary(select),
      edit: summary(edit),
      latency: { seek, select, edit },
      fps: ((frames.length - 1) * 1000) / duration,
      frames: summary(frames.slice(1).map((f, i) => f.t - frames[i].t)),
      draws: summary(frames.map((f) => f.draws)),
      submitted: summary(frames.map((f) => f.triangles)),
    }
  }
  log(key, 'default / draft fps', row.default.fps.toFixed(2), row.draft.fps.toFixed(2))
  if (key === 'Ridge' && pass === (quick ? 0 : 3)) {
    row.retention = [await memory()]
    row.pressure = []
    for (let i = 0; i < (pressure ? 24 : quick ? 1 : 10); i++) {
      await open()
      const c = await pick('Reimport')
      const start = now()
      await supply(c, source('RidgeB'))
      await modal.getByRole('heading', { name: 'RidgeB.glb', exact: true }).waitFor()
      await modal.getByRole('checkbox', { name: /Keep the listed/ }).check()
      await control('Replace all uses').click()
      await expect(control('Reimport')).toBeEnabled({ timeout: 30000 })
      await page.keyboard.press('Escape')
      await expect(modal).toHaveCount(0)
      const replaceMs = now() - start
      const reopenMs = await reopen()
      row.pressure.push({ replaceMs, reopenMs })
      row.retention.push(await memory())
      await save()
      log('Ridge replace / reopen', i + 1, Math.round(replaceMs), Math.round(reopenMs))
    }
    if (pressure) {
      await page.waitForTimeout(3000)
      row.idle = await memory()
      await page.reload()
      await button(page, 'File and projects').waitFor()
      await expect(page.locator('.saveState.saved')).toBeVisible({ timeout: 30000 })
      row.reloaded = await memory()
    }
  }
  await page.close()
}
try {
  for (const key of fixtures)
    for (let pass = 0; pass < (quick ? 1 : 4); pass++) {
      await run(key, pass)
      await save()
    }
  report.passed =
    !report.errors.length && !report.warnings.some((w) => /INVALID_|Too many active WebGL contexts/.test(w))
  if (!report.passed) process.exitCode = 1
} catch (e) {
  report.passed = false
  report.errors.push(e.message.slice(0, 600))
  if (page && !page.isClosed()) {
    await page.screenshot({ path: join(out, 'failure.png') }).catch(() => {})
    await writeFile(join(out, 'failure.txt'), await page.locator('body').ariaSnapshot())
  }
  throw e
} finally {
  await save()
  await browser.close()
}
