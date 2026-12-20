// SPDX-License-Identifier: GPL-3.0-or-later
// Start an ordinary editor and drive the tools registered with Chrome.
import { chromium } from 'playwright'
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { go, button, choose } from '../tests/browser/ui.mjs'
import { buildInstrument } from '../tests/host/xylophone.mjs'

const base = process.env.STUDIO_URL || 'http://127.0.0.1:5189/kinetic-studio/'
const out = process.env.STUDIO_OUT || '.preview/sound'
const quick = process.argv.includes('--draft')
const verify = process.argv.includes('--verify')
assert(!(quick && verify), '--verify needs a movie. Omit --draft.')
const filename = (ext) => join(out, 'xylophone.' + ext)
const browserOptions = { viewport: { width: 1656, height: 939 }, reducedMotion: 'reduce' }

// Independent readback only. Both media files are direct editor downloads.
function checkMovie(events) {
  const { streams } = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_streams', filename('mp4')]),
  )
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  assert.equal(video.codec_name, 'h264')
  assert.equal(video.width, 1280)
  assert.equal(video.height, 720)
  assert.equal(+video.nb_frames, 198)
  assert.equal(video.avg_frame_rate, '30/1')
  assert.equal(audio.codec_name, 'aac')
  assert.equal(audio.channels, 2)
  assert.equal(+audio.sample_rate, 48000)
  assert.equal(+audio.start_time, +video.start_time)
  assert(Math.abs(+audio.duration - video.duration) < 1 / 30)
  const decode = (ext) => {
    const bytes = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        filename(ext),
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-f',
        'f32le',
        'pipe:1',
      ],
      { maxBuffer: 10e6 },
    )
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  }
  const wav = decode('wav'),
    movie = decode('mp4')
  assert.equal(wav.length, 316800)
  assert(
    Math.abs(wav.findIndex((v) => Math.abs(v) > 0.001) - events[0].time * 48000) < 48,
    'WAV did not begin at first impact',
  )
  // Compare each 50 ms attack against a ±2048-sample window in the decoded film.
  const offsets = events.map(({ time }) => {
    const start = Math.round(time * 48000) - 96
    let best = -1,
      lag
    for (let shift = -2048; shift <= 2048; shift++) {
      let xx = 0,
        yy = 0,
        xy = 0
      for (let i = start; i < start + 2400; i++) {
        const x = wav[i],
          y = movie[i + shift]
        xx += x * x
        yy += y * y
        xy += x * y
      }
      const score = xy / Math.sqrt(xx * yy)
      if (score > best) {
        best = score
        lag = shift
      }
    }
    assert(best > 0.98 && Math.abs(lag) < 48, 'Misaligned attack at ' + time + ' seconds')
    return { lag, correlation: best }
  })
  console.log(
    'MP4 vs WAV',
    JSON.stringify({
      frames: video.nb_frames,
      seconds: video.duration,
      codec: audio.codec_name,
      sampleRate: audio.sample_rate,
      offsets,
    }),
  )
}

async function checkProject(browser, events) {
  // A fresh context cannot inherit the first editor's local database or worker.
  const reader = await browser.newPage(browserOptions)
  try {
    await go(reader, base + '?new=1')
    const picker = reader.waitForEvent('filechooser')
    await choose(reader, 'File and projects', 'Import project file')
    await (await picker).setFiles(filename('kinetic'))
    await expect
      .poll(async () => (await reader.webmcp.callTool('sound_inspect', {})).recording, { timeout: 30000 })
      .toBe('baked')
    const reopened = await reader.webmcp.callTool('sound_inspect', { detail: 'events', limit: 40 })
    assert.deepEqual(reopened.items, events)
    const assets = await reader.webmcp.callTool('scene_inspect', { detail: 'assets' })
    assert.equal(assets.assets.total, 1)
    assert.equal(assets.assets.items[0].mime, 'image/png')
    assert.equal(assets.assets.items[0].useCount, 3)
    console.log('Reopened baked project with identical attacks and shared walnut texture')
  } finally {
    await reader.close()
  }
}

const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
try {
  await mkdir(out, { recursive: true })
  const page = await browser.newPage(browserOptions)
  page.on('pageerror', (error) => console.error(error.message.slice(0, 200)))
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text().slice(0, 240))
  })
  await go(page, base + '?new=1')
  const tools = (await page.webmcp.tools()).map((t) => t.name)
  for (const name of [
    'scene_apply',
    'simulation_control',
    'sound_inspect',
    'sound_render',
    'material_apply',
    'project_export',
  ]) {
    assert(tools.includes(name), 'Missing public tool ' + name)
  }
  const host = { page, callTool: (name, args) => page.webmcp.callTool(name, args), out }
  const { edit, events } = await buildInstrument(host)
  const report = await edit('sound_render', { play: false })
  assert(report.peak > 0 && report.peak <= 1 && report.rms > 0, JSON.stringify(report).slice(0, 500))
  console.log(
    'Offline mix',
    JSON.stringify({
      peak: report.peak,
      rms: report.rms,
      samples: report.samples,
      maxVoices: report.maxVoices,
    }),
  )
  const canvas = page.locator('canvas').first()
  const box = await canvas.boundingBox()
  const size = page.viewportSize()
  await page.setViewportSize({
    width: size.width + 1088 - Math.round(box.width),
    height: size.height + 612 - Math.round(box.height),
  })
  await page.waitForTimeout(300)
  const resized = await canvas.boundingBox()
  assert.equal(resized.width / resized.height, 16 / 9)
  const download = async (format, ext, width) => {
    await edit('project_export', { format })
    const dialog = page.getByRole('dialog')
    if (width) await dialog.getByRole('combobox').selectOption(String(width))
    if (format === 'video') {
      await dialog.getByRole('button', { name: 'MP4', exact: true }).click()
      await dialog.getByRole('checkbox', { name: 'Include sound' }).check()
    }
    const wait = page.waitForEvent('download', { timeout: 900000 })
    const started = Date.now()
    await button(page, 'Download').click()
    const file = await Promise.race([
      wait,
      dialog
        .getByRole('alert')
        .innerText({ timeout: 910000 })
        .then((text) => {
          throw Error(text)
        }),
    ])
    assert(file.suggestedFilename().endsWith('.' + ext), file.suggestedFilename())
    const dest = filename(ext)
    await file.saveAs(dest)
    await dialog.waitFor({ state: 'hidden' })
    console.log(dest, (Date.now() - started) / 1000, 'seconds')
  }
  if (process.argv.includes('--frames')) {
    for (const [i, t] of [0, 0.48, 1.94, 3.98, 5.25, 6.58].entries()) {
      const shot = await host.callTool('scene_capture', { time: t, width: 1024, inline: true })
      const image = shot.content?.find((b) => b.type === 'image')
      assert(image, JSON.stringify(shot).slice(0, 280))
      await writeFile(join(out, 'xylophone-frame-' + i + '.png'), Buffer.from(image.data, 'base64'))
    }
  }
  await writeFile(join(out, 'xylophone-events.json'), JSON.stringify(events.items, null, 2))
  await download('project', 'kinetic')
  await download('wav', 'wav')
  await edit('timeline_control', { time: 0.47, playing: false })
  await download('png', 'png', quick ? 1280 : 1920)
  await page.getByText(/^Download prepared/).waitFor({ state: 'hidden', timeout: 12000 })
  await page.screenshot({ path: join(out, 'xylophone-studio.png') })
  if (!quick) await download('video', 'mp4', 1280)
  await checkProject(browser, events.items)
  if (verify) checkMovie(events.items)
} finally {
  await browser.close()
}
