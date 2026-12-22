import { invalid } from '../../core/errors'
import { inspectImage } from '../../assets/image'
import {
  MODEL_MAX_PIXELS,
  MODEL_MAX_TEXTURES,
  MODEL_MAX_BYTES,
  MODEL_MAX_FILES,
  MODEL_MAX_NODES,
  MODEL_MAX_BONES,
  MODEL_MAX_CLIPS,
  MODEL_MAX_SCENES,
  MODEL_MAX_MATERIALS,
  MODEL_MAX_TRACKS,
  MODEL_MAX_MORPHS,
} from './schema'
import { companionName, type ModelInput } from './envelope'

// Validated at this boundary. Do not retain extras, extension-defined URI
// handlers, unknown attributes or property paths on the renderer side.
export type Row = Record<string, any>
export function object(value: unknown, label: string): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('Expected an object for ' + label + '.')
  return value as Row
}
export function array(input: unknown, max: number, label: string, required = false): any[] {
  if (input === undefined && !required) return []
  if (!Array.isArray(input) || input.length > max || (required && !input.length))
    invalid(label + ' must be an array of ' + (required ? '1' : '0') + '–' + max + ' entries.')
  return input
}
export function integer(value: unknown, max: number, label: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    invalid('Invalid ' + label + '. Expected an integer from ' + min + ' to ' + max + '.')
  return value
}
export function get<T>(rows: T[], index: unknown, label: string): T {
  return rows[integer(index, rows.length - 1, label)]
}
export function label(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim()
    ? value
        .replace(/[\u0000-\u001f]/g, ' ')
        .trim()
        .slice(0, 128) || fallback
    : fallback
}

const meshopt = ['EXT_meshopt_compression', 'KHR_meshopt_compression']
const basisKey = 'KHR_texture_basisu'
const dracoKey = 'KHR_draco_mesh_compression'
const permitted = new Set([
  'KHR_texture_transform',
  'KHR_mesh_quantization',
  'KHR_materials_unlit',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_sheen',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_specular',
  'KHR_materials_emissive_strength',
  'KHR_materials_dispersion',
  'KHR_materials_diffuse_roughness',
  'EXT_texture_webp',
  ...meshopt,
  basisKey,
  dracoKey,
])
const unsupported = new Set(['EXT_mesh_gpu_instancing', 'KHR_animation_pointer'])

