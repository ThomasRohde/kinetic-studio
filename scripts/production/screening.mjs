// Play the downloaded MP4 at normal speed to the ended event. Capture small
// review strips during that playback. Independent of Studio and FFmpeg.
import { chromium } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'

const [dir, ...titles] = process.argv.slice(2)
const root = resolve(dir)
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--mute-audio'],
})
try {
  for (const title of titles) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().setOffline(true)
    const file = resolve(root, 'films', title + '.mp4')
    const sha256 = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
    const out = resolve(root, 'screening', title)
    await mkdir(out, { recursive: true })
    await page.setContent(
      '<style>*{margin:0} video{width:100%;height:100%;background:black} input{position:absolute;z-index:2}</style><input type="file"><video playsinline></video>',
    )
    await page.locator('input').setInputFiles(file)
    const result = await page.evaluate(async () => {
      const video = document.querySelector('video')
      const picker = document.querySelector('input')
      const url = URL.createObjectURL(picker.files[0])
      picker.remove()
      video.src = url
      video.playbackRate = 1
      video.volume = 1
      const frames = [],
        sheets = [],
        stalls = [],
        canvas = document.createElement('canvas'),
        cell = 256,
        height = 144
      const h = height + 20
      canvas.width = cell * 4
      canvas.height = h * 4
      const ctx = canvas.getContext('2d', { alpha: false })
      function store() {
        sheets.push(canvas.toDataURL('image/jpeg', 0.91).split(',')[1])
        ctx.fillStyle = '#192025'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
      }
      const start = performance.now()
      const ended = new Promise((done, fail) => {
        const timer = setTimeout(() => fail(Error('Playback timed out at ' + video.currentTime)), 140000)
        video.onerror = () => fail(Error(video.error?.message || 'Decoder failed'))
        video.onended = () => {
          clearTimeout(timer)
          done()
        }
      })
      let tile = 0,
        last = 0
      video.onwaiting = () => {
        if (video.currentTime > 0) stalls.push(video.currentTime)
      }
      function render(now, meta) {
        const t = meta.mediaTime
        frames.push({
          t,
          wall: Math.round((now - start) * 10) / 10,
          shown: meta.presentedFrames,
          ready: video.readyState,
        })
        if (t + 0.001 >= tile / 4) {
          const x = (tile % 4) * cell,
            y = Math.floor((tile % 16) / 4) * h
          ctx.drawImage(video, x, y, cell, height)
          ctx.fillStyle = '#192025'
          ctx.fillRect(x, y + height, cell, 20)
          ctx.fillStyle = '#e2e8e8'
          ctx.font = '12px monospace'
          ctx.fillText(t.toFixed(3) + ' s', x + 8, y + height + 14)
          if (++tile % 16 === 0) store()
        }
        last = video.requestVideoFrameCallback(render)
      }
      last = video.requestVideoFrameCallback(render)
      await video.play()
      const began = performance.now()
      await ended
      const wall = (performance.now() - began) / 1000
      video.cancelVideoFrameCallback(last)
      if (tile % 16) store()
      const { droppedVideoFrames, totalVideoFrames } = video.getVideoPlaybackQuality()
      const audit = {
        duration: video.duration,
        wall,
        clock: video.currentTime,
        rate: video.playbackRate,
        audioBytes: video.webkitAudioDecodedByteCount,
        videoBytes: video.webkitVideoDecodedByteCount,
        ended: video.ended,
        stalls,
        tiles: tile,
        first: frames[0],
        last: frames.at(-1),
        droppedVideoFrames,
        totalVideoFrames,
        callbacks: frames.length,
        frames,
      }
      URL.revokeObjectURL(url)
      return { audit, sheets }
    })
    const { audit, sheets } = result
    for (const [i, s] of sheets.entries()) await writeFile(resolve(out, i + '.jpg'), Buffer.from(s, 'base64'))
    const data = { title, sha256, version: browser.version(), errors, ...audit }
    await writeFile(resolve(out, 'playback.json'), JSON.stringify(data, null, 2))
    const { frames, ...report } = data
    console.log(JSON.stringify(report))
    assert.equal(errors.length, 0)
    assert.ok(audit.ended && audit.rate === 1 && audit.clock >= audit.duration - 0.01)
    assert.ok(audit.audioBytes > 0 && audit.callbacks > 0)
    assert.ok(Math.abs(audit.duration - audit.wall) < 2)
    await page.close()
  }
} finally {
  await browser.close()
}
