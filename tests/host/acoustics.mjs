import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { driver } from './phase2.mjs'

// Use only registered tools, visible controls and their returned WAV data.
// The host handles binary content directly, outside the conversation.
export async function preview(host, state, filename, duration) {
  const { stamp } = driver(host)
  const response = await host.callTool('sound_render', { ...stamp(state), duration, inline: true })
  const audio = response.content?.find((item) => item.type === 'audio')
  assert(audio, response.message ?? 'Expected a native audio content block')
  assert.equal(audio.mimeType, 'audio/wav')
  const info = JSON.parse(response.content.find((item) => item.type === 'text').text)
  assert(info.ok && info.peak > 0.001 && info.peak < 1 && info.rms > 0)
  assert.equal(info.played, false)
  const wav = Buffer.from(audio.data, 'base64')
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(24), 48000)
  assert.equal(wav.readUInt16LE(22), 2)
  assert.equal(wav.readUInt16LE(34), 16)
  assert.equal(wav.length, 44 + Math.round(duration * 48000) * 4)
  if (host.out) {
    await mkdir(host.out, { recursive: true })
    await writeFile(join(host.out, filename + '.wav'), wav)
  }
  const hash = createHash('sha256').update(wav).digest('hex')
  // Measure tonal energy in the received samples, independently of the
  // frequency fields reported by the studio's event inspector.
  function tone(hz, start, span) {
    const first = Math.round(start * 48000),
      n = Math.round(span * 48000)
    let x = 0,
      y = 0
    for (let i = 0; i < n; i++) {
      const pos = 44 + 4 * (first + i)
      const v = (wav.readInt16LE(pos) + wav.readInt16LE(pos + 2)) / 65536
      const phase = (2 * Math.PI * hz * i) / 48000
      const sample = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)))
      x += sample * Math.cos(phase)
      y += sample * Math.sin(phase)
    }
    return (4 * Math.hypot(x, y)) / n
  }
  return { hash, tone, info, wav }
}

async function ready(call) {
  const deadline = performance.now() + 30000
  do {
    const result = await call('sound_inspect', { detail: 'summary' })
    if (result.playback.error) throw Error(result.playback.error)
    if (!result.playback.busy) return result.playback
    await delay(100)
  } while (performance.now() < deadline)
  throw Error('Timed out waiting for the current soundtrack')
}

