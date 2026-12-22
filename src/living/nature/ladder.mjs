// Browser workload ladder. Public import, transport, selection, editing and
// export paths only. No global access to the editor or its private scene.
import { chromium, expect } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { cpus, totalmem, release, platform } from 'node:os'
import { createHash } from 'node:crypto'
import { go, choose, button, field } from '../../../tests/browser/ui.mjs'

const argv = process.argv.slice(2)
const quick = argv.includes('--quick')
const mode = argv.includes('--retention')
  ? 'retention'
  : argv.includes('--cycles')
    ? 'cycles'
    : argv.includes('--tasks')
      ? 'tasks'
      : argv.includes('--replay')
        ? 'replay'
        : argv.includes('--witness')
          ? 'witness'
          : 'motion'
const timer = argv.includes('--gpu')
const names = argv.filter((x) => !x.startsWith('-'))
const baseURL = process.env.STUDIO_URL || 'http://127.0.0.1:5324/kinetic-studio/'
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname))
const folder = resolve(process.env.KINETIC_PROJECTS || '.test/living/projects')
const out = resolve(process.env.KINETIC_REPORTS || '.test/living/ladder')
const profiles =
  mode === 'motion'
    ? (process.env.KINETIC_PREVIEW || (quick || timer ? 'full' : 'full,economy,auto')).split(',')
    : ['full']
assert(
  profiles.every((n) => ['auto', 'full', 'economy'].includes(n)),
  'Choose full, economy or auto.',
)
const times = { operator: 14, field: 8, herd: 13, stress: 13, mixed: 44, woodland: 4 }
if (!names.length || !names.every((n) => Object.hasOwn(times, n)))
  throw Error('Choose operator, field, woodland, herd, stress or mixed.')
const round = (x) => +x.toFixed(3)
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function summary(array) {
  if (!array.length) return null
  const a = array.slice().sort((x, y) => x - y),
    n = a.length
  const mean = a.reduce((s, n) => s + n, 0) / n
  const std = Math.sqrt(a.reduce((s, n) => s + (n - mean) ** 2, 0) / n)
  return {
    n,
    p50: round(a[Math.ceil(n * 0.5) - 1]),
    p95: round(a[Math.ceil(n * 0.95) - 1]),
    max: round(a.at(-1)),
    mean: round(mean),
    std: round(std),
  }
}

async function sourceFor(name) {
  const key = name === 'stress' || name === 'woodland' ? 'herd' : name === 'mixed' ? 'reclamation' : name
  const file =
    key === 'reclamation' && process.env.KINETIC_MIXED
      ? process.env.KINETIC_MIXED
      : join(folder, key + '.kinetic.json')
  let bytes = await readFile(file)
  const doc = JSON.parse(bytes)
  if (name === 'stress') {
    doc.name = 'The herd · 100'
    doc.nodes.find((n) => n.living?.kind === 'herd').living.options.count = 100
    bytes = Buffer.from(JSON.stringify(doc))
  }
  if (name === 'woodland') {
    // Reuse only the open crossing document shell and the original recipe.
    const { industrialWoodland } = await import('./schema.ts')
    const land = doc.nodes.find((n) => n.living?.kind === 'terrain')
    land.living.options = industrialWoodland
    doc.nodes = [land]
    doc.name = 'Northern woodland'
    doc.selection = []
    doc.motions = []
    delete doc.sound
    const lens = (position, target, fov) => ({ position, target, projection: 'perspective', fov })
    doc.camera = lens([18500, -24700, 370], [23100, -22500, 800], 36)
    const close = lens([29500, -32000, 1440], [61000, -39000, 3900], 37)
    const high = lens([84800, -108000, 35600], [39400, -36600, 4760], 41)
    doc.shots = [
      { id: 'fern', name: 'Near', start: 0, end: 6, from: doc.camera, to: close, transition: 'smooth' },
      { id: 'rise', name: 'Ridge', start: 6, end: 12, from: close, to: high, transition: 'smooth' },
    ]
    bytes = Buffer.from(JSON.stringify(doc))
  }
  return { name, doc, bytes, cast: doc.nodes.filter((n) => n.living).length, from: times[name] }
}

