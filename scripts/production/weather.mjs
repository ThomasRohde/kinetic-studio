/** Read only a verified local copy. Produce three independent, editable
 * project downloads through Studio. All lenses share the same pose.
 * --film also scores a separate copy of the third variant with eleven
 * original drives and produces a movie, a UHD excerpt and reference PCM. */
import { chromium, expect } from '@playwright/test'
import { button, go, choose } from '../../tests/browser/ui.mjs'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { deepStrictEqual } from 'node:assert'
const input = resolve(process.env.LEVIATHAN ?? '.test/p23/reference/kinetic/leviathan.kinetic.json')
const lenses = JSON.parse(
  await readFile(process.env.CAMERAS ?? '.test/p23/reference/presentation/cameras.json'),
)
const dir = resolve(process.env.OUT ?? '.test/p23/weather')
const hash = (b) => createHash('sha256').update(b).digest('hex')
const raw = await readFile(input)
expect(hash(raw)).toBe('8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
const master = JSON.parse(raw)
const url = process.env.STUDIO_URL ?? 'http://127.0.0.1:5324/kinetic-studio/'
const width = Number(process.env.WIDTH ?? 1440),
  height = Number(process.env.HEIGHT ?? 1050)
const cameras = (process.env.LENSES ?? '07,10,12,01,06,20').split(',').map((key) => {
  const [name, camera] = lenses.find(([label]) => label.split('/')[1].startsWith(key + '-'))
  return [name.split('/')[1], { time: 0, camera, quality: 'high', width, height }]
})
const states = ['factory', 'service', 'abandoned']
const tile = {
  bone: ['paintedSteel', 4800],
  porcelain: ['powderCoat', 3720],
  rust: ['paintedSteel', 3750],
  hot: ['powderCoat', 2950],
  beam: ['paintedSteel', 5400],
  web: ['powderCoat', 4150],
  iron: ['brushedSteel', 2980],
  steel: ['machined', 1950],
  zinc: ['brushedAluminium', 2360],
  bus: ['paintedSteel', 3850],
  rail: ['paintedSteel', 2300],
  rubber: ['rubber', 2200],
  copper: ['anodized', 1830],
  red: ['paintedSteel', 2620],
}
function patterns(style) {
  const commands = [
    {
      op: 'rename',
      name:
        'LEVIATHAN  /  ' +
        { factory: 'As commissioned', service: 'Working shift', abandoned: 'After the last shift' }[style],
    },
    {
      op: 'lighting',
      patch: {
        rendering: {
          quality: 'high',
          occlusion: 0.68,
          reflection: 0.36,
          contactShadows: 0.55,
          radiusMm: 420,
        },
      },
    },
  ]
  for (const [index, { shared, ...properties }] of master.materials.entries()) {
    if (!Object.hasOwn(tile, shared)) continue
    const [kind, w] = tile[shared]
    const weather = { style, scale: 1.04 + (index % 4) * 0.11, direction: 72 + (index % 3) * 7 }
    // Polymer retains its pigment. Recessed drive assemblies hold oil.
    if (style === 'abandoned')
      Object.assign(weather, {
        age: shared === 'rubber' ? 0.93 : 1,
        color: '#c69868',
        distribution: 0.626,
        grime: 0.72,
      })
    if (style === 'service')
      Object.assign(weather, {
        age: 0.88,
        color: '#b9a184',
        distribution: 0.52,
        grime: 0.49,
        oxidation: 0.23,
        oil: ['iron', 'rubber', 'steel'].includes(shared) ? 0.56 : 0.18,
      })
    if (style !== 'factory') {
      const last = style === 'abandoned'
      // Salt and grime on plated details and alloys, abrasion on belts.
      // Keep rail paint legible even when the lower housings have pitted.
      const adjust = {
        steel: { color: '#968878', oxidation: last ? 0.44 : 0.09, distribution: last ? 0.56 : 0.4 },
        copper: { color: '#74a69a', oxidation: last ? 0.25 : 0.05, deposits: last ? 0.83 : 0.16 },
        rubber: {
          color: '#897a69',
          chips: 0,
          oxidation: 0,
          distribution: last ? 0.5 : 0.43,
          dust: last ? 0.58 : 0.19,
        },
        zinc: {
          color: '#c3bca9',
          oxidation: last ? 0.32 : 0.08,
          chips: last ? 0.41 : 0.11,
          distribution: last ? 0.54 : 0.45,
        },
        rail: { age: last ? 0.88 : 0.73, distribution: last ? 0.53 : 0.42, oxidation: last ? 0.57 : 0.19 },
        beam: { color: '#b29279', oxidation: last ? 0.75 : 0.17 },
        web: { color: '#ab9380', oxidation: last ? 0.66 : 0.18, distribution: last ? 0.55 : 0.47 },
        iron: {
          color: '#97765e',
          oxidation: last ? 0.74 : 0.18,
          distribution: last ? 0.56 : 0.46,
          oil: last ? 0.34 : 0.53,
        },
        rust: { age: last ? 0.95 : 0.82, distribution: last ? 0.58 : 0.45 },
        bone: { distribution: last ? 0.606 : 0.47 },
        porcelain: {
          distribution: last ? 0.56 : 0.42,
          oxidation: last ? 0.55 : 0.16,
          dust: last ? 0.78 : 0.32,
        },
      }
      Object.assign(weather, adjust[shared])
    }
    const procedural = {
      kind,
      weather,
      seed: 281076 + index * 17,
      resolution: Number(process.env.TILE ?? 256),
      detail: 0.8,
      relief: 0.64,
    }
    commands.push({
      op: 'material',
      id: shared,
      replace: true,
      material: {
        ...properties,
        procedural,
        normalScale: 0.65,
        mapping: { mode: 'box', size: [w, Math.round(w * 0.928)] },
      },
    })
  }
  return commands
}
await mkdir(dir, { recursive: true })
const film = process.argv.includes('--film')
const chrome = {
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
}
const view = {
  baseURL: url,
  viewport: { width: 1540, height: 980 },
  reducedMotion: 'reduce',
}
const browser = film
  ? await chromium.launchPersistentContext('', { ...chrome, ...view })
  : await chromium.launch(chrome)
const page = film ? browser.pages()[0] : await browser.newPage(view)
page.setDefaultTimeout(54000)
const record = {
  studio: url,
  browser: (film ? browser.browser() : browser).version(),
  source: hash(raw),
  cameras,
  states: [],
  errors: [],
}
const save = () => writeFile(resolve(dir, 'evidence.json'), JSON.stringify(record, null, 2))
page.on('pageerror', (e) => record.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') record.errors.push(e.text().slice(0, 320))
})
const call = async (name, args = {}) => {
  const row = await page.webmcp.callTool(name, args)
  if (row.ok === false) throw Error(JSON.stringify(row).slice(0, 1800))
  return row
}
let stamp
async function produce(name, format, options) {
  const ask = (action, args = {}) => call('project_export', { action, ...stamp, ...args })
  const movie = format === 'video'
  if (movie) {
    const { estimate } = await ask('estimate', { format, options })
    expect(estimate).toMatchObject({
      feasible: true,
      includeSound: true,
      frames: (options.duration ?? 78) * 24,
      nodes: 3996,
    })
    record.film.plans[name] = estimate
  }
  const { jobId } = await ask('start', { format, options })
  let job
  for (let i = 0; i < (movie ? 1200 : 200); i++) {
    job = await ask('status', { jobId })
    if (!['queued', 'running'].includes(job.status)) break
    if (movie && i % 10 === 0) console.log(name, job.stage, Math.round(100 * job.progress) + '%')
    await delay(movie ? 1000 : 165)
  }
  if (job.status !== 'complete' || job.stale) throw Error(JSON.stringify(job).slice(0, 900))
  await ask('review', { jobId })
  const dialog = page.getByRole('dialog', { name: 'Export' })
  const result = page.waitForEvent('download')
  await button(dialog, 'Download').click()
  const file = await result
  const path = resolve(dir, name)
  await file.saveAs(path)
  await button(dialog, 'Release').click()
  await button(dialog, 'Done').click()
  const bytes = await readFile(path)
  expect(bytes.byteLength).toBe(job.bytes)
  console.log(name, bytes.byteLength, job.elapsedMs)
  return { name, digest: hash(bytes), bytes: bytes.byteLength, ms: job.elapsedMs }
}
try {
  await go(page)
  await page.webmcp.tools()
  const picker = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  await (await picker).setFiles(input)
  await button(page, master.name).waitFor()
  await page.locator('.saveState.saved').waitFor()
  const { projectId, revision, nodes } = await call('studio_describe')
  expect(nodes).toBe(3996)
  expect(projectId).not.toBe(master.id)
  stamp = { projectId, revision }
  await call('timeline_control', { ...stamp, time: 0, playing: false })
  for (const style of states) {
    const commands = patterns(style)
    const request = { ...stamp, label: 'Age plant / ' + style, commands }
    const { estimate } = await call('scene_apply', { ...request, estimate: true })
    expect(estimate.feasible).toBe(true)
    const row = { style, estimate, files: [] }
    record.states.push(row)
    const start = performance.now()
    const applied = await call('scene_apply', request)
    row.stageMs = +(performance.now() - start).toFixed(2)
    row.revision = stamp.revision = applied.revision
    console.log(style, stamp.revision, estimate.potentialMapPixels, row.stageMs)
    const m = await call('scene_inspect', { detail: 'palette', materialId: 'rust' })
    expect(m.material.procedural.weather.style).toBe(style)
    const name = style + '.kinetic.json'
    row.files.push(await produce(name, 'project', {}))
    const local = JSON.parse(await readFile(resolve(dir, name)))
    for (const prop of ['motions', 'nodes', 'sound', 'timeline']) deepStrictEqual(local[prop], master[prop])
    for (const [name, settings] of cameras) {
      row.files.push(await produce(style + '-' + name + '.png', 'png', settings))
      await save()
    }
    expect((await call('studio_describe')).revision).toBe(stamp.revision)
  }
  if (film) {
    const history = await readFile(process.env.BATCHES ?? '.test/p23/reference/kinetic/webmcp-batches.json')
    expect(hash(history)).toBe('a598042c1ca680cce85c240f24447fbe696e2f51f57c606ce97b0e26bab1e2bb')
    // As in the separate sound benchmark, retain all six final source levels.
    const drives = JSON.parse(history)
      .batches.find((b) => b.revision === 33)
      .commands.filter((c) => c.op === 'sound' && !master.sound.sources.some((s) => s.targetId === c.ids[0]))
    expect(drives).toHaveLength(5)
    const request = { ...stamp, label: 'After the last shift · eleven drives', commands: drives }
    await call('scene_apply', { ...request, dryRun: true })
    const applied = await call('scene_apply', request)
    stamp.revision = applied.revision
    const info = await call('scene_inspect')
    expect(info).toMatchObject({ ...stamp, total: 3996, soundSources: 11, timeline: { duration: 78 } })
    const files = []
    record.film = { ...stamp, history: hash(history), plans: {}, files }
    const name = 'last-shift.kinetic.json'
    files.push(await produce(name, 'project', {}))
    const copy = JSON.parse(await readFile(resolve(dir, name)))
    for (const prop of ['motions', 'nodes', 'camera', 'timeline']) deepStrictEqual(copy[prop], master[prop])
    expect(copy.materials.filter((m) => m.procedural?.weather?.style === 'abandoned')).toHaveLength(14)
    expect(copy.sound.sources).toHaveLength(11)
    for (const source of master.sound.sources) expect(copy.sound.sources).toContainEqual(source)
    files.push(await produce('leviathan.wav', 'wav', {}))
    expect(files.at(-1).digest).toBe('e661e9d7e27e264409245efe11c9b63687ff364e2795134b1742d97a751184bb')
    await save()
    const common = { fps: 24, quality: 'high', container: 'mp4', includeSound: true }
    files.push(await produce('leviathan.mp4', 'video', { ...common, width: 1920, height: 1080 }))
    await save()
    files.push(
      await produce('cut.mp4', 'video', { ...common, start: 9, duration: 2, width: 3840, height: 2160 }),
    )
    expect((await call('studio_describe')).revision).toBe(stamp.revision)
  }
  expect(hash(await readFile(input))).toBe(hash(raw))
  expect(record.errors).toEqual([])
} finally {
  await save()
  await browser.close()
}
// Create a contact sheet from the actual registered PNG outputs.
const ff = (args) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    cwd: dir,
    windowsHide: true,
  })
for (const [name] of cameras)
  ff([
    ...states.flatMap((s) => ['-i', s + '-' + name + '.png']),
    '-filter_complex',
    'hstack=inputs=3,scale=1920:-2:flags=lanczos',
    '-q:v',
    '2',
    '-frames:v',
    '1',
    name + '-proof.jpg',
  ])
if (cameras.length > 1)
  ff([
    ...cameras.slice(0, 3).flatMap(([name]) => ['-i', name + '-proof.jpg']),
    '-filter_complex',
    'vstack=inputs=' + Math.min(cameras.length, 3),
    '-q:v',
    '2',
    '-frames:v',
    '1',
    'conditions.jpg',
  ])
