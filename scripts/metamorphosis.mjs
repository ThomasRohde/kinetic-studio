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
  if (options.has('--wheel') || options.has('--light')) {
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
  if (options.has('--light')) {
    const camera = { position: [138, -102, 96], target: [0, -4, 40], fov: 33 }
    const study = (id, position, materialId, source) => ({
      op: 'create',
      node: {
        id,
        name: id,
        position,
        rotation: [0, 90, 90],
        geometry: { kind: 'source', source },
        materialId,
      },
    })
    await batch('Test light on paired finishes', [
      { op: 'camera', patch: camera },
      ...Object.entries({
        iris: { color: '#ff9d1c', clearcoat: 0.76, roughness: 0.27, metalness: 0.41 },
        black: { color: '#132335', roughness: 0.27, metalness: 0.61 },
        blue: { color: '#427688', opacity: 0.68, transmission: 0.51, metalness: 0, roughness: 0.12 },
        ice: { color: '#baf6ff', emissive: '#5edfff', emissiveIntensity: 7, roughness: 0.23, metalness: 0.2 },
      }).map(([id, material]) => ({ op: 'material', id, material })),
      study(
        'arch',
        [0, 0, 0],
        'iris',
        'arch=extrude2d([(-46,36),(-42,29),(-37,29),(-33,44),(-25,57),(-11,66),(11,66),(25,57),(34,43),(40,43),(41,56),(27,71),(-8,74),(-33,70),(-46,58)],z0=-15,z1=13) | bevel(all,.65)',
      ),
      study(
        'cradle',
        [0, 0, 0],
        'black',
        'lamp=extrude2d([(-45,40),(-37,40),(-29,55),(-42,55),(-46,50)],z0=-14,z1=14) | bevel(all,.46)',
      ),
      study(
        'lamp',
        [0, 0, 0],
        'ice',
        'slot=extrude2d([(-46,48),(-35,48),(-33,51),(-44,51)],z0=-13,z1=14.32) | bevel(all,.3)',
      ),
      study(
        'lens',
        [0, 0, 0],
        'blue',
        'lens=extrude2d([(-45,46),(-34,46),(-30,53),(-44,53)],z0=14.43,z1=15) | bevel(all,.23)',
      ),
    ])
    for (const [name, environment, gain, background] of [
      ['studio', 'studio', 0.93, '#17202c'],
      ['showroom', 'showroom', 0.9, '#364357'],
      ['dark', 'darkRim', 1, '#0e1620'],
      ['warm', 'warm', 0.96, '#32241f'],
    ]) {
      for (const enabled of [false, true]) {
        await batch(name + (enabled ? ' glow' : ''), [
          {
            op: 'lighting',
            patch: {
              environment,
              background,
              azimuth: 52,
              exposure: 1,
              envIntensity: gain,
              elevation: 46,
              intensity: 1,
              bloom: { enabled, strength: 0.37, threshold: 1.75 },
            },
          },
        ])
        await capture(name + (enabled ? '-on' : '-off'), { time: 0, width: 740, height: 540 })
      }
    }
    await driver(host).shot('stage')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
