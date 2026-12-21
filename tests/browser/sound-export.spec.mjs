import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { button, download, field, go, setNumber } from './ui.mjs'

const duration = 2.037
const fps = 17
const interval = 0.981
const rate = 48000

// Deliberately fractional last frame, non-divisible sample rate, strike at sample
// zero and two late strikes. The preview loop and current playhead cover none of them.
async function instrument(page) {
  await go(page)
  const { projectId, revision } = await page.webmcp.callTool('scene_inspect', { detail: 'summary' })
  const created = await page.webmcp.callTool('scene_apply', {
    projectId,
    revision,
    label: 'Three strikes',
    commands: [
      {
        op: 'create',
        node: { id: 'hand', name: 'Bell', geometry: { kind: 'box', width: 104, height: 15, depth: 32 } },
      },
      { op: 'motion', motion: { kind: 'spin', id: 'spin', targetId: 'hand', speed: 360 } },
      { op: 'timeline', patch: { fps, duration, loop: true, loopRange: [0.2, 0.7] } },
      {
        op: 'sound',
        ids: ['hand'],
        patch: { preset: 'brass', note: 'D5', decay: 0.35, bindings: [{ kind: 'pulse', interval }] },
      },
    ],
  })
  expect(created).toMatchObject({ ok: true })
  await setNumber(page, 'Playhead seconds', 0.4)
}

async function movieDialog(page) {
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /Animation MP4/ }).click()
  await dialog.getByRole('combobox', { name: 'Resolution' }).selectOption('640')
  await expect(dialog.getByRole('checkbox', { name: 'Include sound' })).toBeChecked()
  return dialog
}

async function save(page, info, stem) {
  const file = page.waitForEvent('download', { timeout: 60000 })
  await button(page, 'Download').click()
  const result = await Promise.race([
    file,
    page
      .getByRole('dialog')
      .getByRole('alert')
      .innerText({ timeout: 61000 })
      .then((error) => {
        throw Error(error)
      }),
  ])
  const dest = info.outputPath(stem + '-' + result.suggestedFilename())
  await result.saveAs(dest)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  return dest
}

function wav(bytes, hz, bits) {
  const samples = Math.round(duration * hz)
  expect(bytes.byteLength).toBe(44 + (samples * bits) / 4)
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8)
  expect(bytes.toString('ascii', 8, 16)).toBe('WAVEfmt ')
  expect(bytes.readUInt16LE(20)).toBe(1)
  expect(bytes.readUInt16LE(22)).toBe(2)
  expect(bytes.readUInt32LE(24)).toBe(hz)
  expect(bytes.readUInt16LE(34)).toBe(bits)
  expect(bytes.toString('ascii', 36, 40)).toBe('data')
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44)
  const mono = Float32Array.from({ length: samples }, (_, i) => {
    const pos = 44 + (i * bits) / 4
    return (bytes.readIntLE(pos, bits / 8) + bytes.readIntLE(pos + bits / 8, bits / 8)) / 2 ** bits
  })
  for (const time of [0, interval, 2 * interval]) {
    const start = Math.round(time * hz)
    expect(mono.subarray(start, start + hz * 0.04).some((v) => Math.abs(v) > 0.01)).toBe(true)
  }
  return mono
}

// Match 48 ms of each attack against the decoded movie across ±50 ms. This
// catches a lost first attack, codec delay and gradual drift from rounding at fps.
function align(reference, decoded, time) {
  const start = Math.round(time * rate)
  let score = -1,
    shift = 0
  for (let delay = -2400; delay <= 2400; delay++) {
    let xy = 0,
      xx = 0,
      yy = 0
    for (let i = start; i < start + 2304; i++) {
      const x = reference[i],
        y = decoded[i + delay] ?? 0
      xy += x * y
      xx += x * x
      yy += y * y
    }
    const match = xy / Math.sqrt(xx * yy)
    if (match > score) {
      score = match
      shift = delay
    }
  }
  expect(score).toBeGreaterThan(0.9)
  expect(Math.abs(shift)).toBeLessThanOrEqual(48)
  return { time, shift, correlation: Number(score.toFixed(5)) }
}