// Open ?example=atlas. Enable live monitoring only in a host launched with
// muted output. Other hosts can exercise offline rendering independently.
export async function kinematicJourney(host, { mutedBrowser = false } = {}) {
  const { call, inspect, stamp, button, shot } = driver(host)
  const original = await inspect('summary')
  assert.match(original.name, /Atlas/)
  const {
    items: [input],
  } = (await inspect('motion', { motionId: 'input' })).motions
  assert.equal(input.targetId, 'sun')
  assert.equal(input.speed, 120)
  let state = stamp(original)
  const edit = async (tool, args) => {
    const next = await call(tool, { ...state, ...args })
    state = stamp(next)
    return next
  }
  const transport = async (change) => (await edit('timeline_control', change)).timeline
  await transport({ playing: false, time: 0, speed: 1, explode: 0 })
  const from = 0.28125,
    to = 1.28125
  await edit('scene_apply', {
    label: 'Loop one second of gear travel',
    commands: [{ op: 'timeline', patch: { duration: 2.03, loop: true, loopRange: [from, to] } }],
  })
  await edit('sound_apply', {
    ids: ['sun'],
    replace: true,
    patch: {
      preset: 'brass',
      gain: -4,
      bindings: [{ kind: 'gear', axis: 'z', teeth: 24 }],
    },
  })
  await edit('sound_apply', {
    ids: ['shaft'],
    replace: true,
    patch: {
      preset: 'steel',
      gain: -3,
      bindings: [{ kind: 'motor', axis: 'z', driveId: 'sun', reference: 240, note: 165 }],
    },
  })
  const locked = await ready(call)
  assert.equal(locked.enabled, false)
  assert.equal(locked.context, 'locked')
  const denied = await host.callTool('sound_render', { ...state, duration: 0.3, play: true })
  assert.equal(denied.code, 'permission')
  const score = async (speed) => {
    const gears = await call('sound_inspect', { detail: 'events', ids: ['sun'], limit: 40 })
    const motor = await call('sound_inspect', { detail: 'streams', ids: ['shaft'] })
    assert.equal(gears.dropped, 0)
    const hz = (24 * speed) / 360
    assert.equal(gears.total, hz * 2)
    assert.equal(motor.total, 1)
    const [stream] = motor.items
    assert.equal(stream.kind, 'motor')
    assert(Math.abs(stream.peakSpeed - speed / 240) < 1e-6)
    for (const [index, event] of gears.items.entries()) {
      assert.equal(event.kind, 'gear')
      assert.equal(event.strikes[0].sourceId, 'sun')
      assert(Math.abs(event.time - (index + 1) / hz) < 1 / 48000)
    }
    return gears.items
  }
  await score(120)
  const slow = await preview(host, state, 'atlas-slow', 2)
  await edit('motion_define', { motions: [{ ...input, speed: 240 }], label: 'Double the input speed' })
  const events = await score(240)
  const fast = await preview(host, state, 'atlas-fast', 2)
  assert.notEqual(fast.hash, slow.hash)
  const low = 100.65,
    high = 165
  assert(slow.tone(low, 0.2, 1.6) > slow.tone(high, 0.2, 1.6) * 3)
  assert(fast.tone(high, 0.2, 1.6) > fast.tone(low, 0.2, 1.6) * 3)

  const stats = { gearHz: [8, 16], motorHz: [low, high], slow: slow.hash, fast: fast.hash }
  if (mutedBrowser) {
    await button('Enable sound').click()
    await button('Mute sound').waitFor()
    const live = await ready(call)
    assert(live.enabled && live.audible && live.context === 'running')
    assert(['analyser', 'worklet'].includes(live.meterMode))
    const levels = await call('sound_inspect', { detail: 'levels', time: 0.5 })
    assert(
      levels.available &&
        ['sun', 'shaft'].every((id) => levels.items.some((item) => item.targetId === id && item.peak > 0)),
    )
    await transport({ time: 1.15, playing: true })
    const ages = [],
      offsets = [],
      frames = new Set(),
      laps = new Set()
    let peak = 0
    const deadline = performance.now() + 12000
    while (performance.now() < deadline) {
      await delay(85)
      const { playback } = await call('sound_inspect', { detail: 'summary' })
      assert(playback.playing && !playback.busy)
      assert(playback.time >= from && playback.time < to)
      peak = Math.max(peak, ...playback.meter)
      // The sound thread continues running between video frames. Test the
      // pose against the clock sampled by that frame. Measure the age of
      // that observation separately, without wrapping away stalled loops.
      const { clock, frameClock, time } = playback
      if (frameClock === undefined) continue
      assert(Number.isFinite(clock) && clock >= frameClock)
      const lap = Math.floor((frameClock - from) / (to - from))
      const expected = frameClock - lap * (to - from)
      const offset = Math.abs(time - expected) * 48000
      assert(offset < 1, JSON.stringify({ clock, frameClock, time, lap, expected, offset }))
      offsets.push(offset)
      ages.push(clock - frameClock)
      frames.add(frameClock)
      laps.add(lap)
      if (clock >= 4.15 && laps.size >= 3 && frames.size >= 6) break
    }
    assert(laps.size >= 3 && peak > 0, 'Expected three measured loops and nonzero metering')
    assert(frames.size >= 6, 'The viewport stopped presenting new frames')
    const median = ages.sort((a, b) => a - b)[Math.floor(ages.length / 2)]
    assert(median < to - from, 'The median frame is over a complete loop behind playback')
    Object.assign(stats, {
      meter: live.meterMode,
      peak,
      laps: laps.size,
      frames: frames.size,
      maxFrameOffsetSamples: Math.max(...offsets),
      medianFrameLagMs: Math.round(median * 1000),
    })
    await transport({ time: 0.625, playing: true })
    await delay(130)
    assert((await ready(call)).playing)
    await transport({ playing: false })
    assert(!(await ready(call)).playing)
    await button('Mute sound').click()
    const cleared = await ready(call)
    assert(!cleared.enabled && !cleared.playing && cleared.resources.bufferBytes === 0)
  }
  await transport({ time: 0.9375, playing: false })
  await delay(120)
  assert.equal((await inspect('summary')).timeline.time, 0.9375)
  assert.deepEqual(await score(240), events)
  assert.equal((await preview(host, state, 'atlas-after-seek', 2)).hash, fast.hash)
  await shot('atlas-motion')
  console.log('Atlas • measured gear and motor response', JSON.stringify(stats))
  return stats
}

