/** Measure a complete cycle from the gallery, including real delivered files. */
import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { go } from '../../tests/browser/ui.mjs'
import { fromStudio } from './delivery.mjs'

const out = resolve(process.env.OUT || '.test/p23/rigger')
const url = process.env.STUDIO_URL || 'http://127.0.0.1:5345/kinetic-studio/'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--mute-audio', '--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({
  baseURL: url,
  viewport: { width: 1540, height: 1010 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(45000)
const report = { errors: [], outputs: {}, chrome: browser.version() }
page.on('pageerror', (e) => report.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') report.errors.push(e.text().slice(0, 200))
})
async function call(name, args = {}) {
  const res = await page.webmcp.callTool(name, args)
  if (res.ok === false) throw Error(name + ' ' + JSON.stringify(res).slice(0, 800))
  return res
}
async function shoot(id, params) {
  const res = await call('scene_capture', { inline: true, ...params })
  const image = res.content?.find((m) => m.type === 'image')
  if (!image) throw Error(JSON.stringify(res).slice(0, 320))
  await writeFile(resolve(out, id + '.png'), Buffer.from(image.data, 'base64'))
}
try {
  await go(page, './?example=rigger')
  await page.webmcp.tools()
  const { projectId, revision, name } = await call('scene_inspect')
  expect(name).toContain('RIGGER')
  const stamp = { projectId, revision }
  report.scene = await call('scene_validate')
  expect(report.scene).toMatchObject({ valid: true, solids: 411, warnings: 0 })
  report.graph = await call('scene_inspect', { detail: 'mechanics', time: 6.5 })
  expect(report.graph).toMatchObject({ constraints: 7, attachments: 18, issueCount: 0 })
  await shoot('opening', { time: 0, width: 1350, height: 1000 })
  await shoot('portrait', {
    times: [0, 1.8, 2.7, 4.319, 5.5, 8, 9.3, 10.72],
    width: 296,
    height: 372,
    columns: 4,
    labels: false,
  })
  await shoot('contact', {
    times: [0, 2.699, 2.7, 4.319, 4.32, 5.859, 5.86, 8.69, 8.7, 10.719, 10.72, 13.99],
    width: 406,
    height: 340,
    labels: false,
    columns: 4,
  })
  await shoot('overview', {
    times: [0, 3.55, 7.23, 9.95],
    camera: (await call('scene_inspect', { detail: 'shots' })).shots.items[0].from,
    width: 490,
    height: 390,
    columns: 2,
  })
  report.sound = await call('sound_render', { ...stamp, duration: 14 })
  console.log('Mix', report.sound.peak, report.sound.rms, report.sound.limited, report.sound.activeChannels)
  expect(report.sound.activeChannels).toBe(5)
  expect(report.sound.peak).toBeGreaterThan(0.25)
  expect(report.sound.limited).toBe(0)
  await page.screenshot({ path: resolve(out, 'editor.jpg'), quality: 95 })
  const deliver = fromStudio(page, call, out, report)
  if (!process.argv.includes('--preview')) {
    await deliver('project')
    await deliver('animated', { aspect: 4 / 3 })
    await deliver('wav')
    if (process.argv.includes('--film'))
      await deliver('video', { width: 1440, height: 1080, fps: 30, quality: 'high', includeSound: true })
  }
  expect(await call('scene_inspect')).toMatchObject(stamp)
  expect(report.errors).toEqual([])
} finally {
  await writeFile(resolve(out, 'report.json'), JSON.stringify(report, null, 2))
  await browser.close()
}
