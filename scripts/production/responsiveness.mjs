/** Measure a sequence of live public calls, keeping the project selection,
 * playhead and actual camera moving. The rAF observations are event-loop
 * timings. They are not counts of distinct GPU draws. */
import { chromium, expect } from '@playwright/test'
import { go } from '../../tests/browser/ui.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const dir = resolve(process.env.OUT ?? '.test/p23/responsiveness')
await mkdir(dir, { recursive: true })
const url = process.env.STUDIO_URL || 'http://127.0.0.1:4173/kinetic-studio/'
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || undefined,
  args: ['--enable-unsafe-swiftshader', '--enable-features=WebMCP', '--mute-audio'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1480, height: 940 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(45000)
const report = { version: browser.version(), app: 'foundry', calls: [], errors: [] }
const started = performance.now()
page.on('pageerror', (e) => report.errors.push(e.message))
const call = async (tool, args = {}) => {
  const before = performance.now()
  const r = await page.webmcp.callTool(tool, args)
  const ms = Math.round(performance.now() - before)
  if (r.ok === false) throw Error(JSON.stringify(r).slice(0, 200))
  report.calls.push([tool, ms, r.timeline?.time])
  return r
}
try {
  await go(page, './?example=foundry')
  await page.webmcp.tools()
  report.loaded = performance.now() - started
  const { projectId, revision, selectionRevision } = await call('studio_describe')
  report.revision = revision
  await call('scene_apply', {
    projectId,
    revision,
    selectionRevision,
    commands: [{ op: 'select', ids: ['focus'] }],
  })
  const trace = await page.evaluateHandle(() => {
    const c = document.querySelector('canvas'),
      gl = c.getContext('webgl2'),
      ext = gl.getExtension('WEBGL_debug_renderer_info')
    const info = { renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), w: c.width, h: c.height }
    const intervals = []
    let last = performance.now()
    const frame = () => {
      const now = performance.now()
      intervals.push([Math.round(now), Math.round(now - last), c.width, c.height])
      last = now
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return { info, intervals }
  })
  report.info = await trace.evaluate((t) => t.info)
  await call('timeline_control', { projectId, revision, playing: true, time: 1 })
  for (let i = 0; i < 18; i++) {
    await new Promise((resolve) => setTimeout(resolve, 240))
    const state = await call('scene_inspect')
    expect(state).toMatchObject({ projectId, revision, timeline: { playing: true } })
    if (i === 6 || i === 12) {
      const result = await call('scene_capture', {
        view: 'iso',
        time: 4.7,
        width: 846,
        height: 610,
        labels: true,
        inline: true,
        inspection: { ids: ['optics'] },
      })
      const block = result.content.find((b) => b.type === 'image')
      const png = Buffer.from(block.data, 'base64')
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([846, 610])
      await writeFile(resolve(dir, i === 6 ? 'cold.png' : 'warm.png'), png)
    }
  }
  await call('timeline_control', { projectId, revision, playing: false })
  await expect
    .poll(
      () =>
        page
          .locator('canvas')
          .first()
          .evaluate((c) => [c.width, c.height]),
      { timeout: 18000 },
    )
    .toEqual([report.info.w, report.info.h])
  report.intervals = await trace.evaluate((t) => t.intervals)
  report.wall = performance.now() - started
  const times = report.calls
    .filter((c) => c[0] === 'scene_inspect')
    .map((c) => c[1])
    .sort((a, b) => a - b)
  const read = (p) => times[Math.ceil(times.length * p) - 1]
  report.summary = {
    medianMs: read(0.5),
    p95Ms: read(0.95),
    captureMs: report.calls.filter((c) => c[0] === 'scene_capture').map((c) => c[1]),
  }
  console.log(report.info, report.summary)
  expect(report.errors).toEqual([])
} finally {
  await writeFile(resolve(dir, 'latency.json'), JSON.stringify(report, null, 2))
  await browser.close()
}