export function clean(json: unknown) {
  const d = object(json, 'glTF')
  if (d.asset?.version !== '2.0' || (d.asset.minVersion !== undefined && d.asset.minVersion !== '2.0'))
    invalid('Expected glTF 2.0.')
  const names = array(d.extensionsUsed, 64, 'extensionsUsed')
  const required = array(d.extensionsRequired, 64, 'extensionsRequired')
  const extensions: string[] = []
  const warnings: string[] = []
  for (const name of new Set([...names, ...required])) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_]{1,128}$/.test(name)) invalid('Invalid extension name.')
    if (unsupported.has(name) || (!permitted.has(name) && required.includes(name)))
      invalid(
        'Unsupported glTF extension ' +
          name +
          '. Export uncompressed core glTF with animation baked to nodes or morph weights.',
      )
    if (!permitted.has(name)) warnings.push('Optional ' + name + ' omitted. Using the core fallback.')
    extensions.push(name)
  }
  d.extensionsUsed = extensions.filter((x) => permitted.has(x))
  // Limit declared work before a decoder, fetch or large typed array.
  const locations = new Set([
    ...array(d.buffers, MODEL_MAX_FILES, 'buffers', true),
    ...array(d.images, MODEL_MAX_TEXTURES, 'images'),
  ])
  for (const node of array(d.nodes, MODEL_MAX_NODES, 'nodes', true)) {
    // A downstream GLB may disambiguate repeated joint names. Keep the
    // original label for rig mapping, never the incoming binding or index.
    const alias = node?.extras?.sourceName,
      index = node?.extras?.sourceIndex
    if (
      typeof alias === 'string' &&
      alias.length <= 128 &&
      alias.trim() &&
      Number.isSafeInteger(index) &&
      index >= 0 &&
      index < MODEL_MAX_NODES
    )
      node.name = label(alias, node.name)
  }
  array(d.materials, MODEL_MAX_MATERIALS, 'materials')
  array(d.scenes, MODEL_MAX_SCENES, 'scenes', true)
  for (const s of array(d.skins, MODEL_MAX_BONES, 'skins'))
    array(s?.joints, MODEL_MAX_BONES, 'skin joints', true)
  let channelCount = 0,
    primitives = 0
  for (const animation of array(d.animations, MODEL_MAX_CLIPS, 'animation clips')) {
    channelCount += array(animation?.channels, MODEL_MAX_TRACKS, 'animation channels', true).length
    if (channelCount > MODEL_MAX_TRACKS) invalid('Model exceeds 8,192 animation channels.')
    array(animation?.samplers, MODEL_MAX_TRACKS, 'animation samplers', true)
  }
  for (const mesh of array(d.meshes, MODEL_MAX_NODES, 'meshes', true)) {
    const parts = array(mesh?.primitives, 1024, 'primitives', true)
    if ((primitives += parts.length) > 8192) invalid('Model exceeds 8,192 mesh primitives.')
    for (const p of parts) {
      array(p?.targets, MODEL_MAX_MORPHS, 'morph targets')
      if (Object.keys(object(p?.attributes, 'vertex attributes')).length > 32)
        invalid('Too many vertex attributes.')
    }
  }
  const lanes: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
  let decoded = 0,
    sparseBytes = 0
  for (const a of array(d.accessors, 16384, 'accessors', true)) {
    if (typeof a?.type !== 'string' || !Object.hasOwn(lanes, a.type)) invalid('Unsupported accessor shape.')
    const count = integer(a.count, 6_000_000, 'accessor count', 1)
    decoded += count * lanes[a.type] * 4
    if (decoded > 128 * 1024 ** 2) invalid('Expanded accessor data exceeds 128 MiB.')
    if (a.sparse !== undefined) {
      integer(a.sparse?.count, Math.min(count, 1_000_000), 'sparse count', 1)
      sparseBytes += count * 4
      if (sparseBytes > 32 * 1024 ** 2) invalid('Sparse lookup tables exceed 32 MiB.')
    }
  }
  let elements = 0
  function visit(value: unknown, depth: number) {
    if (depth > 32 || ++elements > 1_000_000) invalid('Model JSON exceeds the structure budget.')
    if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > 1e12))
      invalid('The model contains an invalid numeric value.')
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    const row = value as Row
    // Strip non-production metadata, including arbitrary extras that would
    // otherwise enter userData, while preserving Blender shape target names.
    const targets = row.extras?.targetNames
    delete row.extras
    if (
      Array.isArray(targets) &&
      targets.length <= 128 &&
      targets.every((t) => typeof t === 'string' && t.length <= 128)
    )
      row.extras = { targetNames: targets.map((t, i) => label(t, 'Shape ' + i)) }
    if (row.extensions !== undefined) {
      const ext = object(row.extensions, 'extension map')
      for (const key of Object.keys(ext)) {
        if (!extensions.includes(key)) invalid('Undeclared extension ' + key.slice(0, 64) + '.')
        if (!permitted.has(key)) delete ext[key]
      }
    }
    for (const key of Object.keys(row)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key) || key.length > 256)
        invalid('Unsupported metadata field.')
      if ((key === 'uri' && !locations.has(row)) || key === 'url')
        invalid(
          'Nested external references are unsupported. Supply only local image and buffer dependencies.',
        )
      visit(row[key], depth + 1)
    }
  }
  visit(d, 0)
  return { d, extensions, warnings }
}

export interface Contents {
  chunks: Uint8Array[]
  binaryLength: number
  views: DataView[]
  pixels: number
  resolution: [number, number]
  textures: number
}

