// Replay every archived clearance case in one public, cancellable job.
// Private reference files are inputs and never enter the shipped site.
import { chromium } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { go, choose, button } from '../../tests/browser/ui.mjs'

const dir = process.env.OUT || '.test/p23/clearance'
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5327/kinetic-studio/'
const fixture = process.env.REFERENCE || '.test/p23/reference'
const project = resolve(fixture + '/kinetic/leviathan.kinetic.json')
const bytes = await readFile(project)
const master = JSON.parse(bytes)
const inputs = await readFile(fixture + '/reports/clearance-inputs.json')
const hash = (b) => createHash('sha256').update(b).digest('hex')
assert.equal(hash(bytes), '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
assert.equal(hash(inputs), '7753b1db221d0e4c0c1912caa5f3455c65c9398912cd17459726bacf7437bd75')
const cases = JSON.parse(inputs)
const key = ({ name, time, a, b, targets }) => [name, time, ...(targets ?? [a, b])].join('/')
const previous = new Map()
for (const name of Object.keys(cases)) {
  const { spatial } = JSON.parse(await readFile(fixture + '/reports/final-clearances/' + name + '.json'))
  function remember(row) {
    const id = key({ name, ...row })
    const list = previous.get(id) ?? []
    list.push(row)
    previous.set(id, list)
  }
  for (const sample of spatial.samples)
    for (const h of sample.ground ?? [])
      remember({ time: sample.time, targets: [h.target], a: h.solid ?? h.target, state: h.state, gap: h.gap })
  for (const row of spatial.interference?.findings ?? []) remember(row)
}
await mkdir(dir, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1540, height: 1010 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(45000)
const metrics = {
  browser: browser.version(),
  url,
  hash: hash(bytes),
  cases: hash(inputs),
  errors: [],
  deltas: [],
  maxGapChange: 0,
  polls: [],
}
page.on('pageerror', (e) => metrics.errors.push(e.message))
const call = async (name, args = {}) => {
  const data = await page.webmcp.callTool(name, args)
  if (data.ok === false) throw Error(JSON.stringify(data).slice(0, 2000))
  return data
}
const stamp = ({ projectId, revision }) => ({ projectId, revision })
try {
  await go(page)
  await page.webmcp.tools()
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await chooser).setFiles(project)
  await button(page, master.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const about = await call('studio_describe')
  const ask = (action, params = {}) => call('project_export', { ...stamp(about), action, ...params })
  const request = { format: 'validation', options: { cases } }
  const begin = performance.now()
  const { estimate } = await ask('estimate', request)
  metrics.estimate = estimate
  metrics.estimateMs = Math.round(performance.now() - begin)
  console.log('estimate', estimate.pairs, estimate.ground, estimate.comparisons, estimate.chunks)
  assert.equal(estimate.pairs, 1241)
  assert.equal(estimate.ground, 184)
  const { jobId } = await ask('start', request)
  const track = async (test) => {
    const start = performance.now()
    for (;;) {
      const job = await ask('status', { jobId })
      metrics.polls.push([
        Math.round(performance.now() - begin),
        job.status,
        job.coverage?.cursor,
        job.coverage?.rows,
      ])
      if (job.status === 'failed' || job.status === 'partial') throw Error(JSON.stringify(job).slice(0, 2000))
      if (test(job)) return job
      if (performance.now() - start > 180000) throw Error('Study deadline exceeded: ' + JSON.stringify(job))
      await delay(50)
    }
  }
  const moving = await track((j) => j.coverage?.cursor >= 7)
  assert.equal(moving.status, 'running')
  await ask('cancel', { jobId })
  const stopped = (metrics.stopped = await track((j) => j.status === 'cancelled'))
  console.log('cancelled', stopped.coverage.rows, stopped.checkpoint?.chunks)
  assert.ok(stopped.coverage.rows > 0 && stopped.coverage.rows < 1425)
  assert.equal(stopped.checkpoint?.rows, stopped.coverage.rows)
  const prefix = (await ask('result', { jobId })).readings.items
  const reload = performance.now()
  await go(page, './')
  await page.webmcp.tools()
  const after = await call('studio_describe')
  assert.deepEqual(stamp(about), stamp(after))
  const restored = (await ask('list')).jobs.find((j) => j.jobId === jobId)
  assert.equal(restored?.resumable, true)
  assert.equal(restored.coverage.rows, stopped.coverage.rows)
  metrics.reloadMs = Math.round(performance.now() - reload)
  const resumed = performance.now()
  await ask('resume', { jobId })
  const completed = (metrics.completed = await track((j) => j.status === 'complete'))
  metrics.afterResumeMs = Math.round(performance.now() - resumed)
  metrics.endToEndMs = Math.round(performance.now() - begin)
  console.log('finished', JSON.stringify(completed.coverage))
  const rows = []
  for (let offset = 0; offset !== undefined;) {
    const { readings } = await ask('result', { jobId, limit: 100, offset })
    rows.push(...readings.items)
    offset = readings.nextOffset
  }
  await writeFile(dir + '/measurements.json', JSON.stringify(rows, null, 2))
  assert.equal(rows.length, 1425)
  assert.deepEqual(rows.slice(0, prefix.length), prefix)
  assert.equal(new Set(rows.map((r) => r.checkId)).size, rows.length)
  for (const row of rows) {
    const id = key({ name: row.case, ...row })
    const old = previous.get(id)?.shift()
    if (old) metrics.maxGapChange = Math.max(metrics.maxGapChange, Math.abs(old.gap - row.gap))
    if (!old || Object.entries(old).some(([k, v]) => JSON.stringify(row[k]) !== JSON.stringify(v)))
      metrics.deltas.push({ old, row })
  }
  metrics.missing = [...previous.entries()].filter(([, values]) => values.length)
  assert.equal(completed.coverage.unresolved, 0)
  assert.equal(completed.coverage.solidComparisonsPending, 0)
  assert.equal(metrics.deltas.length, 0)
  assert.equal(metrics.missing.length, 0)
  if (process.env.REVIEW) {
    await ask('review', { jobId })
    await page.getByText('Clearance study', { exact: true }).first().waitFor()
    await page.screenshot({ path: dir + '/review.jpg', quality: 94 })
  }
  assert.deepEqual(metrics.errors, [])
  console.log('Exact 1241 + 184 in', metrics.endToEndMs, 'ms with cancel, reopen and resume.')
} finally {
  await writeFile(dir + '/evidence.json', JSON.stringify(metrics, null, 2))
  await browser.close()
}
