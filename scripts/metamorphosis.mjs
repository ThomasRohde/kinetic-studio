// Build and photograph a fresh, isolated project using native WebMCP.
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { go } from '../tests/browser/ui.mjs'
import { driver } from '../tests/host/phase2.mjs'
import { wheel } from '../src/examples/wheel.ts'
const base = process.env.STUDIO_URL || 'http://127.0.0.1:4173/kinetic-studio/'
const out = process.env.STUDIO_OUT || '.preview/metamorphosis'
const options = new Set(process.argv.slice(2))
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1680, height: 960 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 320))
  })
  await go(page, base + '?new=1')
  const host = { page, callTool: (n, a) => page.webmcp.callTool(n, a), out }
  const { stamp, call } = driver(host)
  assert.equal((await page.webmcp.tools()).length, 18)
  let current = await call('scene_inspect')
  const edit = async (name, args) => (current = await call(name, { ...stamp(current), ...args }))
  const batch = async (label, commands) => {
    const start = Date.now()
    const r = await edit('scene_apply', { label, commands })
    console.log(r.revision, label, r.nodes, 'parts', r.motions, 'tracks', Date.now() - start, 'ms')
  }
  async function save(name, value) {
    await writeFile(out + '/' + name + '.json', JSON.stringify(value, null, 2))
  }
  async function capture(name, args) {
    const t = Date.now()
    const r = await host.callTool('scene_capture', { inline: true, ...args })
    const data = r.content?.find((b) => b.type === 'image')?.data
    if (!data) throw Error('Capture ' + name + ' ' + JSON.stringify(r).slice(0, 400))
    const info = JSON.parse(r.content.find((b) => b.type === 'text').text)
    await save(name, info)
    await writeFile(out + '/' + name + '.png', Buffer.from(data, 'base64'))
    console.log(name, info.width, info.height, info.renderer, Date.now() - t, 'ms')
  }
  if (options.has('--wheel')) {
    const target = [0, 0, 32]
    await batch('Kestrel · wheel study', [
      {
        op: 'create',
        node: {
          id: 'wheel',
          name: 'Kestrel',
          position: target,
          rotation: [0, 90, 0],
          geometry: wheel,
          material: null,
        },
      },
      { op: 'lighting', patch: { background: '#17202c', azimuth: 52, intensity: 1.04 } },
    ])
    console.log(await call('scene_validate'))
    await capture('wheel', {
      camera: { position: [133, -92, 96], target, fov: 29 },
      width: 1240,
      height: 820,
    })
    await capture('elevations', {
      views: ['right', 'front', 'left'],
      width: 440,
      height: 440,
      columns: 3,
      projection: 'orthographic',
    })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