// Decode before checking accessors. Compressed bytes and their expansion both
// count towards the worker's binary budget. GLTFLoader sees ordinary views.
type BufferData = { start: number; bytes?: ArrayBuffer; length: number; fallback?: string }
type Decoder = typeof import('three/addons/libs/meshopt_decoder.module.js').MeshoptDecoder
// Three's glTF exporter includes 0–3 zero alignment bytes in an embedded
// image view. Isolate that padding only at a recognized image terminator.
function imagePayload(bytes: ArrayBuffer) {
  if (bytes.byteLength % 4 || bytes.byteLength < 16) return bytes
  const view = new DataView(bytes)
  let end = bytes.byteLength
  const png = view.getUint32(0) === 0x89504e47
  const jpeg = view.getUint16(0) === 0xffd8
  const webp = view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250
  while (end > bytes.byteLength - 3 && view.getUint8(end - 1) === 0) {
    end--
    if (
      (png && view.getUint32(end - 8) === 0x49454e44 && view.getUint32(end - 4) === 0xae426082) ||
      (jpeg && view.getUint16(end - 2) === 0xffd9) ||
      (webp && view.getUint32(4, true) + 8 === end)
    )
      return bytes.slice(0, end)
  }
  return bytes
}
function unpackView(
  v: Row,
  ext: string,
  blobs: BufferData[],
  size: number,
  remaining: number,
  decoder: Decoder,
) {
  if (size > remaining)
    invalid('Meshopt expansion exceeds 32 MiB. Reduce the model or split it into smaller parts.')
  const c = object(v.extensions[ext], 'meshopt view')
  const source = get(blobs, c.buffer, 'meshopt source buffer')
  if (!source.bytes || source.fallback) invalid('Meshopt source requires real compressed bytes.')
  const offset = integer(c.byteOffset ?? 0, source.length, 'meshopt byte offset')
  const length = integer(c.byteLength, source.length - offset, 'meshopt byte length', 1)
  const width = integer(c.byteStride, 256, 'meshopt stride', 2)
  const count = integer(c.count, 6_000_000, 'meshopt count', 1)
  const mode = c.mode,
    filter = c.filter ?? 'NONE'
  if (size !== count * width || (v.byteStride !== undefined && v.byteStride !== width))
    invalid('Meshopt output size or stride disagrees with the buffer view.')
  if (mode === 'ATTRIBUTES') {
    if (
      width % 4 ||
      !['NONE', 'EXPONENTIAL', 'OCTAHEDRAL', 'QUATERNION', 'COLOR'].includes(filter) ||
      (filter === 'QUATERNION' && width !== 8) ||
      (filter === 'COLOR' && ext !== 'KHR_meshopt_compression') ||
      (['OCTAHEDRAL', 'COLOR'].includes(filter) && width !== 4 && width !== 8)
    )
      invalid('Unsupported meshopt attribute stride or filter.')
  } else if (
    !['TRIANGLES', 'INDICES'].includes(mode) ||
    (mode === 'TRIANGLES' && count % 3) ||
    ![2, 4].includes(width) ||
    filter !== 'NONE'
  )
    invalid('Invalid meshopt index mode, stride, count or filter.')
  const bytes = new Uint8Array(size)
  try {
    decoder.decodeGltfBuffer(bytes, count, width, new Uint8Array(source.bytes, offset, length), mode, filter)
  } catch {
    invalid('Meshopt decompression failed. Check the compressed stream or export uncompressed glTF.')
  }
  return bytes
}

