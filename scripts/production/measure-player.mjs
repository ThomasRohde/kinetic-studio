// Drives the public performance controls. Data comes from an actual CSV download
// on every pass and is compared with the visible statistics in the player.
import { expect } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const round = (x) => Math.round(x * 1000) / 1000
const stats = (values) => {
  const sorted = values.slice().sort((a, b) => a - b)
  return [0.5, 0.95, 1].map((p) => round(sorted[Math.ceil(sorted.length * p) - 1]))
}
export async function playback(page, title, root, t, rec, pause, range) {
  const id = (name) => page.locator('#' + name)
  const canvas = id('canvas')
  const measure = id('measure')
  const folder = resolve(root, 'logs', 'measure', title)
  await mkdir(folder, { recursive: true })
  const [w, h] = await canvas.evaluate((c) => [c.width, c.height])
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: viewport.width + 1920 - w, height: viewport.height + 1080 - h })
  await expect(canvas).toHaveAttribute('width', '1920')
  await expect(canvas).toHaveAttribute('height', '1080')
  await expect(id('camera')).toHaveAttribute('aria-pressed', 'true')
  rec.viewport = page.viewportSize()
  rec.start = t
  rec.gpu = await canvas.evaluate((c) => {
    const gl = c.getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'Unknown'
  })
  rec.light = await id('weather').isChecked()
  rec.ground = await id('shadows').isChecked()
  rec.measurements = []
  for (const ratio of ['1', '0.75']) {
    await id('quality').selectOption(ratio)
    const size = [Number(ratio) * 1920, Number(ratio) * 1080]
    await expect(canvas).toHaveAttribute('width', String(size[0]))
    await expect(canvas).toHaveAttribute('height', String(size[1]))
    const pass = { size, ratio, repeats: [] }
    rec.measurements.push(pass)
    for (let i = 0; i < 4; i++) {
      await pause()
      await range('seek', t)
      await measure.click()
      await expect(measure).toHaveText('Measure again', { timeout: 120000 })
      await pause()
      const visible = await id('result').innerText()
      const ready = page.waitForEvent('download')
      await id('timingCsv').click()
      const download = await ready
      const name = 'play-' + size[0] + '-' + i + '.csv'
      await download.saveAs(resolve(folder, name))
      const [header, ...lines] = (await readFile(resolve(folder, name), 'utf8')).trimEnd().split(/\r?\n/)
      expect(header).toContain('interval_ms')
      const data = lines.map((r) => r.split(',').map(Number))
      expect(data.length).toBe(180)
      expect(
        data.every(
          (r) => r.length === 5 && r.every(Number.isFinite) && r[1] > 0 && r[2] >= 0 && r[3] > 0 && r[4] > 0,
        ),
      ).toBe(true)
      const frame = data.map((row) => row[1]),
        fps = round((1000 * 180) / frame.reduce((a, b) => a + b, 0))
      expect(Math.abs(Number(visible.match(/([.\d]+) fps/)[1]) - fps)).toBeLessThan(0.052)
      const res = {
        file: name,
        warmup: !i,
        interval: [data[0][0], data.at(-1)[0]],
        fps,
        frame: stats(frame),
        cpu: stats(data.map((r) => r[2])),
        stalls: frame.filter((n) => n > 50).length,
        draws: stats(data.map((r) => r[3])),
        triangles: stats(data.map((r) => r[4])),
        visible,
      }
      console.log(title, size[0], i, fps, res.frame, res.stalls)
      pass.repeats.push(res)
      if (i === 1) await page.screenshot({ path: resolve(folder, 'report-' + size[0] + '.png') })
    }
    const repeats = pass.repeats.slice(1)
    pass.medianFps = stats(repeats.map((r) => r.fps))[0]
    pass.p95Worst = Math.max(...repeats.map((r) => r.frame[1]))
    pass.stalls = repeats.reduce((n, r) => n + r.stalls, 0)
    await writeFile(resolve(folder, 'results.json'), JSON.stringify(rec, null, 2))
  }
}
