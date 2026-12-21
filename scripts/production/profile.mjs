/** Measured from the outside, in a disposable Chrome process. No imports
 * from Studio. Use the same script and inputs for 2.2 and 2.3.
 * node scripts/production/profile.mjs [replay] [import] [profile] [cycle]
 * node scripts/production/profile.mjs loads   (set BASELINE_URL as well)
 * node scripts/production/profile.mjs cuts [profile] [sound]
 * profile enables CPU sampling for diagnosis, separately from timing. */
import { chromium } from '@playwright/test'
import { strict as assert } from 'node:assert'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { cpus, totalmem, release } from 'node:os'
import { resolve, join } from 'node:path'
import { go, choose, button, field } from '../../tests/browser/ui.mjs'

const modes = process.argv.slice(2)
const profile = modes.includes('profile')
const url = process.env.STUDIO_URL ?? 'http://127.0.0.1:5324/kinetic-studio/'
const directory = resolve(process.env.OUT ?? '.test/p23/profile')
const project = resolve(process.env.LEVIATHAN ?? '.test/p23/reference/kinetic/leviathan.kinetic.json')
const batches = resolve(process.env.BATCHES ?? '.test/p23/reference/kinetic/webmcp-batches.json')
const hash = (b) => createHash('sha256').update(b).digest('hex')
const raw = await readFile(project),
  source = JSON.parse(raw)
