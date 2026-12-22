// Public authoring and delivery surfaces only. Run against an isolated static build.
import { chromium, expect } from '@playwright/test'
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { go, choose, button } from '../../tests/browser/ui.mjs'
const root = resolve(process.env.OUT || '.test/living'),
  baseURL = process.env.STUDIO_URL || 'http://127.0.0.1:5326/kinetic-studio/'
const [title = 'operator', ...jobs] = process.argv.slice(2)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const file = (dir, name) => resolve(root, dir, title + '-' + name)
for (const dir of ['projects', 'logs', 'stills', 'models', 'films'])
  await mkdir(resolve(root, dir), { recursive: true })
const project = process.env.PROJECT || resolve(root, 'projects', title + '.kinetic.json')
const bytes = await readFile(project)
const doc = JSON.parse(bytes)
const context = await chromium.launchPersistentContext('', {
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
  baseURL,
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
})
const page = context.pages()[0]
const rec = {
  hash: hash(bytes),
  version: context.browser().version(),
  url: baseURL,
  files: [],
  errors: [],
  warnings: [],
  network: [],
}
const record = () => writeFile(file('logs', jobs.join('-') + '.json'), JSON.stringify(rec, null, 2))
const shot = (name) => page.screenshot({ path: file('stills', name + '.png') })
page.setDefaultTimeout(75000)
page.on('pageerror', (e) => rec.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') rec.errors.push(e.text().slice(0, 600))
  if (e.type() === 'warning' && rec.warnings.length < 15) rec.warnings.push(e.text().slice(0, 500))
})
await context.route(/^https?:/, (route) => {
  const url = route.request().url()
  if (!url.startsWith(baseURL)) {
    rec.network.push(url.split('?')[0])
    return route.abort()
  }
  if (process.env.STATIC) {
    const path = decodeURIComponent(url.slice(baseURL.length).split('?')[0]) || 'index.html'
    if (path.split(/[\\/]/).includes('..') || path.includes(':')) return route.abort()
    return route.fulfill({ path: resolve(process.env.STATIC, path) })
  }
  return route.continue()
})
const api = async (n, p = {}) => {
  const a = await page.webmcp.callTool(n, p)
  if (a.ok === false) throw Error(n + ' ' + JSON.stringify(a).slice(0, 1800))
  return a
}
let stamp
const get = async () => {
  const { projectId, revision, nodes, version, name } = await api('studio_describe')
  stamp = { projectId, revision }
  console.log(name, version, nodes, stamp)
  return { nodes, name, version, ...stamp }
}
const edit = async (label, commands) => {
  let a = await api('scene_apply', { ...stamp, label, commands })
  stamp.revision = a.revision
}
const capture = async (name, options) => {
  const res = await api('scene_capture', { inline: true, width: 960, height: 540, labels: false, ...options })
  const image = res.content?.find((b) => b.type === 'image')
  if (!image && res.preview === false && res.tip?.includes('smaller') && options.width > 330) {
    console.log('Preview exceeded the inline limit; repeating at a smaller size', name)
    return capture(name, {
      ...options,
      width: Math.floor(options.width * 0.73),
      height: Math.floor(options.height * 0.73),
    })
  }
  if (!image) throw Error(JSON.stringify(res).slice(-600))
  await writeFile(file('stills', name + '.png'), Buffer.from(image.data, 'base64'))
}
const seek = (time) => api('timeline_control', { ...stamp, playing: false, time })
const ask = (action, args) => api('project_export', { action, ...stamp, ...args })
const dialog = page.getByRole('dialog', { name: 'Export' })
const render = async (id, format, options, dir, name) => {
  const begin = performance.now()
  const row = { id, format, options, name }
  rec.files.push(row)
  const check = await ask('estimate', { format, options })
  row.estimate = check.estimate
  if (check.estimate?.feasible === false) throw Error(JSON.stringify(check.estimate).slice(0, 2000))
  const { jobId } = await ask('start', { format, options })
  if (!jobId) throw Error('Missing job ID')
  let poll = 0
  while (true) {
    const job = await ask('status', { jobId })
    const elapsed = Math.round(performance.now() - begin)
    if (job.status === 'complete') break
    if (job.status === 'failed' || job.status === 'cancelled') throw Error(JSON.stringify(job).slice(0, 2400))
    if (poll++ % 10 === 0) console.log(id, elapsed, job.stage, Math.round(job.progress * 100) + '%')
    if (elapsed > 3_600_000) throw Error('One hour job timeout')
    await delay(1100)
  }
  row.job = await ask('result', { jobId })
  expect(row.job.stale).toBe(false)
  await ask('review', { jobId })
  await dialog.waitFor()
  const pending = page.waitForEvent('download')
  await button(dialog, 'Download').click()
  const download = await pending
  const path = resolve(root, dir, name)
  await download.saveAs(path)
  row.suggested = download.suggestedFilename()
  row.wallMs = Math.round(performance.now() - begin)
  row.bytes = (await stat(path)).size
  row.sha256 = hash(await readFile(path))
  console.log(id, row.wallMs, row.bytes, row.suggested, row.sha256)
  await record()
  if (await dialog.isVisible()) await button(dialog, 'Done').click()
  await ask('release', { jobId })
}
try {
  await go(page)
  await page.webmcp.tools()
  const picking = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await picking).setFiles(project)
  await button(page, doc.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  rec.open = await get()
  expect(rec.open.nodes).toBe(doc.nodes.length)
  if (process.env.STATIC) await context.setOffline(true)
  const at = Number(process.env.AT ?? Math.min(14, doc.timeline.duration))
  await seek(at)
  for (const id of jobs) {
    if (id === 'still') {
      await shot('reopened')
      await render(
        'still',
        'png',
        { width: 1920, height: 1080, time: at, quality: 'high' },
        'stills',
        title + '-at-' + at + '.png',
      )
      await capture('sheet', {
        width: 480,
        height: 270,
        columns: 3,
        times: (doc.shots ?? []).slice(0, 12).map((s) => (s.start + s.end) / 2),
        labels: true,
      })
    } else if (id === 'study') {
      const a = doc.nodes.find((o) => o.id === 'lin').living,
        m = doc.nodes.find((o) => o.id === 'wheel').living
      const update = (id, v, patch) => ({
        op: 'update',
        id,
        patch: { living: { ...v, options: { ...v.options, ...patch } } },
      })
      rec.study = []
      for (const [suffix, height, offset, stance] of [
        ['normal', 1780, 0, 0],
        ['failure', 1660, 80, 0],
        ['correction', 1660, 80, 115],
        ['tall', 1930, 0, 0],
      ]) {
        await edit(suffix, [
          update('lin', a, { height, stance }),
          update('wheel', m, { valveOffset: offset }),
        ])
        const result = await api('scene_inspect', {
          detail: 'living',
          ids: ['lin'],
          time: 0,
          end: 32,
          hz: 60,
        })
        rec.study.push({ height, offset, stance, range: result.items[0].range })
        console.log(suffix, result.items[0].range)
        await capture(suffix, {
          camera: doc.bookmarks.find((b) => b.id === 'contact').camera,
          times: [20 + 5 / 60, 23 + 31 / 60],
          columns: 2,
          width: 720,
          height: 405,
          labels: true,
          fixedFrame: true,
        })
      }
      await edit('Restore study', [update('lin', a, {}), update('wheel', m, {})])
    } else if (id === 'report') {
      rec.rights = (await api('scene_inspect', { detail: 'rights', delivery: 'game' })).review
      rec.events = await api('sound_inspect', { detail: 'events', limit: 40 })
      rec.streams = await api('sound_inspect', { detail: 'streams', limit: 40 })
      rec.workload = await api('sound_inspect', { detail: 'workload' })
      console.log(JSON.stringify(rec.workload).slice(0, 512))
    } else if (id === 'wav') await render(id, 'wav', { rate: 48000, bits: 24 }, 'films', title + '.wav')
    else if (['film', 'master', 'uhd', 'clip', 'draft'].includes(id)) {
      const wide = id === 'uhd',
        draft = id === 'draft',
        portion = wide || id === 'clip'
      const options = {
        width: wide ? 3840 : draft ? 960 : 1920,
        height: wide ? 2160 : draft ? 540 : 1080,
        fps: 24,
        quality: draft ? 'draft' : process.env.QUALITY || 'high',
        container: 'mp4',
        includeSound: true,
      }
      if (portion) Object.assign(options, { start: at, duration: Number(process.env.LENGTH || 5) })
      if (id === 'master') options.camera = doc.bookmarks.find((b) => b.id === 'master').camera
      await render(id, 'video', options, 'films', title + (id === 'film' ? '' : '-' + id) + '.mp4')
    } else if (['animated', 'glb', 'bundle', 'runtime', 'collision'].includes(id)) {
      const game = !['animated', 'glb'].includes(id)
      const options = {
        aspect: 16 / 9,
        fps: Number(process.env.FPS || 30),
        ...(game ? { profile: id, lod: process.env.LOD || 'full' } : {}),
      }
      await render(
        id,
        game ? 'game' : id,
        options,
        'models',
        title + '-' + id + (id === 'bundle' ? '.zip' : '.glb'),
      )
    } else throw Error('Unsupported request ' + id)
    await record()
  }
  expect(rec.errors).toEqual([])
  expect(rec.network).toEqual([])
} catch (e) {
  console.error(rec.errors, rec.warnings.slice(-2))
  await shot('failed').catch(() => {})
  throw e
} finally {
  await record()
  await context.close()
}
