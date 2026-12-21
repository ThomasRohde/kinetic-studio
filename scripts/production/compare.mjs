// Two matched comparisons using only exported files, registered tools and the editor.
// Set BASELINE_URL to a local 2.2 preview to add the legacy framing measurements.
import { chromium, expect } from '@playwright/test'
import { button, download, go, setNumber } from '../../tests/browser/ui.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { PNG } from 'pngjs'

const dir = resolve(process.env.OUT ?? '.test/p23/compare')
await mkdir(dir, { recursive: true })
const url = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/kinetic-studio/'
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
const report = { chrome: browser.version(), errors: [], frames: [], treatments: [] }
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function pageAt(baseURL, viewport, demo) {
  const page = await browser.newPage({ baseURL, viewport, reducedMotion: 'reduce' })
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') report.errors.push(e.text().slice(0, 200))
  })
  await go(page, './?example=' + demo)
  return page
}
async function movie(baseURL, version, viewport) {
  const page = await pageAt(baseURL, viewport, 'atlas')
  const name = version + '-' + viewport.width
  try {
    await setNumber(page, 'Frames per second', 12)
    await setNumber(page.locator('.inspector'), 'Duration in seconds', 1)
    await setNumber(page, 'Playhead seconds', 0.5)
    await button(page, 'Export').click()
    const dialog = page.getByRole('dialog')
    await dialog
      .getByRole('button', { name: /Animation MP4/ })
      .first()
      .click()
    await dialog.getByRole('combobox').selectOption('1280')
    if (version === 'v23') await page.getByAltText('Output framing preview').waitFor()
    await page.screenshot({ path: resolve(dir, name + '-dialog.jpg'), quality: 93 })
    await button(dialog, 'Cancel').click()
    const { dest, bytes } = await download(
      page,
      { outputPath: () => resolve(dir, name + '.mp4') },
      /Animation MP4/,
      1280,
    )
    const probe = JSON.parse(
      execFileSync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v',
        '-show_entries',
        'stream=codec_name,width,height,nb_read_frames',
        '-count_frames',
        '-of',
        'json',
        dest,
      ]).toString(),
    ).streams[0]
    expect(+probe.nb_read_frames).toBe(12)
    const png = resolve(dir, name + '.png')
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-xerror',
      '-i',
      dest,
      '-vf',
      'select=eq(n\\,6)',
      '-frames:v',
      '1',
      '-y',
      png,
    ])
    const frame = PNG.sync.read(await readFile(png))
    expect([frame.width, frame.height]).toEqual([probe.width, probe.height])
    const hashes = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-xerror',
      '-i',
      dest,
      '-map',
      '0:v:0',
      '-f',
      'framemd5',
      '-',
    ])
      .toString()
      .split(/\r?\n/)
      .filter((s) => s.startsWith('0,'))
      .map((row) => row.split(',').at(-1).trim())
    expect(new Set(hashes).size).toBe(12)
    const row = { name, viewport, ...probe, bytes: bytes.length, rgba: sha(frame.data), hashes }
    report.frames.push(row)
    console.log(name, probe.width, probe.height, row.rgba)
    return row
  } finally {
    await page.close()
  }
}
async function finishes() {
  const page = await pageAt(url, { width: 1536, height: 996 }, 'foundry')
  try {
    await page.webmcp.tools()
    const call = async (name, args = {}) => {
      const r = await page.webmcp.callTool(name, args)
      if (!r.ok) throw Error(name + ' ' + JSON.stringify(r).slice(0, 750))
      return r
    }
    const { projectId, revision } = await call('scene_inspect')
    await call('timeline_control', { projectId, revision, time: 0, playing: false })
    const { items } = await call('scene_inspect', { detail: 'palette', limit: 50 })
    const originals = []
    for (const { id, procedural } of items) {
      if (!procedural) continue
      const { material } = await call('scene_inspect', { detail: 'palette', materialId: id })
      originals.push(material)
    }
    expect(originals).toHaveLength(13)
    const { bookmarks } = await call('scene_inspect', { detail: 'shots' })
    const service = bookmarks.items.find((m) => m.id === 'service').camera
    const capture = async (name, camera) => {
      const result = await page.webmcp.callTool('scene_capture', {
        time: 0,
        width: 1280,
        height: 960,
        camera,
        inline: true,
      })
      const image = result.content?.find((b) => b.type === 'image')
      if (!image) throw Error(name + ' ' + JSON.stringify(result).slice(0, 240))
      const bytes = Buffer.from(image.data, 'base64')
      await writeFile(resolve(dir, name + '.png'), bytes)
      return sha(PNG.sync.read(bytes).data)
    }
    for (const stage of ['designed', 'plain', 'pattern', 'restored']) {
      if (stage !== 'designed') {
        const commands = originals.map(({ shared, ...source }) => {
          const material = structuredClone(source)
          if (stage === 'plain') {
            delete material.procedural
            if (material.mapping) delete material.mapping.reliefMask
          } else if (stage === 'pattern') delete material.procedural.weather
          return { op: 'material', id: shared, material, replace: true }
        })
        await call('scene_apply', {
          projectId,
          revision: revision + report.treatments.length - 1,
          commands,
          label: 'Inspect surfaces ' + stage,
        })
      }
      const { triangles, solids, warnings } = await call('scene_validate')
      expect([triangles, solids, warnings]).toEqual([102140, 58, 0])
      const row = { stage, triangles, solids, warnings }
      row.front = await capture(stage + '-front')
      row.lid = await capture(stage + '-lid', service)
      console.log(stage, row.lid)
      report.treatments.push(row)
    }
    for (const key of ['front', 'lid']) {
      const values = report.treatments.map((row) => row[key])
      expect(values[3]).toBe(values[0])
      expect(new Set(values).size).toBe(3)
    }
  } finally {
    await page.close()
  }
}
try {
  const wide = { width: 1680, height: 990 }
  const tall = { width: 1366, height: 1160 }
  if (process.env.BASELINE_URL) {
    const a = await movie(process.env.BASELINE_URL, 'v22', wide)
    const b = await movie(process.env.BASELINE_URL, 'v22', tall)
    expect(a.height).not.toBe(b.height)
  }
  const a = await movie(url, 'v23', wide)
  const b = await movie(url, 'v23', tall)
  expect([a.width, a.height, b.width, b.height]).toEqual([1280, 720, 1280, 720])
  expect(b.rgba).toBe(a.rgba)
  expect(b.hashes).toEqual(a.hashes)
  await finishes()
  expect(report.errors).toEqual([])
} finally {
  await browser.close()
  await writeFile(resolve(dir, 'evidence.json'), JSON.stringify(report, null, 2))
}