assert.equal(hash(raw), '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
const history = modes.includes('replay') ? await readFile(batches) : null
if (history) assert.equal(hash(history), 'a598042c1ca680cce85c240f24447fbe696e2f51f57c606ce97b0e26bab1e2bb')
await mkdir(directory, { recursive: true })
const viewport = { width: 1680, height: 990 }
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME ?? 'chrome',
  args: ['--enable-features=WebMCP', '--enable-unsafe-swiftshader', '--mute-audio'],
})
const record = {
  url,
  chrome: browser.version(),
  viewport,
  os: release(),
  cpu: cpus()[0].model,
  ram: totalmem(),
  revision: source.revision,
  hash: hash(raw),
  profile,
  errors: [],
}
const save = () => writeFile(join(directory, 'metrics.json'), JSON.stringify(record, null, 2))
const round = (x) => +x.toFixed(2)
const elapsed = async (fn) => {
  const t = performance.now()
  await fn()
  return round(performance.now() - t)
}
const summary = (values) => {
  const v = [...values].sort((a, b) => a - b)
  return {
    count: v.length,
    sum: round(v.reduce((a, b) => a + b, 0)),
    p50: v[Math.ceil(v.length / 2) - 1],
    p95: v[Math.ceil(v.length * 0.95) - 1],
    max: v.at(-1),
    values,
  }
}
const stamp = ({ projectId, revision }) => ({ projectId, revision })
async function open(baseURL = url) {
  const page = await browser.newPage({ baseURL, viewport, reducedMotion: 'reduce' })
  page.setDefaultTimeout(75000)
  page.on('pageerror', (e) => record.errors.push(e.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await go(page)
  await page.webmcp.tools()
  const call = async (name, args = {}) => {
    const r = await page.webmcp.callTool(name, args)
    if (r?.ok === false) throw Error(name + ' ' + JSON.stringify(r).slice(0, 1200))
    return r
  }
  const metrics = async () => {
    const keep = [
      'JSHeapUsedSize',
      'JSHeapTotalSize',
      'LayoutCount',
      'LayoutDuration',
      'RecalcStyleDuration',
      'ScriptDuration',
      'TaskDuration',
      'Nodes',
      'JSEventListeners',
    ]
    const chrome = await cdp.send('Performance.getMetrics')
    return {
      ...Object.fromEntries(
        chrome.metrics.filter((m) => keep.includes(m.name)).map((m) => [m.name, m.value]),
      ),
      ...(await page.evaluate(() => {
        const gl = document.querySelector('canvas').getContext('webgl2')
        const ext = gl.getExtension('WEBGL_debug_renderer_info')
        return {
          gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
          display: [gl.drawingBufferWidth, gl.drawingBufferHeight],
          dom: document.querySelectorAll('*').length,
          options: document.querySelectorAll('option').length,
        }
      })),
    }
  }
  const about = async () => {
    await choose(page, 'File and projects', 'About & licenses')
    const result = await page
      .locator('dialog .stats .row')
      .evaluateAll((rows) =>
        Object.fromEntries(
          rows.map((row) => [row.querySelector('span').textContent, row.querySelector('output').textContent]),
        ),
      )
    await page.keyboard.press('Escape')
    return result
  }
  const saveState = async () => page.locator('.saveState.saved').waitFor()
  const start = async () => {
    if (!profile) return
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.start')
  }
  const stop = async (key) => {
    if (!profile) return
    const { profile: result } = await cdp.send('Profiler.stop')
    await writeFile(join(directory, key + '.cpuprofile'), JSON.stringify(result))
    const entry = result.nodes
      .map((n) => [
        n.callFrame.functionName || '(anonymous)',
        n.hitCount ?? 0,
        n.callFrame.url.split('/').at(-1)?.split('?')[0],
        n.callFrame.lineNumber + 1,
      ])
      .filter((x) => x[1] && !['(idle)', '(program)'].includes(x[0]))
      .sort((a, b) => b[1] - a[1])
    const combined = new Map()
    for (const [name, count, file, line] of entry) {
      const row = name + ' ' + file + ' ' + line
      combined.set(row, (combined.get(row) ?? 0) + count)
    }
    await cdp.send('Profiler.disable')
    return [...combined].sort((a, b) => b[1] - a[1]).slice(0, 32)
  }
  return { call, page, cdp, about, metrics, start, stop, saveState }
}
async function replay() {
  const rows = JSON.parse(history).batches
  const p = await open()
  const { call, page, metrics } = p
  const r = (record.replay = { batches: [], digest: hash(history), start: await metrics() })
  let current = stamp(await call('studio_describe'))
  try {
    for (const [i, b] of rows.entries()) {
      const args = { ...current, label: b.label, commands: b.commands }
      const ms = await elapsed(async () => {
        current = stamp(await call('scene_apply', args))
      })
      const { revision, nodes, motions } = await call('studio_describe')
      assert.equal(revision, current.revision)
      const row = { n: i + 1, sourceRevision: b.revision, commands: b.commands.length, nodes, motions, ms }
      r.batches.push(row)
      console.log('batch', i + 1, b.revision, b.commands.length, nodes, ms)
      if (b.commands.length === 712) {
        const change = async (action) => {
          let result
          const duration = await elapsed(async () => {
            result = await call('scene_history', { ...current, action })
          })
          current = stamp(result)
          return duration
        }
        row.undoMs = await change('undo')
        const before = await call('studio_describe')
        assert.equal(before.nodes, r.batches.at(-2).nodes)
        row.redoMs = await change('redo')
        assert.equal((await call('studio_describe')).nodes, nodes)
      }
      if (!(i % 5)) await save()
    }
    r.times = summary(r.batches.map((b) => b.ms))
    await p.saveState()
    const { nodes, motions } = await call('studio_describe')
    r.finished = { ...current, nodes, motions, triangles: (await call('scene_validate')).triangles }
    r.end = await metrics()
    r.stats = await p.about()
    await page.screenshot({ path: join(directory, 'replay.jpg'), quality: 94 })
    await call('project_export', { ...current, format: 'project' })
    const file = page.waitForEvent('download')
    await button(page.getByRole('dialog', { name: 'Export' }), 'Download').click()
    const name = join(directory, 'replayed.kinetic.json')
    await (await file).saveAs(name)
    const actual = JSON.parse(await readFile(name))
    // The two immutable reference files differ by one representable
    // number at 499 coordinates. Recover those values from the actual
    // archived inputs by ID and path before the exact structural check.
    const expected = structuredClone(source)
    const commands = rows.flatMap((row) => row.commands)
    const fields = { rotation: 0, time: 0, value: 0 }
    let maxAbsolute = 0
    function trace(id, path, object, k, now) {
      const old = object[k]
      if (now === old) return
      if (now && old && typeof old === 'object') {
        for (const sub of Object.keys(old)) trace(id, [...path, sub], old, sub, now[sub])
        return
      }
      if (!Number.isFinite(now) || !Number.isFinite(old)) return
      const field = path[0] === 'rotation' ? 'rotation' : path[0] === 'keys' ? path[2] : undefined
      if (!Object.hasOwn(fields, field)) return
      const last = commands
        .filter((c) => (c.node?.id ?? c.motion?.id ?? c.id) === id)
        .map((c) => path.reduce((obj, p) => obj?.[p], c.node ?? c.motion ?? c.patch))
        .filter(Number.isFinite)
        .at(-1)
      assert.equal(now, last, id + '.' + path.join('.'))
      assert.ok(Math.abs(old - now) <= Number.EPSILON * Math.abs(old))
      fields[field]++
      maxAbsolute = Math.max(maxAbsolute, Math.abs(old - now))
      object[k] = last
    }
    for (const key of ['nodes', 'motions'])
      expected[key].forEach((item, i) => {
        for (const name of Object.keys(item)) trace(item.id, [name], item, name, actual[key][i][name])
      })
    r.inputRounding = { fields, maxAbsolute }
    assert.deepEqual(fields, { rotation: 50, time: 8, value: 441 })
    for (const key of ['nodes', 'motions', 'materials', 'lighting', 'timeline', 'sound']) {
      assert.deepEqual(actual[key], expected[key])
    }
    assert.equal(nodes, 3996)
    assert.equal(motions, 169)
    assert.equal(r.finished.triangles, 640486)
  } finally {
    await save()
    await page.context().close()
  }
}
async function loadProject(page, saveState) {
  const chooser = page.waitForEvent('filechooser')
  await choose(page, 'File and projects', 'Import project file')
  const file = await chooser
  return elapsed(async () => {
    await file.setFiles(project)
    await button(page, source.name).waitFor()
    await saveState()
  })
}
async function pairedLoads() {
  const earlier = process.env.BASELINE_URL
  assert.ok(earlier && earlier !== url, 'Set BASELINE_URL to the other local Studio preview')
  const entries = []
  for (let i = 0; i < 6; i++) {
    // Alternate the order and discard browser context data after every file.
    for (const host of i % 2 ? [url, earlier] : [earlier, url]) {
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(host).hostname))
      const { page, saveState, about, metrics, call } = await open(host)
      try {
        const ms = await loadProject(page, saveState)
        const model = await call('studio_describe')
        const counts = await about()
        assert.equal(model.nodes, 3996)
        assert.equal(counts['Triangles'], '640486')
        assert.equal(counts['Distinct assets'], '918')
        entries.push({ host, ms, version: model.version, counts, metrics: await metrics() })
        console.log('Load', host, ms)
      } finally {
        await page.context().close()
      }
    }
  }
  for (const item of entries) {
    assert.deepEqual(item.metrics.display, entries[0].metrics.display)
    assert.equal(item.metrics.gpu, entries[0].metrics.gpu)
  }
  const times = (host) => summary(entries.filter((row) => row.host === host).map((row) => row.ms))
  record.loads = { earlier: times(earlier), current: times(url), entries }
  console.log('Paired loads', record.loads.earlier, record.loads.current)
}
async function cuts() {
  const { call, page, saveState, start, stop, metrics } = await open()
  await loadProject(page, saveState)
  const doc = stamp(await call('studio_describe'))
  const sound = modes.includes('sound')
  if (sound) {
    await button(page, 'Enable sound').click()
    await button(page, 'Mute sound').waitFor()
  }
  const transport = (playing, time) => call('timeline_control', { ...doc, playing, time })
  const result = (record.cuts = { sound, loaded: await metrics(), passes: [] })
  for (const from of [0, 8, 8]) {
    await transport(false, from)
    await start()
    await transport(true, from)
    const data = await page.evaluate(async (from) => {
      const box = document.querySelector('[aria-label="Playhead seconds"]')
      const frames = []
      const start = await new Promise(requestAnimationFrame)
      let last = start
      while (last - start < 30000) {
        const now = await new Promise(requestAnimationFrame)
        const time = Number(box.value)
        frames.push([time, now - last, now - start, performance.now() - now])
        last = now
        if (time >= 12) break
      }
      const tasks = performance
        .getEntriesByType('long-animation-frame')
        .filter((entry) => entry.startTime >= start)
        .map((entry) => ({
          offset: entry.startTime - start,
          ms: entry.duration,
          blocking: entry.blockingDuration,
          scripts: entry.scripts.map((s) => [s.duration, s.sourceFunctionName, s.sourceURL, s.invoker]),
        }))
      return { from, frames, tasks, elapsed: last - start }
    }, from)
    await transport(false, 12)
    data.profile = await stop('cut-' + result.passes.length)
    result.passes.push(data)
    console.log(
      'Cut from',
      from,
      's',
      data.frames.filter(([t, ms]) => t >= 9 && ms > 60),
      data.tasks.length,
    )
    assert.ok(data.frames.at(-1)[0] >= 12)
  }
  assert.deepEqual(stamp(await call('studio_describe')), doc)
  await page.context().close()
}
try {
  if (modes.includes('loads')) await pairedLoads()
  if (modes.includes('cuts')) await cuts()
  if (history) await replay()
  if (
    (!history && !modes.some((mode) => ['cycle', 'loads', 'cuts'].includes(mode))) ||
    modes.includes('import')
  )
    await exercise()
  if (modes.includes('cycle')) await exercise(true)
  assert.deepEqual(record.errors, [])
} finally {
  await save()
  await browser.close()
}
async function exercise(cycle = false) {
  const { call, page, start, stop, metrics, about, saveState } = await open()
  const run = (record[cycle ? 'cycle' : 'import'] = { start: await metrics(), ms: {} })
  const shot = (name) => page.screenshot({ path: join(directory, name + '.jpg'), quality: 92 })
  run.ms.open = await loadProject(page, saveState)
  let current = stamp(await call('studio_describe'))
  run.loaded = await metrics()
  run.initial = await about()
  console.log('Opened', run.ms.open, 'ms', run.loaded.dom, 'elements')
  await save()
  if (cycle) {
    // The sound is activated with Studio's button in an isolated muted
    // browser. Measure the actual transport, including the final stop.
    await button(page, 'Enable sound').click()
    await button(page, 'Mute sound').waitFor()
    await button(page, 'Play (Space)').click()
    await button(page, 'Pause (Space)').waitFor()
    const trace = await page.evaluate(async () => {
      const box = document.querySelector('[aria-label="Playhead seconds"]')
      const canvas = document.querySelector('canvas')
      const readings = []
      let start = await new Promise(requestAnimationFrame),
        last = start
      while (last - start < 105000) {
        const now = await new Promise(requestAnimationFrame)
        const time = Number(box.value)
        readings.push([time, now - last, canvas.width, canvas.height])
        if (time === 78 && document.querySelector('[aria-label="Play (Space)"]')) break
        last = now
      }
      return readings
    })
    await writeFile(join(directory, 'cycle.json'), JSON.stringify(trace))
    const active = trace.findIndex(([time]) => time > 0)
    assert.ok(active >= 0, 'Transport never moved after enabling the soundtrack')
    run.prepareMs = round(trace.slice(0, active).reduce((sum, x) => sum + x[1], 0))
    const moving = trace.slice(active)
    // A reduced buffer identifies the intervals when the editor can defer a
    // draw to avoid blocking on a slow GPU. rAF is still the transport clock.
    run.buffers = {}
    for (const [, , width, height] of moving) {
      const key = width + '×' + height
      run.buffers[key] = (run.buffers[key] ?? 0) + 1
    }
    const values = moving.map((v) => round(v[1]))
    const { values: _, ...frame } = summary(values)
    run.frames = frame
    run.fps = round((1000 * frame.count) / frame.sum)
    run.first = trace[0][0]
    run.last = trace.at(-1)[0]
    run.maxPlayheadJump = Math.max(...trace.map(([t], i) => (i ? t - trace[i - 1][0] : 0)))
    run.reversals = trace.filter(([t], i) => i && t < trace[i - 1][0]).length
    run.windows = Array.from({ length: 13 }, (_, i) => {
      const bins = moving.filter(([t]) => t >= i * 6 && (i === 12 || t < (i + 1) * 6)).map((x) => round(x[1]))
      const { sum, count, p95, max } = summary(bins)
      return { from: i * 6, fps: round((1000 * count) / sum), p95, max }
    })
    run.end = await metrics()
    run.sound = await button(page, 'Open sound mixer').getAttribute('title')
    console.log(
      run.prepareMs,
      run.fps,
      run.frames,
      run.first,
      run.last,
      run.reversals,
      run.sound,
      run.buffers,
    )
    await save()
    assert.ok(run.first < 1)
    assert.equal(run.last, 78)
    assert.equal(run.reversals, 0)
    assert.ok(frame.sum > 76000 && frame.sum < 80000)
    assert.deepEqual(stamp(await call('studio_describe')), current)
    assert.equal(run.sound, 'Sound mixer')
    await button(page, 'Mute sound').click()
    await page.context().close()
    return
  }
  const edit = async (commands) => (current = stamp(await call('scene_apply', { ...current, commands })))
  const motion = async (playing) => call('timeline_control', { ...current, playing, time: playing ? 41 : 0 })
  const timed = async (label, count, test) => {
    const entries = []
    await start()
    for (let i = 0; i < count; i++) entries.push(await elapsed(() => test(i)))
    const sample = (run.ms[label] = summary(entries))
    sample.profile = await stop(label)
    console.log(label, sample.p50, sample.p95, sample.max, 'ms')
    await save()
  }
  const controls = source.nodes.filter((n) => n.geometry?.kind === 'box').slice(0, 12)
  const id = controls[0].id
  const picker = field(page, 'Object name')
  // Include React commit and visible editor selection in each elapsed time.
  await timed('selection', controls.length, async (i) => {
    await edit([{ op: 'select', ids: [controls[i].id] }])
    if ((await picker.inputValue()) !== controls[i].name)
      await page.waitForFunction(
        (name) => document.querySelector('[aria-label="Object name"]')?.value === name,
        controls[i].name,
      )
  })
  run.selected = await metrics()
  await shot('selected')
  await saveState()
  await edit([{ op: 'select', ids: [id] }])
  await timed('labelSelected', 12, async (i) =>
    edit([{ op: 'update', id, patch: { name: 'Inspect rail ' + i } }]),
  )
  await edit([{ op: 'select', ids: [] }])
  await timed('label', 12, async (i) => edit([{ op: 'update', id, patch: { name: 'Support ' + i } }]))
  const [x, y, z] = controls[0].position
  await timed('position', 12, async (i) =>
    edit([{ op: 'update', id, patch: { position: [x + (i % 2 ? 0 : 4), y, z] } }]),
  )
  await timed('source', 6, async (i) =>
    edit([
      {
        op: 'update',
        id,
        patch: { geometry: { ...controls[0].geometry, width: controls[0].geometry.width + (i % 2 ? 0 : 1) } },
      },
    ]),
  )
  await timed('readTree', 10, () => call('scene_inspect', { detail: 'tree', limit: 300 }))
  await timed('readWorld', 6, (i) =>
    call('scene_inspect', { detail: 'world', ids: controls.map((n) => n.id), time: i * 2 }),
  )
  const sheet = { inline: true, width: 480, height: 272, times: [0, 38, 53, 75], columns: 2 }
  const capture = async () =>
    assert.ok((await call('scene_capture', sheet)).content?.some((c) => c.type === 'image'))
  run.ms.coldSheet = await elapsed(capture)
  await timed('warmSheet', 8, capture)
  await saveState()
  await timed('autosave', 5, async (i) => {
    await edit([{ op: 'update', id, patch: { name: 'Measure save ' + i } }])
    await saveState()
  })
  run.afterEdits = await metrics()
  run.after = await about()
  await motion(true)
  await start()
  const fps = (run.playback = [])
  for (let i = 0; i < (profile ? 1 : 3); i++) {
    const gaps = await page.evaluate(async () => {
      const readings = []
      let last = await new Promise(requestAnimationFrame)
      const start = last
      while (last - start < 5000) {
        const now = await new Promise(requestAnimationFrame)
        if (last - start >= 1000) readings.push(now - last)
        last = now
      }
      return readings
    })
    const s = summary(gaps.map(round))
    fps.push({
      fps: round((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)),
      p50: s.p50,
      p95: s.p95,
      max: s.max,
    })
  }
  run.playbackProfile = await stop('playback')
  await motion(false)
  console.log(fps)
  run.end = await metrics()
  await save()
  await page.context().close()
}
