import { invalid, SceneError } from '../core/errors'
import {
  isAudio,
  type ProjectAsset,
  type AudioAsset,
  type ImageAsset,
  type SceneDocument,
} from '../core/schema'
import { assertAssetBudget, assertImageSize, MAX_ASSETS } from './limits'
import { decodeImage, inspectBytes, type ImageDataRecord } from './image'
import { AudioSamples, inspectAudio, type AudioDataRecord } from './audio'
import type { ModelAsset, ModelRecord, ModelSource } from '../living/assets/schema'
import { mediaSourcesSchema, type MediaSource } from '../living/assets/schema'
import { inspectModel, equivalentInfo } from '../living/assets/stage'
import { localSource } from '../living/assets/rights'
import { candidateSource, verifiedCandidate } from '../living/assets/catalog'

type Manifest = Pick<SceneDocument, 'assets'>
type AssetRecord = ImageDataRecord | AudioDataRecord | ModelRecord

function checkRecord(asset: ProjectAsset, record?: AssetRecord): AssetRecord {
  const kind = isAudio(asset) ? 'recording' : 'model' in asset ? 'model' : 'image'
  if (!record)
    throw new SceneError(
      'not_found',
      `Missing ${kind} “${asset.name}” (${asset.id}). Reopen the portable project or a recovery copy.`,
    )
  if (
    record.hash !== asset.hash ||
    record.blob.size !== asset.size ||
    record.mime !== asset.mime ||
    ('model' in asset
      ? !('model' in record) || !equivalentInfo(asset.model, record.model)
      : isAudio(asset)
        ? !('duration' in record) ||
          record.duration !== asset.duration ||
          record.channels !== asset.channels ||
          record.sampleRate !== asset.sampleRate
        : !('width' in record) || record.width !== asset.width || record.height !== asset.height)
  ) {
    invalid(`The ${kind} “${asset.name}” does not match its saved format, metadata, size or content hash.`)
  }
  return record
}

interface RegisterOptions {
  id?: string
  signal?: AbortSignal
}

type MediaOptions = RegisterOptions & { sources?: readonly MediaSource[] }

function mediaRights(hash: string, input: MediaOptions['sources']) {
  if (!input) return {}
  const sources = mediaSourcesSchema.parse(input)
  if (sources.some((s) => s.originalHash !== hash && !s.derivatives.includes(hash)))
    invalid('Media content differs from its declared source. Check the original or derivative digest.')
  return { sources }
}

type Inspected = Awaited<ReturnType<typeof inspectBytes>>

/** Reading headers, checking PNG chunk CRCs and copying several megabytes can
 * span multiple frames. The serial queue allows at most one validation worker. */
function inspect(input: Blob, signal?: AbortSignal): Promise<Inspected> {
  signal?.throwIfAborted()
  assertImageSize(input.size)
  if (input.size < 512 * 1024 || typeof Worker === 'undefined') return inspectBytes(input, signal)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./image.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Kinetic image import',
    })
    const stop = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      worker.terminate()
    }
    const fail = (reason: unknown) => {
      stop()
      reject(reason)
    }
    const cancel = () => fail(signal?.reason)
    const timer = setTimeout(() => fail(Error('Image validation timed out. Try a smaller image.')), 20_000)
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = () =>
      fail(Error('Could not read the image. Choose a valid PNG, JPEG or WebP.'))
    worker.onmessage = ({ data }: MessageEvent<Inspected | { error: string }>) => {
      if ('error' in data) fail(new SceneError('invalid', data.error))
      else {
        stop()
        resolve(data)
      }
    }
    try {
      worker.postMessage(input)
    } catch (error) {
      fail(error)
    }
  })
}

/** Byte ownership follows the immutable registrations and manifest arrays held
 * by the store, undo/redo stacks and in-flight work. The lookup index alone
 * cannot keep a blob alive. Persisted copies have separate IndexedDB ownership. */
