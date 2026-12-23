import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { build, preview } from 'vite'

const reference = process.env.KINETIC_REFERENCE
if (!reference)
  throw Error('Set KINETIC_REFERENCE to the private copy and first run tests/interchange.benchmark.test.ts.')
const runName = process.env.KINETIC_BENCH_RUN
if (runName && !/^[a-z][a-z0-9-]{0,40}$/.test(runName)) throw Error('Use a short benchmark run name.')
const scratch = path.resolve('.test', runName || 'p23', 'interchange')
const out = path.join(scratch, 'benchmark')
const site = path.join(scratch, 'benchmark-site')
const port = Number(process.env.KINETIC_BENCH_PORT || 5297)
const quick = !!process.env.KINETIC_BENCH_QUICK
const workerOnly = !!process.env.KINETIC_BENCH_FILES
const config = {
  configFile: false,
  base: '/',
  publicDir: false,
  cacheDir: path.join(scratch, 'bench-cache'),
  logLevel: 'error',
  worker: { format: 'es' },
  build: { target: 'es2022', outDir: site, rolldownOptions: { input: 'tests/interchange-harness.html' } },
}
const sources = {
  parked: path.join(reference, 'exports/master/leviathan-static.glb'),
  stitched: path.join(reference, 'exports/runtime/leviathan-animated.glb'),
  grouped: path.join(reference, 'exports/runtime/leviathan.glb'),
  articulated: path.join(out, 'articulated.glb'),
  runtime: path.join(out, 'full.glb'),
  medium: path.join(out, 'medium.glb'),
  distant: path.join(out, 'distant.glb'),
  collision: path.join(out, 'collision.glb'),
}
const master = path.join(reference, 'kinetic/leviathan.kinetic.json')
const digest = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const hash = await digest(master)
if (hash !== '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
  throw Error('Expected the unchanged 78-second field master.')
const sourceHashes = {}
for (const [name, file] of Object.entries(sources)) sourceHashes[name] = await digest(file)
const report = {
  created: new Date().toISOString(),
  os: os.release(),
  cpu: os.cpus()[0].model,
  logical: os.cpus().length,
  hash,
  sourceHashes,
  warmupMs: quick ? 200 : 1300,
  durationMs: quick ? 500 : 6000,
  runs: quick ? 1 : 3,
  captures: {},
  samples: [],
  summary: {},
  differences: {},
}
const output = path.join(out, workerOnly ? 'worker' : quick ? 'trial' : 'live')
await mkdir(output, { recursive: true })
const save = () => writeFile(path.join(output, 'measurements.json'), JSON.stringify(report, null, 2))
// V8 builds can differ in the last bits of trigonometry. Permit only tiny
// numeric JSON and normal differences. Require byte-exact binary positions,
// indices, animation samplers, time buffers and all remaining attributes.
async function compareWorker(file) {
  const load = async (root) => {
    const b = await readFile(path.join(root, file))
    const n = b.readUInt32LE(12)
    return { json: JSON.parse(b.subarray(20, 20 + n).toString('utf8')), bin: b.subarray(28 + n) }
  }
  const a = await load(out),
    b = await load(output)
  let numbers = 0,
    normals = 0,
    peakNumber = 0,
    peakNormal = 0
  const fail = () => {
    throw Error('Studio worker differs from the verified ' + file)
  }
  function compare(a, b) {
    if (a === b) return
    if (typeof a === 'number' && typeof b === 'number') {
      numbers++
      peakNumber = Math.max(peakNumber, Math.abs(a - b))
      return
    }
    if (
      !a ||
      !b ||
      typeof a !== 'object' ||
      typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b) ||
      Object.keys(a).length !== Object.keys(b).length
    )
      fail()
    for (const key of Object.keys(a)) compare(a[key], b[key])
  }
  compare(a.json, b.json)
  const views = new Set()
  for (const mesh of a.json.meshes)
    for (const primitive of mesh.primitives) {
      const accessor = a.json.accessors[primitive.attributes.NORMAL]
      if (accessor?.componentType === 5126) views.add(accessor.bufferView)
    }
  for (const id of views) {
    const { byteOffset: start = 0, byteLength: length } = a.json.bufferViews[id]
    for (let i = start; i < start + length; i += 4) {
      const d = Math.abs(a.bin.readFloatLE(i) - b.bin.readFloatLE(i))
      if (d !== 0) {
        normals++
        peakNormal = Math.max(peakNormal, d)
      }
    }
    a.bin.fill(0, start, start + length)
    b.bin.fill(0, start, start + length)
  }
  if (!(peakNumber < 1e-10 && peakNormal < 1e-8 && a.bin.equals(b.bin))) fail()
  return { numbers, normals, peakNumber, peakNormal }
}
await build(config)
const server = await preview({ ...config, preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ channel: process.env.STUDIO_CHROME || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
  const faults = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') faults.push(m.text())
  })
  await page.goto('http://127.0.0.1:' + port + '/tests/interchange-harness.html')
  await page.waitForFunction(() => !!window.fieldStudy)
  report.host = await page.evaluate(() => window.fieldStudy.host())
  report.host.version = browser.version()
  console.log(report.host)
  await page.setInputFiles('#file', master)
  report.worker = await page.evaluate((collect) => window.fieldStudy.worker(collect), workerOnly)
  if (
    report.worker.draws > 747 ||
    report.worker.channels !== 151 ||
    !report.worker.aborted ||
    report.worker.heartbeat.frames < 3
  )
    throw Error('The active worker failed a benchmark assertion.')
  console.log('Worker', report.worker.directMs, report.worker.optimized.elapsedMs, report.worker.heartbeat)
  if (workerOnly) {
    report.equivalence = {}
    for (const name of ['articulated.glb', 'full.glb']) {
      const received = page.waitForEvent('download')
      await page.evaluate((file) => window.fieldStudy.save(file), name)
      const item = await received
      await item.saveAs(path.join(output, name))
      report.sourceHashes['worker-' + name] = await digest(path.join(output, name))
      report.equivalence[name] = await compareWorker(name)
    }
    if (faults.length) throw Error(faults.join('\n'))
    report.runs = 0
  }
  await save()
  const file = async (name) => {
    await page.setInputFiles('#file', sources[name])
    await page.evaluate(() => window.fieldStudy.open())
  }
  for (let run = 0; run < report.runs; run++) {
    // Change order to reduce systematic cold-cache and thermal bias.
    const queue = Object.keys(sources)
    if (run % 2) queue.reverse()
    if (run === 2) queue.push(...queue.splice(0, 3))
    for (const name of queue) {
      await file(name)
      const sample = await page.evaluate(
        ([warm, duration]) => window.fieldStudy.measure(warm, duration),
        [report.warmupMs, report.durationMs],
      )
      if (
        ['parked', 'stitched', 'grouped', 'runtime', 'articulated'].includes(name) &&
        (sample.triangles !== 640486 || sample.materials !== 17)
      )
        throw Error(name + ' did not draw the full-fidelity workload. ' + JSON.stringify(sample))
      report.samples.push({ run: run + 1, name, ...sample })
      console.log(
        run + 1,
        name,
        sample.fps.toFixed(2) + ' fps',
        sample.p95.toFixed(2) + ' ms',
        sample.draws,
        'draws',
      )
      await save()
    }
  }
  if (!workerOnly)
    for (const name of Object.keys(sources)) {
      const rows = report.samples.filter((r) => r.name === name)
      const median = (field) => rows.map((r) => r[field]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
      report.summary[name] = Object.fromEntries(
        Object.keys(rows[0])
          .filter((field) => typeof rows[0][field] === 'number' && field !== 'run')
          .map((field) => [field, median(field)]),
      )
    }
  if (!workerOnly && report.summary.runtime.draws > 0.2 * report.summary.articulated.draws)
    throw Error('Insufficient overview draw reduction.')
  if (!workerOnly)
    for (const name of ['runtime', 'articulated', 'medium', 'distant', 'collision', 'grouped', 'stitched']) {
      await file(name)
      for (const study of ['grouped', 'stitched'].includes(name)
        ? ['overview', 'camera']
        : ['overview', 'camera', 'wheel', 'crawler']) {
        const t = study === 'camera' ? 41.5 : study === 'crawler' ? 29 : 52
        const info = await page.evaluate(
          ([study, time]) => window.fieldStudy.inspect(study, time),
          [study, t],
        )
        report.captures[name + '-' + study] = { time: t, ...info }
        await page.screenshot({ path: path.join(output, name + '-' + study + '.png') })
      }
    }
  if (faults.length) throw Error(faults.join('\n'))
} finally {
  await browser?.close()
  await server.close()
}
function difference(a, b) {
  let total = 0,
    large = 0
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    total += d
    if (d > 48) large++
  }
  return { meanByteError: (4 * total) / (a.length * 3), fractionOver16: (4 * large) / a.length }
}
if (!workerOnly)
  for (const study of ['overview', 'camera', 'wheel', 'crawler']) {
    const read = async (name) =>
      PNG.sync.read(await readFile(path.join(output, name + '-' + study + '.png'))).data
    const master = await read('articulated')
    for (const name of ['runtime', 'medium', 'distant', 'grouped', 'stitched']) {
      const id = name + '-' + study
      if (report.captures[id]) report.differences[id] = difference(master, await read(name))
    }
  }
if (hash !== (await digest(master))) throw Error('Reference source changed during measurement.')
await save()
console.log('Measurements saved in', output)
