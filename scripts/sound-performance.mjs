// Run against a compiled local studio. All edits, imports, gestures, simulation
// and downloads go through public controls. CDP is used only for measurement.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { button, choose, go } from '../tests/browser/ui.mjs'

const { values } = parseArgs({
  options: {
    dist: { type: 'string', default: 'dist' },
    out: { type: 'string', default: '.test/sound-performance.json' },
    cycles: { type: 'string', default: '5' },
    cascade: { type: 'string' },
    aria: { type: 'string' },
    package: { type: 'string' },
    'examples-only': { type: 'boolean' },
    help: { type: 'boolean' },
  },
})
if (values.help) {
  console.log(
    'node scripts/sound-performance.mjs [--dist dist] [--cycles 5] [--out results.json] [--cascade file.kinetic] [--aria file.kinetic] [--package file.kinetic] [--examples-only]',
  )
  process.exit(0)
}
const cycles = Number(values.cycles)
assert(Number.isInteger(cycles) && cycles >= 2 && cycles <= 20, 'Choose 2–20 cycles.')
assert(
  !values['examples-only'] || values.cascade || values.aria || values.package,
  'Supply --cascade, --aria or --package for --examples-only.',
)
const round = (value) => Math.round(value * 10) / 10
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const elapsed = (start) => round(performance.now() - start)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const file = path.resolve(values.out)
assert(file.endsWith('.json'), 'Choose a .json report file.')
await mkdir(path.dirname(file), { recursive: true })
const dist = path.resolve(values.dist)
const report = {
  started: new Date().toISOString(),
  build: digest(await readFile(path.join(dist, 'index.html'))),
  platform: process.platform,
  cpu: cpus()[0]?.model,
  logicalCpus: cpus().length,
  cycles,
  scenarios: {},
}

function orchestra() {
  const commands = [{ op: 'timeline', patch: { duration: 4, fps: 30, loop: true } }]
  const ids = []
  for (let i = 0; i < 36; i++) {
    const id = 'bar-' + i
    ids.push(id)
    commands.push({
      op: 'create',
      node: {
        id,
        name: 'Bar ' + (i + 1),
        position: [((i % 9) - 4) * 14, (Math.floor(i / 9) - 1.5) * 19, 0],
        geometry: { kind: 'box', width: 10, depth: 16, height: 4 },
      },
    })
  }
  commands.push({
    op: 'sound',
    ids,
    patch: {
      preset: 'brass',
      decay: 0.35,
      gain: -32,
      bindings: [{ kind: 'pulse', interval: 0.8, phase: 0.08 }],
    },
  })
  return commands
}

function rain() {
  const commands = [
    { op: 'timeline', patch: { duration: 4, fps: 30, loop: true } },
    { op: 'camera', patch: { position: [240, -1380, 620], target: [0, 0, 320] } },
    { op: 'physics', patch: { enabled: true, hz: 120, gravity: [0, 0, -9810] } },
    {
      op: 'create',
      node: { id: 'plate', name: 'Hardwood', geometry: { kind: 'box', width: 240, depth: 240, height: 4 } },
    },
    {
      op: 'body',
      body: {
        targetId: 'plate',
        type: 'fixed',
        colliders: [{ kind: 'box', size: [240, 240, 4] }],
        restitution: 0.6,
      },
    },
    {
      op: 'sound',
      ids: ['plate'],
      patch: { preset: 'hardwood', threshold: 100, decay: 0.035, roll: 0, slip: 0, gain: -18 },
    },
  ]
  for (let i = 0; i < 64; i++) {
    const id = 'drop-' + i
    const z = 8 + 4905 * (0.035 + i * 0.0065) ** 2
    commands.push(
      {
        op: 'create',
        node: {
          id,
          name: 'Ball ' + (i + 1),
          position: [((i % 8) - 3.5) * 26, (Math.floor(i / 8) - 3.5) * 26, z],
          geometry: { kind: 'sphere', radius: 6, segments: 16 },
        },
      },
      {
        op: 'body',
        body: {
          targetId: id,
          type: 'dynamic',
          mass: 0.012,
          restitution: 0.7,
          colliders: [{ kind: 'sphere', radius: 6 }],
        },
      },
    )
  }
  return commands
}

const server = await preview({
  configFile: false,
  base: '/kinetic-studio/',
  build: { outDir: dist },
  logLevel: 'error',
  preview: { host: '127.0.0.1', port: 0, open: false },
})
const base = server.resolvedUrls.local[0]
let browser

