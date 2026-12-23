import { writeFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import { PNG } from 'pngjs'
import { go } from './ui.mjs'

test.use({
  viewport: { width: 1280, height: 800 },
  launchOptions: { args: ['--mute-audio', '--enable-features=WebMCP', '--enable-unsafe-swiftshader'] },
})

/** A two-second stereo file with a loud 3 kHz tone in the second half. */
function whistle() {
  const rate = 22050,
    n = rate * 2,
    out = Buffer.alloc(44 + n * 4)
  out.write('RIFF')
  out.writeUInt32LE(36 + n * 4, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    const t = i / rate,
      fade = Math.min(1, t * 20, (2 - t) * 5)
    const bed = 0.08 * Math.sin(2 * Math.PI * 220 * t),
      tone = t > 1 ? 0.3 * Math.sin(2 * Math.PI * 3000 * t) : 0
    out.writeInt16LE(Math.round(32767 * fade * (bed + tone)), 44 + i * 4)
    out.writeInt16LE(Math.round(32767 * fade * (bed + 0.9 * tone)), 46 + i * 4)
  }
  return out.toString('base64')
}

test('an agent checks a mix and a recording that it cannot hear', async ({ page }, info) => {
  await go(page)
  const call = (name, args = {}) => page.webmcp.callTool(name, args)
  const { projectId, revision } = await call('scene_inspect')
  const target = (id, x) => ({
    op: 'create',
    node: { id, name: id, position: [x, 0, 0], geometry: { kind: 'cylinder', radius: 12, height: 5 } },
  })
  const built = await call('scene_apply', {
    projectId,
    revision,
    label: 'Winding',
    commands: [
      { op: 'timeline', patch: { duration: 4 } },
      target('ratchet', -20),
      target('bar', 20),
      { op: 'motion', motion: { id: 'wind', targetId: 'ratchet', kind: 'spin', speed: 180 } },
      {
        op: 'sound',
        ids: ['ratchet'],
        patch: { preset: 'steel', bindings: [{ kind: 'tick', interval: 36 }] },
      },
      {
        op: 'sound',
        ids: ['bar'],
        patch: { note: 'A5', bindings: [{ kind: 'tick', driveId: 'ratchet', interval: 180 }] },
      },
    ],
  })
  expect(built).toMatchObject({ ok: true })
  const report = await call('sound_inspect', { detail: 'check' })
  expect(report).toMatchObject({ ok: true, revision: built.revision, start: 0, duration: 4 })
  expect(report.loudness).toBeLessThan(-10)
  expect(report.sources.map((s) => s.id).sort()).toEqual(['bar', 'ratchet'])
  const hollow = report.faults.filter((f) => f.kind === 'hollow')
  expect(hollow.map((f) => f.sourceId)).toEqual(['ratchet'])

  const seen = await call('sound_inspect', { detail: 'check', picture: true, time: 1, duration: 2 })
  const [text, image] = seen.content
  expect(JSON.parse(text.text)).toMatchObject({ ok: true, start: 1, duration: 2 })
  expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' })
  const bytes = Buffer.from(image.data, 'base64')
  writeFileSync(info.outputPath('sound-picture.png'), bytes)
  expect(PNG.sync.read(bytes)).toMatchObject({ width: 1200, height: 640 })

  const added = await call('asset_import', {
    projectId,
    revision: built.revision,
    action: 'inline',
    media: 'audio',
    name: 'whistle.wav',
    data: whistle(),
  })
  expect(added, JSON.stringify(added)).toMatchObject({ ok: true })
  const other = await call('sound_inspect', { detail: 'check', assetId: added.assets[0].id })
  expect(other).toMatchObject({ ok: true, duration: 2, faults: [{ kind: 'piercing' }] })
  expect(other.faults[0].from).toBeCloseTo(1, 0)
  expect(await call('sound_inspect', { detail: 'summary', picture: true })).toMatchObject({ ok: false })
})