export async function link(d: Row, input: ModelInput, warnings: string[]): Promise<Contents> {
  const blobs = array(d.buffers, MODEL_MAX_FILES, 'buffers', true)
  const views = array(d.bufferViews, 16384, 'buffer views', true)
  const images = array(d.images, MODEL_MAX_TEXTURES, 'images')
  const textures = array(d.textures, MODEL_MAX_TEXTURES, 'textures')
  const samplers = array(d.samplers, MODEL_MAX_TEXTURES, 'texture samplers')
  const resources: Contents = {
    chunks: [],
    binaryLength: 0,
    views: [],
    pixels: 0,
    resolution: [0, 0],
    textures: textures.length,
  }
  const used = new Set<string>()
  const resolved = new Map<string, string>()
  function lookup(uri: unknown) {
    if (typeof uri !== 'string') invalid('Supply the missing .bin or image file beside the model.')
    if (uri.startsWith('data:')) {
      const comma = uri.indexOf(',')
      if (
        comma < 0 ||
        comma > 64 ||
        !/^data:(application\/(octet-stream|gltf-buffer)|image\/(png|jpeg|webp|ktx2));base64$/i.test(
          uri.slice(0, comma),
        )
      )
        invalid('Use base64 glTF buffer, PNG, JPEG, KTX2 or WebP data URIs.')
      let decoded: string
      try {
        decoded = atob(uri.slice(comma + 1))
      } catch {
        return invalid('Malformed base64 data URI.')
      }
      const data = new Uint8Array(decoded.length)
      for (let i = 0; i < decoded.length; i++) data[i] = decoded.charCodeAt(i)
      return data.buffer
    }
    const path = companionName(uri, true)
    // An ordinary multiple-file picker exposes basenames only. Allow a
    // nested reference when that basename is unambiguous in the whole set.
    const key = input.dependencies.has(path) ? path : path.split('/').at(-1)!
    const bytes = input.dependencies.get(key)
    if (!bytes) invalid('Missing companion “' + path + '”. Select it together with the model.')
    if (resolved.has(key) && resolved.get(key) !== path)
      invalid(
        'Ambiguous companion “' + key + '”. Flatten the paths in the source or export a self-contained GLB.',
      )
    resolved.set(key, path)
    used.add(key)
    return bytes
  }
  function push(data: Uint8Array) {
    const start = resources.binaryLength
    resources.binaryLength += (data.byteLength + 3) & ~3
    if (resources.binaryLength > MODEL_MAX_BYTES) invalid('Expanded buffers exceed 32 MiB.')
    resources.chunks.push(data)
    return start
  }
  const codecs = meshopt.filter((k) => d.extensionsUsed.includes(k))
  let decoder: Decoder | undefined
  if (codecs.length) {
    try {
      decoder = (await import('three/addons/libs/meshopt_decoder.module.js')).MeshoptDecoder
      if (!decoder.supported) throw Error()
      await decoder.ready
    } catch {
      invalid('Meshopt decompression requires WebAssembly. Export uncompressed glTF for this browser.')
    }
  }
  if (input.binary && blobs[0]?.uri !== undefined) invalid('GLB contains an unreferenced binary chunk.')
  const data: BufferData[] = blobs.map((b, i) => {
    object(b, 'buffer')
    const length = integer(b.byteLength, MODEL_MAX_BYTES, 'buffer byteLength', 1)
    const fallback = codecs.find((k) => b.extensions?.[k]?.fallback === true)
    const embedded = i === 0 && b.uri === undefined && !!input.binary
    if (!embedded && b.uri === undefined && codecs.length) {
      // The uncompressed view may point into a declared placeholder.
      // It has no data and must never be readable except through the codec.
      return { start: 0, length, fallback }
    }
    const bytes = embedded ? input.binary : lookup(b.uri)
    if (!bytes || bytes.byteLength < length || bytes.byteLength > length + (embedded ? 3 : 0))
      invalid('Buffer ' + i + ' length does not match the file. Check its companion or GLB padding.')
    return { start: push(new Uint8Array(bytes, 0, length)), bytes, length, fallback }
  })
  let viewBytes = 0
  for (const v of views) {
    object(v, 'buffer view')
    const entry = get(data, v.buffer, 'buffer reference')
    const offset = integer(v.byteOffset ?? 0, entry.length, 'view offset')
    const size = integer(v.byteLength, entry.length - offset, 'view length', 1)
    if (v.byteStride !== undefined && integer(v.byteStride, 252, 'view stride', 4) % 4)
      invalid('Vertex stride must be a multiple of four.')
    viewBytes += size
    if (viewBytes > 96 * 1024 ** 2) invalid('Referenced buffer views exceed 96 MiB.')
    const compressed = codecs.filter((k) => v.extensions?.[k] !== undefined)
    const codec = compressed[0]
    if (compressed.length > 1) invalid('Choose a single meshopt extension per buffer view.')
    if (
      (!entry.bytes && (!codec || !d.extensionsRequired?.includes(codec))) ||
      (entry.fallback && entry.fallback !== codec)
    )
      invalid('Missing buffer. A meshopt placeholder may only back compressed views with the required codec.')
    if (codec && decoder) {
      const unpacked = unpackView(v, codec, data, size, MODEL_MAX_BYTES - resources.binaryLength, decoder)
      resources.views.push(new DataView(unpacked.buffer))
      v.byteOffset = push(unpacked)
      delete v.extensions[codec]
    } else {
      if (!entry.bytes) invalid('Missing buffer data.')
      resources.views.push(new DataView(entry.bytes, offset, size))
      v.byteOffset = entry.start + offset
    }
    v.buffer = 0
  }
  if (d.extensionsUsed.includes(dracoKey)) {
    const { expandDraco } = await import('./draco')
    await expandDraco(d, resources, push, warnings)
  }
  const basisImages = new Set<number>()
  for (const t of textures) {
    object(t, 'texture')
    if (t.extensions?.[basisKey] !== undefined) {
      const source = integer(t.extensions[basisKey]?.source, images.length - 1, 'KTX2 image')
      t.source = source
      basisImages.add(source)
      delete t.extensions[basisKey]
      delete t.extensions.EXT_texture_webp
    }
  }
  if (basisImages.size)
    warnings.push(
      'KTX2 converted locally to RGBA for preview and playback. Mipmaps are regenerated. The source stays compressed.',
    )
  const transcode = basisImages.size ? await (await import('./basis')).makeTranscoder() : undefined
  for (const key of ['extensionsUsed', 'extensionsRequired'])
    if (d[key]) d[key] = d[key].filter((k: string) => !codecs.includes(k) && k !== basisKey && k !== dracoKey)
  for (const [index, image] of images.entries()) {
    object(image, 'image')
    let bytes: ArrayBuffer
    if (image.uri !== undefined) {
      if (image.bufferView !== undefined) invalid('An image cannot supply both a URI and a buffer view.')
      bytes = lookup(image.uri)
      delete image.uri
    } else {
      const view = get(resources.views, image.bufferView, 'image buffer view')
      bytes = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer
      if (!basisImages.has(index)) {
        bytes = imagePayload(bytes)
        if (bytes.byteLength !== view.byteLength) {
          const original = views[image.bufferView]
          image.bufferView = views.length
          views.push({ buffer: 0, byteOffset: original.byteOffset, byteLength: bytes.byteLength })
        }
      }
    }
    if (transcode && basisImages.has(index)) {
      if (image.mimeType !== undefined && image.mimeType !== 'image/ktx2')
        invalid('Incorrect image type for KHR_texture_basisu.')
      bytes = await transcode(bytes, MODEL_MAX_PIXELS - resources.pixels)
      image.mimeType = 'image/png'
      delete image.bufferView
    }
    if (image.bufferView === undefined) {
      image.bufferView = views.length
      views.push({ buffer: 0, byteOffset: push(new Uint8Array(bytes)), byteLength: bytes.byteLength })
    }
    const { mime, width, height } = inspectImage(bytes)
    if (image.mimeType !== undefined && image.mimeType !== mime)
      invalid('A texture MIME type does not match its data.')
    image.mimeType = mime
    resources.pixels += width * height
    if (resources.pixels > MODEL_MAX_PIXELS) invalid('Model textures exceed 33,554,432 decoded pixels.')
    if (width * height > resources.resolution[0] * resources.resolution[1])
      resources.resolution = [width, height]
  }
  if (used.size !== input.dependencies.size)
    invalid('Remove unrelated files. Only referenced dependencies are stored with the project.')
  for (const t of textures) {
    object(t, 'texture')
    const ext = t.extensions?.EXT_texture_webp
    get(images, ext?.source ?? t.source, 'texture source')
    if (t.sampler !== undefined) get(samplers, t.sampler, 'texture sampler')
  }
  d.buffers = [{ byteLength: resources.binaryLength }]
  return resources
}

