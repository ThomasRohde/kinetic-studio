import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { AssetPool, exportProject, importProject } from '../../assets'
import { inspect } from '../../agent/inspection'
import { Workshop } from '../../surface/author'
import { fixture, waveFixture } from '../../assets/fixtures'
import { applyCommands, createDocument, parseDocument, SceneStore } from '../../core'
import type { ImageAsset, SceneDocument } from '../../core/schema'
import type { Assembly } from '../../render/assembly'
import { snapshot } from '../../render/snapshot'
import { settings } from '../../interchange/plan'
import { runExport } from '../../interchange/run'
import { prepareWork } from '../../production/outputs'
import type { Studio } from '../../studio'
import { Editor } from '../../ui/state'
import { DeliveryRights } from '../../ui/DeliveryRights'
import { imageGlobals } from '../people/imageGlobals.test-support'
import { deliveryReview, intendedUse, licensingMessages } from '../delivery'
import { allDeliveries } from './catalog'
import { localSource, reviewRights } from './rights'
import type { MediaSource } from './schema'
import { MediaRights } from './MediaRights'

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const unrestricted = (title: string, hash: string): MediaSource => ({
  ...localSource(title, hash),
  allowed: [...allDeliveries],
  license: 'original',
  acquired: '2026-02-20',
  creator: 'A. Artist',
})
const panel = { kind: 'box', width: 10, depth: 6, height: 3 } as const
const signal = () => new AbortController().signal
beforeEach(() => {
  imageGlobals()
  vi.stubGlobal(
    'FileReader',
    class {
      result?: ArrayBuffer
      onloadend?: () => void
      async readAsArrayBuffer(blob: Blob) {
        this.result = await blob.arrayBuffer()
        this.onloadend?.()
      }
    },
  )
  // 48 kHz mono PCM fixture and the real Cue payload. Decode the sample values
  // with the same host shim as the asset transport tests.
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData(bytes: ArrayBuffer) {
        const view = new DataView(bytes)
        const length = (bytes.byteLength - 44) / 2
        const getChannelData = () =>
          Float32Array.from({ length }, (_, i) => view.getInt16(44 + i * 2, true) / 32768)
        return { numberOfChannels: 1, sampleRate: 48000, length, getChannelData }
      }
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

function scene(image: ImageAsset) {
  return applyCommands(createDocument('Map', 'paper'), [
    { op: 'asset', asset: image },
    {
      op: 'create',
      node: { id: 'plate', name: 'Print', geometry: panel, material: { maps: { baseColor: image.id } } },
    },
  ])
}
function studioFor(doc: SceneDocument) {
  return {
    doc,
    stamp: { expectedProjectId: doc.id, expectedRevision: doc.revision },
    view: { timeline: () => ({ time: 0, explode: 0 }), viewState: () => ({ following: true }) },
    simulation: { previewing: false },
  } as unknown as Studio
}

describe('recordings and image provenance', () => {
  it.each(['aria', 'cascade'])(
    'recognizes the shipped %s texture by digest in an untouched format 2 project',
    (example) => {
      const bytes = readFileSync(new URL('../../../public/examples/' + example + '.kinetic', import.meta.url))
      const offset = bytes.readUInt32LE(12) + 16
      const doc = parseDocument(bytes.toString('utf8', 16, offset))
      const digest = sha(bytes.subarray(offset))
      expect(digest).toEqual(
        sha(readFileSync(new URL('../../../public/textures/walnut.png', import.meta.url))),
      )
      expect(doc.version).toBe(2)
      const report = deliveryReview(doc, 'render', { format: 'png' })
      expect(report.blocked).toBe(false)
      expect(report.manifest.assets).toMatchObject([
        {
          kind: 'image',
          hash: digest,
          sources: [
            {
              verified: true,
              title: 'Black walnut',
              license: 'GPL-3.0-or-later',
              originalHash: digest,
              evidence: expect.stringContaining('/docs/provenance.md#black-walnut'),
            },
          ],
        },
      ])
      expect(report.credits).toContain('Generated for the project')
      expect(report.issues[0].severity).toBe('review')
    },
  )
  it('matches the corrected Cue WAV by bytes, preserves the recording credit and rejects lookalikes', async () => {
    const bytes = readFileSync(new URL('../../../docs/examples/cue.kinetic', import.meta.url))
    const pool = new AssetPool()
    const doc = await importProject(new Blob([Uint8Array.from(bytes)]), pool)
    const voice = doc.assets![0]
    const wav = Buffer.from(await pool.blob(voice).arrayBuffer())
    const original = Buffer.from(wav)
    original.writeUInt32LE(96800, 4)
    expect(wav.readUInt32LE(4)).toBe(96804)
    expect(sha(wav.subarray(44))).toBe('d3f94ded114bf71c2a5cc26e6d593c8f4b9cf6ceb0e9cf9d39535fb707cf7110')
    const report = deliveryReview(doc, 'render', { format: 'video' })
    expect(report.issues).toEqual([])
    expect(report.manifest.assets[0]).toMatchObject({
      kind: 'recording',
      hash: sha(wav),
      sources: [
        {
          verified: true,
          creator: 'Status 401',
          license: 'CC0-1.0',
          provider: 'Wikimedia Commons',
          originalHash: sha(original),
          derivatives: [sha(wav)],
          evidence: expect.stringContaining('oldid=1188600956'),
        },
      ],
    })
    expect(report.credits).toContain('Lingua Libre')
    expect(report.credits).toContain('Corrected RIFF')
    expect(
      reviewRights([{ ...voice, name: 'Different' }], 'app').manifest.assets[0].sources[0].verified,
    ).toBe(true)
    const altered = Buffer.from(wav)
    altered[66] ^= 1
    const copy = await pool.registerAudio(new Blob([Uint8Array.from(altered)]), voice.name)
    expect(reviewRights([copy], 'render').manifest.assets[0].sources).toEqual([])
    expect(deliveryReview(doc, 'project').included).toBe(1)
    expect(deliveryReview(doc, 'render', { format: 'wav' }).included).toBe(1)
    expect(deliveryReview(doc, 'render', { format: 'video', includeSound: false }).included).toBe(0)
    expect(deliveryReview(doc, 'render', { format: 'png' }).included).toBe(0)
    for (const use of ['model', 'animation', 'game'] as const)
      expect(deliveryReview(doc, use).included).toBe(0)
    expect(intendedUse('wav')).toBe('render')
  })
  it('keeps an older image project unchanged until the first declaration and restores metadata on undo and reopen', async () => {
    const pool = new AssetPool()
    const image = await pool.register(fixture(), 'Linen', { id: 'linen' })
    const old = applyCommands(scene(image), [
      {
        op: 'update',
        id: 'plate',
        patch: { material: { shared: 'paper', maps: { baseColor: image.id } } },
      },
    ])
    expect(old.version).toBe(2)
    expect(parseDocument(old)).toEqual(old)
    const warnings = licensingMessages(old, 'render')
    expect(warnings.blockers).toHaveLength(0)
    expect(warnings.warnings[0]).toMatch(/unrecorded.*Add a source/)
    expect(prepareWork(studioFor(old), 'png').estimate.feasible).toBe(true)
    const store = new SceneStore(old, (doc) => pool.bind(doc))
    const sources = [unrestricted(image.name, image.hash)]
    const registered = await pool.register(fixture(), image.name, { id: image.id, sources })
    const next = await store.apply([{ op: 'asset', asset: registered }])
    expect(next.version).toBe(5)
    expect(next.climate).toBeDefined()
    expect(next.nodes[0].materialId).toBe('paper')
    expect(next.materials?.[0].maps?.baseColor).toBe(image.id)
    expect(next.assets![0].sources).toEqual(sources)
    expect(() => parseDocument({ ...old, assets: next.assets })).toThrow(/format version 5/)
    expect((await store.undo()).assets![0].sources).toBeUndefined()
    const roundtrip = await store.redo()
    const portable = exportProject(roundtrip, pool)
    const again = await importProject(portable.blob, new AssetPool())
    expect(again).toEqual(roundtrip)
    expect(deliveryReview(again, 'model').manifest.assets[0].sources[0]).toMatchObject({
      verified: false,
      license: 'original',
      creator: 'A. Artist',
      originalHash: image.hash,
    })
    await expect(
      pool.register(fixture(), image.name, { sources: [unrestricted(image.name, 'f'.repeat(64))] }),
    ).rejects.toThrow(/differs/)
  })
  it('resolves inherited maps from hidden masters, parent visibility, solo, master mute and silent formats separately', async () => {
    const pool = new AssetPool()
    const image = await pool.register(fixture(), 'Poster', { id: 'poster' })
    const wave = waveFixture({ channels: 1, frames: 2400 })
    const limited: MediaSource = {
      ...unrestricted('Bell', sha(wave)),
      license: 'restricted',
      allowed: ['project'],
    }
    const sample = await pool.registerAudio(new Blob([wave]), 'Bell', { id: 'bell', sources: [limited] })
    const doc = applyCommands(scene(image), [
      { op: 'update', id: 'plate', patch: { visible: false } },
      { op: 'asset', asset: sample },
      { op: 'create', node: { id: 'mount', name: 'Mount' } },
      {
        op: 'create',
        node: { id: 'copy', name: 'Print 2', parentId: 'mount', sourceId: 'plate', inheritMaterial: true },
      },
      {
        op: 'sound',
        ids: ['plate'],
        patch: { clip: { assetId: 'bell' }, bindings: [{ kind: 'pulse', interval: 1 }] },
      },
    ])
    const output = (d: SceneDocument, format: string, includeSound?: boolean) =>
      deliveryReview(d, 'render', { format, includeSound }).manifest.assets.map((a) => a.assetId)
    expect(output(doc, 'wav')).toEqual(['bell'])
    expect(output(doc, 'png')).toEqual(['poster'])
    expect(output(doc, 'video', false)).toEqual(['poster'])
    expect(output(doc, 'video', true)).toEqual(['poster', 'bell'])
    expect(prepareWork(studioFor(doc), 'wav').estimate.feasible).toBe(false)
    expect(prepareWork(studioFor(doc), 'png').estimate.feasible).toBe(true)
    expect(deliveryReview(doc, 'game').included).toBe(1)
    expect(deliveryReview(doc, 'game', { profile: 'collision' }).included).toBe(0)
    expect(deliveryReview(doc, 'animation').included).toBe(0)
    const hidden = applyCommands(doc, [{ op: 'update', id: 'mount', patch: { visible: false } }])
    expect(output(hidden, 'video')).toEqual(['bell'])
    const muted = applyCommands(hidden, [{ op: 'mix', patch: { mute: true } }])
    expect(output(muted, 'video')).toEqual([])
    expect(deliveryReview(muted, 'project')).toMatchObject({ included: 2, unused: 2 })
    expect(deliveryReview(muted, 'app').blocked).toBe(true)
    expect(
      output(applyCommands(doc, [{ op: 'sound', ids: ['plate'], patch: { mute: true } }]), 'wav'),
    ).toEqual([])
    expect(
      output(applyCommands(doc, [{ op: 'sound', ids: ['copy'], patch: { solo: true } }]), 'wav'),
    ).toEqual([])
  })
  it('keeps mixed declarations, flags incomplete attribution, and omits private records from public reports', async () => {
    const bitmap = await new AssetPool().register(fixture(), 'Paper')
    const author = unrestricted('Paper light', bitmap.hash)
    const by: MediaSource = {
      ...author,
      license: 'CC-BY-4.0',
      provider: 'Private directory C:\\drafts\\North Wing\\paper.jpg',
      identifier: 'secret-file-key',
      url: 'https://private.example/download?token=abcdef',
      evidence: 'private invoice path',
      creator: 'Polly',
      attribution: 'Illustration by Polly',
      changes: ['Crop', 'Bearer foreign-token', 'Notes /users/private/file', 'licence ../other/contract.pdf'],
    }
    const limited: MediaSource = { ...author, license: 'restricted', allowed: ['render'] }
    const image = { ...bitmap, sources: [author, by, limited] }
    const report = reviewRights([image], 'render')
    expect(report.blocked).toBe(false)
    expect(report.manifest.assets[0].sources).toHaveLength(3)
    expect(report.manifest.assets[0].sources.every((s) => !s.verified)).toBe(true)
    expect(report.issues.some((i) => i.severity === 'credit')).toBe(true)
    expect(report.credits).toContain('Illustration by Polly')
    expect(report.credits).toContain('https://creativecommons.org/licenses/by/4.0/')
    expect(JSON.stringify(report)).not.toMatch(
      /secret-file|private\.example|abcdef|invoice|North Wing|foreign-token|users\/private|contract\.pdf/,
    )
    expect(reviewRights([image], 'game').blocked).toBe(true)
    expect(reviewRights([{ ...image, sources: [{ ...by, attribution: '' }] }], 'render').blocked).toBe(true)
    expect(
      reviewRights([{ ...image, sources: [{ ...by, originalHash: 'a'.repeat(64) }] }], 'render').blocked,
    ).toBe(true)
    const doc = scene(image)
    expect(licensingMessages(doc, 'project').warnings.join(' ')).toContain('Private backup only')
    expect(licensingMessages(doc, 'project').blockers).toEqual([])
    expect(prepareWork(studioFor(doc), 'project').estimate.feasible).toBe(true)
    const html = renderToStaticMarkup(
      createElement(
        Editor.Provider,
        { value: studioFor(doc) },
        createElement(DeliveryRights, {
          format: 'project',
          disabled: false,
          onEditing: vi.fn(),
          onSaved: vi.fn(),
        }),
        createElement(MediaRights, {
          asset: image,
          index: 1,
          disabled: false,
          cancel: vi.fn(),
          saved: vi.fn(),
        }),
      ),
    )
    expect(html).toContain('Asset rights')
    expect(html).toContain('Edit source 2')
    expect(html).toContain('Add another source')
    expect(html).toContain('Licence evidence')
    expect(html).toContain('Save source')
  })
  it('returns the same recording receipt on import and inspection without synthetic source entries', async () => {
    const pool = new AssetPool()
    const png = await pool.register(fixture(), 'Tile', { id: 'tile' })
    const doc = scene(png)
    const store = new SceneStore(doc, (d) => pool.bind(d))
    const workshop = new Workshop(pool, store, vi.fn(), vi.fn())
    const { assets } = (await workshop.ingest(
      {
        action: 'inline',
        media: 'audio',
        name: 'Knock.wav',
        data: Buffer.from(waveFixture({ channels: 1, frames: 2400 })).toString('base64'),
      },
      { actor: 'agent', expectedProjectId: doc.id, expectedRevision: doc.revision },
    )) as { assets: Array<{ id: string }> }
    const result = inspect({ store }, { detail: 'assets', assetId: assets[0].id })
    expect(result).toMatchObject({ asset: assets[0] })
    expect(result).not.toHaveProperty('asset.sources')
  })
  it('paginates public source evidence and cannot leak a private declaration by reimporting matching bytes', async () => {
    const pool = new AssetPool()
    const png = fixture()
    const image = await pool.register(png, 'Tile', { id: 'tile' })
    const sources = ['A', 'B', 'C'].map((title) => ({
      ...unrestricted(title, image.hash),
      identifier: 'internal-order-420',
      evidence: 'private invoice',
      url: 'https://confidential.example/?token=secret',
    }))
    const model = await pool.registerUploadedModel(
      new Blob([Uint8Array.from(readFileSync(new URL('../../../public/living/Stag.glb', import.meta.url)))]),
      'Stag.glb',
      { id: 'stag' },
    )
    const privateClaim = { ...localSource('Local claim', model.hash), evidence: 'private invoice' }
    const restricted = reviewRights(
      [{ ...model, sources: [{ ...model.sources[0], allowed: ['render'] }] }],
      'game',
    )
    expect(restricted.blocked).toBe(true)
    expect(restricted.manifest.assets[0].sources.map((s) => s.verified)).toEqual([false, true])
    const doc = applyCommands(scene({ ...image, sources }), [
      { op: 'asset', asset: { ...model, sources: [...model.sources, privateClaim] } },
    ])
    const store = new SceneStore(doc, (d) => pool.bind(d))
    const workshop = new Workshop(pool, store, vi.fn(), vi.fn())
    const broad = inspect({ store }, { detail: 'assets' })
    const first = inspect({ store }, { detail: 'assets', assetId: 'tile' })
    const second = inspect({ store }, { detail: 'assets', assetId: 'tile', offset: 2 })
    const staged = inspect({ store }, { detail: 'assets', assetId: 'stag' })
    const duplicate = await workshop.ingest(
      { action: 'inline', media: 'image', data: Buffer.from(await png.arrayBuffer()).toString('base64') },
      { actor: 'agent', expectedProjectId: doc.id, expectedRevision: doc.revision },
    )
    expect(duplicate).toMatchObject({ reused: 1, assets: [{ id: 'tile', licenses: ['original'] }] })
    expect(broad).toMatchObject({
      assets: {
        items: [
          { id: 'tile', licenses: ['original'] },
          { id: 'stag', licenses: ['CC0-1.0', 'unknown'] },
        ],
      },
    })
    expect(first).toMatchObject({
      asset: {
        licenses: ['original'],
        sources: { items: [{ title: 'A' }, { title: 'B' }], total: 3, nextOffset: 2 },
      },
    })
    expect(second).toMatchObject({
      asset: { sources: { items: [{ title: 'C' }], total: 3, nextOffset: null } },
    })
    expect(staged).toMatchObject({
      asset: {
        sources: {
          items: [
            { verified: true, provider: 'Quaternius', evidence: expect.stringMatching(/^https:/) },
            { verified: false },
          ],
        },
      },
    })
    expect(JSON.stringify({ broad, first, second, staged, duplicate })).not.toMatch(
      /internal-order|confidential|private invoice|token=secret/,
    )
    expect(store.getSnapshot().assets![0].sources).toEqual(sources)
  })
  it('embeds only reviewed dependencies in an independently decoded image-only GLB and ignores maps for collision', async () => {
    const pool = new AssetPool()
    const image = await pool.register(fixture(), 'Linen', { id: 'linen' })
    const source = {
      ...unrestricted(image.name, image.hash),
      evidence: 'unpublished contract',
      license: 'CC0-1.0' as const,
    }
    const doc = scene({ ...image, sources: [source] })
    const body = (await createImageBitmap(pool.blob(image))) as unknown as { data: Uint8Array }
    const map = new T.DataTexture(new Uint8Array(body.data), image.width, image.height)
    const mesh = new T.Mesh(new T.BoxGeometry(10, 6, 3), new T.MeshStandardMaterial({ map }))
    const root = new T.Group()
    root.userData.kineticId = 'plate'
    root.add(mesh)
    const snap = snapshot({ root, parts: new Map([['plate', { solid: mesh }]]) } as unknown as Assembly)
    const write = (d: SceneDocument, profile: 'static' | 'collision') =>
      runExport(
        { doc: d, source: snap, options: settings(d, { profile }), time: 0, legacy: profile === 'static' },
        signal(),
      )
    const { blob } = await write(doc, 'static')
    const reloaded = await new GLTFLoader().parseAsync(await blob.arrayBuffer(), '')
    const rights = reloaded.scene.userData.kineticLiving
    expect(rights.provenance).toEqual(JSON.parse(JSON.stringify(deliveryReview(doc, 'model').manifest)))
    expect(rights.credits).toContain('A. Artist')
    expect(JSON.stringify(rights)).not.toContain('unpublished contract')
    const denied = scene({ ...image, sources: [{ ...source, allowed: [] }] })
    await expect(write(denied, 'static')).rejects.toThrow(/permission/)
    const collision = await write(denied, 'collision')
    const collider = await new GLTFLoader().parseAsync(await collision.blob.arrayBuffer(), '')
    expect(collider.scene.userData.kineticLiving).toBeUndefined()
    map.dispose()
    mesh.material.dispose()
    mesh.geometry.dispose()
  })
})
