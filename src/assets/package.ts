import { parseDocument, serializeDocument } from '../core/document'
import { invalid } from '../core/errors'
import { MAX_DOCUMENT_BYTES, type SceneDocument } from '../core/schema'
import { assertAssetBudget, MAX_TOTAL_ASSET_BYTES } from './limits'
import type { AssetPool } from './pool'

// Fixed-width envelope followed by UTF-8 JSON and exactly one uncompressed
// binary payload per manifest entry, in order. No archive paths or extraction.
const magic = 'KINETIC\0'
const headerSize = 16
const packageVersion = 1
const maxPackageBytes = headerSize + MAX_DOCUMENT_BYTES + MAX_TOTAL_ASSET_BYTES

export function exportProject(
  doc: SceneDocument,
  pool: AssetPool,
): { blob: Blob; ext: 'kinetic.json' | 'kinetic' } {
  assertAssetBudget(doc.assets)
  const json = new Blob([serializeDocument(doc)], { type: 'application/json' })
  if (json.size > MAX_DOCUMENT_BYTES) invalid('Project document exceeds 16 MiB.')
  if (!doc.assets?.length) return { blob: json, ext: 'kinetic.json' }
  const header = new DataView(new ArrayBuffer(headerSize))
  for (let i = 0; i < magic.length; i++) header.setUint8(i, magic.charCodeAt(i))
  header.setUint32(8, packageVersion, true)
  header.setUint32(12, json.size, true)
  const payloads = doc.assets.map((asset) => pool.blob(asset))
  return {
    blob: new Blob([header.buffer, json, ...payloads], { type: 'application/octet-stream' }),
    ext: 'kinetic',
  }
}

async function readScene(blob: Blob, signal?: AbortSignal) {
  if (!blob.size || blob.size > MAX_DOCUMENT_BYTES)
    invalid('Choose a non-empty project document up to 16 MiB.')
  const bytes = await blob.arrayBuffer()
  signal?.throwIfAborted()
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return invalid('Expected a UTF-8 JSON project or a .kinetic project package.')
  }
  return parseDocument(text)
}

/** Loading is side-effect free for the active scene and durable storage. The
 * caller still stages geometry and commits the replacement in the scene store. */
export async function importProject(
  file: Blob,
  pool: AssetPool,
  signal?: AbortSignal,
): Promise<SceneDocument> {
  signal?.throwIfAborted()
  if (file.size > maxPackageBytes)
    invalid('Project package exceeds the 16 MiB document and 48 MiB asset budgets.')
  const header = new DataView(await file.slice(0, headerSize).arrayBuffer())
  signal?.throwIfAborted()
  const signature = String.fromCharCode(
    ...new Uint8Array(header.buffer, 0, Math.min(magic.length, header.byteLength)),
  )
  if (signature !== magic) {
    const doc = await readScene(file, signal)
    if (doc.assets?.length)
      invalid('This JSON file has asset references without their data. Open the complete .kinetic package.')
    return doc
  }
  if (header.byteLength !== headerSize) invalid('Incomplete .kinetic package header.')
  const version = header.getUint32(8, true)
  if (version !== packageVersion) invalid(`Unsupported .kinetic package version ${version}.`)
  const length = header.getUint32(12, true)
  if (!length || length > MAX_DOCUMENT_BYTES || length > file.size - headerSize)
    invalid('Invalid project document length in the package header.')
  const doc = await readScene(file.slice(headerSize, headerSize + length), signal)
  assertAssetBudget(doc.assets)
  if (!doc.assets?.length)
    invalid('The package contains no asset manifest. Use .kinetic.json for projects without assets.')
  let offset = headerSize + length
  const payloads = doc.assets.map((asset) => {
    const start = offset
    offset += asset.size
    if (offset > file.size) invalid(`The package ends before “${asset.name}” is complete.`)
    return file.slice(start, offset, asset.mime)
  })
  if (offset !== file.size) invalid('Unexpected trailing data after the last asset in this package.')
  await pool.hydrate(doc, payloads, signal)
  signal?.throwIfAborted()
  return doc
}
