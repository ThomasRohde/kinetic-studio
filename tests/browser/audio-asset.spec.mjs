import { expect, test } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { transferAudio } from '../../scripts/transfer-audio.mjs'
import { fixture, waveFixture } from '../../src/assets/fixtures.ts'
import { driver } from '../host/phase2.mjs'
import { button, choose, download, go } from './ui.mjs'

async function open(page, url, errors) {
  page.on('pageerror', (error) => errors.push(String(error)))
  await go(page, url)
  await expect
    .poll(async () => (await page.webmcp.tools()).map((tool) => tool.name))
    .toContain('asset_import')
  const callTool = (name, args) => page.webmcp.callTool(name, args)
  return { callTool, ...driver({ page, callTool }) }
}

async function render(page, info, label, pitch = 740) {
  const { bytes } = await download(page, info, /^WAV$/)
  await writeFile(info.outputPath(label + '.wav'), bytes)
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.readUInt32LE(24)).toBe(48000)
  expect(bytes.readUInt16LE(22)).toBe(2)
  expect(bytes.readUInt16LE(34)).toBe(16)
  expect(bytes.length).toBe(44 + 2 * 48000 * 4)
  // With the room disabled, a 30° tick on a 120°/s axle starts every quarter
  // second. Detect the actual sample onsets and measure the first note.
  const attacks = [],
    crossings = []
  let last = -Infinity,
    previous = 0
  for (let i = 0; i < 96000; i++) {
    const sample = bytes.readInt16LE(44 + 4 * i)
    if (Math.abs(sample) > 32) {
      if (i - last > 2400) attacks.push(i)
      last = i
    }
    if (i > 12480 && i < 16800 && previous < 0 && sample >= 0) crossings.push(i)
    previous = sample
  }
  expect(attacks).toHaveLength(7)
  for (const [index, frame] of attacks.entries())
    expect(Math.abs(frame - (index + 1) * 12000)).toBeLessThan(48)
  const hz = ((crossings.length - 1) * 48000) / (crossings.at(-1) - crossings[0])
  expect(Math.abs(hz - pitch * 1.15 * 2 ** (2 / 12))).toBeLessThan(2)
  return createHash('sha256').update(bytes).digest('hex')
}

test('dropping a recording keeps it out of texture maps and unused image cleanup', async ({ page }) => {
  const errors = []
  const { call, inspect, stamp } = await open(page, './?new=1', errors)
  await page.locator('body').drop({
    files: { name: 'Click.wav', mimeType: 'audio/wav', buffer: Buffer.from(waveFixture()) },
  })
  await expect.poll(async () => (await inspect('assets')).assets.total).toBe(1)
  const state = await inspect('assets')
  const [recording] = state.assets.items
  expect(recording).toMatchObject({ name: 'Click.wav', mime: 'audio/wav', duration: 0.25, useCount: 0 })
  const data = Buffer.from(await fixture().arrayBuffer()).toString('base64')
  await call('asset_import', { ...stamp(state), action: 'inline', name: 'Blue.png', data })
  await button(page, 'Materials & images (M)').click()
  await button(page, 'Images · 1').click()
  await expect(page.getByText('2 of 64 assets', { exact: false })).toBeVisible()
  await button(page, 'Remove unused').click()
  await expect(button(page, 'Images · 0')).toBeVisible()
  await button(page, 'Close library').click()
  expect((await inspect('assets')).assets.items).toEqual([recording])
  expect(errors).toEqual([])
})

test('variable bit rate MP3 retains its original duration, rate and channel count', async ({
  page,
}, info) => {
  test.skip(!process.env.CHECK_FFMPEG, 'Requires FFmpeg with libmp3lame.')
  const errors = []
  const { callTool, inspect, stamp } = await open(page, './?new=1', errors)
  const file = info.outputPath('Note.mp3')
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'wav',
      '-i',
      'pipe:0',
      '-ar',
      '22050',
      '-ac',
      '1',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '4',
      file,
    ],
    { input: Buffer.from(waveFixture()) },
  )
  const { asset } = await transferAudio({ callTool, file, ...stamp(await inspect('summary')) })
  expect(asset).toMatchObject({ mime: 'audio/mpeg', channels: 1, sampleRate: 22050 })
  expect(asset.duration).toBeCloseTo(0.25, 4)
  expect(errors).toEqual([])
})

