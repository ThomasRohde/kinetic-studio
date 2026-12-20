import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { createDocument, isAudio, SceneStore } from '../core'
import { Library } from '../projects/library'
import { Workshop } from '../surface/author'
import { inspectAudio } from './audio'
import { bitmap, fixture, waveFixture } from './fixtures'
import { AssetPool, assertAssetBudget, exportProject, importProject, MAX_ASSET_BYTES } from './index'

// The browser suite uses the real platform decoder. This small substitute
// accepts only the 48 kHz PCM16 fixture and makes decode counts observable.
const decode = vi.fn(async (bytes: ArrayBuffer) => {
  const view = new DataView(bytes)
  const numberOfChannels = view.getUint16(22, true)
  const length = (bytes.byteLength - 44) / (numberOfChannels * 2)
  const getChannelData = (c: number) =>
    Float32Array.from({ length }, (_, i) => view.getInt16(44 + (i * numberOfChannels + c) * 2, true) / 32768)
  return { numberOfChannels, length, sampleRate: 48000, getChannelData }
})
beforeEach(() => {
  decode.mockClear()
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode
    },
  )
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('createImageBitmap', async () => bitmap())
})
afterEach(() => vi.unstubAllGlobals())

const wave = (pitch = 740) => new Blob([waveFixture({ frames: 2400, pitch })], { type: 'audio/x-wav' })
function studio() {
  const pool = new AssetPool()
  const store = new SceneStore(createDocument('Music box', 'box'), (doc) => pool.bind(doc))
  const chooseAudio = vi.fn()
  const workshop = new Workshop(pool, store, vi.fn(), vi.fn(), chooseAudio)
  return { pool, store, workshop, chooseAudio }
}

