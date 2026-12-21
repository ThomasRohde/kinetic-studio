// Instrumented production run, deliberately separate from uninstrumented orbit timing.
// Native tools do the work. Count WebGL submissions on the main document and sample
// the page heap between passes. Neither measurement includes the photo worker's heap.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { go } from '../tests/browser/ui.mjs'

const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/kinetic-studio/'
const out = process.env.STUDIO_OUT ?? '.test/perception-load'
const old = process.argv.includes('--legacy')
const idle = process.argv.includes('--idle')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--mute-audio', '--enable-unsafe-swiftshader'],
})
function summary(samples) {
  const a = [...samples].sort((a, b) => a - b)
  const quantile = (q) => +(a[Math.floor(q * (a.length - 1))] ?? 0).toFixed(2)
  return { n: a.length, p50: quantile(0.5), p95: quantile(0.95), max: quantile(1) }
}
try {
  for (const name of old ? ['aria'] : ['aria', 'metamorphosis']) {
    const page = await browser.newPage({ viewport: { width: 1540, height: 940 }, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    const session = await page.context().newCDPSession(page)
    const memory = async () => {
      await session.send('HeapProfiler.collectGarbage')
      const { usedSize, backingStorageSize } = await session.send('Runtime.getHeapUsage')
      return { js: usedSize, backing: backingStorageSize }
    }
    await page.addInitScript(() => {
      let draws = 0,
        previous = 0
      const frames = [],
        long = []
      new PerformanceObserver((list) => {
        for (const r of list.getEntries()) long.push(r.duration)
      }).observe({ type: 'longtask' })
      const p = WebGL2RenderingContext.prototype
      for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
        const original = p[k]
        p[k] = function (...args) {
          draws++
          return original.apply(this, args)
        }
      }
      function frame(t) {
        frames.push({ dt: t - previous, draws })
        draws = 0
        previous = t
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
      window.readProbe = () => ({ frames: frames.splice(0), long: long.splice(0) })
    })
    const read = () => page.evaluate(() => window.readProbe())
    await go(page, base + '?example=' + name)
    const call = async (n, a = {}) => {
      const v = await page.webmcp.callTool(n, a)
      assert(v.ok || v.content, JSON.stringify(v).slice(0, 200))
      return v
    }
    const { projectId, revision, total } = await call('scene_inspect')
    const box = await page.locator('canvas').first().boundingBox()
    const x = box.x + 0.47 * box.width,
      y = box.y + 0.46 * box.height
    const report = { name, total, version: browser.version(), gestures: [] }
    for (const playing of [false, true]) {
      await call('timeline_control', { projectId, revision, time: 0, playing })
      await delay(800)
      await page.mouse.move(x, y)
      await page.mouse.down()
      await read()
      for (let i = 1; i <= 64; i++)
        await page.mouse.move(
          x + i + 58 * Math.sin((Math.PI * i) / 32),
          y + 18 * Math.sin((Math.PI * i) / 16),
        )
      await page.mouse.up()
      const { frames, long } = await read()
      const counts = frames.map((a) => a.draws).filter(Boolean)
      assert(counts.length)
      report.gestures.push({
        playing,
        draws: summary(counts),
        framesMs: summary(frames.map((a) => a.dt)),
        longTasks: long,
      })
      await delay(160)
    }
    if (name === 'metamorphosis') {
      const memoryBytes = [await memory()],
        runs = []
      const plan = {
        views: ['front', 'right', 'iso'],
        times: [0, 5.5, 11, 16.5],
        inline: true,
        width: 340,
        height: 264,
      }
      for (let pass = 0; pass < 6; pass++) {
        await read()
        const durationMs = {}
        async function timed(n, a) {
          const start = performance.now()
          const r = await call(n, a)
          durationMs[a.detail ?? n] = Math.round(performance.now() - start)
          return r
        }
        const tree = await timed('scene_inspect', { detail: 'tree', time: 4 })
        assert.equal(tree.items.length, 300)
        const world = await timed('scene_inspect', { detail: 'world', limit: 100, time: 4 })
        assert.equal(world.nodes.length, 100)
        const check = await timed('scene_validate', {
          // A whole-machine mesh search consumes a separate budget per call.
          // Cycle through all four times, as in the full 53-pose survey.
          time: plan.times[pass % plan.times.length],
          interference: { mode: 'mesh', movingOnly: true },
          ground: { ids: ['front_R', 'sole_L'] },
        })
        assert(check.valid && check.spatial.samples.length === 1)
        assert.equal(check.spatial.interference.findings.filter((f) => f.severity === 'warning').length, 0)
        const capture = await timed('scene_capture', plan)
        const png = capture.content?.find((b) => b.type === 'image')
        assert(png?.data.startsWith('iVBOR'))
        const { frames, long } = await read()
        runs.push({
          durationMs,
          framesMs: summary(frames.map((r) => r.dt)),
          longTasks: long,
          pngBytes: Buffer.byteLength(png.data, 'base64'),
        })
        memoryBytes.push(await memory())
      }
      report.pressure = { runs, memoryBytes }
      const after = await call('scene_inspect')
      assert.equal(after.revision, revision)
      assert(after.timeline.playing)
      if (idle) {
        await call('timeline_control', { projectId, revision, playing: false })
        const photo = page.workers().find((w) => w.url().includes('photo.worker'))
        assert(photo, 'Expected the offscreen worker')
        const t = Date.now()
        while (page.workers().includes(photo) && Date.now() - t < 55000) await delay(400)
        assert(!page.workers().includes(photo), 'Photography worker did not retire')
        report.retiredMs = Date.now() - t
        const retry = await call('scene_capture', { view: 'right', width: 320, inline: true })
        assert(retry.content.some((b) => b.type === 'image'))
      }
    }
    assert.deepEqual(errors, [])
    const label = old ? 'legacy' : name
    await writeFile(out + '/' + label + '-load.json', JSON.stringify(report, null, 2))
    console.log(
      JSON.stringify({
        name,
        gestures: report.gestures,
        first: report.pressure?.runs[0],
        last: report.pressure?.runs.at(-1),
        memoryBytes: report.pressure?.memoryBytes,
        retiredMs: report.retiredMs,
      }),
    )
    await page.close()
  }
} finally {
  await browser.close()
}