function inspectMovie(file, reference) {
  if (!process.env.CHECK_FFMPEG) return
  const { format, streams } = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'format=duration:stream=codec_name,codec_type,width,nb_read_frames,sample_rate,channels,start_time,duration',
      '-of',
      'json',
      file,
    ]).toString(),
  )
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  expect(video.width).toBe(640)
  expect(Number(video.nb_read_frames)).toBe(Math.ceil(duration * fps))
  expect(Number(video.start_time)).toBeCloseTo(0, 3)
  expect(Math.abs(Number(format.duration) - duration)).toBeLessThan(0.045)
  // Decode both streams. A packet count and a few correlated windows alone
  // would miss a damaged or omitted frame elsewhere in the movie.
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0', '-f', 'null', '-'])
  if (!reference) {
    expect(audio).toBeUndefined()
    return
  }
  const mp4 = file.endsWith('.mp4')
  expect(video.codec_name).toMatch(mp4 ? /^h264$/ : /^vp[89]$/)
  expect(audio).toMatchObject({ codec_name: mp4 ? 'aac' : 'opus', sample_rate: '48000', channels: 2 })
  const raw = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-xerror',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-f',
    'f32le',
    '-',
  ])
  const decoded = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  expect(decoded.length).toBeGreaterThanOrEqual(reference.length - 1)
  expect(decoded.length - reference.length).toBeLessThan(2048)
  const matches = [0, interval, 2 * interval].map((time) => align(reference, decoded, time))
  console.log('Decoded movie', file, streams, 'sample offsets', matches)
}

test('offline stereo WAV, cancellation, full timeline and synchronized native video', async ({
  page,
}, info) => {
  test.setTimeout(180000)
  await instrument(page)
  const first = await download(page, info, /^WAV$/)
  const reference = wav(first.bytes, rate, 16)
  const second = await download(page, info, /^WAV$/)
  expect(first.bytes.equals(second.bytes)).toBe(true)
  await button(page, 'Export').click()
  await button(page, 'WAV').click()
  await button(page, '44.1 kHz').click()
  await button(page, '24-bit').click()
  wav(await readFile(await save(page, info, 'pcm24')), 44100, 24)

  const dialog = await movieDialog(page)
  await button(page, 'Download').click()
  await button(page, 'Cancel export').click()
  await expect(button(page, 'Download')).toBeEnabled()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  const automatic = await save(page, info, 'auto')
  expect(automatic).toMatch(/\.(mp4|webm)$/)
  inspectMovie(automatic, reference)
  if (automatic.endsWith('.mp4')) {
    await movieDialog(page)
    await button(page, 'WebM').click()
    await button(page, 'Compact').click()
    const webm = await save(page, info, 'opus')
    expect(webm).toMatch(/\.webm$/)
    inspectMovie(webm, reference)
  }
  await expect(field(page, 'Playhead seconds')).toHaveValue('0.4')
})

test('unavailable sound encoding requires an explicit silent choice and keeps WAV available', async ({
  page,
}, info) => {
  await page.addInitScript(() => Object.defineProperty(window, 'AudioEncoder', { value: undefined }))
  await instrument(page)
  const dialog = await movieDialog(page)
  const files = []
  page.on('download', (file) => files.push(file.suggestedFilename()))
  await button(page, 'Download').click()
  await expect(dialog.getByRole('alert')).toContainText('WAV')
  const include = dialog.getByRole('checkbox', { name: 'Include sound' })
  await expect(include).toBeChecked()
  expect(files).toHaveLength(0)
  await include.uncheck()
  const silent = await save(page, info, 'silent')
  inspectMovie(silent)
  wav((await download(page, info, /^WAV$/)).bytes, rate, 16)
  expect(files).toHaveLength(2)
})

test('Auto uses a complete WebM pair when the system has no AAC encoder', async ({ page }, info) => {
  await page.addInitScript(() => {
    const check = AudioEncoder.isConfigSupported.bind(AudioEncoder)
    AudioEncoder.isConfigSupported = (config) =>
      config.codec.startsWith('mp4a') ? Promise.resolve({ supported: false, config }) : check(config)
  })
  await instrument(page)
  const dialog = await movieDialog(page)
  await button(page, 'MP4').click()
  await button(page, 'Download').click()
  await expect(dialog.getByRole('alert')).toContainText('Try WebM')
  await button(page, 'Auto').click()
  await expect(dialog.getByRole('checkbox', { name: 'Include sound' })).toBeChecked()
  const file = await save(page, info, 'fallback')
  expect(file).toMatch(/\.webm$/)
  inspectMovie(file, wav((await download(page, info, /^WAV$/)).bytes, rate, 16))
})
