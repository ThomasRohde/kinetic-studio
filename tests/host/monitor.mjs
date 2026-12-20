import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { driver } from './phase2.mjs'

// A native observer and an editor in the same disposable tab. All mutations,
// including downloads, use visible Studio controls. This journey requires
// neither an automatic website edit grant nor a provider connection.
export async function run(host) {
  const { page, tools, out } = host
  const { call, button, shot } = driver(host)
  const inventory = (await tools()).map((t) => t.name)
  for (const name of ['studio_describe', 'sound_inspect', 'sound_apply', 'sound_render', 'project_export'])
    assert(inventory.includes(name), name)
  await page.locator('.soundLane').waitFor({ timeout: 60000 })
  await page.locator('.saveState.saved').waitFor({ timeout: 40000 })
  const scene = await call('scene_inspect')
  assert.equal(scene.total, 631, 'Open this journey with ?example=aria')
  const description = await call('studio_describe', { topic: 'sound' })
  assert(description.presets.includes('brass'))
  const inspect = () => call('sound_inspect', { detail: 'events', ids: ['bar-g4'] })
  const initial = await inspect()
  assert.equal(initial.playback.enabled, false)
  assert.equal(initial.recording, 'baked')
  assert.equal(initial.sources, 31)
  const impact = (r) => r.items.find((e) => e.contact?.tick === 374)
  const pitch = (r) => impact(r).strikes[0].hz
  assert(Math.abs(pitch(initial) - 392) < 0.1)
  const lane = page.locator('.soundLane')
  const { width } = await lane.boundingBox()
  await lane.click({ position: { x: (width * 3.11667) / 24, y: 12 } })
  const note = page.getByRole('textbox', { name: 'Note or frequency', exact: true })
  assert.equal(await note.inputValue(), 'G4')
  await note.fill('F4')
  await note.press('Enter')
  await page.locator('.saveState.saved').waitFor()
  const changed = await inspect()
  assert.equal(changed.revision, initial.revision + 1)
  assert.equal(changed.recording, 'baked')
  assert.deepEqual(
    changed.items.map((e) => e.contact.tick),
    initial.items.map((e) => e.contact.tick),
  )
  assert(Math.abs(pitch(changed) - 349.23) < 0.1)
  const e = impact(changed)
  console.log(
    'Observed editor retune',
    pitch(initial),
    '→',
    pitch(changed),
    'Hz',
    e.contact.a,
    e.contact.b,
    'tick',
    e.contact.tick,
    'time',
    e.time,
  )
  const listen = page.locator('.transport')
  const transport = (name) => listen.getByRole('button', { name, exact: true })
  await transport('Enable sound').click()
  await page
    .locator('.meterRow small')
    .filter({ hasText: /^Listening$/ })
    .waitFor({ timeout: 45000 })
  await transport('Play (Space)').click()
  let peak = 0,
    live
  for (let i = 0; i < 50; i++) {
    await delay(110)
    live = await call('sound_inspect')
    peak = Math.max(peak, ...live.playback.meter)
    if (peak > 0 && live.playback.clock > e.time + 0.3) break
  }
  assert(live.playback.playing && live.playback.audible && peak > 0)
  assert(['worklet', 'analyser'].includes(live.playback.meterMode))
  console.log(
    'Native readback',
    live.playback.meterMode,
    live.playback.clock,
    peak,
    'output',
    live.output?.peak,
  )
  await shot('retuned')
  await transport('Pause (Space)').click()
  await transport('Mute sound').click()
  const muted = await call('sound_inspect')
  assert.equal(muted.playback.enabled, false)
  assert.equal(muted.playback.resources.bufferBytes, 0)
  for (const format of ['Project', 'WAV', 'Animation']) {
    await button('Export').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: new RegExp('^' + format) }).click()
    if (format === 'Animation') {
      await dialog.getByRole('combobox').selectOption('640')
      assert(await dialog.getByRole('checkbox', { name: 'Include sound' }).isChecked())
    }
    const waiting = page.waitForEvent('download', { timeout: 240000 })
    await button('Download').click()
    const file = await Promise.race([
      waiting,
      dialog
        .getByRole('alert')
        .innerText({ timeout: 241000 })
        .then((m) => {
          throw Error(m)
        }),
    ])
    const target = path.join(out, 'retuned' + path.extname(file.suggestedFilename()))
    await file.saveAs(target)
    await dialog.waitFor({ state: 'hidden', timeout: 45000 })
    const bytes = await readFile(target)
    if (format === 'WAV') {
      assert.equal(bytes.length, 4608044)
      assert.equal(bytes.readUInt32LE(24), 48000)
      assert.equal(bytes.readUInt16LE(22), 2)
    }
    console.log('Export', target, bytes.length)
  }
}
