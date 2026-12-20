import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { go, button } from '../tests/browser/ui.mjs'
import { buildInstrument } from '../tests/host/aria.mjs'
import { driver } from '../tests/host/phase2.mjs'
import assert from 'node:assert/strict'
import { photograph } from './aria-camera.mjs'

const base = process.env.STUDIO_URL || 'http://127.0.0.1:5173/kinetic-studio/'
const out = process.env.STUDIO_OUT || '.preview/aria'
const opts = new Set(process.argv.slice(2))
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1656, height: 939 }, reducedMotion: 'reduce' })
  page.on('pageerror', console.error)
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 240))
  })
  await go(page, base + '?new=1')
  const host = { page, callTool: (n, a) => page.webmcp.callTool(n, a), out }
  const { shot, call } = driver(host)
  const { edit, strikes } = await buildInstrument(host)
  await writeFile(out + '/strikes.json', JSON.stringify(strikes, null, 2))
  async function capture(name, time) {
    const image = await host.callTool('scene_capture', { inline: true, width: 1024, time })
    const data = image.content?.find((b) => b.type === 'image')?.data
    if (!data) throw Error(JSON.stringify(image).slice(0, 300))
    await writeFile(out + '/' + name + '.png', Buffer.from(data, 'base64'))
  }
  async function exportAs(format, path, width) {
    await edit('project_export', { format })
    const dialog = page.getByRole('dialog')
    if (width) await dialog.getByRole('combobox').selectOption(String(width))
    if (format === 'video') {
      const sound = dialog.getByRole('checkbox', { name: 'Include sound' })
      assert(await sound.isChecked())
      await dialog.getByRole('button', { name: 'MP4', exact: true }).click()
    }
    const wait = page.waitForEvent('download', { timeout: 2400000 })
    const start = Date.now()
    console.log('Rendering', path)
    await button(page, 'Download').click()
    const file = await Promise.race([
      wait,
      dialog
        .getByRole('alert')
        .innerText({ timeout: 2400000 })
        .then((t) => {
          throw Error(t)
        }),
    ])
    await file.saveAs(out + '/' + path)
    await dialog.waitFor({ state: 'hidden' })
    console.log(path, (Date.now() - start) / 1000, 'seconds')
  }
  const box = await page.locator('canvas').first().boundingBox(),
    size = page.viewportSize()
  await page.setViewportSize({
    width: size.width + 1088 - Math.round(box.width),
    height: size.height + 612 - Math.round(box.height),
  })
  await page.waitForTimeout(300)
  const resized = await page.locator('canvas').first().boundingBox()
  assert.equal(resized.width / resized.height, 16 / 9)
  await capture('poster', 0.575)
  await capture('bars', 20.38)
  await shot('studio')
  await exportAs('project', 'aria.kinetic')
  await exportAs('png', 'aria-hd.png', 1920)
  await exportAs('wav', 'aria.wav')
  if (opts.has('--shots') || opts.has('--film')) {
    await edit('scene_apply', {
      label: 'Set film rate',
      commands: [
        { op: 'timeline', patch: { fps: 60 } },
        { op: 'rename', name: 'Aria · Blue hour · Film' },
      ],
    })
    await edit('motion_define', { label: 'Photograph the mechanism', motions: photograph() })
    assert.equal((await call('scene_inspect', { detail: 'physics', ids: ['drop-d3'] })).recordedSteps, 2880)
    await exportAs('project', 'aria-film.kinetic')
    if (opts.has('--shots'))
      for (let i = 0; i < 48; i++) await capture('frame-' + String(i).padStart(2, '0'), i * 0.5 + 0.09)
    if (opts.has('--film')) {
      await exportAs('wav', 'aria-film.wav')
      await exportAs('video', 'aria.mp4', 1920)
    }
  }
} finally {
  await browser.close()
}
