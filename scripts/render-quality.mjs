import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'

const quick = !!process.env.KINETIC_QUALITY_QUICK
const reference = process.env.KINETIC_REFERENCE
const master = reference ? path.join(reference, 'kinetic/leviathan.kinetic.json') : undefined
const hash = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const digest = master && (await hash(master))
if (digest && digest !== '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
  throw Error('Use an unmodified private copy of the field master.')
const scratch = path.resolve('.test/p23/quality')
const out = path.join(scratch, quick ? 'trial' : 'live')
await mkdir(out, { recursive: true })
const port = 5369
const cfg = {
  configFile: false,
  publicDir: false,
  cacheDir: path.join(scratch, 'cache'),
  base: '/',
  logLevel: 'error',
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: path.join(scratch, 'site'),
    rolldownOptions: { input: 'tests/render-quality.html' },
  },
}
const report = {
  created: new Date().toISOString(),
  os: os.release(),
  cpu: os.cpus()[0].model,
  digest,
  quick,
  gate: quick ? [960, 540] : [1920, 1080],
  warmupMs: 700,
  durationMs: 2600,
  runs: 3,
  models: {},
  pictures: {},
  parity: {},
  samples: [],
}
const save = () => writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2))
function diff(a, b) {
  let total = 0,
    peak = 0,
    changed = 0,
    above8 = 0,
    darker = 0
  for (let i = 0; i < a.data.length; i += 4) {
    let high = 0
    for (let n = 0; n < 3; n++) {
      const d = a.data[i + n] - b.data[i + n]
      total += Math.abs(d)
      high = Math.max(high, Math.abs(d))
      if (d > 0) darker++
    }
    peak = Math.max(peak, high)
    if (high) changed++
    if (high > 8) above8++
  }
  const pixels = a.width * a.height
  return {
    mean: total / (3 * pixels),
    peak,
    changed: changed / pixels,
    above8: above8 / pixels,
    darker: darker / (3 * pixels),
  }
}
async function picture(file, data) {
  const b = Buffer.from(data.split(',')[1], 'base64')
  await writeFile(path.join(out, file + '.png'), b)
  return PNG.sync.read(b)
}
function values(image, points) {
  return points.map(({ row }) => {
    let total = 0
    for (let x = image.width / 2 - 40; x < image.width / 2 + 40; x++) {
      const i = (row * image.width + x) * 4
      total += 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2]
    }
    return total / 80
  })
}
function brightness(image, x, y) {
  const i = (y * image.width + x) * 4
  return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2]
}
async function comparison(name, left, right) {
  const { width, height } = left
  const side = new PNG({ width: width * 2, height })
  PNG.bitblt(left, side, 0, 0, width, height, 0, 0)
  PNG.bitblt(right, side, 0, 0, width, height, width, 0)
  await writeFile(path.join(out, name + '.png'), PNG.sync.write(side))
}