export class AssetPool {
  private owners = new WeakMap<object, readonly AssetRecord[]>()
  private records = new Map<string, WeakRef<AssetRecord>>()
  private audio = new AudioSamples()
  private cleanup = new FinalizationRegistry<string>((hash) => {
    if (!this.records.get(hash)?.deref()) {
      this.records.delete(hash)
      this.audio.forget(hash)
    }
  })
  private serial: Promise<void> = Promise.resolve()
  private queued = 0

  private own(record: AssetRecord) {
    const prior = this.records.get(record.hash)?.deref()
    if (prior) return prior
    this.records.set(record.hash, new WeakRef(record))
    this.cleanup.register(record, record.hash)
    return record
  }

  // At most one full-resolution bitmap or recording is decoded at a time.
  private enqueue<T>(job: () => Promise<T>) {
    if (this.queued >= MAX_ASSETS)
      throw new SceneError('invalid', 'Too many assets queued. Wait for the current import to finish.')
    this.queued++
    const next = this.serial.then(job).finally(() => {
      this.queued--
    })
    this.serial = next.then(
      () => {},
      () => {},
    )
    return next
  }

  async register(input: Blob, name: string, { id, signal, sources }: MediaOptions = {}): Promise<ImageAsset> {
    return this.enqueue(async () => {
      const verified = await inspect(input, signal)
      const record = this.records.get(verified.hash)?.deref() ?? (await decodeImage(verified, signal))
      if (!('width' in record)) invalid('Choose an image for a texture.')
      signal?.throwIfAborted()
      const asset: ImageAsset = Object.freeze({
        id: id ?? crypto.randomUUID(),
        name: name.split(/[\\/]/).at(-1)?.trim().slice(0, 128) || 'Image',
        hash: record.hash,
        size: record.blob.size,
        mime: record.mime,
        width: record.width,
        height: record.height,
        ...mediaRights(record.hash, sources),
      })
      this.owners.set(asset, [this.own(record)])
      return asset
    })
  }

  async registerAudio(
    input: Blob,
    name: string,
    { id, signal, sources }: MediaOptions = {},
  ): Promise<AudioAsset> {
    return this.enqueue(async () => {
      const record = await inspectAudio(input, signal)
      const { blob, ...metadata } = record
      await this.audio.load(record, signal)
      signal?.throwIfAborted()
      const asset: AudioAsset = Object.freeze({
        ...metadata,
        ...mediaRights(record.hash, sources),
        id: id ?? crypto.randomUUID(),
        name: name.split(/[\\/]/).at(-1)?.trim().slice(0, 128) || 'Recording',
        size: blob.size,
      })
      this.owners.set(asset, [this.own(record)])
      return asset
    })
  }

  get decodedAudioBytes() {
    return this.audio.byteLength
  }

  async registerModel(
    input: Blob,
    name: string,
    {
      id,
      signal,
      companions,
      source,
    }: RegisterOptions & { companions?: readonly File[]; source?: ModelSource } = {},
  ): Promise<ModelAsset> {
    return this.enqueue(async () => {
      const verified = await inspectModel(input, companions, signal)
      signal?.throwIfAborted()
      const { blob, ...metadata } = verified
      const title = name.split(/[\\/]/).at(-1)?.trim().slice(0, 128) || 'Model'
      if (
        source &&
        source.originalHash !== metadata.model.files[0].hash &&
        !source.derivatives.includes(metadata.hash)
      )
        invalid(
          'Model content differs from its pinned source. Keep the existing asset and review the new file.',
        )
      const asset: ModelAsset = Object.freeze({
        ...metadata,
        id: id ?? crypto.randomUUID(),
        name: title,
        size: blob.size,
        sources: [source ?? localSource(title, metadata.model.files[0].hash)],
      })
      const owner = [this.own(verified)]
      this.owners.set(asset, owner)
      // Source and licence edits create a new asset wrapper during preflight.
      // Keep bytes alive while the shared measured metadata is still in use.
      this.owners.set(asset.model, owner)
      return asset
    })
  }

