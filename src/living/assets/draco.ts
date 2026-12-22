import { invalid } from '../../core/errors'
import { array, get, integer, object, type Contents, type Row } from './check'
import { codec } from './codec'
import { MODEL_MAX_BYTES, MODEL_MAX_NODES, MODEL_MAX_VERTICES } from './schema'

const dracoKey = 'KHR_draco_mesh_compression'

const format: Record<number, [string, number]> = {
  5120: ['DT_INT8', 1],
  5121: ['DT_UINT8', 1],
  5122: ['DT_INT16', 2],
  5123: ['DT_UINT16', 2],
  5125: ['DT_UINT32', 4],
  5126: ['DT_FLOAT32', 4],
}

// Materialize the glTF extension into ordinary accessors. This allows exactly
// the same numeric, topology, weight, skeleton and animation checks as GLB.
export async function expandDraco(
  d: Row,
  data: Contents,
  push: (bytes: Uint8Array) => number,
  warnings: string[],
) {
  const compressed: Row[] = []
  for (const mesh of array(d.meshes, MODEL_MAX_NODES, 'meshes', true)) {
    for (const primitive of array(mesh?.primitives, 1024, 'primitives', true)) {
      if (primitive?.extensions?.[dracoKey] !== undefined) compressed.push(primitive)
    }
  }
  if (!compressed.length || compressed.length > 8192) invalid('Expected 1–8,192 ' + dracoKey + ' primitives.')
  const accessors = array(d.accessors, 16384, 'accessors', true)
  const sources = data.views.slice()
  const draco = await codec('draco')
  const seen = new Map<Row, string>()
  let adjusted = 0
  for (const p of compressed) {
    const c = object(p.extensions[dracoKey], 'Draco compression')
    const view = get(sources, c.bufferView, 'Draco byte range')
    const attributes = object(p.attributes, 'Draco primitive attributes')
    const bindings = object(c.attributes, 'Draco compressed attributes')
    if ((p.mode ?? 4) !== 4 || Object.keys(bindings).length > 32 || bindings.POSITION === undefined)
      invalid('Use indexed Draco triangles with a compressed position attribute.')
    const position = object(get(accessors, attributes.POSITION, 'Draco POSITION'), 'position accessor')
    const points = integer(position.count, MODEL_MAX_VERTICES, 'Draco vertex count', 1)
    const indices = object(get(accessors, p.indices, 'Draco indices'), 'indices accessor')
    const count = integer(indices.count, 6_000_000, 'Draco index count', 3)
    if (
      count % 3 ||
      indices.type !== 'SCALAR' ||
      ![5121, 5123, 5125].includes(indices.componentType) ||
      indices.normalized
    )
      invalid('Draco requires unsigned triangle indices.')
    const entries = Object.entries(bindings).map(([semantic, id]) => {
      const a = object(get(accessors, attributes[semantic], 'Draco ' + semantic), 'attribute accessor')
      if (
        a.count !== points ||
        !['SCALAR', 'VEC2', 'VEC3', 'VEC4'].includes(a.type) ||
        !Number.isInteger(a.componentType) ||
        !Object.hasOwn(format, a.componentType)
      )
        invalid('Invalid Draco attribute layout for ' + semantic + '.')
      const lanes = ['', 'SCALAR', 'VEC2', 'VEC3', 'VEC4'].indexOf(a.type)
      const [type, width] = format[a.componentType]
      return {
        id: integer(id, 65535, 'Draco attribute id'),
        a,
        lanes,
        type,
        length: width * lanes * points,
        semantic,
      }
    })
    if (data.binaryLength + entries.reduce((n, row) => n + row.length, 4 * count) > MODEL_MAX_BYTES)
      invalid('Draco expansion exceeds 32 MiB. Reduce the model or split it into smaller parts.')
    const encoded = new Int8Array(view.buffer, view.byteOffset, view.byteLength)
    if (
      view.byteLength < 11 ||
      String.fromCharCode(...encoded.subarray(0, 5)) !== 'DRACO' ||
      encoded[7] !== 1
    )
      invalid('Invalid compressed Draco mesh header.')
    const decoder = new draco.Decoder(),
      mesh = new draco.Mesh()
    function store(a: Row, id: string, n: number, fill: (address: number) => boolean) {
      const key = c.bufferView + '/' + id
      if (seen.has(a)) {
        if (seen.get(a) !== key) invalid('Conflicting compressed accessor assignments.')
        return
      }
      if (a.sparse) invalid('Expand sparse Draco attributes before import.')
      seen.set(a, key)
      const address = draco._malloc(n)
      if (!address) invalid('The Draco decoder reached its memory limit.')
      try {
        if (!fill(address)) invalid('Draco failed to unpack attribute ' + id + '.')
        const bytes = new Uint8Array(draco.HEAPU8.buffer, address, n).slice()
        if (id === 'WEIGHTS_0' && a.componentType === 5126) {
          // Quantization can put weights slightly outside [0,1]. Preserve
          // materially invalid values for the standard validation to reject.
          const weights = new Float32Array(bytes.buffer)
          for (let i = 0; i < weights.length; i++) {
            const w = weights[i]
            if ((w < 0 && w >= -0.01) || (w > 1 && w <= 1.01)) {
              weights[i] = Math.max(0, Math.min(w, 1))
              adjusted++
            }
          }
        }
        a.bufferView = d.bufferViews.length
        delete a.byteOffset
        d.bufferViews.push({ buffer: 0, byteOffset: push(bytes), byteLength: bytes.length })
        data.views.push(new DataView(bytes.buffer))
      } finally {
        draco._free(address)
      }
    }
    try {
      const status = decoder.DecodeArrayToMesh(encoded, encoded.byteLength, mesh)
      if (!status.ok() || !mesh.ptr || mesh.num_points() !== points || mesh.num_faces() * 3 !== count)
        invalid('Draco mesh disagrees with its declared vertex or triangle count.')
      store(indices, 'indices', count * 4, (address) =>
        decoder.GetTrianglesUInt32Array(mesh, count * 4, address),
      )
      indices.componentType = 5125
      for (const row of entries) {
        const attr = decoder.GetAttributeByUniqueId(mesh, row.id)
        if (!attr?.ptr || attr.num_components() !== row.lanes)
          invalid('Missing Draco attribute or component mismatch for ' + row.semantic + '.')
        store(row.a, row.semantic, row.length, (address) =>
          decoder.GetAttributeDataArrayForAllPoints(mesh, attr, draco[row.type], row.length, address),
        )
      }
    } finally {
      draco.destroy(mesh)
      draco.destroy(decoder)
    }
    delete p.extensions[dracoKey]
  }
  if (adjusted)
    warnings.push(
      'Clamped ' +
        adjusted +
        ' slightly out-of-range Draco skin weights after quantization. Original bytes are retained.',
    )
}
