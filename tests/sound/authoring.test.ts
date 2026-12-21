import { test, expect, vi } from 'vitest'
import {
  applyCommands,
  createDocument,
  SceneStore,
  parseDocument,
  serializeDocument,
  type Command,
} from '../../src/core'
import { tools } from '../../src/agent/tools'
import type { AgentActivity, AgentPorts } from '../../src/agent/ports'
import { sourceFor } from '../../src/sound/author'
import type { SoundDesk } from '../../src/sound/desk'
import { presets } from '../../src/sound/schema'
import { planSound } from '../../src/sound/events'

const bars = ['one', 'two', 'three', 'four', 'five']
const make = (...extra: Command[]) =>
  applyCommands(createDocument('Tuning', 'instrument'), [
    ...[...bars, 'case'].map((id): Command => ({
      op: 'create',
      node: { id, name: id, geometry: { kind: 'box', width: 10, height: 6, depth: 65 } },
    })),
    { op: 'sound', ids: ['case'], patch: { preset: 'hardwood', threshold: 80 } },
    ...extra,
  ])
const fixture = (extra: Command[] = [], overrides: Partial<SoundDesk> = {}) => {
  const store = new SceneStore(make(...extra))
  const activity: AgentActivity[] = []
  const sound = { ...overrides } as SoundDesk
  const ports: AgentPorts = { store, sound, activity: (e) => activity.push(e) }
  const catalog = tools(ports)
  const stamp = () => ({ projectId: store.getSnapshot().id, revision: store.getSnapshot().revision })
  const call = (name: string, args: object = {}, signal?: AbortSignal) =>
    catalog.find((t) => t.name === name)!.execute(args, { signal })
  const edit = (args: object) => call('sound_apply', { ...stamp(), ...args })
  const batch = (...commands: object[]) => call('scene_apply', { ...stamp(), commands })
  return { store, call, stamp, edit, batch, activity, sound }
}
test('a human selection and a scale change are an atomic, undoable agent edit', async () => {
  const { store, call, stamp, edit, activity } = fixture()
  expect(await call('sound_inspect', { detail: 'presets' })).toMatchObject({ ok: true, presets })
  store.select(bars)
  const choice = store.selectionRevision
  const action = { patch: { preset: 'brass', decay: 1.75 }, scale: 'pentatonic', root: 'C4', taper: true }
  expect(await edit(action)).toMatchObject({ ok: false, code: 'invalid' })
  store.select(['case'])
  expect(await edit({ ...action, selectionRevision: choice })).toMatchObject({
    ok: false,
    code: 'selection_changed',
  })
  expect(store.getSnapshot().sound?.sources).toHaveLength(1)
  store.select(bars)
  const first = stamp()
  expect(await edit({ ...action, selectionRevision: store.selectionRevision })).toMatchObject({
    ok: true,
    changed: bars,
  })
  expect(activity.at(-1)).toMatchObject({ tool: 'sound_apply', status: 'success', objects: bars })
  const tuned = store.getSnapshot()
  const list = bars.map((id) => sourceFor(tuned, id)!)
  expect(list.map((s) => s.note)).toEqual([261.6256, 293.6648, 329.6276, 391.9954, 440])
  expect(list.map((s) => s.decay)).toEqual([1.75, 1.601, 1.452, 1.304, 1.155])
  expect(sourceFor(tuned, 'case')).toEqual({ targetId: 'case', preset: 'hardwood', threshold: 80 })
  expect(await edit({ ...first, ids: bars, reset: true })).toMatchObject({ code: 'stale' })
  expect(await call('scene_history', { ...stamp(), action: 'undo' })).toMatchObject({
    ok: true,
    redo: [{ actor: 'agent' }],
  })
  expect(store.getSnapshot().sound?.sources).toHaveLength(1)
  expect(await call('scene_history', { ...stamp(), action: 'redo' })).toMatchObject({ ok: true })
  expect(store.getSnapshot().sound).toEqual(tuned.sound)
  expect(await call('scene_inspect')).toMatchObject({ soundSources: 6, imageCount: 0, audioCount: 0 })
})
test('sharing, overriding, copying, unlinking and deleting preserve referential integrity', async () => {
  const { store, edit, batch } = fixture()
  const profile = { op: 'acousticProfile', id: 'concert', patch: { preset: 'brass', note: 'D4' } }
  expect(
    await batch(
      profile,
      {
        op: 'sound',
        ids: ['one', 'two'],
        patch: { profile: 'concert', bindings: [{ kind: 'distance', otherId: 'four', phase: 5 }] },
      },
      { op: 'mix', patch: { gain: -2.3 } },
    ),
  ).toMatchObject({ ok: true })
  const source = (id: string) => sourceFor(store.getSnapshot(), id)
  expect(await edit({ ids: ['two'], patch: { note: 'F#5' } })).toMatchObject({ ok: true })
  expect(await batch({ ...profile, patch: { note: 220, preset: 'copper' } })).toMatchObject({ ok: true })
  expect(source('one')?.note).toBe(220)
  expect(source('two')).toMatchObject({ preset: 'copper', note: 'F#5' })
  expect(await edit({ ids: ['three'], copyFrom: 'two', patch: { gain: -5 } })).toMatchObject({ ok: true })
  expect(source('three')).toMatchObject({ gain: -5, profile: 'concert', note: 'F#5' })
  expect(await edit({ ids: ['three'], patch: { note: null } })).toMatchObject({ ok: true })
  expect(source('three')?.note).toBe(220)
  expect(await batch({ ...profile, patch: null })).toMatchObject({ ok: false })
  expect(await batch({ op: 'remove', id: 'four' })).toMatchObject({ ok: true })
  expect(source('three')?.bindings).toEqual([])
  expect(await edit({ ids: ['one', 'two', 'three'], reset: true })).toMatchObject({ ok: true })
  expect(await batch({ ...profile, patch: null })).toMatchObject({ ok: true })
  const doc = store.getSnapshot()
  expect(parseDocument(serializeDocument(doc)).sound).toEqual(doc.sound)
})
test('invalid voices, missing targets and nondeclarative input leave the transaction untouched', async () => {
  const { store, edit, batch } = fixture()
  const before = store.getSnapshot()
  for (const patch of [
    { note: 'X0' },
    { note: 23 },
    { threshold: -1 },
    { pitch: 40 },
    { decay: 0 },
    { gain: 13 },
    { damping: 1.1 },
    { roughness: -0.2 },
    { profile: 'gone' },
    { bindings: [{ kind: 'distance' }] },
    { bindings: [{ kind: 'pulse', interval: 0.001 }] },
    { clip: { assetId: 'missing' } },
    { script: 'unused' },
  ])
    expect((await edit({ ids: bars, patch })).ok).toBe(false)
  for (const ids of [['ghost'], ['one', 'one']])
    expect((await edit({ ids, patch: { preset: 'brass' } })).ok).toBe(false)
  expect(
    (
      await batch(
        { op: 'mix', patch: { mute: true } },
        { op: 'sound', ids: bars, patch: { bindings: [{ kind: 'motor', driveId: 'gone' }] } },
      )
    ).ok,
  ).toBe(false)
  expect(store.getSnapshot()).toBe(before)
})
const audio: Command[] = [
  {
    op: 'asset',
    asset: {
      id: 'strike',
      name: 'Tick',
      mime: 'audio/wav',
      duration: 1,
      size: 96044,
      channels: 1,
      sampleRate: 48000,
      hash: '0'.repeat(64),
    },
  },
  {
    op: 'sound',
    ids: ['one'],
    patch: { clip: { assetId: 'strike', start: 0.03, end: 0.9 }, bindings: [{ kind: 'pulse' }] },
  },
]
const pcm = () => ({
  left: new Float32Array(480),
  right: new Float32Array(480),
  rate: 48000,
  channels: [],
  peak: 0,
  rms: 0,
  inputPeak: 0,
  over: 0,
  seconds: 0,
  limited: 0,
  maxVoices: 0,
})
test('sample transport requires opt-in, respects playback locks and rechecks consent after rendering', async () => {
  const render = vi.fn(async () => pcm()),
    preview = vi.fn()
  const { call, stamp, sound } = fixture(audio, { audible: false, render, preview })
  const request = (args: object, signal?: AbortSignal) =>
    call('sound_render', { ...stamp(), duration: 0.01, ...args }, signal)
  expect(await request({ inline: true })).toMatchObject({ code: 'permission' })
  expect(await request({ play: true })).toMatchObject({ code: 'permission' })
  expect(await request({ inline: true, duration: 4 })).toMatchObject({ code: 'invalid' })
  expect(await request({ play: true, duration: 11 })).toMatchObject({ code: 'invalid' })
  expect(render).not.toHaveBeenCalled()
  expect(await request({})).toMatchObject({ ok: true, inline: false, played: false, samples: 480 })
  sound.shareClips = true
  const allowed = await request({ inline: true })
  expect(allowed).toMatchObject({ content: [{ type: 'text' }, { type: 'audio', mimeType: 'audio/wav' }] })
  render.mockImplementationOnce(async () => {
    sound.shareClips = false
    return pcm()
  })
  expect(await request({ inline: true })).toMatchObject({ code: 'stale' })
  const controller = new AbortController()
  render.mockImplementationOnce(async () => {
    controller.abort()
    return pcm()
  })
  expect(await request({}, controller.signal)).toMatchObject({ code: 'cancelled' })
  expect(preview).not.toHaveBeenCalled()
})
test('a concurrent reselection cannot relabel event results', async () => {
  const { store, sound, call } = fixture()
  store.select(['case'])
  const before = store.getSnapshot()
  sound.analyze = vi.fn(async () => {
    store.select(bars)
    return { ...planSound(before), voices: [], streams: [], activity: new Map() }
  })
  expect(await call('sound_inspect', { detail: 'events', selected: true })).toMatchObject({ code: 'stale' })
})