describe('recordings', () => {
  it('preflights all MPEG Layer III frames with tags and variable bit rates before decoding', async () => {
    const frame = (header: number[], length: number) => {
      const bytes = new Uint8Array(length)
      bytes.set(header)
      return bytes
    }
    const first = frame([255, 251, 148, 0], 384)
    const next = frame([255, 251, 166, 0], 481)
    const id3 = frame([73, 68, 51, 4, 0, 0, 0, 0, 0, 2], 12)
    const tail = frame([84, 65, 71], 128)
    const valid = new Blob([id3, first, next, tail], { type: 'audio/mp3' })
    expect(await inspectAudio(valid)).toMatchObject({
      channels: 2,
      sampleRate: 48000,
      duration: 2304 / 48000,
      mime: 'audio/mpeg',
    })
    const low = frame([255, 227, 40, 192], 144)
    expect(await inspectAudio(new Blob([low]))).toMatchObject({
      channels: 1,
      sampleRate: 8000,
      duration: 576 / 8000,
    })
    for (const data of [
      valid.slice(0, valid.size - 129),
      new Blob([first, low]),
      new Blob([id3, tail]),
      new Blob([first, new Uint8Array(12)]),
    ])
      await expect(inspectAudio(data)).rejects.toThrow()
    expect(decode).not.toHaveBeenCalled()
  })

  it('rejects compressed, oversized, malformed or mislabeled audio before allocating any samples', async () => {
    const pool = new AssetPool()
    const bad = waveFixture()
    bad[20] = 6
    const oversized = new Blob([new Uint8Array(MAX_ASSET_BYTES + 1)])
    const read = vi.spyOn(oversized, 'arrayBuffer')
    for (const input of [
      oversized,
      new Blob(),
      new Blob([bad]),
      fixture(),
      wave().slice(0, 100),
      new Blob([wave()], { type: 'audio/mpeg' }),
      new Blob([waveFixture({ channels: 3 })]),
      new Blob([waveFixture({ frames: 960001, rate: 8000, channels: 1 })]),
    ]) {
      await expect(pool.registerAudio(input, 'Broken')).rejects.toThrow()
    }
    expect(read).not.toHaveBeenCalled()
    expect(decode).not.toHaveBeenCalled()
    const a = await pool.registerAudio(wave(), 'Ding')
    const b = { ...a, id: 'test', hash: 'b'.repeat(64), duration: 120 }
    expect(() => assertAssetBudget([{ ...a, duration: 60 }, b])).not.toThrow()
    expect(() => assertAssetBudget([{ ...a, duration: 60.001 }, b])).toThrow(/180 seconds/)
    expect(() => assertAssetBudget([{ ...a, duration: NaN }])).toThrow()
  })

  it('centres stereo once, verifies warm cache metadata and drops the oldest decoded buffers', async () => {
    const pool = new AssetPool()
    const asset = await pool.registerAudio(wave(), 'dir/Strike')
    expect(asset).toMatchObject({
      name: 'Strike',
      channels: 2,
      mime: 'audio/wav',
      duration: 0.05,
      sampleRate: 48000,
    })
    const data = await pool.samples(asset)
    const raw = new DataView(await wave().arrayBuffer())
    expect(data[128]).toBe((raw.getInt16(44 + 128 * 4, true) + raw.getInt16(46 + 128 * 4, true)) / 65536)
    expect(await pool.samples(await pool.registerAudio(wave(), 'Again'))).toBe(data)
    await pool.hydrate({ assets: [asset] }, [wave()])
    await expect(pool.hydrate({ assets: [asset] }, [wave(953)])).rejects.toThrow(/hash mismatch/)
    await expect(pool.samples({ ...asset, channels: 1 })).rejects.toThrow(/does not match/)
    await expect(pool.hydrate({ assets: [{ ...asset, duration: 0.01 }] }, [wave()])).rejects.toThrow(
      /metadata/,
    )
    expect(decode).toHaveBeenCalledTimes(1)
    const retained = []
    for (let i = 0; i < 64; i++) retained.push(await pool.registerAudio(wave(1200 + 10 * i), 'Sample ' + i))
    expect(pool.decodedAudioBytes).toBe(64 * data.byteLength)
    const [again, shared] = await Promise.all([pool.samples(asset), pool.samples(asset)])
    expect(again).not.toBe(data)
    expect(again).toEqual(data)
    expect(shared).toBe(again)
    expect(pool.decodedAudioBytes).toBe(64 * data.byteLength)
    expect(decode).toHaveBeenCalledTimes(66)
  })

  it('discards failed and cancelled decoding and lets later imports proceed', async () => {
    const pool = new AssetPool(),
      control = new AbortController()
    decode.mockRejectedValueOnce(Error('Native decode failed'))
    await expect(pool.registerAudio(wave(), 'Broken')).rejects.toThrow(/decode/)
    decode.mockImplementationOnce(async () => {
      control.abort()
      return {
        numberOfChannels: 2,
        length: 2400,
        sampleRate: 48000,
        getChannelData: () => new Float32Array(2400),
      }
    })
    await expect(pool.registerAudio(wave(), 'Cancelled', { signal: control.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(pool.decodedAudioBytes).toBe(0)
    const valid = await pool.registerAudio(wave(), 'Accepted')
    await expect(pool.samples(valid, control.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(await pool.samples(valid)).toHaveLength(2400)
    expect(decode).toHaveBeenCalledTimes(3)
  })

  it('releases newly decoded audio if a later recording in the package fails', async () => {
    const source = new AssetPool(),
      reader = new AssetPool()
    const first = await source.registerAudio(wave(), 'First')
    const second = await source.registerAudio(wave(520), 'Second')
    decode
      .mockResolvedValueOnce(await decode(await wave().arrayBuffer()))
      .mockRejectedValueOnce(Error('Failure'))
    await expect(reader.hydrate({ assets: [first, second] }, [wave(), wave(520)])).rejects.toThrow(/decode/i)
    expect(reader.decodedAudioBytes).toBe(0)
    expect(() => reader.blob(first)).toThrow(/missing recording/i)
  })

  it('keeps bytes out of scene history, preserves clip references and restores both asset kinds', async () => {
    const { workshop, pool, store } = studio()
    const item = { blob: wave(), name: 'Ding' }
    const image = { blob: fixture(), name: 'Brass' }
    const {
      assets: [pic],
    } = await workshop.importImages([image])
    const {
      assets: [audio],
      reused,
    } = await workshop.importAudio([item, item])
    expect(reused).toBe(1)
    const library = new Library(pool)
    const doc = await store.apply([
      { op: 'create', node: { id: 'bar', name: 'Bar', geometry: { kind: 'sphere', radius: 8 } } },
      {
        op: 'sound',
        ids: ['bar'],
        patch: {
          clip: { assetId: audio.id, start: 0.01, end: 0.04 },
          bindings: [{ kind: 'tick', interval: 30 }],
        },
      },
    ])
    expect(doc.assets).toEqual([pic, audio])
    expect(JSON.stringify(doc.assets).length).toBeLessThan(800)
    await expect(workshop.importImages([image], {}, audio.id)).rejects.toThrow(/existing image/)
    await expect(workshop.importAudio([item], {}, pic.id)).rejects.toThrow(/existing recording/)
    await expect(store.apply([{ op: 'removeAsset', id: audio.id }])).rejects.toThrow(/audio sample/i)
    await expect(
      workshop.importAudio([{ ...item, blob: new Blob([waveFixture({ frames: 240 })]) }], {}, audio.id),
    ).rejects.toThrow(/sample start/i)
    expect(store.getSnapshot()).toBe(doc)
    await library.save(doc, true)
    const {
      assets: [replacement],
    } = await workshop.importAudio([{ ...item, blob: wave(500) }], {}, audio.id)
    expect(replacement.id).toBe(audio.id)
    expect(replacement.hash).not.toBe(audio.hash)
    await library.save(store.getSnapshot())
    expect((await store.undo()).assets).toEqual([pic, audio])
    expect((await store.redo()).assets).toEqual([pic, replacement])
    const fresh = new AssetPool()
    const restored = new Library(fresh)
    expect((await restored.load(doc.id)).assets).toEqual([pic, replacement])
    const saved = await restored.load(doc.id, 'checkpoint')
    expect(saved).toEqual(doc)
    const file = exportProject(saved, fresh)
    expect(file.ext).toBe('kinetic')
    const reader = new AssetPool()
    const loaded = await importProject(file.blob, reader)
    const clip = loaded.assets!.find(isAudio)!
    expect(loaded).toEqual(doc)
    expect(await reader.samples(clip)).toEqual(await pool.samples(audio))
    expect(await reader.blob(clip).arrayBuffer()).toEqual(await item.blob.arrayBuffer())
    const damaged = new Blob([file.blob.slice(0, -audio.size), wave(550)])
    const empty = new AssetPool()
    await expect(importProject(damaged, empty)).rejects.toThrow(/hash mismatch/i)
    expect(() => empty.blob(pic)).toThrow(/missing image/i)
  })

  it('routes choose, inline and chunked audio through one revision-checked upload', async () => {
    const { workshop, chooseAudio, store } = studio()
    await workshop.ingest({ action: 'choose', media: 'audio' }, {})
    expect(chooseAudio).toHaveBeenCalledOnce()
    const bytes = Buffer.from(await wave().arrayBuffer())
    const begin = await workshop.ingest(
      { action: 'begin', media: 'audio', name: 'Bell', size: bytes.length },
      {},
    )
    if (!('transferId' in begin)) throw Error('No transfer ID')
    const { transferId } = begin
    const chunk = { transferId, data: bytes.toString('base64'), offset: 0 }
    await expect(workshop.ingest({ action: 'append', media: 'image', ...chunk }, {})).rejects.toThrow(
      /media type/,
    )
    await workshop.ingest({ action: 'append', ...chunk }, {})
    const result = await workshop.ingest({ action: 'finish', transferId }, {})
    expect(result).toMatchObject({ assets: [{ name: 'Bell', mime: 'audio/wav' }] })
    const revision = store.getSnapshot().revision
    expect(await workshop.ingest({ action: 'inline', media: 'audio', data: chunk.data }, {})).toMatchObject({
      reused: 1,
    })
    expect(store.getSnapshot().revision).toBe(revision)
    expect(decode).toHaveBeenCalledTimes(1)
  })
})