// Count GL commands and CPU callback durations. Record physical drawing
// buffer dimensions on every submission, including adaptive budget changes.
// Optional disjoint timer queries run in a separate pass from regular timing.
function observe(gpu) {
  const reading = { frames: [], raf: [], gpu: '', timer: false, disjoint: 0 }
  let gl,
    ext,
    draws = 0,
    triangles = 0,
    instanced = 0,
    callback,
    query,
    after,
    active = false
  const pending = []
  const proto = WebGL2RenderingContext.prototype
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const fn = proto[name],
      multi = name.endsWith('Instanced'),
      elements = name.startsWith('drawElements')
    proto[name] = function (...args) {
      if (!gl && this.canvas?.isConnected && !this.canvas.closest('dialog') && this.canvas.width > 960) {
        gl = this
        const dbg = gl.getExtension('WEBGL_debug_renderer_info')
        reading.gpu = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
        ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
        reading.timer = !!ext
      }
      if (gl === this) {
        if (gpu && active && ext && !query) {
          query = gl.createQuery()
          gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
        }
        draws++
        const n = multi ? args.at(-1) : 1
        if (multi) instanced += n
        if (args[0] === gl.TRIANGLES) triangles += ((elements ? args[1] : args[2]) * n) / 3
      }
      return fn.apply(this, args)
    }
  }
  const raf = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (fn) =>
    raf((time) => {
      const start = performance.now()
      callback = { start, time, cpu: 0 }
      try {
        return fn(time)
      } finally {
        callback.cpu = performance.now() - start
        callback = undefined
      }
    })
  function drain() {
    if (!ext || !pending.length) return
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      reading.disjoint++
      for (const row of pending.splice(0)) gl.deleteQuery(row.query)
      return
    }
    while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const row = pending.shift()
      row.frame.gpuMs = gl.getQueryParameter(row.query, gl.QUERY_RESULT) * 1e-6
      gl.deleteQuery(row.query)
    }
  }
  document.addEventListener('kinetic-frame', (e) => {
    const frame = { ...e.detail, sent: performance.now(), callback, draws, triangles, instanced }
    if (query) {
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      pending.push({ query, frame })
      query = undefined
    }
    reading.frames.push(frame)
    draws = triangles = instanced = 0
    after = frame
  })
  const beat = (t) => {
    if (after) {
      after.next = performance.now()
      after = undefined
    }
    if (active) reading.raf.push(t)
    drain()
    raf(beat)
  }
  raf(beat)
  window.measureStage = {
    begin() {
      reading.frames.length = 0
      reading.raf.length = 0
      active = true
      return performance.now()
    },
    read() {
      active = false
      drain()
      return reading
    },
    latest() {
      return reading.frames.at(-1)
    },
  }
}

await mkdir(out, { recursive: true })
const chrome = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--mute-audio', '--enable-unsafe-swiftshader'],
})
const meta = {
  chrome: chrome.version(),
  os: platform() + ' ' + release(),
  cpu: cpus()[0]?.model,
  ram: totalmem(),
  revision: process.env.KINETIC_BUILD || 'local',
  power: process.env.KINETIC_POWER || 'unrecorded',
  load: process.env.KINETIC_LOAD || 'unrecorded',
  quick,
  mode,
  timer,
}
const log = (...args) => console.log(new Date().toISOString(), ...args)
const startViewport = { width: 2475, height: 1378 }
const marker = ({ projectId, revision, selectionRevision }) => ({ projectId, revision, selectionRevision })

