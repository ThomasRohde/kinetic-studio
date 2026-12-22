// Isolated lighting and foliage export references. Bundle in memory and
// serve only the test module inside Chromium. No listening port, saved
// project, external assets or production renderer state are required.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'vite'
import { chromium } from '@playwright/test'

const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  build: {
    target: 'esnext',
    write: false,
    minify: false,
    rolldownOptions: {
      input: 'src/living/nature/referenceScene.ts',
      output: { format: 'es', codeSplitting: false },
    },
  },
})
const entry = result.output.find((x) => x.type === 'chunk' && x.isEntry)
assert(entry && !entry.imports.length)
if (process.argv.includes('--bundle')) {
  console.log('In-memory reference bundle', entry.code.length)
  process.exit(0)
}

const output = path.resolve(process.env.KINETIC_REFERENCES ?? '.test/living/foliage')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: process.env.STUDIO_CHROME ?? 'chrome' })
const home = 'http://127.0.0.1:5324/kinetic-studio/'
const shell = `<!doctype html><meta charset="utf-8"><title>Plant references</title>
<link rel="icon" href="data:,">
<style>body{margin:0;background:#232932;color:white}canvas{display:block;width:100vw;height:100vh}</style>
<script type="module" src="./scene.js"></script>`
const errors = []
const report = {}
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 608 }, deviceScaleFactor: 1 })
  await page.route(/.*/, (route) => {
    const url = route.request().url()
    if (url === home + 'scene.js') return route.fulfill({ contentType: 'text/javascript', body: entry.code })
    if (url.startsWith(home + '?shot=')) return route.fulfill({ contentType: 'text/html', body: shell })
    return route.abort()
  })
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (message) => {
    if (['warning', 'error'].includes(message.type())) errors.push(message.text())
  })
  for (const shot of [
    'growth',
    'seasons',
    'daylight',
    'dusk',
    'no-shadows',
    'backlit',
    'overcast',
    'parity',
  ]) {
    if (shot === 'parity') await page.setViewportSize({ width: 1680, height: 950 })
    await page.goto(home + '?shot=' + shot)
    await page.waitForFunction(() => document.title.startsWith('Rendered '), null, { timeout: 35000 })
    const data = JSON.parse((await page.title()).slice(9))
    console.log(shot, data)
    report[shot] = data
    await page.screenshot({ path: path.join(output, 'living-' + shot + '.png') })
  }
} finally {
  await browser.close()
  await writeFile(path.join(output, 'summary.json'), JSON.stringify({ errors, report }, null, 2))
}
assert.deepEqual(errors, [])
const p = report.parity
assert.deepEqual(p.materials.sort(), [1, 1.75])
assert(p.meshes >= 2 && p.bytes > 0)
assert(p.frames.mae < 2 && p.plain.mae < 2, 'GLB replay differs materially from the generated scene.')
assert(p.down.mae > 5, 'Wind must have a visible effect.')
assert.equal(p.repeat.peak, 0, 'Restoring wind changed the result.')
assert.equal(p.seeks, 0, 'A shuffled seek did not reproduce its reference frame.')
assert(p.cleanup.mae > 0, 'Expected restoration of stock materials after disposal.')
assert(report.daylight.triangles > report['no-shadows'].triangles)