const notes = [261.6256, 293.6648, 329.6276, 391.9954, 440]
const barIds = notes.map((_, i) => 'bar-' + (i + 1))
const barName = (i) => 'Bar · ' + (i + 1)
const onset = (i) => 0.1 + i * 0.52

// A short row of tuned bars. The unchanged frame also has its own sound
// source, so preserving unrelated components checks audio as well as geometry.
function bars() {
  const box = (id, name, position, width, depth, height, color, metalness = 0.86) => ({
    op: 'create',
    node: {
      id,
      name,
      position,
      geometry: { kind: 'box', width, depth, height, operations: [{ kind: 'bevel', width: 0.75 }] },
      material: { color, metalness, roughness: 0.27 },
    },
  })
  return [
    { op: 'rename', name: 'Five brass bars' },
    { op: 'timeline', patch: { duration: 3, loop: false } },
    { op: 'camera', patch: { position: [90, -235, 213], target: [0, 0, 9], fov: 36 } },
    { op: 'lighting', patch: { background: '#273145', intensity: 1.04, azimuth: 120 } },
    box('frame', 'Teal frame', [0, 0, 0], 178, 104, 10, '#205d5b', 0.58),
    box('felt-a', 'Front damper', [0, -23, 7], 166, 6, 6, '#1c2430', 0.1),
    box('felt-b', 'Rear damper', [0, 23, 7], 166, 6, 6, '#1c2430', 0.1),
    { op: 'sound', ids: ['frame'], patch: { preset: 'rubber', gain: -12, decay: 0.15 } },
    ...barIds.flatMap((id, i) => [
      box(id, barName(i), [(i - 2) * 32, 0, 14], 27, 124 - i * 11, 8, '#e1ad5f'),
      {
        op: 'sound',
        ids: [id],
        patch: {
          preset: 'hardwood',
          note: ['F3', 'G3', 'A3', 'B3', 'C4'][i],
          gain: -6,
          decay: 0.26,
          bindings: [{ kind: 'pulse', interval: 4, phase: onset(i) }],
        },
      },
    ]),
  ]
}

