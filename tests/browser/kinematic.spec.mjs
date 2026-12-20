import { expect, test } from '@playwright/test'
import { kinematicJourney, tuningJourney } from '../host/acoustics.mjs'
import { go } from './ui.mjs'

// Keep even the user-activation and audio-clock checks device silent.
test.use({
  viewport: { width: 1540, height: 940 },
  launchOptions: { args: ['--mute-audio', '--enable-unsafe-swiftshader', '--enable-features=WebMCP'] },
})

async function open(page, info, url) {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await go(page, url)
  await expect
    .poll(async () => (await page.webmcp.tools()).map(({ name }) => name))
    .toEqual(expect.arrayContaining(['sound_inspect', 'sound_render', 'sound_apply']))
  return {
    page,
    errors,
    callTool: (name, args) => page.webmcp.callTool(name, args),
    out: info.outputPath('studio'),
  }
}

test('C • Atlas gear crossings, motor pitch, looping audio clock and seek', async ({ page }, info) => {
  const host = await open(page, info, './?example=atlas')
  await kinematicJourney(host, { mutedBrowser: true })
  expect(host.errors).toEqual([])
})

test('C • speed changes and pause track the sound between delayed Atlas frames', async ({ page }, info) => {
  // Hold video callbacks during playback only. Leave the audio clock,
  // transport, renderer and application state entirely under Studio's control.
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) =>
      frame((t) => {
        if (document.querySelector('.transport button[aria-label^="Pause"]'))
          window.setTimeout(() => cb(performance.now()), 1350)
        else cb(t)
      })
  })
  const { callTool, errors } = await open(page, info, './?example=atlas')
  const inspect = async () => (await callTool('sound_inspect', {})).playback
  const { projectId, revision } = await callTool('scene_inspect', {})
  const transport = async (patch) =>
    (await callTool('timeline_control', { projectId, revision, ...patch })).timeline
  const controls = page.locator('.transport')
  await controls.getByRole('button', { name: 'Enable sound' }).click()
  await expect.poll(inspect, { timeout: 30000 }).toMatchObject({ audible: true, busy: false })
  await transport({ time: 1, playing: true })
  for (const change of [{ speed: 0.5 }, { playing: false }]) {
    let before
    await expect
      .poll(
        async () => {
          before = await inspect()
          return before.clock - before.time
        },
        { intervals: [75, 120] },
      )
      .toBeGreaterThan(0.25)
    const updated = await transport(change)
    expect(updated).toMatchObject(change)
    expect(updated.time).toBeGreaterThanOrEqual(before.clock)
    expect(updated.time).toBeLessThan(updated.duration)
  }
  expect((await inspect()).playing).toBe(false)
  await controls.getByRole('button', { name: 'Mute sound' }).click()
  expect(errors).toEqual([])
})

test('D • hand-select bars, protect stale selections, tune brass, undo and redo', async ({ page }, info) => {
  const host = await open(page, info, './?new=1')
  await tuningJourney(host)
  expect(host.errors).toEqual([])
})
