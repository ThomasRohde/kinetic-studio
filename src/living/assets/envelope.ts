import { invalid } from '../../core/errors'
import { MODEL_MAX_BYTES, MODEL_MAX_FILES, type ModelAsset, type ModelInfo } from './schema'

export const encoding = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
export const GLTF = 0x46546c67
export const JSON_CHUNK = 0x4e4f534a
export const BIN = 0x004e4942
const PACK = 0x464c474b // KGLF, inside one existing .kinetic asset record
const maxText = 8 * 1024 ** 2
const maxTable = 32768

type Part = { name: string; bytes: ArrayBuffer }
export interface ModelInput {
  blob: Blob
  hash: string
  mime: ModelAsset['mime']
  files: ModelInfo['files']
  json: unknown
  binary?: ArrayBuffer
  dependencies: Map<string, ArrayBuffer>
}
async function digest(bytes: ArrayBuffer) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}
function readJson(input: ArrayBuffer): unknown {
  if (!input.byteLength || input.byteLength > maxText)
    invalid('Keep model JSON within 8 MiB. Prefer GLB to large data URIs.')
  // Bound allocation before JSON.parse, including pathological arrays of
  // empty containers. Punctuation inside strings and escapes is just text.
  const bytes = new Uint8Array(input)
  let quoted = false,
    depth = 0,
    structure = 0
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]
    if (quoted) {
      if (c === 92) i++
      else if (c === 34) quoted = false
    } else if (c === 34) quoted = true
    else if (c === 91 || c === 123) {
      if (++depth > 32) invalid('Model JSON exceeds 32 levels of nesting.')
      structure++
    } else if (c === 93 || c === 125) depth--
    else if (c === 44) structure++
    if (structure > 1_000_000) invalid('Model JSON exceeds the structure budget.')
  }
  try {
    return JSON.parse(decoder.decode(input))
  } catch {
    return invalid('The model must contain valid UTF-8 glTF 2.0 JSON.')
  }
}