await build(cfg)
const server = await preview({ ...cfg, preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch({ channel: process.env.STUDIO_CHROME || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
  const faults = []
  page.on('pageerror', (e) => {
    faults.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') {
      faults.push(m.text())
      console.error(m.text())
    }
  })
  await page.goto('http://127.0.0.1:' + port + '/tests/render-quality.html')
  await page.waitForFunction(() => !!window.lightingStudy)
  const call = (op, ...args) => page.evaluate(([op, args]) => window.lightingStudy[op](...args), [op, args])
  report.host = { ...(await call('host')), version: browser.version() }
  console.log(report.host)
  async function draw(id, patch, time = 0, level = 0, cut = false, detail = false) {
    await call('set', patch, level, cut)
    const { png, ...info } = await call('capture', time, detail)
    if (faults.length || info.error) throw Error('Graphics error in ' + id + ': ' + info.error)
    report.pictures[id] = info
    return picture(id, png)
  }
  async function parity(id, live, time) {
    const { still, frame, ...meta } = await call('parity', time)
    const photo = await picture(id + '-still', still)
    const film = await picture(id + '-film', frame)
    const metrics = {
      ...meta,
      photoVsLive: diff(live, photo),
      filmVsLive: diff(live, film),
      filmVsPhoto: diff(photo, film),
    }
    report.parity[id] = metrics
    console.log(id + ' parity', metrics)
  }
  report.models.step = await call('load', 'step', 960, 640)
  const high = { quality: 'high', reflection: 0 }
  const flat = await draw('step-unlit', { shadows: false, rendering: { ...high, occlusion: 0 } })
  const ao = await draw('step-ambient', { shadows: false, rendering: high })
  const points = report.pictures['step-ambient'].points
  report.contact = { off: values(flat, points), on: values(ao, points), ambient: diff(flat, ao) }
  await comparison('step-ambient-pair', flat, ao)
  const clear = await draw('step-light', { rendering: { ...high, occlusion: 0, contactShadows: 0 } })
  const traced = await draw('step-key', { rendering: { ...high, occlusion: 0 } })
  report.contact.direct = diff(clear, traced)
  report.contact.directOff = values(clear, points)
  report.contact.directOn = values(traced, points)
  console.log('Contact readings', report.contact)
  await comparison('step-key-pair', clear, traced)
  const railBefore = await draw(
    'rail-off',
    { rendering: { ...high, occlusion: 0, contactShadows: 0 } },
    0,
    0,
    false,
    true,
  )
  const railAfter = await draw('rail-on', { rendering: { ...high, occlusion: 0 } }, 0, 0, false, true)
  report.rail = diff(railBefore, railAfter)
  await comparison('rail-pair', railBefore, railAfter)
  const detail = await draw('step-detail', {
    environment: 'showroom',
    rendering: { quality: 'high', toneMapping: 'neutral' },
  })
  await parity('step', detail, 0)
  const again = await draw('step-repeat', {
    environment: 'showroom',
    rendering: { quality: 'high', toneMapping: 'neutral' },
  })
  report.repeat = diff(detail, again)
  const cut = await draw('step-cut', { rendering: { quality: 'high' } }, 0, 0, true)
  report.clip = { before: brightness(ao, 192, 370), after: brightness(cut, 192, 370) }
  const glow = await draw('step-glow', {
    bloom: { enabled: true, strength: 0.16 },
    rendering: { quality: 'standard' },
  })
  await parity('step-glow', glow, 0)
  const exposed = await draw('step-exposure', {
    exposure: 2.5,
    bloom: { enabled: true, strength: 0.16 },
    rendering: { quality: 'standard' },
  })
  report.overSky = {
    pane: [brightness(glow, 480, 88), brightness(exposed, 480, 88)],
    sky: [brightness(glow, 80, 88), brightness(exposed, 80, 88)],
  }
  await comparison('step-exposure-pair', glow, exposed)
  await save()
  for (const fixture of master ? ['small', 'field'] : ['small']) {
    if (fixture === 'field') await page.setInputFiles('#file', master)
    report.models[fixture] = await call('load', fixture, ...report.gate)
    console.log(fixture, report.models[fixture])
    const time = fixture === 'field' ? 8.37 : 1.75
    const original = await draw(fixture + '-original', {}, time)
    const balanced = await draw(fixture + '-standard', { rendering: { quality: 'standard' } }, time)
    const polished = await draw(fixture + '-high', { rendering: { quality: 'high' } }, time)
    await comparison(fixture + '-comparison', original, polished)
    await parity(fixture, polished, time)
    if (fixture === 'small') {
      const base = { quality: 'high', toneMapping: 'neutral', contactShadows: 0 }
      const soft = {
        environment: 'showroom',
        intensity: 0.7,
        envIntensity: 0.91,
        azimuth: -120,
        exposure: 0.82,
      }
      const before = await draw(
        'small-ao-off',
        { ...soft, rendering: { ...base, occlusion: 0 } },
        time,
        0,
        false,
        true,
      )
      const after = await draw('small-ao-on', { ...soft, rendering: base }, time, 0, false, true)
      report.smallAmbient = diff(before, after)
      await comparison('small-ambient-pair', before, after)
      const dark = await draw('small-rim', { environment: 'darkRim', rendering: { quality: 'high' } }, time)
      const warm = await draw('small-warm', { environment: 'warm', rendering: { quality: 'high' } }, time)
      await comparison('small-environments', dark, warm)
      if (process.env.KINETIC_QUALITY_4K) report.large = await call('largeGate')
    }
    const low = await draw(fixture + '-cap2', { rendering: { quality: 'high' } }, time, 2)
    const capped = await draw(fixture + '-cap1', { rendering: { quality: 'high' } }, time, 1)
    const draft = await draw(fixture + '-draft', { rendering: { quality: 'draft' } }, time)
    const restored = await draw(fixture + '-restore', {}, time)
    report.models[fixture].standardCap = diff(balanced, capped)
    report.models[fixture].draftCap = diff(low, draft)
    report.models[fixture].reset = diff(original, restored)
    report.models[fixture].textures = ['original', 'high', 'cap2', 'restore'].map(
      (tier) => report.pictures[fixture + '-' + tier].textures,
    )
    await save()
    if (!quick)
      for (let i = 0; i < report.runs; i++) {
        const tiers = ['original', 'draft', 'standard', 'high']
        for (let j = 0; j < tiers.length; j++) {
          const quality = tiers[(i + j) % tiers.length]
          await call('set', quality === 'original' ? {} : { rendering: { quality } })
          const sample = await call('measure', report.warmupMs, report.durationMs)
          report.samples.push({ fixture, qualityRequested: quality, run: i, ...sample })
          console.log(fixture, quality, i + 1, sample.fps.toFixed(1), sample.p95.toFixed(1), sample.calls)
          await save()
        }
      }
  }
  await call('dispose')
  if (faults.length) throw Error(faults[0])
  if (master && (await hash(master)) !== digest) throw Error('Private reference changed.')
  const { off, on, directOff, directOn } = report.contact
  assert(off[0] - on[0] > 1 && Math.abs(off[4] - on[4]) < 2, 'Ambient contact must localize to the step')
  assert(
    directOff[7] - directOn[7] > 2 && Math.abs(directOff[12] - directOn[12]) < 2,
    'Direct contact must localize to the thin rail',
  )
  assert(report.clip.before - report.clip.after > 60, 'The section should reveal the sky on the cut half')
  assert(report.repeat.mean < 0.01, 'Repeating a view must not introduce temporal noise')
  assert(
    report.overSky.pane[1] - report.overSky.pane[0] > 15,
    'Exposed panes must remain responsive over sky',
  )
  assert(
    Math.abs(report.overSky.sky[1] - report.overSky.sky[0]) < 2,
    'The background should retain its display colour',
  )
  for (const [id, p] of Object.entries(report.parity)) {
    assert(p.photoVsLive.mean < 0.5 && p.filmVsLive.mean < 0.5, 'Viewport and output diverged on ' + id)
  }
  for (const model of Object.values(report.models)) {
    if (!model.standardCap) continue
    for (const key of ['standardCap', 'draftCap', 'reset'])
      assert(model[key].mean < 0.01, 'Tier transition changed an equivalent frame')
    assert(model.textures[3] <= model.textures[0] + 1, 'Reset retained render targets')
  }
  if (report.large) {
    const { width, height, error, quality } = report.large
    assert(width === 3840 && height === 2160 && error === 0, '4K output gate was not allocated')
    assert(
      quality.fieldWidth > 0 && quality.fieldWidth * quality.fieldHeight <= 2100000,
      'Contact texture bound exceeded',
    )
  }
  assert(
    report.samples.every((row) => !row.error && row.frames > 0),
    'Failed timing run',
  )
  report.medians = {}
  for (const fixture of ['small', 'field']) {
    for (const name of ['original', 'draft', 'standard', 'high']) {
      const rows = report.samples.filter((row) => row.fixture === fixture && row.qualityRequested === name)
      if (!rows.length) continue
      assert.equal(rows.length, report.runs)
      const median = (field) =>
        rows.map((row) => row[field]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
      const fields = ['fps', 'p50', 'p95', 'cpu50', 'cpu95', 'calls', 'triangles', 'textures']
      report.medians[fixture + '-' + name] = Object.fromEntries(fields.map((field) => [field, median(field)]))
    }
  }
  console.log('Lighting results', out)
} finally {
  await save()
  await browser?.close()
  await server.close()
}