// Open ?new=1. The person selects through the outliner. No explicit IDs or
// scene-selection command are sent with the subsequent tuning operation.
export async function tuningJourney(host) {
  const { call, inspect, stamp, selected, button, row, shot } = driver(host)
  const blank = await inspect('summary')
  assert.equal(blank.total, 0)
  await call('scene_apply', { ...stamp(blank), label: 'Build a five-bar test instrument', commands: bars() })
  if (await button('Show outliner').isVisible()) await button('Show outliner').click()
  const toggle = (i) => row(barName(i)).click({ modifiers: i ? ['Shift'] : [] })
  for (let i = 0; i < barIds.length; i++) await toggle(i)
  const first = await inspect('selection')
  assert.deepEqual(first.selected.items, barIds)
  await button('Sound').click()
  const scene = await inspect('nodes')
  const sounds = async (selected = false) =>
    (await call('sound_inspect', { detail: 'sources', selected })).items
  const previous = await sounds()
  const original = await preview(host, first, 'bars-original', 3)
  await shot('bars-selected')
  // Tune these selected bars to a C major pentatonic scale, make them sound
  // like polished brass and give the lower notes slightly longer decay.
  const edit = {
    label: 'Tune selected bars to C major pentatonic',
    root: 'C4',
    scale: 'pentatonic',
    taper: true,
    patch: { preset: 'brass', hardness: 0.88, roughness: 0.08, brightness: 0.72, decay: 1.75, strike: 0.32 },
  }
  const stale = async () => {
    const result = await host.callTool('sound_apply', { ...selected(first), ...edit })
    assert.equal(result.code, 'selection_changed')
    assert.equal(result.revision, first.revision)
    assert.deepEqual(await sounds(), previous)
  }
  await toggle(4)
  await stale()
  await toggle(4)
  await stale()
  const current = await inspect('selection')
  assert.deepEqual(current.selected.items, barIds)
  assert(current.selectionRevision > first.selectionRevision)
  const changed = await call('sound_apply', { ...selected(current), ...edit })
  assert.deepEqual(changed.changed, barIds)
  assert.equal(changed.revision, first.revision + 1)
  const adjusted = await sounds(true)
  assert.deepEqual(
    adjusted.map((s) => s.targetId),
    barIds,
  )
  const decays = adjusted.map((s) => s.settings.decay)
  for (const [i, source] of adjusted.entries()) {
    assert.equal(source.settings.preset, 'brass')
    assert.equal(source.settings.roughness, 0.08)
    assert(Math.abs(source.settings.note - notes[i]) < 0.001)
    if (i > 0) assert(decays[i] < decays[i - 1])
    assert.deepEqual(
      source.settings.bindings,
      previous.find((v) => v.targetId === barIds[i]).settings.bindings,
    )
  }
  const unrelated = (rows) => rows.filter((s) => !barIds.includes(s.targetId))
  const check = async () => {
    const after = await inspect('nodes')
    for (const key of ['nodes', 'selection', 'camera', 'lighting', 'timeline'])
      assert.deepEqual(after[key], scene[key])
    assert.deepEqual(unrelated(await sounds()), unrelated(previous))
  }
  await check()
  const events = await call('sound_inspect', { detail: 'events', selected: true })
  assert.equal(events.total, 5)
  const tuned = await preview(host, changed, 'bars-tuned', 3)
  assert.notEqual(tuned.hash, original.hash)
  for (const [i, event] of events.items.entries()) {
    assert.equal(event.strikes[0].sourceId, barIds[i])
    assert(Math.abs(event.time - onset(i)) < 1 / 48000)
    assert(Math.abs(event.strikes[0].hz - notes[i]) < 0.001)
    const level = tuned.tone(notes[i], event.time + 0.03, 0.29)
    assert(
      level > 0.001 && level > original.tone(notes[i], event.time + 0.03, 0.29) * 3,
      'Expected a clear new pitch on ' + barName(i),
    )
  }
  await shot('bars-tuned')
  const undone = await call('scene_history', { ...stamp(changed), action: 'undo' })
  await check()
  assert.deepEqual(await sounds(), previous)
  assert.equal((await preview(host, undone, 'bars-undone', 3)).hash, original.hash)
  const redone = await call('scene_history', { ...stamp(undone), action: 'redo' })
  await check()
  assert.deepEqual(await sounds(true), adjusted)
  assert.equal((await preview(host, redone, 'bars-redone', 3)).hash, tuned.hash)
  const stats = { notes, decays, before: original.hash, after: tuned.hash }
  console.log('Selected bars • protected selection, acoustic tuning, undo and redo', JSON.stringify(stats))
  return stats
}
