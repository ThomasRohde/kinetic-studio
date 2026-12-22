import { invalid } from '../core/errors'
import type { SceneDocument, ProjectAsset } from '../core/schema'
import { packModelFiles } from '../living/assets/envelope'
import { MAX_ASSETS, MAX_TOTAL_ASSET_BYTES, assertAssetBudget } from './limits'
import type { AssetPool } from './pool'

type Snapshot = { doc: SceneDocument; blobs: readonly (Blob | undefined)[] }
export type Recovery = {
  doc: SceneDocument
  payloads: ReadonlyMap<string, Blob>
  parts: ReadonlyMap<string, Blob>
}

export function originals(asset: ProjectAsset) {
  return 'model' in asset && asset.mime === 'application/vnd.kinetic.gltf'
    ? asset.model.files
    : [{ name: asset.name, size: asset.size, hash: asset.hash }]
}

async function digest(blob: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const sha = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  signal?.throwIfAborted()
  return Array.from(new Uint8Array(sha), (n) => n.toString(16).padStart(2, '0')).join('')
}

/** Hash only declared ranges. A bad payload cannot donate a different
 * source or modify the declaration of a neighbouring asset. */
export async function scan({ doc, blobs }: Snapshot, signal?: AbortSignal): Promise<Recovery> {
  signal?.throwIfAborted()
  assertAssetBudget(doc.assets)
  const payloads = new Map<string, Blob>()
  const parts = new Map<string, Blob>()
  for (const [i, asset] of (doc.assets ?? []).entries()) {
    const files = originals(asset)
    if (files.some((p) => !p.size) || files.reduce((n, p) => n + p.size, 0) > asset.size)
      invalid('The original file table for “' + asset.name + '” is inconsistent. Open another copy.')
    const blob = blobs[i]
    if (!(blob instanceof Blob)) continue
    if (blob.size === asset.size && (await digest(blob, signal)) === asset.hash) {
      payloads.set(asset.hash, blob)
      continue
    }
    if (files.length < 2) continue
    // KGLF stores the name table first, then the originals in manifest
    // order. Compute the ranges from the saved sizes even if the table
    // itself was damaged. Require independent and whole-payload hashes.
    let cursor = asset.size - files.reduce((total, f) => total + f.size, 0)
    for (const f of files) {
      if (cursor + f.size > blob.size) break
      const part = blob.slice(cursor, cursor + f.size)
      if ((await digest(part, signal)) === f.hash) parts.set(f.hash, part)
      cursor += f.size
    }
  }
  return rebuild(doc, parts, payloads, signal)
}

export function needs(plan: Recovery) {
  return (plan.doc.assets ?? []).flatMap((asset) =>
    plan.payloads.has(asset.hash)
      ? []
      : originals(asset)
          .filter((f) => !plan.parts.has(f.hash))
          .map((f) => ({ ...f, assetId: asset.id })),
  )
}

/** Keep only explicitly supplied matching bytes. glTF companion names
 * come from the original validated table, never from a path on disk. */
export async function relink(
  plan: Recovery,
  files: readonly Blob[],
  signal?: AbortSignal,
): Promise<Recovery> {
  signal?.throwIfAborted()
  if (
    !files.length ||
    files.length > MAX_ASSETS ||
    files.reduce((n, p) => n + p.size, 0) > MAX_TOTAL_ASSET_BYTES
  )
    invalid('Choose up to 64 originals and 48 MiB at a time.')
  const missing = new Map(needs(plan).map((f) => [f.hash, f.size]))
  const sizes = new Set(missing.values())
  const parts = new Map(plan.parts)
  const payloads = new Map(plan.payloads)
  for (const file of files) {
    if (!sizes.has(file.size)) continue
    const hash = await digest(file, signal)
    if (missing.get(hash) === file.size) parts.set(hash, file)
  }
  if (parts.size === plan.parts.size)
    invalid(
      'No matching originals. Check the SHA-256 and size. A renamed file is fine, an edited one has different bytes.',
    )
  return rebuild(plan.doc, parts, payloads, signal)
}

async function rebuild(
  doc: SceneDocument,
  parts: Map<string, Blob>,
  payloads: Map<string, Blob>,
  signal?: AbortSignal,
): Promise<Recovery> {
  for (const a of doc.assets ?? []) {
    if (payloads.has(a.hash)) continue
    const items = originals(a)
    if (!items.every((f) => parts.has(f.hash))) continue
    const blob =
      items.length === 1
        ? parts.get(items[0].hash)!
        : packModelFiles(items.map((f) => ({ name: f.name, bytes: parts.get(f.hash)! })))
    if (blob.size !== a.size || (await digest(blob, signal)) !== a.hash)
      invalid('Cannot rebuild the original dependency table for “' + a.name + '”. Open another copy.')
    payloads.set(a.hash, blob.slice(0, blob.size, a.mime))
  }
  return { doc, parts, payloads }
}

export async function recover(plan: Recovery, pool: AssetPool, signal?: AbortSignal): Promise<SceneDocument> {
  signal?.throwIfAborted()
  const { doc, payloads } = plan
  if (needs(plan).length) invalid('Choose the remaining original files before opening a copy.')
  // Re-run normal decoder, hash and manifest validation before exposing
  // any bytes to rendering. Never adopt the damaged project's identity.
  await pool.hydrate(
    doc,
    (doc.assets ?? []).map((a) => payloads.get(a.hash)),
    signal,
  )
  signal?.throwIfAborted()
  return { ...doc, id: crypto.randomUUID(), revision: 0, name: doc.name.slice(0, 112) + ' · Recovered' }
}
