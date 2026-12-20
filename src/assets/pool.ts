import { invalid, SceneError } from '../core/errors'
import type { ImageAsset, SceneDocument } from '../core/schema'
import { assertAssetBudget, assertImageSize, MAX_ASSETS } from './limits'
import { decodeImage, inspectBytes, type ImageDataRecord } from './image'

type Manifest = Pick<SceneDocument, 'assets'>

function checkRecord(asset: ImageAsset, record?: ImageDataRecord): ImageDataRecord {
  if (!record)
    throw new SceneError(
      'not_found',
      `Missing image “${asset.name}” (${asset.id}). Reopen the portable project or a recovery copy.`,
    )
  if (
    record.hash !== asset.hash ||
    record.blob.size !== asset.size ||
    record.mime !== asset.mime ||
    record.width !== asset.width ||
    record.height !== asset.height
  ) {
    invalid(`Image “${asset.name}” does not match its saved format, dimensions, size or content hash.`)
  }
  return record
}

interface RegisterOptions {
  id?: string
  signal?: AbortSignal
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
  private owners = new WeakMap<object, readonly ImageDataRecord[]>()
  private records = new Map<string, WeakRef<ImageDataRecord>>()
  private cleanup = new FinalizationRegistry<string>((hash) => {
    if (!this.records.get(hash)?.deref()) this.records.delete(hash)
  })
  private serial: Promise<void> = Promise.resolve()
  private queued = 0

  private own(record: ImageDataRecord) {
    const prior = this.records.get(record.hash)?.deref()
    if (prior) return prior
    this.records.set(record.hash, new WeakRef(record))
    this.cleanup.register(record, record.hash)
    return record
  }

  // At most one full-resolution bitmap is being validated at a time.
  private enqueue<T>(job: () => Promise<T>) {
    if (this.queued >= MAX_ASSETS)
      throw new SceneError('invalid', 'Too many images queued. Wait for the current import to finish.')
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

  async register(input: Blob, name: string, { id, signal }: RegisterOptions = {}): Promise<ImageAsset> {
    return this.enqueue(async () => {
      const verified = await inspect(input, signal)
      const record = this.records.get(verified.hash)?.deref() ?? (await decodeImage(verified, signal))
      signal?.throwIfAborted()
      const asset: ImageAsset = Object.freeze({
        id: id ?? crypto.randomUUID(),
        name: name.split(/[\\/]/).at(-1)?.trim().slice(0, 128) || 'Image',
        hash: record.hash,
        size: record.blob.size,
        mime: record.mime,
        width: record.width,
        height: record.height,
      })
      this.owners.set(asset, [this.own(record)])
      return asset
    })
  }

  /** For loading saved or packaged documents. Re-hash every payload, including
   * cache hits. Publish only after all image metadata and bytes agree. */
  async hydrate(doc: Manifest, blobs: readonly (Blob | undefined)[], signal?: AbortSignal): Promise<void> {
    const assets = doc.assets ?? []
    assertAssetBudget(assets)
    if (blobs.length !== assets.length) invalid('The number of image payloads does not match the project.')
    signal?.throwIfAborted()
    if (!assets.length) return
    await this.enqueue(async () => {
      const records: ImageDataRecord[] = []
      for (const [index, asset] of assets.entries()) {
        const input = blobs[index]
        if (!input)
          throw new SceneError(
            'not_found',
            `Missing saved bytes for “${asset.name}”. Try a recovery copy or a portable project.`,
          )
        if (input.size !== asset.size) invalid(`Incorrect payload size for “${asset.name}”.`)
        const verified = await inspect(input, signal)
        if (verified.hash !== asset.hash)
          invalid(`Content hash mismatch for “${asset.name}”. The image has changed or is damaged.`)
        const record = this.records.get(asset.hash)?.deref() ?? (await decodeImage(verified, signal))
        records.push(checkRecord(asset, record))
      }
      signal?.throwIfAborted()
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

  blob(asset: ImageAsset): Blob {
    return checkRecord(asset, this.records.get(asset.hash)?.deref()).blob
  }

  read = async (asset: ImageAsset, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    return this.blob(asset)
  }
}