export interface Access {
  shape: string
  component: number
  count: number
  max: number
  min: number
  read: (index: number, lane?: number) => number
}

export function checkAccessors(d: Row, resources: Contents) {
  const accessors = array(d.accessors, 16384, 'accessors', true)
  let expanded = 0
  const sizes: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
  const componentSize: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
  function reader(view: DataView, type: number) {
    if (type === 5126) return (offset: number) => view.getFloat32(offset, true)
    if (type === 5125) return (offset: number) => view.getUint32(offset, true)
    if (type === 5123) return (offset: number) => view.getUint16(offset, true)
    if (type === 5122) return (offset: number) => view.getInt16(offset, true)
    if (type === 5120) return (offset: number) => view.getInt8(offset)
    return (offset: number) => view.getUint8(offset)
  }
  const specs: Access[] = accessors.map((a, i) => {
    object(a, 'accessor')
    if (
      typeof a.type !== 'string' ||
      !Object.hasOwn(sizes, a.type) ||
      !Number.isInteger(a.componentType) ||
      !Object.hasOwn(componentSize, a.componentType)
    )
      invalid('Unsupported accessor format at ' + i + '.')
    const count = integer(a.count, 6_000_000, 'accessor count', 1)
    const lanes = sizes[a.type],
      size = componentSize[a.componentType],
      block = size * lanes
    if (
      a.normalized !== undefined &&
      (typeof a.normalized !== 'boolean' || (a.normalized && a.componentType >= 5125))
    )
      invalid('Invalid normalized accessor.')
    expanded += count * lanes * 4
    if (expanded > 128 * 1024 ** 2) invalid('Expanded accessor data exceeds 128 MiB.')
    function section(source: Row, component: number, width: number, rows: number, strided = false) {
      const view = get(resources.views, source.bufferView, 'accessor buffer view')
      const row = d.bufferViews[source.bufferView]
      const offset = integer(source.byteOffset ?? 0, view.byteLength, 'accessor offset')
      const stride = strided ? (row.byteStride ?? width) : width
      if (
        (!strided && row.byteStride !== undefined) ||
        stride < width ||
        stride % componentSize[component] ||
        offset % componentSize[component] ||
        (view.byteOffset + offset) % componentSize[component] ||
        offset + (rows - 1) * stride + width > view.byteLength
      )
        invalid('Invalid stride, alignment or range for accessor ' + i + '.')
      const load = reader(view, component)
      return (index: number, lane: number) => load(offset + index * stride + lane * componentSize[component])
    }
    let sample: (index: number, lane: number) => number
    if (a.bufferView !== undefined) sample = section(a, a.componentType, block, count, true)
    else {
      if (a.byteOffset !== undefined) invalid('An unbacked accessor cannot specify an offset.')
      sample = () => 0
    }
    if (a.sparse !== undefined) {
      const sparse = object(a.sparse, 'sparse accessor')
      const n = integer(sparse.count, Math.min(count, 1_000_000), 'sparse count', 1)
      const idx = object(sparse.indices, 'sparse indices'),
        values = object(sparse.values, 'sparse values')
      if (![5121, 5123, 5125].includes(idx.componentType)) invalid('Use unsigned sparse indices.')
      const index = section(idx, idx.componentType, componentSize[idx.componentType], n)
      const value = section(values, a.componentType, block, n)
      if (lanes > 4) invalid('Sparse matrices must be expanded to dense accessors.')
      const map = new Int32Array(count)
      let last = -1
      for (let j = 0; j < n; j++) {
        const entry = index(j, 0)
        if (entry <= last || entry >= count)
          invalid('Sparse indices must increase strictly within the accessor count.')
        map[entry] = j + 1
        last = entry
      }
      const dense = sample
      sample = (row, lane) => (map[row] ? value(map[row] - 1, lane) : dense(row, lane))
    }
    let min = Infinity,
      max = -Infinity
    for (let row = 0; row < count; row++)
      for (let lane = 0; lane < lanes; lane++) {
        const v = sample(row, lane)
        if (!Number.isFinite(v) || Math.abs(v) > 1e10) invalid('Invalid numeric data in accessor ' + i + '.')
        min = Math.min(min, v)
        max = Math.max(max, v)
      }
    for (const key of ['min', 'max']) {
      if (
        a[key] !== undefined &&
        (!Array.isArray(a[key]) || a[key].length !== lanes || !a[key].every(Number.isFinite))
      )
        invalid('Invalid accessor bounds.')
    }
    return {
      shape: a.type,
      component: a.componentType,
      count,
      max,
      min,
      read: (row: number, lane = 0) => sample(row, lane),
    }
  })
  return { specs, expanded }
}
