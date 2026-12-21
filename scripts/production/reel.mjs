// End-to-end production acceptance on the private, unchanged saved master.
// All files are opened and delivered through the same controls as the editor.
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { button, choose, go, setNumber } from '../../tests/browser/ui.mjs'

const dir = process.env.OUT || '.test/p23/films'
const project = resolve(process.env.LEVIATHAN || '.test/p23/reference/kinetic/leviathan.kinetic.json')
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5329/kinetic-studio/'
const hash = (b) => createHash('sha256').update(b).digest('hex')
const bytes = await readFile(project)
const master = JSON.parse(bytes)
expect(hash(bytes)).toBe('8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
await mkdir(dir, { recursive: true })
const chrome = {
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
}
const view = { baseURL: url, viewport: { width: 1630, height: 1010 }, reducedMotion: 'reduce' }
const local = process.env.PRIVATE !== '1'
const browser = local
  ? await chromium.launchPersistentContext('', { ...chrome, ...view })
  : await chromium.launch(chrome)
const page = local ? browser.pages()[0] : await browser.newPage(view)
page.setDefaultTimeout(45000)
const dialog = page.getByRole('dialog', { name: 'Export' })
const call = async (name, args = {}) => {
  const data = await page.webmcp.callTool(name, args)
  if (data.ok === false) throw Error(JSON.stringify(data).slice(0, 2000))
  return data
}
const check = {
  browser: (local ? browser.browser() : browser).version(),
  local,
  url,
  master: hash(bytes),
  files: [],
  errors: [],
  warnings: [],
}
const shot = (name) => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 94 })
const record = () =>
  writeFile(dir + '/production-' + process.argv.slice(2).join('-') + '.json', JSON.stringify(check, null, 2))
page.on('pageerror', (e) => check.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') check.errors.push(e.text().slice(0, 500))
  if (e.type() === 'warning' && check.warnings.length < 20) check.warnings.push(e.text().slice(0, 500))
})
try {
  await go(page)
  await page.webmcp.tools()
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await chooser).setFiles(project)
  await button(page, master.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const { projectId, revision, nodes } = await call('studio_describe')
  expect(nodes).toBe(3996)
  const stamp = { projectId, revision }
  const ask = (action, params = {}) => call('project_export', { ...stamp, action, ...params })
  console.log('Read', nodes, revision)
  await call('timeline_control', { ...stamp, playing: false, time: 9.5 })
  const scenes = {
    master: ['Animation MP4 or WebM', 'leviathan.mp4'],
    uhd: ['Animation MP4 or WebM', 'cut.mp4'],
    motion: ['Animated 3D GLB', 'leviathan.glb'],
    game: ['Game asset GLB · ZIP', 'runtime.zip'],
    wav: ['WAV', 'leviathan.wav'],
  }
  const requested = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(scenes)
  // Keep the 4K full-length run opt-in. It can consume half a gigabyte before redelivery.
  scenes.master4k = ['Animation MP4 or WebM', 'leviathan-4k.mp4']
  for (const id of requested) {
    const [tab, name] = scenes[id]
    const longFilm = id === 'master' || id === 'master4k'
    await button(page, 'Export').click()
    await button(dialog, tab).click()
    if (longFilm || id === 'uhd') {
      await dialog
        .getByRole('combobox', { name: 'Resolution' })
        .selectOption(id === 'master' ? '1920' : '3840')
      await expect(dialog.getByRole('checkbox', { name: 'Include sound' })).toBeChecked()
      await button(dialog.getByRole('group', { name: 'Rendering' }), 'High').click()
      await button(dialog, 'MP4').click()
      if (id === 'uhd') {
        await setNumber(dialog, 'Output start', 9)
        await setNumber(dialog, 'Output end', 11)
      }
      await dialog.getByAltText('Output framing preview').waitFor()
      await button(dialog, 'Safe areas').click()
      await expect(dialog.locator('.workPlan')).toContainText(longFilm ? '1,872' : '48')
    } else if (id === 'game') {
      await dialog.getByRole('combobox', { name: 'Profile' }).selectOption('bundle')
    }
    if (id !== 'wav') await dialog.getByAltText('Output framing preview').waitFor()
    await shot(id + '-setup')
    const begin = performance.now()
    const file = { id, name, polls: [] }
    check.files.push(file)
    let delivery
    const pending = page
      .waitForEvent('download', { timeout: 1_200_000 })
      .then((f) => {
        delivery = f
      })
      .catch((e) => {
        file.error = e.message
      })
    await button(dialog, 'Download').click()
    let caught = false
    while (!delivery) {
      if (file.error) throw Error(file.error)
      if (await dialog.getByRole('alert').count()) throw Error(await dialog.getByRole('alert').innerText())
      const job = (await ask('list')).jobs[0]
      const ms = Math.round(performance.now() - begin)
      if (job) {
        file.polls.push([
          ms,
          job.status,
          job.stage,
          job.progress,
          await page.evaluate(() => navigator.storage.estimate()),
        ])
        if (job.status === 'failed' || job.status === 'cancelled')
          throw Error(JSON.stringify(job).slice(0, 2000))
        if (job.progress >= 0.2 && !caught && !delivery) {
          await shot(id + '-encoding')
          caught = true
        }
        if (file.polls.length % 5 === 1) console.log(id, ms, job.stage, Math.round(job.progress * 100) + '%')
      }
      await delay(1100)
    }
    await pending
    const path = resolve(dir, name)
    await delivery.saveAs(path)
    file.wallMs = Math.round(performance.now() - begin)
    file.suggested = delivery.suggestedFilename()
    const delivered = await readFile(path)
    file.bytes = delivered.length
    file.sha256 = hash(delivered)
    console.log(id, file.wallMs, file.bytes, file.sha256)
    const { jobs } = await ask('list')
    file.job = await ask('result', { jobId: jobs[0].jobId })
    expect(file.job.status).toBe('complete')
    expect(file.job.stale).toBe(false)
    if (longFilm || id === 'uhd') {
      expect(file.job.estimate.includeSound).toBe(true)
      expect(file.job.estimate.frames).toBe(longFilm ? 1872 : 48)
      expect(file.job.estimate.width).toBe(id === 'master' ? 1920 : 3840)
      expect(file.job.estimate.height).toBe(id === 'master' ? 1080 : 2160)
    }
    await record()
    await expect(dialog).toHaveCount(0)
    if (longFilm) {
      await ask('review', { jobId: file.job.jobId })
      const event = page.waitForEvent('download')
      await button(dialog, 'Download again').click()
      const copy = await event
      file.retryMatches = hash(await readFile(await copy.path())) === file.sha256
      expect(file.retryMatches).toBe(true)
      await shot(id + '-retained')
      await button(dialog, 'Done').click()
    }
    await ask('release', { jobId: file.job.jobId })
    expect((await ask('list')).jobs).toHaveLength(0)
    await record()
  }
  const after = await call('scene_inspect')
  expect(after.revision).toBe(revision)
  expect(after.timeline.time).toBe(9.5)
  expect(check.errors).toEqual([])
} catch (e) {
  console.log(check.errors)
  await shot('failure').catch(() => {})
  throw e
} finally {
  await record()
  await browser.close()
}