async function run(name, { commands, packageFile, silent = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1480, height: 940 }, reducedMotion: 'reduce' })
  const result = (report.scenarios[name] = { errors: [] })
  const workers = new Set(),
    downloads = []
  page.on('pageerror', (error) => result.errors.push(error.message.slice(0, 360)))
  page.on('worker', (worker) => {
    workers.add(worker)
    worker.on('close', () => workers.delete(worker))
  })
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.endsWith('.wasm')) downloads.push(path.basename(url.pathname))
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const call = async (tool, args = {}) => {
    const value = await page.webmcp.callTool(tool, args)
    assert(value.ok, tool + ' ' + JSON.stringify(value).slice(0, 500))
    return value
  }
  const scene = () => call('scene_inspect', { detail: 'summary' })
  const sound = () => call('sound_inspect', { detail: 'summary' })
  let stamp
  const stampScene = async () => {
    const s = await scene()
    stamp = { projectId: s.projectId, revision: s.revision }
    return s
  }
  const edit = (tool, args) => call(tool, { ...stamp, ...args })
  async function memory() {
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    return {
      js: heap.usedSize,
      backing: heap.backingStorageSize,
      domNodes: dom.nodes,
      listeners: dom.jsEventListeners,
      workers: workers.size,
    }
  }
  async function idle(playing = false) {
    const start = performance.now()
    for (;;) {
      const state = await sound()
      assert(!state.playback.error, state.playback.error)
      if (!state.playback.busy && (!playing || state.output)) return state
      assert(elapsed(start) < 60000, 'Sound did not settle.')
      await delay(50)
    }
  }
  async function cadence() {
    const task = async () =>
      (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration').value
    const t0 = await task()
    const gaps = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const first = await frame(),
        out = []
      let last = first
      while (last - first < 1250) {
        const t = await frame()
        out.push(t - last)
        last = t
      }
      return out
    })
    const taskMs = round(1000 * ((await task()) - t0))
    gaps.sort((a, b) => a - b)
    return {
      callbacks: gaps.length,
      elapsedMs: round(gaps.reduce((a, b) => a + b)),
      taskMs,
      medianGapMs: round(median(gaps)),
      p95GapMs: round(gaps[Math.ceil(0.95 * gaps.length) - 1]),
      maxGapMs: round(gaps.at(-1)),
    }
  }
  async function playback() {
    await edit('timeline_control', { time: 0, playing: true })
    result.playback = await cadence()
    result.steady = await cadence()
    await edit('timeline_control', { time: 0, playing: false })
  }
  async function save(format) {
    const start = performance.now()
    await edit('project_export', { format })
    const ready = page.waitForEvent('download', { timeout: 90000 })
    const warning = page
      .getByRole('dialog')
      .getByRole('alert')
      .innerText({ timeout: 91000 })
      .then((message) => {
        throw Error(message)
      })
    await button(page, 'Download').click()
    const dl = await Promise.race([ready, warning])
    const buffer = await readFile(await dl.path())
    const ms = elapsed(start)
    await dl.delete()
    return { name: dl.suggestedFilename(), buffer, ms }
  }
  async function load(input) {
    const chooser = page.waitForEvent('filechooser')
    await choose(page, 'File and projects', 'Import project file')
    const picker = await chooser
    const start = performance.now()
    await picker.setFiles(input)
    while ((await scene()).projectId === stamp.projectId) {
      assert(elapsed(start) < 60000, 'Project failed to open. Check the package or image budget.')
      await delay(45)
    }
    await page.locator('.saveState.saved').waitFor({ timeout: 30000 })
    await stampScene()
    return elapsed(start)
  }
  async function cleanup() {
    const {
      playback: { resources, enabled },
    } = await idle()
    assert(
      !enabled && resources.workers === 0 && resources.bufferBytes === 0 && resources.monitor === 'off',
      JSON.stringify(resources),
    )
    return resources
  }
  try {
    const started = performance.now()
    await go(page, new URL('?new=1', base).href)
    result.openMs = elapsed(started)
    await stampScene()
    if (packageFile) result.importMs = await load(path.resolve(packageFile))
    if (commands) {
      const t = performance.now()
      await edit('scene_apply', { label: name, commands })
      result.buildMs = elapsed(t)
      await stampScene()
    }
    if (name === 'dense') {
      result.resets = []
      const sim = (action, options = {}) => edit('simulation_control', { action, ...options })
      for (let i = 0; i < cycles; i++) {
        const t = performance.now()
        const run = await sim('run')
        const runMs = elapsed(t)
        const state = await idle()
        assert(state.events > 100 && !state.dropped, 'Expected a dense contact take.')
        const u = performance.now()
        const reset = await sim('reset')
        const resetMs = elapsed(u)
        assert.equal(reset.state, 'initial')
        assert.equal((await idle()).events, 0)
        result.resets.push({
          runMs,
          solverMs: round(run.computeMs),
          resetMs,
          events: state.events,
          contacts: run.contactCount,
          resources: await cleanup(),
          memory: await memory(),
        })
      }
      const run = await sim('run')
      const bake = await sim('bake', { previewId: run.previewId })
      assert.equal(bake.state, 'baked')
      result.bakedSteps = bake.steps
    }
    const s = await stampScene()
    result.scene = {
      name: s.name,
      nodes: s.total,
      motions: s.motionCount,
      bodies: s.bodyCount,
      sources: s.soundSources,
      seconds: s.timeline.duration,
    }
    result.before = await memory()
    if (silent) {
      assert.equal(result.scene.sources, 0)
      await playback()
      assert(!downloads.some((url) => url.includes('sdt')), 'Silent scene downloaded synthesis WASM.')
      assert(await button(page, 'Enable sound').isVisible())
    } else {
      const info = await idle()
      const { sources, events, streams, dropped, warnings } = info
      result.score = { sources, events, streams, dropped, warnings }
      assert(sources > 0 && events + streams > 0 && !dropped, JSON.stringify(result.score))
      const t = performance.now()
      const mix = await edit('sound_render', { play: false })
      const offlineMs = elapsed(t)
      assert(mix.peak > 0 && mix.peak <= 1 && mix.rms > 0)
      result.offline = {
        ms: offlineMs,
        speed: round((mix.duration * 1000) / offlineMs),
        samples: mix.samples,
        peak: mix.peak,
        rms: mix.rms,
        voices: mix.maxVoices,
      }
      if (name === 'many') assert.equal(mix.maxVoices, 36)
      const u = performance.now()
      await button(page, 'Enable sound').click()
      await button(page, 'Mute sound').waitFor()
      const live = await idle(true)
      result.readyMs = elapsed(u)
      assert(live.playback.audible && live.playback.resources.bufferBytes === mix.samples * 8)
      await playback()
      result.live = { workerMs: live.playback.ms, resources: live.playback.resources, memory: await memory() }
      await button(page, 'Mute sound').click()
      await button(page, 'Enable sound').waitFor()
      result.muted = await cleanup()
      result.exports = []
      let hash
      for (let i = 0; i < (name === 'many' ? cycles : 1); i++) {
        const { buffer, ms } = await save('wav')
        assert.equal(buffer.length, 44 + 4 * mix.samples)
        hash ??= digest(buffer)
        assert.equal(digest(buffer), hash, 'Repeated exports changed PCM.')
        result.exports.push({ ms, bytes: buffer.length, resources: await cleanup(), memory: await memory() })
      }
      result.wavHash = hash
      if (name === 'many') {
        const project = await save('project')
        result.loads = []
        for (let i = 0; i < cycles; i++) {
          const ms = await load({ name: project.name, buffer: project.buffer, mimeType: 'application/json' })
          assert.equal((await idle()).events, events)
          result.loads.push({ ms, resources: await cleanup(), memory: await memory() })
        }
        assert.equal(digest((await save('wav')).buffer), hash, 'Reload changed PCM.')
      }
    }
    result.after = await memory()
    result.wasmDownloads = downloads
    assert.deepEqual(result.errors, [])
    console.log(
      name,
      JSON.stringify({
        scene: result.scene,
        score: result.score,
        offline: result.offline,
        readyMs: result.readyMs,
        playback: result.playback,
        steady: result.steady,
        after: result.after,
      }),
    )
  } finally {
    await page.close()
    await writeFile(file, JSON.stringify(report, null, 2) + '\n')
  }
}

try {
  browser = await chromium.launch({
    channel: process.env.STUDIO_CHROME || 'chrome',
    args: ['--mute-audio', '--enable-features=WebMCP', '--enable-unsafe-swiftshader'],
  })
  report.chrome = browser.version()
  if (!values['examples-only']) {
    await run('blank', { silent: true })
    await run('cobalt', { silent: true, packageFile: 'docs/examples/Cobalt.kinetic.json' })
    await run('many', { commands: orchestra() })
    await run('dense', { commands: rain() })
  }
  for (const name of ['cascade', 'aria', 'package'])
    if (values[name]) await run(name, { packageFile: values[name] })
  console.log('Sound performance report', file)
} finally {
  await browser?.close()
  await server.close()
}
