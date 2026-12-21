/** Pose checks in a disposable browser on the delivered .glb files.
 * Pass output directories of the field --film, rigger and foundry runs. */
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { chromium } from '@playwright/test'
import { build, preview } from 'vite'

const folders = process.argv.slice(2)
if (!folders.length) throw Error('Provide at least one production output directory')
const out = resolve(process.env.OUT || '.test/p23/pose-checks')
const port = Number(process.env.KINETIC_POSE_PORT || 5298)
await mkdir(out, { recursive: true })
const config = {
  configFile: false,
  base: '/',
  publicDir: false,
  cacheDir: join(out, 'cache'),
  logLevel: 'error',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: join(out, 'site'),
    rolldownOptions: { input: 'tests/interchange-harness.html' },
  },
}
const hash = async (p) =>
  createHash('sha256')
    .update(await readFile(p))
    .digest('hex')
await build(config)
const server = await preview({ ...config, preview: { host: '127.0.0.1', port, strictPort: true } })
const report = { studies: [], faults: [] }
let browser
try {
  browser = await chromium.launch({
    channel: process.env.STUDIO_CHROME || 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } })
  page.on('pageerror', (e) => report.faults.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') report.faults.push(e.text())
  })
  await page.goto('http://127.0.0.1:' + port + '/tests/interchange-harness.html')
  await page.waitForFunction(() => !!window.fieldStudy)
  report.host = await page.evaluate(() => window.fieldStudy.host())
  for (const name of folders) {
    const dir = resolve(name)
    const result = JSON.parse(
      await readFile(join(dir, 'report.json'), 'utf8').catch(() =>
        readFile(join(dir, 'review.json'), 'utf8'),
      ),
    )
    const file = join(dir, result.outputs.animated.name)
    const src = result.outputs.project
      ? join(dir, result.outputs.project.name)
      : resolve(process.env.FIELD || 'public/examples/field-unit.kinetic')
    const entry = { project: await hash(src), glb: await hash(file) }
    if (result.source) assert.equal(entry.project, result.source)
    report.studies.push(entry)
    await page.setInputFiles('#file', file)
    entry.scene = await page.evaluate(() => window.fieldStudy.open())
    await page.setInputFiles('#file', src)
    entry.check = await page.evaluate(() => window.fieldStudy.reviewed())
    const validated = result.validate ?? result.scene ?? result.validation
    assert.equal(entry.check.validatedSolids, validated.solids)
    assert.equal(entry.check.triangles + entry.check.hiddenTriangles, validated.triangles)
    console.log(JSON.stringify(entry.check))
    const shots = JSON.parse(await readFile(src, 'utf8')).shots
    for (const i of [0, Math.floor(shots.length / 2), shots.length - 2]) {
      const { start, end } = shots[i]
      await page.evaluate((t) => window.fieldStudy.monitor(t), start + (end - start) * 0.42)
      await page.screenshot({
        path: join(out, entry.check.name.split(' ')[0] + '-' + i + '.jpg'),
        quality: 95,
      })
    }
  }
  assert.deepEqual(report.faults, [])
  for (const { check: x } of report.studies) {
    assert.deepEqual(x.issues, [])
    assert.equal(x.parts, x.samples * x.nodes)
    for (const key of ['peakMm', 'peakOffset', 'socketMm', 'cameraMm'])
      assert.ok(x[key].value < 0.05, x.name + ' ' + key)
    for (const key of ['peakAxis', 'socketDeg', 'cameraDeg', 'lensDeg'])
      assert.ok(x[key].value < 0.001, x.name + ' ' + key)
  }
} finally {
  await writeFile(join(out, 'verification.json'), JSON.stringify(report, null, 2))
  await browser?.close()
  await server.close()
}
