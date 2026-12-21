// Build and photograph a fresh, isolated project using native WebMCP.
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { go, button } from '../tests/browser/ui.mjs'
import { camera } from './metamorphosis/camera.mjs'
import { score } from './metamorphosis/score.mjs'
import { driver } from '../tests/host/phase2.mjs'
import { wheel } from '../src/examples/wheel.ts'
import { kestrel } from './metamorphosis/assembly.mjs'
import { survey, inspectTravel } from './metamorphosis/review.mjs'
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
    if (!data) throw Error('Capture ' + name + ' ' + JSON.stringify(r).slice(-460))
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
  async function exportAs(format, path, width) {
    await call('project_export', { ...stamp(current), format })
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
  const design = kestrel(wheel)
  const film = options.has('--film')
  const gallery = options.has('--gallery')
  const shots = options.has('--shots')
  if (!options.has('--wheel') && !options.has('--light')) {
    if (!options.size) options.add('--study')
    for (const { label, commands } of design) await batch(label, commands)
  }
  if (options.has('--study')) {
    if (options.has('--detail')) {
      await capture('surveying', {
        camera: { position: [237, -387, 191], target: [14, -34, 195], fov: 34 },
        times: [8.95, 9.96, 10.53, 11],
        columns: 2,
        width: 518,
        height: 483,
      })
      await capture('raise', {
        camera: { position: [147, -247, 142], target: [0, -36, 182], fov: 35 },
        times: [6, 6.38, 6.8, 7.33, 9.5, 10.5],
        columns: 3,
        width: 514,
        height: 412,
      })
      await capture('deckOpening', {
        camera: { position: [172, 325, 255], target: [0, 0, 180], fov: 29 },
        fit: ['scan', 'mantle_L', 'mantle_R'],
        times: [4.33, 5.25, 6.12, 6.56, 7.36, 8.48],
        columns: 3,
        width: 501,
        height: 455,
      })
      await capture('rear', {
        views: ['rear', 'top', 'bottom'],
        times: [0, 10],
        width: 456,
        height: 488,
        columns: 3,
        projection: 'orthographic',
      })
      await capture('joints', {
        camera: { position: [240, -135, 120], target: [0, 0, 40], fov: 37 },
        times: [0.6, 2.4, 4.4, 5.27, 7.45, 8.9],
        fit: ['front_R', 'shin_R', 'rod_R'],
        width: 485,
        height: 426,
        columns: 3,
      })
      await capture('cockpit', {
        camera: { position: [148, -161, 178], target: [0, 82, 60], fov: 25 },
        width: 965,
        height: 615,
        time: 0,
      })
    }
    await save('model', await call('scene_validate'))
    await capture('stances', {
      views: ['front', 'right', 'iso'],
      times: [0, 10],
      width: 470,
      height: 500,
      columns: 3,
      projection: 'orthographic',
    })
    await capture('coupe', { width: 1120, height: 670, time: 0 })
    await capture('walk', {
      camera: { position: [287, -481, 191], target: [0, 0, 147], fov: 34 },
      time: 10,
      width: 800,
      height: 900,
    })
    await capture('motion', {
      camera: { position: [413, -548, 222], target: [0, 54, 126], fov: 29 },
      times: [1.6, 2.65, 4.35, 5.2, 6.3, 7.25, 8.5, 17.4],
      width: 390,
      height: 365,
      columns: 4,
      fit: true,
    })
    await save(
      'grounding',
      await call('scene_validate', {
        times: [0, 0.8, 1.23, 1.43, 1.9, 2.4, 2.62, 2.82, 3, 5, 7, 9, 13, 16, 19, 20.44, 21],
        ground: {
          ids: [
            'front_R',
            'sole_R',
            'front_L',
            'sole_L',
            'rear_R',
            'rear_L',
            'stabilizer',
            'support_R',
            'support_L',
            'keel',
          ],
        },
        limit: 120,
      }),
    )
    await capture('lift', {
      times: [0, 1.66, 2.8, 3.8, 5.1, 7.6],
      camera: { position: [181, -201, 17], target: [0, 2, 34], fov: 24 },
      columns: 3,
      width: 474,
      height: 312,
    })
  }
  if (options.has('--lamps')) {
    for (const [environment, azimuth, exposure, envIntensity, elevation, intensity, background] of [
      ['showroom', 132, 0.95, 0.56, 56, 1.08, '#263141'],
      ['warm', 65, 0.95, 0.66, 51, 1.1, '#282433'],
      ['darkRim', 65, 1.08, 1.08, 46, 1.33, '#192430'],
      ['darkRim', 141, 1.02, 1.15, 54, 1.49, '#22293a'],
      ['darkRim', -24, 1.01, 1.23, 63, 1.4, '#1c2432'],
      ['darkRim', 105, 1.07, 1.03, 39, 1.21, '#19222e'],
      ['showroom', 78, 0.79, 0.53, 48, 0.84, '#1b2432'],
      ['studio', 104, 0.92, 0.72, 35, 1, '#242630'],
      ['warm', 135, 1, 0.65, 61, 1, '#191d29'],
    ]) {
      await batch('Read the highlights', [
        {
          op: 'lighting',
          patch: {
            environment,
            azimuth,
            exposure,
            envIntensity,
            elevation,
            intensity,
            background,
            bloom: { enabled: true, strength: 0.31, threshold: 2.24 },
          },
        },
      ])
      await capture(environment + azimuth, {
        times: [0, 10],
        width: 628,
        height: 459,
        columns: 2,
        camera: { position: [282, -320, 149], target: [0, 65, 58], fov: 29 },
        fit: true,
      })
    }
  }
  if (options.has('--travel')) await inspectTravel(call, save, options.has('--full'))
  if (options.has('--survey')) await survey(call, save, options.has('--full'))
  if (film || gallery || shots || options.has('--sound') || options.has('--cover')) {
    await batch('Couple motors, rack teeth, jaws and radio checks', score(design))
    await batch('Trace the arc of the lift', camera())
    const box = await page.locator('canvas').first().boundingBox(),
      size = page.viewportSize()
    await page.setViewportSize({
      width: size.width + 1088 - Math.round(box.width),
      height: size.height + 612 - Math.round(box.height),
    })
    await page.waitForTimeout(300)
    const resized = await page.locator('canvas').first().boundingBox()
    assert.equal(resized.width / resized.height, 16 / 9)
    await exportAs('project', 'metamorphosis.kinetic')
    if (shots) {
      for (const [i, times] of [
        [0, 1.17, 2.4, 3.8, 4.52, 5.25, 6, 6.83, 7.88, 9.3, 10.5, 11],
        [11.77, 12.95, 14, 15.2, 16.3, 17.4, 18, 18.7, 19.5, 20.23, 21.04, 21.65],
      ].entries())
        await capture('rehearsal' + i, { times, width: 377, height: 377, columns: 4 })
    }
    if (options.has('--sound') || film) {
      for (const detail of ['compact', 'bindings', 'activity'])
        await save('sound-' + detail, await call('sound_inspect', { detail, limit: 40 }))
      const levels = await call('sound_render', { ...stamp(current) })
      await save('levels', levels)
      console.log('audio', JSON.stringify(levels).slice(0, 320))
      if (options.has('--sound')) await exportAs('wav', 'metamorphosis.wav')
    }
    if (options.has('--cover') || gallery) {
      await capture('poster', {
        camera: { position: [310, -524, 210], target: [0, -14, 154], fov: 33 },
        width: 940,
        height: 700,
        time: 10.73,
      })
      if (options.has('--cover')) {
        await capture('incline', {
          camera: { position: [409, -195, 248], target: [0, 52, 115], fov: 35 },
          width: 940,
          height: 700,
          time: 4.89,
        })
        await capture('closed', {
          camera: { position: [340, -278, 168], target: [0, 76, 45], fov: 29 },
          width: 940,
          height: 700,
          time: 0,
        })
      }
    }
    if (gallery) {
      await capture('lift', {
        times: [0, 4.93, 10.73],
        width: 660,
        height: 562,
        columns: 3,
        camera: { position: [365, -458, 202], target: [0, 42, 105], fov: 29 },
        fit: true,
        labels: false,
      })
      await capture('angles', {
        views: ['front', 'right', 'rear', 'left', 'top', 'bottom'],
        times: [0, 10.7],
        width: 538,
        height: 546,
        columns: 3,
        projection: 'orthographic',
      })
      await capture('transformation', {
        times: [0, 2.67, 4.2, 4.92, 5.47, 6.35, 7.2, 8.5, 10.69, 14.4, 17.4, 19.9],
        width: 450,
        height: 466,
        columns: 4,
      })
      await capture('vehicle', {
        camera: { position: [282, -252, 141], target: [0, 70, 43], fov: 29 },
        width: 1920,
        height: 1080,
        time: 0,
      })
      await capture('hero', {
        camera: { position: [304, -536, 162], target: [0, -14, 155], fov: 33 },
        width: 1344,
        height: 1500,
        time: 10.73,
      })
      await driver(host).shot('studio')
      await exportAs('animated', 'metamorphosis.glb')
    }
    if (shots || film) {
      await batch('Kestrel · nine shots at sixty frames per second', [
        { op: 'rename', name: 'METAMORPHOSIS · Film' },
        ...camera(true),
      ])
      await exportAs('project', 'metamorphosis-film.kinetic')
      if (shots) {
        for (const [i, times] of [
          [0, 0.5, 1.09, 1.13, 1.97, 2.68, 2.71, 3.47, 4.05, 4.4, 4.7, 5.03],
          [5.26, 5.66, 6.23, 6.75, 7.36, 8.7, 9.08, 9.14, 9.96, 10, 10.75, 11.3],
          [11.6, 11.72, 12.33, 12.88, 13.23, 14.47, 14.51, 14.99, 15.35, 15.9, 16.14, 16.2],
          [16.4, 16.85, 17.25, 17.61, 18.14, 18.54, 18.88, 19.42, 19.9, 20.4, 21.12, 21.95],
        ].entries())
          await capture('cut' + i, { times, width: 576, height: 324, columns: 3 })
      }
      if (film) {
        await exportAs('wav', 'metamorphosis-film.wav')
        await exportAs('video', 'metamorphosis.mp4', 1920)
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
