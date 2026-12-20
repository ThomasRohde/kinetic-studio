import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { go, button } from '../tests/browser/ui.mjs'
import { buildMachine } from '../tests/host/cascade.mjs'
import { driver } from '../tests/host/phase2.mjs'
import assert from 'node:assert/strict'
const b = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
})
const page = await b.newPage({ viewport: { width: 1656, height: 939 }, reducedMotion: 'reduce' })
page.on('pageerror', console.error)
page.on('console', (m) => {
  if (m.type() === 'error') console.log(m.text().slice(0, 200))
})
const base = process.env.STUDIO_URL || 'http://127.0.0.1:5173/kinetic-studio/'
const out = process.env.STUDIO_OUT || '.preview/cascade'
await mkdir(out, { recursive: true })
try {
  await go(page, base + '?new=1')
  const host = { page, callTool: (n, a) => page.webmcp.callTool(n, a), out }
  const { call, shot } = driver(host)
  const tools = await page.webmcp.tools()
  assert(tools.some((t) => t.name === 'sound_inspect'))
  const edit = await buildMachine(host)
  const info = await call('sound_inspect')
  console.log('Sound', info.events, info.streams, info.warnings)
  const exportAs = async (format, path, width) => {
    await edit('project_export', { format })
    const dialog = page.getByRole('dialog')
    if (width) await dialog.getByRole('combobox').selectOption(String(width))
    const waiting = page.waitForEvent('download', { timeout: 900000 })
    const started = Date.now()
    await button(page, 'Download').click()
    const file = await Promise.race([
      waiting,
      dialog
        .getByRole('alert')
        .innerText({ timeout: 910000 })
        .then((text) => {
          throw Error(text)
        }),
    ])
    await file.saveAs(out + '/' + path)
    console.log(file.suggestedFilename(), (Date.now() - started) / 1000, 'seconds')
    await dialog.waitFor({ state: 'hidden' })
  }
  const capture = async (name, time = 0) => {
    const img = await page.webmcp.callTool('scene_capture', { inline: true, width: 1024, time })
    if (!img.content) throw Error(JSON.stringify(img).slice(0, 300))
    await writeFile(
      out + '/' + name + '.png',
      Buffer.from(img.content.find((b) => b.type === 'image').data, 'base64'),
    )
  }
  await shot('studio')
  await capture('machine', 0)
  await exportAs('project', 'cascade.kinetic')
  await exportAs('wav', 'cascade.wav')
  const box = await page.locator('canvas').first().boundingBox()
  const size = page.viewportSize()
  // Keep the viewport, and therefore the production video export, exactly 16:9.
  await page.setViewportSize({
    width: size.width + 1088 - Math.round(box.width),
    height: size.height + 612 - Math.round(box.height),
  })
  await page.waitForTimeout(300)
  const resized = await page.locator('canvas').first().boundingBox()
  assert.equal(resized.width / resized.height, 16 / 9)
  await capture('poster', 0.16)
  await exportAs('png', 'machine-hd.png', 1920)
  if (process.argv.includes('--film') || process.argv.includes('--shots')) {
    await edit('scene_apply', {
      label: 'Set film rate',
      commands: [
        { op: 'timeline', patch: { fps: 60 } },
        { op: 'rename', name: 'Cascade · Circuit study' },
      ],
    })
    await edit('motion_define', { label: 'Photograph two circuits', motions: cameraMotions() })
    assert.equal((await call('scene_inspect', { detail: 'physics', ids: ['cherry'] })).recordedSteps, 3600)
    await exportAs('project', 'cascade-film.kinetic')
    if (process.argv.includes('--shots')) {
      for (let i = 0; i < 30; i++) await capture('frame-' + i, i * 0.5 + 0.12)
    }
    if (process.argv.includes('--film')) {
      await exportAs('wav', 'cascade-film.wav')
      await exportAs('video', 'cascade.mp4', 1920)
    }
  }
} finally {
  await b.close()
}
function cameraMotions() {
  // No motion targets except the camera. Each section is photographed at
  // actual speed. The last sample before a cut holds for a single frame.
  const blend = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
  const ease = (t) => t * t * (3 - 2 * t)
  const pose = (target, radius, az, el) => {
    const a = (az * Math.PI) / 180,
      e = (el * Math.PI) / 180,
      r = radius * Math.cos(e)
    return [
      target[0] + r * Math.sin(a),
      target[1] - r * Math.cos(a),
      target[2] + radius * Math.sin(e),
      ...target,
    ]
  }
  const shots = [
    [2.4, (t) => pose(blend([-23, 0, 72], [-22, 0, 82], t), 659 - 97 * t, -21 + 23 * t, 17 + 8 * t)],
    [
      4.85,
      (t) => pose(blend([-124, -64, 3], [-121, -7, 84], ease(t)), 211 + 58 * t, 14 - 46 * t, 15 - 3 * t),
    ],
    [
      7.35,
      (t) => {
        const a = ((12 + t * 180) * Math.PI) / 180
        return pose(
          [-115 - 64 * Math.sin(a), -4, 111 - 58 * Math.cos(a)],
          171 + 18 * t,
          -43 + 47 * t,
          10 + 7 * t,
        )
      },
    ],
    [8.25, (t) => pose(blend([3, 0, 177], [96, 0, 167], t), 145 + 32 * t, 20 - 30 * t, 20 - 6 * t)],
    [
      9.5,
      (t) => pose(blend([98, -40, 146], [51, -43, 109], ease(t)), 274 + 53 * t, 34 - 48 * t, 48 + 12 * t),
    ],
    [
      11.25,
      (t) => pose(blend([129, 54, 94], [-61, 15, 53], ease(t)), 233 - 22 * t, 140 + 63 * t, 24 + 6 * t),
    ],
    [
      15,
      (t) =>
        pose(
          blend([-15, 0, 64], [-23, 0, 72], ease(t)),
          704 - 45 * ease(t),
          34 - 55 * ease(t),
          34 - 17 * ease(t),
        ),
    ],
  ]
  const keys = Array.from({ length: 6 }, () => [])
  let start = 0
  for (const [end, at] of shots) {
    const from = Math.round(start * 60),
      to = Math.round(end * 60)
    for (let i = from; i < to || i === 900; i++) {
      if ((i - from) % 3 && i !== to - 1 && i !== 900) continue
      const values = at((i - from) / (to - from))
      for (const [k, value] of values.entries())
        keys[k].push({
          time: i / 60,
          value: +value.toFixed(5),
          interpolation: i === to - 1 && i !== 899 ? 'step' : 'linear',
        })
    }
    start = end
  }
  return keys.map((list, i) => ({
    kind: 'keys',
    id: 'lens-' + i,
    targetId: '$camera',
    property: i < 3 ? 'cameraPosition' : 'cameraTarget',
    axis: 'xyz'[i % 3],
    keys: list,
  }))
}