export function companionName(path: unknown, uri = false) {
  if (typeof path !== 'string' || path.length > 768) invalid('Expected a local companion file name.')
  let name: string
  try {
    name = uri ? decodeURIComponent(path) : path
  } catch {
    return invalid('Malformed glTF resource URI.')
  }
  if (
    !name ||
    name.length > 256 ||
    /[:\\?#%\u0000-\u001f]/.test(name) ||
    name.split('/').some((s) => !s || s.trim() !== s || s === '.' || s === '..')
  )
    invalid('Use relative companion names without traversal, schemes, query strings or backslashes.')
  return name
}
export function checkInput(input: Blob, companions: readonly File[] = []) {
  if (companions.length >= MODEL_MAX_FILES) invalid('Supply a model with at most 31 companions.')
  if (
    !input.size ||
    companions.some((f) => !f.size) ||
    input.size + companions.reduce((n, f) => n + f.size, 0) > MODEL_MAX_BYTES
  )
    invalid('Choose a non-empty GLB or glTF and dependencies totalling at most 32 MiB.')
}
export function packModelFiles(parts: { name: string; bytes: ArrayBuffer | Blob }[]) {
  const table = encoding.encode(
    JSON.stringify(
      parts.map((p) => [companionName(p.name), p.bytes instanceof Blob ? p.bytes.size : p.bytes.byteLength]),
    ),
  )
  if (table.length > maxTable) invalid('Companion path table exceeds the storage budget.')
  const header = new DataView(new ArrayBuffer(12))
  header.setUint32(0, PACK, true)
  header.setUint32(4, 1, true)
  header.setUint32(8, table.length, true)
  return new Blob([header.buffer, table, ...parts.map((p) => p.bytes)], {
    type: 'application/vnd.kinetic.gltf',
  })
}
function unpack(bytes: ArrayBuffer): Part[] {
  const header = new DataView(bytes)
  if (header.byteLength < 12 || header.getUint32(4, true) !== 1) invalid('Unsupported model bundle version.')
  const size = header.getUint32(8, true)
  if (!size || size > maxTable || size + 12 > bytes.byteLength) invalid('Damaged model dependency table.')
  const entries = readJson(bytes.slice(12, 12 + size))
  if (!Array.isArray(entries) || entries.length < 2 || entries.length > MODEL_MAX_FILES)
    invalid('Expected a model with 1–31 dependencies.')
  let cursor = 12 + size
  const files = entries.map((e) => {
    if (
      !Array.isArray(e) ||
      e.length !== 2 ||
      !Number.isSafeInteger(e[1]) ||
      e[1] < 1 ||
      cursor + e[1] > bytes.byteLength
    )
      invalid('Incomplete model bundle payload.')
    const start = cursor
    cursor += e[1]
    return { name: companionName(e[0]), bytes: bytes.slice(start, cursor) }
  })
  if (cursor !== bytes.byteLength) invalid('Unexpected trailing model dependency data.')
  return files
}

function openGlb(bytes: ArrayBuffer) {
  const b = new DataView(bytes)
  if (b.byteLength < 20 || b.getUint32(4, true) !== 2 || b.getUint32(8, true) !== bytes.byteLength)
    invalid('Expected a complete GLB 2.0 file. Check its header and byte length.')
  let json: unknown, binary: ArrayBuffer | undefined
  for (let offset = 12; offset < b.byteLength;) {
    if (offset + 8 > b.byteLength) invalid('Truncated GLB chunk header.')
    const n = b.getUint32(offset, true),
      kind = b.getUint32(offset + 4, true)
    if (!n || n % 4 || offset + 8 + n > b.byteLength) invalid('Invalid GLB chunk length or alignment.')
    if (offset === 12 && kind === JSON_CHUNK) json = readJson(bytes.slice(20, 20 + n))
    else if (offset > 12 && kind === BIN && !binary) binary = bytes.slice(offset + 8, offset + 8 + n)
    else invalid('Expected JSON first and at most one binary GLB chunk.')
    offset += 8 + n
  }
  return { json, binary }
}

// The original GLB/glTF is byte-for-byte unchanged. For explicit companion
// inputs retain the supplied originals in a deterministic, uncompressed table.
// No archive paths ever become filesystem or network requests.
export async function readModelInput(input: Blob, companions: readonly File[] = []): Promise<ModelInput> {
  checkInput(input, companions)
  const source = await input.arrayBuffer()
  if (source.byteLength < 4) invalid('Truncated model file.')
  const kind = new DataView(source).getUint32(0, true)
  const bundled = kind === PACK
  if (bundled && companions.length) invalid('Do not nest model bundles.')
  const modelName = kind === GLTF ? 'model.glb' : 'model.gltf'
  const parts = bundled ? unpack(source) : [{ name: modelName, bytes: source }]
  if (!bundled) {
    for (const f of [...companions].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      parts.push({ name: companionName(f.name), bytes: await f.arrayBuffer() })
    }
  }
  const main = parts[0].bytes
  if (main.byteLength < 4) invalid('Truncated model payload.')
  const glb = new DataView(main).getUint32(0, true) === GLTF
  if (parts[0].name !== (glb ? 'model.glb' : 'model.gltf'))
    invalid('The first bundle entry must be the model.')
  const dependencies = new Map<string, ArrayBuffer>()
  for (const p of parts.slice(1)) {
    if (dependencies.has(p.name))
      invalid('Duplicate companion name. Supply unambiguous texture and buffer files.')
    dependencies.set(p.name, p.bytes)
  }
  const files = await Promise.all(
    parts.map(async (p) => ({ name: p.name, hash: await digest(p.bytes), size: p.bytes.byteLength })),
  )
  const mime = dependencies.size
    ? 'application/vnd.kinetic.gltf'
    : glb
      ? 'model/gltf-binary'
      : 'model/gltf+json'
  const blob = companions.length ? packModelFiles(parts) : new Blob([source], { type: mime })
  checkInput(blob)
  const hash = dependencies.size
    ? await digest(companions.length ? await blob.arrayBuffer() : source)
    : files[0].hash
  const payload = glb ? openGlb(main) : { json: readJson(main) }
  return { ...payload, files, dependencies, mime, hash, blob }
}

export function materialize(json: unknown, chunks: Uint8Array[], binaryLength: number) {
  const text = encoding.encode(JSON.stringify(json))
  const length = (text.length + 3) & ~3
  const bytes = new ArrayBuffer(28 + length + binaryLength)
  const view = new DataView(bytes)
  view.setUint32(0, GLTF, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, bytes.byteLength, true)
  view.setUint32(12, length, true)
  view.setUint32(16, JSON_CHUNK, true)
  const data = new Uint8Array(bytes)
  data.set(text, 20)
  data.fill(32, 20 + text.length, 20 + length)
  view.setUint32(20 + length, binaryLength, true)
  view.setUint32(24 + length, BIN, true)
  let cursor = 28 + length
  for (const chunk of chunks) {
    data.set(chunk, cursor)
    cursor += (chunk.length + 3) & ~3
  }
  return bytes
}
