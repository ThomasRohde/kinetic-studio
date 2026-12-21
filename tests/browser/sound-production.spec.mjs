import { test, expect } from '@playwright/test'
import { button, go, setNumber } from './ui.mjs'

test.use({
  viewport: { width: 1440, height: 910 },
  launchOptions: { args: ['--mute-audio', '--enable-features=WebMCP', '--enable-unsafe-swiftshader'] },
})

async function instrument(page, duration) {
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const result = await call('scene_apply', {
    projectId,
    revision,
    label: 'Sliding guide',
    commands: [
      { op: 'timeline', patch: { duration } },
      {
        op: 'create',
        node: {
          id: 'rail',
          name: 'Fixed rail',
          position: [0, 0, -6],
          geometry: { kind: 'box', width: 105, depth: 12, height: 5 },
        },
      },
      {
        op: 'create',
        node: { id: 'shoe', name: 'Moving shoe', geometry: { kind: 'box', width: 12, depth: 16, height: 7 } },
      },
      {
        op: 'motion',
        motion: {
          kind: 'oscillate',
          id: 'pull',
          targetId: 'shoe',
          axis: 'x',
          property: 'position',
          amplitude: 40,
          frequency: 0.75,
        },
      },
    ],
  })
  expect(result).toMatchObject({ ok: true })
  return { call, projectId, revision: result.revision }
}

test('assign, inspect, undo and audition a friction surface by hand', async ({ page }) => {
  const { call } = await instrument(page, 4)
  const panel = page.locator('.soundPanel')
  await page.locator('.nodeName').getByText('Moving shoe', { exact: true }).click()
  await button(page, 'Open sound mixer').click()
  await button(panel, 'Assign sound').click()
  const toggle = button(panel, 'Motion & triggers')
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  await panel.getByLabel('New sound binding').selectOption('friction')
  await button(panel, 'Add sound binding').click()
  const material = panel.getByLabel('Friction material')
  await expect(material).toHaveValue('fabric')
  await material.selectOption('nylon')
  await panel.getByLabel('Friction partner').selectOption('rail')
  await panel.getByLabel('Sound axis').selectOption('x')
  await setNumber(panel, 'Friction pressure', 0.85)
  await button(page, 'Undo (Ctrl Z)').click()
  await expect(panel.getByLabel('Friction pressure')).toHaveValue('1')
  await button(page, 'Redo (Ctrl Shift Z)').click()
  const query = () => call('sound_inspect', { detail: 'bindings', ids: ['shoe'] })
  await expect.poll(query).toMatchObject({
    ok: true,
    items: [
      {
        id: 'shoe',
        bindings: [
          {
            kind: 'friction',
            material: 'nylon',
            axis: 'x',
            otherId: 'rail',
            pressure: 0.85,
          },
        ],
      },
    ],
  })
  const { projectId, revision, playback } = await call('sound_inspect')
  expect(playback.enabled).toBe(false)
  const mix = await call('sound_render', { projectId, revision, duration: 1 })
  expect(mix).toMatchObject({ ok: true, samples: 48000, played: false, limited: 0 })
  expect(mix.peak).toBeGreaterThan(0.005)
  expect((await call('sound_inspect')).playback.enabled).toBe(false)
  await button(panel, 'Audition surface').click()
  await expect.poll(async () => (await call('sound_inspect')).playback.audible).toBe(true)
  await expect(page.locator('.transport .stereo')).toHaveAttribute('title', /L -?[\d.]+ dB · R -?[\d.]+ dB/)
  await expect(panel.locator('.acousticHead').getByRole('status')).toHaveCount(0)
})

test('long-range measurement streams past the live take limit without a retained stereo pair', async ({
  page,
}) => {
  const { call, projectId, revision } = await instrument(page, 139)
  const edit = await call('sound_apply', {
    projectId,
    revision,
    ids: ['shoe'],
    patch: {
      gain: -2,
      roughness: 0.7,
      bindings: [{ kind: 'friction', material: 'belt', axis: 'x', otherId: 'rail' }],
    },
  })
  expect(edit).toMatchObject({ ok: true })
  expect(await call('sound_inspect', { detail: 'workload' })).toMatchObject({
    ok: true,
    voices: 1,
    voiceSeconds: 139,
    frames: 6672000,
    blockers: [],
  })
  const stamp = { projectId, revision: edit.revision }
  const all = await call('sound_render', { ...stamp, duration: 139 })
  expect(all).toMatchObject({
    ok: true,
    samples: 6672000,
    maxVoices: 1,
    activeChannels: 1,
    limited: 0,
    played: false,
  })
  expect(all.energy.rms).toHaveLength(24)
  expect(all.energy.rms.at(-1)).toBeGreaterThan(0.001)
  const end = await call('sound_render', { ...stamp, start: 138.5, duration: 0.5 })
  expect(end).toMatchObject({ ok: true, start: 138.5, samples: 24000, limited: 0 })
  expect(end.peak).toBeGreaterThan(0.001)
  await expect
    .poll(async () => (await call('sound_inspect')).playback)
    .toMatchObject({
      enabled: false,
      resources: { workers: 0, bufferBytes: 0, monitor: 'off' },
    })
})