async function run(source, profile) {
  const { name, doc, bytes, cast, from } = source
  const page = await chrome.newPage({
    baseURL,
    viewport: startViewport,
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  const output = join(
    out,
    [name, profile, mode, timer ? 'gpu' : 'cpu', quick ? 'quick' : 'final'].join('-') + '.json',
  )
  const rec = {
    ...meta,
    started: new Date().toISOString(),
    name,
    profile,
    input: hash(bytes),
    bytes: bytes.length,
    nodes: doc.nodes.length,
    shadows: doc.lighting.shadows,
    from,
    cast,
    errors: [],
    warnings: [],
    loads: [],
    passes: [],
    counts: [],
  }
  const save = () => writeFile(output, JSON.stringify(rec, null, 2))
  page.setDefaultTimeout(quick ? 14000 : 75000)
  page.on('pageerror', (e) => rec.errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') rec.errors.push(e.text().slice(0, 320))
    if (e.type() === 'warning' && rec.warnings.length < 10) rec.warnings.push(e.text().slice(0, 320))
  })
  const cdp = await page.context().newCDPSession(page)
  if (mode === 'retention') await cdp.send('HeapProfiler.enable')
  const memory = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const frame = await page.evaluate(() => window.measureStage.latest())
    return {
      usedSize,
      backingStorageSize,
      ...dom,
      workers: page.workers().length,
      geometries: frame?.geometries,
      textures: frame?.textures,
    }
  }
  await page.route(/^https?:/, (route) => {
    const url = route.request().url()
    if (!url.startsWith(baseURL)) return route.abort()
    if (!process.env.STATIC) return route.continue()
    const path = decodeURIComponent(url.slice(baseURL.length).split('?')[0]) || 'index.html'
    if (path.startsWith('/') || path.includes('..') || path.includes('\\') || path.includes(':'))
      return route.abort()
    return route.fulfill({ path: resolve(process.env.STATIC, path) })
  })
  await page.addInitScript(observe, timer)
  const call = async (name, args = {}) => {
    const r = await page.webmcp.callTool(name, args)
    if (r?.ok === false) throw Error(name + ' ' + JSON.stringify(r).slice(0, 400))
    return r
  }
  const settle = () =>
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const begin = () => page.evaluate(() => window.measureStage.begin())
  const read = () => page.evaluate(() => window.measureStage.read())
  const state = () => call('scene_inspect', { detail: 'summary' })
  let stamp
  const transport = (playing, time) =>
    call('timeline_control', { projectId: stamp.projectId, revision: stamp.revision, playing, time })
  const seek = async (t) => {
    const start = await begin()
    await transport(false, t)
    await page.waitForFunction((t) => {
      const f = window.measureStage.latest()
      return !!f && !f.playing && Math.abs(f.time - t) < 0.001 && f.next
    }, t)
    const f = (await read()).frames.find((f) => Math.abs(f.time - t) < 0.001)
    return round(f.next - start)
  }
  const inventory = async (t) => {
    await seek(t)
    const result = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Missing kinetic-counts event')), 15000)
          document.addEventListener(
            'kinetic-counts',
            (e) => {
              clearTimeout(timer)
              resolve(e.detail)
            },
            { once: true },
          )
          document.dispatchEvent(new Event('kinetic-inventory'))
        }),
    )
    assert.equal(result.invalid, 0)
    if (name === 'stress' || name === 'herd') assert.equal(result.total.animals, name === 'stress' ? 100 : 24)
    if (name === 'woodland' || name === 'mixed') assert(result.total.plants >= 51000)
    if (name === 'mixed') assert(result.total.animals >= 2)
    if (name === 'field') assert(result.total.person >= 3)
    if (name === 'operator') assert(result.total.person === 1)
    rec.counts.push(result)
  }
  const prepare = async () => {
    await go(page, './?new=1&measure=1' + (profile === 'auto' ? '' : '&preview=' + profile))
    log('ready', name)
    await page.webmcp.tools()
    await settle()
    let viewport = { ...startViewport }
    for (let i = 0; i < 4; i++) {
      const [width, height] = await page.evaluate(() => {
        const f = window.measureStage.latest()
        return [f?.width, f?.height]
      })
      if (!width) throw Error('Missing kinetic-frame events. Use the measured Studio build.')
      if (width === 1920 && height === 1080) break
      viewport = { width: viewport.width + 1920 - width, height: viewport.height + 1080 - height }
      await page.setViewportSize(viewport)
      await settle()
    }
    rec.viewport = viewport
    log('viewport', viewport)
  }
  const load = async (input = source) => {
    const pick = page.waitForEvent('filechooser')
    await choose(page, 'File and projects', 'Import project file')
    const chooser = await pick
    const start = await begin()
    try {
      await chooser.setFiles({
        name: input.name + '.kinetic.json',
        mimeType: 'application/json',
        buffer: input.bytes,
      })
    } finally {
      await chooser.element().dispose()
    }
    log('waiting for cast', input.cast)
    await page.waitForFunction(
      (n) => window.measureStage.latest()?.cast === n && window.measureStage.latest()?.next,
      input.cast,
    )
    await expect(page.locator('.loading')).toHaveCount(0, { timeout: 75000 })
    const check = await state()
    const editable = await page.evaluate(() => performance.now())
    stamp = marker(check)
    await page.locator('.saveState.saved').waitFor()
    const saved = await page.evaluate(() => performance.now())
    const data = await read()
    const f = data.frames.find((f) => f.cast === input.cast && f.next)
    assert(f)
    assert.deepEqual([f.width, f.height], [1920, 1080])
    rec.gpu = data.gpu
    rec.timerSupported = data.timer
    rec.loads.push({
      name: input.name,
      draw: round(f.sent - start),
      firstFrame: round(f.next - start),
      editable: round(editable - start),
      saved: round(saved - start),
    })
    log(input.name, profile, 'open', rec.loads.at(-1), rec.gpu)
  }
  async function playback(pass) {
    await seek(from)
    const start = await begin()
    await transport(true, from)
    const end = from + (quick ? 1.15 : 5)
    await page.waitForFunction((t) => (window.measureStage.latest()?.time ?? 0) >= t, end)
    await transport(false, end)
    await settle()
    const data = await read()
    const frames = data.frames.filter((f) => f.playing && f.time >= from && f.time <= end + 0.001)
    const unique = new Set(frames.map((f) => f.width + 'x' + f.height))
    const gaps = frames.slice(1).map((f, i) => f.sent - frames[i].sent)
    if (!quick) assert(gaps.length > 0, 'Need two consecutive submitted frames')
    if (profile === 'full') assert.deepEqual([...unique], ['1920x1080'])
    const duration = frames.at(-1)?.sent - frames[0]?.sent
    const row = {
      pass,
      warmup: pass === 0 && !quick,
      buffers: [...unique],
      frames: frames.length,
      fps: duration > 0 ? round((gaps.length * 1000) / duration) : null,
      first: round(frames[0]?.sent - start),
      gaps: summary(gaps),
      stalls: gaps.filter((d) => d > 50).length,
      cpu: summary(frames.flatMap((f) => (f.callback ? [f.callback.cpu] : []))),
      gpu: summary(frames.flatMap((f) => (f.gpuMs > 0 ? [f.gpuMs] : []))),
      disjoint: data.disjoint,
      draws: summary(frames.map((f) => f.draws)),
      triangles: summary(frames.map((f) => f.triangles)),
      raf: summary(data.raf.slice(1).map((v, i) => v - data.raf[i])),
      samples: frames,
    }
    rec.passes.push(row)
    log(
      name,
      profile,
      'pass',
      pass,
      row.fps,
      row.gaps?.p95,
      row.cpu?.p95,
      row.gpu?.p95,
      row.draws?.p50,
      row.triangles?.p50,
      row.buffers,
    )
    await save()
  }
  async function tasks() {
    const subjects = doc.nodes.filter((n) => n.living && !n.living.mechanismId)
    const candidates = subjects.length ? subjects : doc.nodes.filter((n) => n.living)
    const target = candidates.find((n) => n.living.kind === 'herd') ?? candidates[0]
    const waits = { seek: [], select: [], translate: [], cancel: [] }
    rec.actions = waits
    const test = async (index, kind) => {
      stamp = marker(await state())
      if (kind === 'seek') return seek(from + [1.7, 0.1, 3.8, 1.3, 4.7, 2.1][index % 6])
      const select = kind === 'select'
      const selected = index % 2 === 0
      const cmd = select
        ? { op: 'select', ids: selected ? [target.id] : [] }
        : {
            op: 'update',
            id: target.id,
            patch: {
              position: [
                (target.position?.[0] ?? 0) + (selected ? 5 : 0),
                target.position?.[1] ?? 0,
                target.position?.[2] ?? 0,
              ],
            },
          }
      const start = await begin()
      await call('scene_apply', { ...stamp, commands: [cmd] })
      if (select)
        await page.waitForFunction(
          ([want, name]) => {
            const input = document.querySelector('[aria-label="Object name"]')
            return want ? input?.value === name : !input
          },
          [selected, target.name],
        )
      await settle()
      return round((await page.evaluate(() => performance.now())) - start)
    }
    if (mode === 'replay') {
      rec.probes = []
      for (const t of [0, from + 2.1, 0, Math.min(30, doc.timeline.duration - 0.1)]) {
        stamp = marker(await state())
        await seek(t)
        const ms = []
        for (let i = 0; i < 8; i++) {
          const elapsed = await test(i, 'translate')
          if (i >= 2) ms.push(elapsed)
        }
        log(name, 'replay', t, summary(ms))
        rec.probes.push({ time: t, ms })
      }
      return
    }
    for (const kind of ['seek', 'select', 'translate']) {
      for (let i = 0; i < (quick ? 2 : 8); i++) {
        const ms = await test(i, kind)
        if (quick || i > 1) waits[kind].push(ms)
      }
      log(name, kind, summary(waits[kind]))
      await save()
    }
    await page.locator('.saveState.saved').waitFor()
    const modal = page.getByRole('dialog', { name: 'Export' })
    for (let i = 0; i < (quick ? 1 : 4); i++) {
      await button(page, 'Export').click()
      await modal
        .getByRole('button', { name: /Animation MP4/ })
        .first()
        .click()
      await button(modal, 'Download').click()
      const stop = button(modal, 'Cancel export')
      await stop.waitFor()
      const elapsed = await stop.evaluate(async (el) => {
        const start = performance.now()
        el.click()
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(Error('Cancellation acknowledgement exceeded 5 seconds')),
            5000,
          )
          const done = () => {
            if (el.isConnected && el.textContent?.trim() === 'Cancel export') requestAnimationFrame(done)
            else {
              clearTimeout(timeout)
              resolve()
            }
          }
          requestAnimationFrame(done)
        })
        return performance.now() - start
      })
      if (quick || i) waits.cancel.push(round(elapsed))
      if (await modal.isVisible()) await button(modal, 'Cancel').click()
    }
    log(name, 'cancel', summary(waits.cancel))
    await button(page, 'Export').click()
    await modal
      .getByRole('button', { name: /^Project/ })
      .first()
      .click()
    const pending = page.waitForEvent('download')
    await button(modal, 'Download').click()
    const download = await pending
    const exported = await readFile(await download.path())
    const saved = JSON.parse(exported)
    assert.equal(saved.nodes.length, doc.nodes.length)
    assert.equal(saved.nodes.filter((n) => !!n.living).length, cast)
    const savedTarget = saved.nodes.find((n) => n.id === target.id)
    assert(savedTarget, 'Missing the edited occurrence in the download')
    assert.deepEqual(savedTarget.position, target.position)
    rec.projectBytes = exported.length
    await download.delete()
  }
  // Optional untimed study. Count retained shallow bytes by V8 node type.
  // Never write a heap snapshot, object contents, names or strings to disk.
  async function retainedTypes() {
    const event = 'HeapProfiler.addHeapSnapshotChunk'
    const chunks = []
    const receive = ({ chunk }) => chunks.push(chunk)
    cdp.on(event, receive)
    try {
      await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
    } finally {
      cdp.off(event, receive)
    }
    const { snapshot, nodes } = JSON.parse(chunks.join(''))
    const fields = snapshot.meta.node_fields
    const typeIndex = fields.indexOf('type')
    const bytesIndex = fields.indexOf('self_size')
    const types = snapshot.meta.node_types[typeIndex]
    const totals = {}
    for (let i = 0; i < nodes.length; i += fields.length) {
      const type = types[nodes[i + typeIndex]]
      const row = (totals[type] ??= { count: 0, bytes: 0 })
      row.count++
      row.bytes += nodes[i + bytesIndex]
    }
    return totals
  }
  async function cycles() {
    rec.cycles = []
    for (let i = 0; i < (quick ? 2 : 10); i++) {
      await choose(page, 'File and projects', 'New project')
      await field(page, 'Project name').fill('Recreation ' + (i + 1))
      await button(page, 'Create project').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await page.locator('.saveState.saved').waitFor()
      await settle()
      const empty = await memory()
      const classify = mode === 'retention' && [0, 4, 9].includes(i)
      if (classify) empty.retained = await retainedTypes()
      await load()
      await seek(from)
      const loaded = await memory()
      if (classify) loaded.retained = await retainedTypes()
      rec.cycles.push({ empty, loaded })
      log(
        name,
        'cycle',
        i + 1,
        empty.usedSize,
        empty.backingStorageSize,
        loaded.usedSize,
        loaded.backingStorageSize,
      )
      await save()
    }
  }

  async function witness() {
    const stamps =
      name === 'herd'
        ? [1.25, 3.875, 5.95, 8, 10.5, 18.5, 22.5, 29.75]
        : name === 'mixed'
          ? [7.75, 24, 42.625, 46.125, 66]
          : [from]
    const destination = name === 'mixed' ? process.env.KINETIC_PRIVATE_PREVIEWS : out
    assert(destination, 'Set KINETIC_PRIVATE_PREVIEWS for a private comparison.')
    await mkdir(destination, { recursive: true })
    const capture = async (label, time, camera) => {
      const a = await call('scene_capture', {
        inline: true,
        width: 800,
        height: 450,
        times: [time],
        columns: 1,
        labels: false,
        ...(camera ? { cameras: [{ projection: 'perspective', ...camera }] } : {}),
      })
      const image = a.content?.find((c) => c.type === 'image')
      if (!image) throw Error('Photo capture was not returned ' + JSON.stringify(a).slice(0, 340))
      await writeFile(join(destination, name + '-' + label + '.png'), Buffer.from(image.data, 'base64'))
      log(name, 'captured', label)
    }
    for (const t of stamps) await capture(t, t)
    if (name !== 'herd') return
    const node = doc.nodes.find((n) => n.living?.kind === 'herd')
    const variant = async (patch) => {
      const living = { ...node.living, options: { ...node.living.options, ...patch } }
      await call('scene_apply', {
        ...marker(await state()),
        commands: [{ op: 'update', id: node.id, patch: { living } }],
      })
      await settle()
    }
    try {
      await variant({ synchronized: true })
      await capture('synchronized', 5.95)
      await capture('synchronized-trot', 10.5)
      await variant({ showContacts: true, showTrails: true })
      await capture('soles', 8)
      await capture('tracks', 18.5)
      // The 60 Hz sweep in wildlife.test.ts gives IDs and world positions.
      await capture('separation', 1171 / 60, {
        position: [4260, -9400, 7250],
        target: [4260, -8255, 1200],
        fov: 32,
      })
      await capture('distance', 18.5, {
        position: [15400, -12700, 54500],
        target: [2400, -4900, 1100],
        fov: 28,
      })
      await variant({ showContacts: true, showTrails: true, hoofOffset: 42 })
      await capture('lifted', 8)
    } finally {
      await variant({})
    }
  }
  try {
    await prepare()
    rec.empty = await memory()
    await load()
    rec.loaded = await memory()
    if (mode === 'motion') {
      if (profile === 'full' && !timer) {
        const samples = name === 'operator' ? [4, 14, 30] : [from, from + 2.5, from + 5]
        for (const t of quick ? [from] : samples) await inventory(t)
      }
      for (let pass = 0; pass < (quick ? 1 : 4); pass++) await playback(pass)
    } else if (mode === 'witness') await witness()
    else if (mode === 'tasks' || mode === 'replay') await tasks()
    else if (mode === 'cycles' || mode === 'retention') await cycles()
    if (argv.includes('--profile')) {
      // Keep diagnostic sampling outside the measured repetitions.
      await seek(from)
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.setSamplingInterval', { interval: 400 })
      await cdp.send('Profiler.start')
      await transport(true, from)
      await page.waitForFunction((t) => (window.measureStage.latest()?.time ?? 0) >= t, from + 5)
      const { profile: result } = await cdp.send('Profiler.stop')
      await transport(false, from + 5)
      await cdp.send('Profiler.disable')
      await writeFile(join(out, name + '-' + profile + '.cpuprofile'), JSON.stringify(result))
      const totals = new Map()
      for (const row of result.nodes) {
        if (!row.hitCount) continue
        const { functionName, url, lineNumber, columnNumber } = row.callFrame
        const id = [
          functionName || '(anonymous)',
          url.split('/').at(-1)?.split('?')[0],
          lineNumber + 1,
          columnNumber + 1,
        ].join(' ')
        totals.set(id, (totals.get(id) ?? 0) + row.hitCount)
      }
      rec.sampled = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 32)
      log(name, 'CPU samples', rec.sampled.slice(0, 12))
    }
    rec.end = await memory()
    assert.deepEqual(rec.errors, [])
  } catch (e) {
    rec.error = e.message
    if (name !== 'mixed')
      log(
        'failed',
        rec.errors,
        await page
          .evaluate(() => ({
            body: document.body.innerText.slice(0, 390),
            last: window.measureStage?.latest(),
          }))
          .catch(() => null),
      )
    throw e
  } finally {
    await save()
    await page.context().close()
  }
}
try {
  for (const name of names) {
    const source = await sourceFor(name)
    for (const profile of profiles) await run(source, profile)
  }
} finally {
  await chrome.close()
}