test('E • an imported strike survives a clean profile with identical rendered samples', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(180000)
  const errors = []
  const { callTool, call, stamp, inspect } = await open(page, './?new=1', errors)
  const start = stamp(await inspect('summary'))
  const bytes = Buffer.from(waveFixture({ frames: 24000 }))
  const file = info.outputPath('Strike.wav')
  await writeFile(file, bytes)
  const cancel = new AbortController()
  await expect(
    transferAudio({ callTool, file, ...start, signal: cancel.signal, onProgress: () => cancel.abort() }),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect((await inspect('assets')).assets.total).toBe(0)
  const result = await transferAudio({ callTool, file, ...start })
  const { asset } = result
  expect(result.chunks).toBe(2)
  expect(asset).toMatchObject({
    mime: 'audio/wav',
    duration: 0.5,
    sampleRate: 48000,
    channels: 2,
    name: 'Strike.wav',
  })
  const duplicate = await call('asset_import', {
    ...stamp(result),
    action: 'inline',
    media: 'audio',
    name: 'Another label',
    data: bytes.toString('base64'),
  })
  expect(duplicate).toMatchObject({ reused: 1, revision: result.revision, assets: [{ id: asset.id }] })
  const clip = { assetId: asset.id, start: 0.003, end: 0.22, rate: 1.15 }
  const source = { gain: -5, pitch: 2, clip, bindings: [{ kind: 'tick', axis: 'z', interval: 30 }] }
  const authored = await call('scene_apply', {
    ...stamp(result),
    label: 'Attach a recording to the ratchet',
    commands: [
      {
        op: 'create',
        node: { id: 'bar', name: 'Ratchet', geometry: { kind: 'box', width: 65, depth: 12, height: 8 } },
      },
      { op: 'motion', motion: { id: 'drive', kind: 'spin', targetId: 'bar', axis: 'z', speed: 120 } },
      { op: 'timeline', patch: { duration: 2 } },
      { op: 'mix', patch: { room: 0, spatial: 0 } },
      { op: 'sound', ids: ['bar'], patch: source },
    ],
  })
  expect((await inspect('assets', { assetId: asset.id })).uses.items).toMatchObject([
    { id: 'bar', channels: ['audio'] },
  ])
  const rejected = await callTool('scene_apply', {
    ...stamp(authored),
    commands: [{ op: 'removeAsset', id: asset.id }],
  })
  expect(rejected).toMatchObject({ ok: false, revision: authored.revision })
  const blocked = await callTool('sound_render', { ...stamp(authored), duration: 1, inline: true })
  expect(blocked).toMatchObject({ ok: false, code: 'permission' })
  expect(blocked.content).toBeUndefined()
  const measured = await call('sound_render', { ...stamp(authored), duration: 1 })
  expect(measured.peak).toBeGreaterThan(0)
  await page.getByRole('tree').getByRole('button', { name: 'Ratchet', exact: true }).click()
  await call('asset_import', { ...stamp(authored), action: 'choose', media: 'audio' })
  const chooser = page.waitForEvent('filechooser')
  await button(page, 'Import WAV or MP3').click()
  await (await chooser).setFiles(file)
  await expect(page.getByText('Using the recording already in this project.')).toBeVisible()
  await expect(page.getByLabel('Recording waveform').locator('path')).toHaveAttribute('d', /^M0/)
  await expect(button(page, 'Delete recording')).toBeDisabled()
  await expect(page.getByLabel('Loop recording')).not.toBeChecked()
  await page.screenshot({ path: info.outputPath('recording.png') })
  const previews = page.getByLabel('Allow sample previews')
  await expect(previews).not.toBeChecked()
  await previews.check()
  const preview = await callTool('sound_render', { ...stamp(authored), duration: 2, inline: true })
  const audio = preview.content.find((item) => item.type === 'audio')
  const previewHash = createHash('sha256').update(Buffer.from(audio.data, 'base64')).digest('hex')
  await button(page, 'Saved locally · Save checkpoint').click()
  await expect(page.getByText('Saved a local checkpoint')).toBeVisible()
  const project = await download(page, info, /^Project/)
  expect(project.dest.endsWith('.kinetic')).toBe(true)
  const scene = JSON.parse(project.bytes.toString('utf8', 16, 16 + project.bytes.readUInt32LE(12)))
  expect(scene.sound.sources).toMatchObject([{ targetId: 'bar', ...source }])
  expect(project.bytes.subarray(-bytes.length).equals(bytes)).toBe(true)
  const fresh = await browser.newContext({ viewport: { width: 1480, height: 940 }, reducedMotion: 'reduce' })
  try {
    const reader = await fresh.newPage()
    const reopened = await open(reader, new URL('?new=1', page.url()).href, errors)
    expect((await reopened.inspect('assets')).assets.total).toBe(0)
    const picker = reader.waitForEvent('filechooser')
    await choose(reader, 'File and projects', 'Import project file')
    await (await picker).setFiles(project.dest)
    await expect.poll(async () => (await reopened.inspect('assets')).assets.total).toBe(1)
    const check = await reopened.inspect('assets', { assetId: asset.id })
    expect(check.projectId).not.toBe(authored.projectId)
    expect(check.asset).toEqual(asset)
    expect(check.uses.items).toMatchObject([{ id: 'bar', channels: ['audio'] }])
    await expect(reader.locator('.saveState.saved')).toBeVisible()
    await reader.reload()
    await expect(reader.locator('.saveState.saved')).toBeVisible()
    await expect.poll(async () => (await reopened.inspect('assets')).assets.items[0]?.hash).toBe(asset.hash)
    expect((await reopened.call('sound_inspect')).samplePreviews).toBe(false)
    const digest = await render(page, info, 'original')
    expect(digest).toBe(previewHash)
    expect(await render(reader, info, 'reopened')).toBe(digest)
    // Prove the recording itself contributed to the render.
    await reopened.call('asset_import', {
      ...stamp(await reopened.inspect('summary')),
      action: 'inline',
      media: 'audio',
      name: 'Higher strike',
      replaceId: asset.id,
      data: Buffer.from(waveFixture({ pitch: 1110 })).toString('base64'),
    })
    expect(await render(reader, info, 'replacement', 1110)).not.toBe(digest)
    console.log('Recording and WAV SHA-256', asset.hash, digest)
    expect(errors).toEqual([])
  } finally {
    await fresh.close()
  }
})
