// Real browser test of the standalone Three.js application. Local files only.
// OUT=<root> STATIC=<build> node scripts/production/player.mjs field field-bundle.zip field-hook.kinetic.clip.json
import { playback } from './measure-player.mjs'
import { chromium, expect } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const [title, ...args] = process.argv.slice(2)
const measure = process.env.MEASURE === '1'
const root = resolve(process.env.OUT || '.test/living'),
  base = resolve(process.env.STATIC || 'dist')
const modelDir = resolve(root, 'models'),
  input = args.map((a) => resolve(modelDir, a))
const endpoint = 'http://127.0.0.1:5326/kinetic-studio/'
const browser = await chromium.launch({
  channel: process.env.STUDIO_CHROME || 'chrome',
  args: ['--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1504, height: 970 }, reducedMotion: 'reduce' })
page.setDefaultTimeout(15000)
const rec = { version: browser.version(), files: [], shots: {}, errors: [], warnings: [], network: [] }
const get = (id) => page.locator('#' + id)
const hash = (v) => createHash('sha256').update(v).digest('hex')
const shot = async (label) => {
  await delay(240)
  const name = title + '-player-' + label + '.png'
  const img = await page.screenshot({ path: resolve(root, 'stills', name) })
  rec.shots[label] = {
    name,
    hash: hash(img),
    stats: await get('stats').textContent(),
    event: await get('event').textContent(),
    selected: await get('selected').textContent(),
    time: await get('time').textContent(),
    drive: await get('response').textContent(),
  }
}
page.on('pageerror', (e) => rec.errors.push(e.message))
page.on('console', (e) => {
  if (e.type() === 'error') rec.errors.push(e.text().slice(0, 400))
  if (e.type() === 'warning' && rec.warnings.length < 8) rec.warnings.push(e.text().slice(0, 350))
})
await page.route(/^https?:/, (route) => {
  const url = route.request().url()
  const path = resolve(base, decodeURIComponent(url.slice(endpoint.length).split('?')[0]))
  if (!url.startsWith(endpoint) || relative(base, path).startsWith('..')) {
    rec.network.push(url.split('?')[0])
    return route.abort()
  }
  return route.fulfill({ path })
})
const pause = async () => {
  if ((await get('play').getAttribute('aria-label')) === 'Pause') await get('play').click()
}
const range = async (id, t) => {
  await get(id).fill(String(t))
  await delay(70)
}
const select = async (id, value) => {
  await get(id).selectOption(value)
}
try {
  for (const name of ['logs', 'stills']) await mkdir(resolve(root, name), { recursive: true })
  for (const p of input) {
    const b = await readFile(p)
    rec.files.push({ name: relative(modelDir, p), bytes: b.length, hash: hash(b) })
  }
  await page.goto(endpoint + 'runtime/index.html')
  await expect(get('open')).toBeEnabled({ timeout: 30000 })
  const initial = await get('title').textContent()
  await page.context().setOffline(true)
  console.log('Loading', args)
  await get('files').setInputFiles(input)
  await expect(get('title')).not.toHaveText(initial, { timeout: 35000 })
  await expect(get('notice')).toBeHidden({ timeout: 35000 })
  await expect(get('living')).toBeVisible()
  rec.title = await get('title').innerText()
  rec.clips = await get('take').locator('option').allTextContents()
  rec.actors = await get('walk').locator('option').allTextContents()
  rec.drives = await get('drive').locator('option').allTextContents()
  console.log(rec.title, rec.clips, rec.actors, rec.drives)
  await pause()
  const t = Number(process.env.AT || 1)
  if (await get('camera').isEnabled()) {
    if ((await get('camera').getAttribute('aria-pressed')) === 'false') await get('camera').click()
    await range('seek', t)
  }
  if (measure) {
    await playback(page, title, root, t, rec, pause, range)
  } else {
    await shot('camera')
    if (rec.clips.length > 1) {
      await expect(get('blend')).toBeChecked()
      await select('take', '1')
      await delay(420)
      await pause()
      await expect(get('time')).not.toHaveText('0.00')
      await range('seek', Number(process.env.ALT || 1))
      await shot('switched')
      await select('take', '0')
      await delay(360)
      await pause()
      await range('seek', t)
    }
    const who = title === 'field' ? 'maya' : title === 'operator' ? 'lin' : ''
    if (who) {
      await get('find').fill(who)
      await get('find').press('Tab')
      await expect(get('isolate')).toBeEnabled()
      await get('frame').click()
      await get('isolate').click()
      await select('walk', who)
      await range('move', 100)
      await select('prop', { index: who === 'maya' ? 3 : 1 })
      await shot('equipped')
      await get('hide').click()
      await get('show').click()
      await range('move', 0)
      await select('prop', { index: 0 })
      await get('reset').click()
      await select('drive', '0')
      await expect(get('show')).toBeEnabled()
      await get('frame').click()
      if (title === 'field') await range('travel', 100)
      await range('lever', 10)
      await expect(get('response')).toContainText(title === 'field' ? 'Cable' : 'Stem')
      const low = await get('response').innerText()
      await shot('lower')
      await range('lever', 95)
      await expect(get('response')).not.toHaveText(low)
      if (title === 'field') await range('travel', 40)
      await shot('raise')
      await get('hold').click()
      await expect(get('show')).toBeDisabled()
      await expect(get('machine')).toBeHidden()
    }
    if (await get('windPanel').isVisible()) {
      await get('manual').check()
      await range('wind', 0)
      await shot('still')
      await range('wind', 16)
      await shot('breeze')
    }
    for (const key of ['medium', 'distant', 'collision', 'full']) {
      const b = page.locator('[data-level="' + key + '"]')
      if (!(await b.isEnabled()) || (await b.getAttribute('aria-pressed')) === 'true') continue
      await b.click()
      await expect(b).toHaveAttribute('aria-pressed', 'true', { timeout: 35000 })
      await shot(key)
    }
  }
  expect(rec.network).toEqual([])
  expect(rec.errors).toEqual([])
} catch (e) {
  console.log(
    await get('notice')
      .textContent()
      .catch(() => ''),
    rec.errors,
    rec.warnings,
  )
  await shot('fail').catch(() => {})
  throw e
} finally {
  await writeFile(
    resolve(root, 'logs', title + (measure ? '-player-measure.json' : '-player.json')),
    JSON.stringify(rec, null, 2),
  )
  await browser.close()
}
