// node src/living/assets/prepare-wildlife.mjs <folder with the three author glTF files>
// Only the 2021 Ultimate Animated Animal Pack files at the exact hashes below
// are accepted. No network, compression, Blender or generated fallback.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const hashes = {
  Stag: '170b964909d16d1ab4d428b1d714f25016913d32481acd9c3d62923192583be6',
  Deer: 'b8afd0647e7a74332ce802c8326dfefe1a2b76da67ab925a631aaddb5ae9bdd4',
  Wolf: 'cc02e9d128b5715f352ee8bea086f97a35f1d875d240de99b0f9f2775c37d415',
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const prefix = 'data:application/octet-stream;base64,'
function pack(original) {
  const doc = JSON.parse(original)
  if (doc.buffers.length !== 1 || !doc.buffers[0].uri.startsWith(prefix) || doc.images)
    throw Error('Unexpected glTF dependencies')
  const bytes = Buffer.from(doc.buffers[0].uri.slice(prefix.length), 'base64')
  const accessors = [],
    bufferViews = [],
    chunks = [],
    byAccessor = new Map(),
    byBytes = new Map()
  let offset = 0
  function retain(index) {
    if (byAccessor.has(index)) return byAccessor.get(index)
    const a = doc.accessors[index]
    const b = doc.bufferViews[a.bufferView]
    const start = b.byteOffset ?? 0
    const part = bytes.subarray(start, start + b.byteLength)
    const h = digest(part)
    let view = byBytes.get(h)
    if (view === undefined) {
      view = bufferViews.length
      byBytes.set(h, view)
      bufferViews.push({ ...b, byteOffset: offset })
      const padding = (4 - (part.length % 4)) % 4
      chunks.push(part, Buffer.alloc(padding))
      offset += part.length + padding
    }
    const next = accessors.length
    accessors.push({ ...a, bufferView: view })
    byAccessor.set(index, next)
    return next
  }
  for (const mesh of doc.meshes)
    for (const p of mesh.primitives) {
      p.indices = retain(p.indices)
      for (const key of Object.keys(p.attributes)) p.attributes[key] = retain(p.attributes[key])
    }
  for (const skin of doc.skins) skin.inverseBindMatrices = retain(skin.inverseBindMatrices)
  doc.animations = ['Walk', 'Idle', 'Eating', 'Gallop'].map((name) =>
    doc.animations.find((c) => c.name === name),
  )
  for (const clip of doc.animations)
    for (const sampler of clip.samplers) {
      sampler.input = retain(sampler.input)
      sampler.output = retain(sampler.output)
    }
  doc.accessors = accessors
  doc.bufferViews = bufferViews
  doc.buffers = [{ byteLength: offset }]
  doc.asset.copyright = 'Quaternius · CC0 1.0'
  const text = Buffer.from(JSON.stringify(doc))
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
  const head = Buffer.alloc(20)
  head.write('glTF')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(28 + json.length + offset, 8)
  head.writeUInt32LE(json.length, 12)
  head.write('JSON', 16)
  const bin = Buffer.alloc(8)
  bin.writeUInt32LE(offset, 0)
  bin.write('BIN', 4)
  return Buffer.concat([head, json, bin, ...chunks])
}

if (!process.argv[2]) throw Error('Supply the official Quaternius glTF folder.')
const target = new URL('../../../public/living/', import.meta.url)
mkdirSync(target, { recursive: true })
for (const [name, sha] of Object.entries(hashes)) {
  const input = readFileSync(join(process.argv[2], name + '.gltf'))
  if (digest(input) !== sha)
    throw Error(name + ' differs from the reviewed source. Check its provenance first.')
  const glb = pack(input)
  writeFileSync(new URL(name + '.glb', target), glb)
  console.log(name, glb.length, digest(glb))
}