  /** Files from a picker or transfer have no authority over their own
   * provenance. Only an exact byte match inherits a reviewed declaration. */
  async registerUploadedModel(
    input: Blob,
    name: string,
    opts: RegisterOptions & { companions?: readonly File[] } = {},
  ): Promise<ModelAsset> {
    const asset = await this.registerModel(input, name, opts)
    const item = verifiedCandidate(asset)
    if (!item) return asset
    const verified = Object.freeze({ ...asset, sources: [candidateSource(item)] })
    this.owners.set(verified, this.owners.get(asset)!)
    return verified
  }

  /** Shared 48 kHz mono PCM. Treat as read-only and copy before transferring. */
  async samples(asset: AudioAsset, signal?: AbortSignal): Promise<Float32Array> {
    signal?.throwIfAborted()
    const record = checkRecord(asset, this.records.get(asset.hash)?.deref())
    if (!('duration' in record)) invalid('Choose an audio recording.')
    return this.audio.get(asset.hash) ?? this.enqueue(() => this.audio.load(record, signal))
  }

  /** Unmixed 48 kHz channels for analysis. A mono file returns one shared array. */
  async stereo(asset: AudioAsset, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const record = checkRecord(asset, this.records.get(asset.hash)?.deref())
    if (!('duration' in record)) invalid('Choose an audio recording.')
    return this.enqueue(() => this.audio.stereo(record, signal))
  }

  /** For loading saved or packaged documents. Re-hash every payload, including
   * cache hits. Publish only after all asset metadata and bytes agree. */
  async hydrate(doc: Manifest, blobs: readonly (Blob | undefined)[], signal?: AbortSignal): Promise<void> {
    const assets = doc.assets ?? []
    assertAssetBudget(assets)
    if (blobs.length !== assets.length) invalid('The number of asset payloads does not match the project.')
    signal?.throwIfAborted()
    if (!assets.length) return
    await this.enqueue(async () => {
      const records: AssetRecord[] = []
      for (const [index, asset] of assets.entries()) {
        const input = blobs[index]
        if (!input)
          throw new SceneError(
            'not_found',
            `Missing saved bytes for “${asset.name}”. Try a recovery copy or a portable project.`,
          )
        if (input.size !== asset.size) invalid(`Incorrect payload size for “${asset.name}”.`)
        if ('model' in asset) {
          const record = await inspectModel(input, undefined, signal)
          records.push(checkRecord(asset, record))
          continue
        }
        if (isAudio(asset)) {
          const record = await inspectAudio(input, signal)
          if (record.hash !== asset.hash)
            invalid(`Content hash mismatch for “${asset.name}”. The recording has changed or is damaged.`)
          records.push(checkRecord(asset, record))
          continue
        }
        const verified = await inspect(input, signal)
        if (verified.hash !== asset.hash)
          invalid(`Content hash mismatch for “${asset.name}”. The image has changed or is damaged.`)
        const record = this.records.get(asset.hash)?.deref() ?? (await decodeImage(verified, signal))
        records.push(checkRecord(asset, record))
      }
      // Check every payload before filling the sample cache. A failed
      // package must not leave decoded audio with no registered owner.
      try {
        for (const record of records) if ('duration' in record) await this.audio.load(record, signal)
        signal?.throwIfAborted()
      } catch (error) {
        for (const record of records)
          if ('duration' in record && !this.records.get(record.hash)?.deref()) this.audio.forget(record.hash)
        throw error
      }
      this.owners.set(
        assets,
        records.map((record) => this.own(record)),
      )
    })
  }

  /** Call before awaiting assembly preparation. Schema parsing clones metadata,
   * so each new manifest array must be associated with the same verified bytes. */
  bind(doc: Manifest) {
    if (!doc.assets?.length || this.owners.has(doc.assets)) return
    assertAssetBudget(doc.assets)
    this.owners.set(
      doc.assets,
      doc.assets.map((asset) => checkRecord(asset, this.records.get(asset.hash)?.deref())),
    )
  }

  blob(asset: ProjectAsset): Blob {
    return checkRecord(asset, this.records.get(asset.hash)?.deref()).blob
  }

  read = async (asset: ImageAsset, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    return this.blob(asset)
  }
}
