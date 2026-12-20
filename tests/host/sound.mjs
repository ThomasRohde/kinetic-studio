import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { gateFixture } from '../../src/physics/gate.fixture.ts'
import { driver } from './phase2.mjs'

// A host can preserve a native block, wrap it in text, or support neither.
// Parse an envelope locally without ever printing its binary fields.
export function delivered(result) {
  const native = result.content?.find((b) => b.type === 'audio')
  if (native) return { kind: 'audio', block: native }
  const nested = [result.structuredContent]
  for (const b of result.content ?? [])
    if (typeof b.text === 'string') {
      try {
        nested.push(JSON.parse(b.text))
      } catch {
        /* A host can wrap JSON in explanatory text. */
      }
      const data = b.text.match(/"data"\s*:\s*"(UklG[A-Za-z0-9+/=]+)"/)?.[1]
      if (data && b.text.includes('audio/wav'))
        return { kind: 'serialized', block: { mimeType: 'audio/wav', data } }
    }
  for (const wrapper of nested) {
    const block = wrapper?.content?.find?.((b) => b.type === 'audio')
    if (block) return { kind: 'serialized', block }
  }
  return { kind: 'unavailable' }
}
export async function run(host) {
  const { call, stamp, inspect, shot, button } = driver(host)
  const { page, tools, callTool, out } = host
  const inventory = await tools()
  assert(inventory.every((t) => t.name))
  assert.equal(inventory.length, 18)
  const info = await call('studio_describe', { topic: 'sound' })
  assert(info.presets.includes('brass'))
  let state = stamp(info)
  const edit = async (tool, args) => {
    const reply = await call(tool, { ...state, ...args })
    state = stamp(reply)
    return reply
  }
  await edit('scene_apply', {
    label: 'Build the marble and gate',
    commands: [...gateFixture(), { op: 'select', ids: ['ramp', 'gate', 'stop'] }],
  })
  const selection = await inspect('selection')
  await edit('sound_apply', {
    selectionRevision: selection.selectionRevision,
    scale: 'pentatonic',
    root: 'D4',
    taper: true,
    patch: { preset: 'brass' },
  })
  await edit('sound_apply', {
    ids: ['ramp'],
    patch: { preset: 'hardwood', impact: 0.38, roll: 0.8, slip: 0.42 },
  })
  const denied = await callTool('sound_render', { ...state, play: true, duration: 0.36 })
  assert.equal(denied.code, 'permission')
  const run = await edit('simulation_control', { action: 'run', play: false })
  const trace = await call('sound_inspect', { detail: 'events', ids: ['stop'] })
  assert.equal(trace.previewId, run.previewId)
  assert.equal(trace.total, 1)
  const hit = trace.items[0]
  const start = +(hit.time - 0.09).toFixed(4)
  const level = await edit('sound_render', { start, duration: 0.9 })
  assert(level.peak > 0.001)
  const rendered = await callTool('sound_render', { ...state, start, duration: 0.9, inline: true })
  const { kind, block } = delivered(rendered)
  console.log(
    'Audio delivery',
    kind,
    rendered.content?.map((b) => [b.type, b.text?.length, b.data?.length]),
  )
  await mkdir(out, { recursive: true })
  if (block) {
    assert.equal(block.mimeType, 'audio/wav')
    const bytes = Buffer.from(block.data, 'base64')
    assert.equal(bytes.length, 44 + 48000 * 0.9 * 4)
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    await writeFile(path.join(out, 'strike.wav'), bytes)
    console.log('Saved local WAV block', bytes.length)
  }
  await edit('simulation_control', { action: 'bake', previewId: run.previewId })
  const baked = await edit('sound_render', { start, duration: 0.9 })
  assert.equal(level.peak, baked.peak)
  await edit('timeline_control', { time: start, playing: false })
  await page.locator('.listen').getByRole('button', { name: 'Enable sound' }).click()
  let status
  for (let i = 0; i < 60; i++) {
    status = await call('sound_inspect')
    if (status.playback.audible && !status.playback.busy) break
    await delay(150)
  }
  assert(status.playback.audible, JSON.stringify(status.playback))
  assert(status.output.peak > 0.001)
  await edit('timeline_control', { time: 0, playing: true })
  let live,
    peak = 0
  for (let i = 0; i < 18; i++) {
    await delay(105)
    live = await call('sound_inspect')
    peak = Math.max(peak, ...live.playback.meter)
    if (peak > 0 && live.playback.clock > 0.42) break
  }
  console.log(
    'Preview',
    hit.time,
    hit.contact.approach,
    hit.strikes[0].hz,
    'Hz. Meter',
    live.playback.meterMode,
    'clock',
    live.playback.clock,
    'peak',
    live.output.peak,
    'monitor',
    peak,
  )
  assert(live.playback.playing)
  await edit('timeline_control', { time: hit.time, playing: false })
  await page.locator('.listen').getByRole('button', { name: 'Mute sound' }).click()
  await page.locator('.inspector').getByRole('button', { name: 'Sound', exact: true }).click()
  await shot('sound')
  for (const format of ['wav', 'video']) {
    await edit('project_export', { format })
    await button('Download').waitFor()
    if (format === 'video') assert(await page.getByRole('checkbox', { name: 'Include sound' }).isChecked())
    await shot(format + '-review')
    await button('Cancel').click()
  }
  const final = await call('sound_inspect')
  assert.equal(final.playback.enabled, false)
  console.log(
    'Simulation verified. User authorization required. WAV and video review available. Evidence',
    out,
  )
}
