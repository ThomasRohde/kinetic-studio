// One recorded word, authored pose cues and an editable Studio sound binding.
// The script only reads a local copy. Source and licence in docs/living-voice.md.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { cam, load, set } from './kit.mjs'

const [input, folder = '.test/voice'] = process.argv.slice(2)
if (!input) throw Error('Supply the original CC0 Blender.wav, then an optional output directory.')
const source = {
  title: 'LL-Q1860 (eng)-Status 401-Blender.wav',
  speakerAndRecorder: 'Status 401',
  date: '2026-01-21',
  recording: 'https://commons.wikimedia.org/wiki/File:LL-Q1860_(eng)-Status_401-Blender.wav',
  original: 'https://upload.wikimedia.org/wikipedia/commons/0/0b/LL-Q1860_%28eng%29-Status_401-Blender.wav',
  rights: 'https://creativecommons.org/publicdomain/zero/1.0/',
  hash: 'da01f63d3e5bcb71d84498f73bd96ed38297bbf073cee738a434dea727553c63',
}
const hash = (b) => createHash('sha256').update(b).digest('hex')
assert.equal((await stat(input)).size, 96812, 'Expected the original, unprocessed 96,812-byte recording.')
const bytes = await readFile(input)
assert.equal(hash(bytes), source.hash, 'Recording differs from the take used to time the cues.')

// The original RIFF length falls four bytes short. Correct the container
// length only and verify every PCM byte before sending it to the importer.
assert.equal(bytes.readUInt32LE(4), 96800)
assert.equal(bytes.readUInt32LE(40), bytes.length - 44)
const pcmHash = hash(bytes.subarray(44))
bytes.writeUInt32LE(bytes.length - 8, 4)
assert.equal(hash(bytes.subarray(44)), pcmHash)
const correctedHash = hash(bytes)

// Node lacks Web Audio. Decode only this pinned 48 kHz mono PCM16 fixture.
// Studio still checks the header, asset budget, payload hash and decoded length
// on registration and on reopening through the regular package reader.
const nativeOffline = globalThis.OfflineAudioContext
globalThis.OfflineAudioContext = class {
  async decodeAudioData(data) {
    const b = Buffer.from(data)
    assert.equal(hash(b), correctedHash)
    assert.equal(b.readUInt16LE(20), 1)
    assert.equal(b.readUInt16LE(22), 1)
    assert.equal(b.readUInt32LE(24), 48000)
    assert.equal(b.readUInt16LE(34), 16)
    assert.equal(b.toString('ascii', 36, 40), 'data')
    assert.equal(b.readUInt32LE(40), b.length - 44)
    const pcm = Float32Array.from(
      { length: (b.length - 44) / 2 },
      (_, i) => b.readInt16LE(44 + 2 * i) / 32768,
    )
    return { numberOfChannels: 1, sampleRate: 48000, length: pcm.length, getChannelData: () => pcm }
  }
}

const { AssetPool } = await load('assets/pool')
const { exportProject, importProject } = await load('assets/package')
const { parseDocument } = await load('core/index')
const { makePerson } = await load('living/people/index')
const { planSound } = await load('sound/events')
const { generate, mixdown } = await load('sound/mix')
const { encodeWav } = await load('render/audio')
const pool = new AssetPool()
const recording = await pool.registerAudio(
  new Blob([bytes], { type: 'audio/wav' }),
  'Blender  •  Status 401  •  Lingua Libre  •  CC0 1.0',
  { id: 'blender-cc0' },
)
const { d, actor, audio, shot, mark, mat, group, box } = set('CUE  /  Diction study', 'cue-24', 3)
d.assets = [recording]
d.timeline.fps = 60
d.climate = { ...d.climate, speed: 0.1, gust: 0, mist: 0 }
Object.assign(d.lighting, {
  intensity: 1.05,
  exposure: 1.01,
  envIntensity: 0.72,
  azimuth: 59,
  elevation: 25,
  background: '#2c414b',
})

// Source times in seconds. A new aligner could supply these two columns.
// The bilabial starts closed. Open on the stressed vowel, narrow across
// the nasal and stop, then release into a shorter, softer second vowel.
const start = 0.75
const mouth = [
  [0, 0],
  [0.238, 0],
  [0.276, 0.42],
  [0.33, 0.91],
  [0.375, 0.74],
  [0.426, 0.27],
  [0.52, 0.15],
  [0.555, 0.1],
  [0.59, 0.38],
  [0.625, 0.57],
  [0.676, 0.45],
  [0.735, 0.2],
  [0.796, 0],
  [1.008, 0],
]
const cues = [
  { time: 0, gaze: [-425, 1030, 1510], expression: 0.07, blink: 0 },
  { time: 0.265, blink: 0 },
  { time: 0.35, blink: 1 },
  { time: 0.459, blink: 0 },
  { time: 0.698, gaze: [125, 785, 1650], expression: 0.2 },
  ...mouth.map(([time, value]) => ({ time: start + time, mouth: value })),
  { time: 1.121, gaze: [110, 771, 1678], expression: 0.1 },
  { time: 1.52, gaze: [99, 765, 1645] },
  { time: 1.93, gaze: [85, 760, 1689], expression: 0.56, blink: 0 },
  { time: 2.013, blink: 0.95 },
  { time: 2.14, blink: 0 },
  { time: 2.91, gaze: [245, 870, 1641], expression: 0.33 },
].sort((a, b) => a.time - b.time)
actor('reader', 'Nico  /  Read 01', 'person', {
  action: 'speak',
  height: 1780,
  helmet: false,
  hairstyle: 'crop',
  skin: '#bd7853',
  hair: '#352620',
  eyes: '#493428',
  suit: '#036474',
  tape: '#ffc574',
  textile: 'knit',
  jaw: 1.045,
  cheeks: 1.045,
  nose: 0.96,
  seed: 56,
  cues,
})
audio('reader', 4, 'felt', {
  foley: false,
  clip: { assetId: recording.id, layer: false, rate: 1, loop: false },
  bindings: [{ kind: 'pulse', phase: start, interval: 8 }],
})
d.sound.mix = { gain: 0, room: 0.05, spatial: 0 }
mat('felt', '#223b4b', 0.93, 0)
mat('cloth', '#385565', 0.96, 0)
mat('walnut', '#81442a', 0.67, 0)
mat('brass', '#d99950', 0.4, 0.56)
group('studio', 'Room  /  Acoustic panels')
box('Felt backing', 'felt', [0, -582, 1230], [3120, 76, 2460])
box('Centre panel', 'cloth', [-48, -532, 1230], [730, 24, 2460])
box('Floor', 'walnut', [0, 0, -31], [3150, 2720, 62])
for (const sign of [-1, 1]) {
  const x = -48 + 373 * sign
  box('Brass trim', 'brass', [x, -531, 1230], [4, 27, 2460])
  for (let i = 0; i < 10; i++)
    box('Diffuser', 'walnut', [x + sign * (34 + i * 44), -525, 1230], [28, 38 + 7 * (i % 3), 2460])
}
d.camera = cam([175, 871, 1681], [6, 25, 1621], 28)
shot('read', 'One word', 3, d.camera, cam([57, 744, 1654], [4, 30, 1632], 27))
mark('portrait', 'Read  /  Face', d.camera)
mark('aperture', 'Review  /  Lips', cam([87, 506, 1612], [12, 72, 1600], 24))
mark('angle', 'Review  /  Profile', cam([-542, 628, 1648], [5, 65, 1624], 26))

const out = resolve(folder, 'projects', 'cue.kinetic')
const product = exportProject(parseDocument(d), pool)
assert.equal(product.ext, 'kinetic')
await mkdir(resolve(folder, 'projects'), { recursive: true })
await writeFile(out, new Uint8Array(await product.blob.arrayBuffer()))

const reader = new AssetPool()
const copy = await readFile(out)
const doc = await importProject(new Blob([copy]), reader)
const [asset] = doc.assets
assert.equal(asset.hash, correctedHash)
const samples = await reader.samples(asset)
if (nativeOffline === undefined) delete globalThis.OfflineAudioContext
else globalThis.OfflineAudioContext = nativeOffline
assert.equal(samples.length, 48384)
assert.equal(hash(Buffer.from(await reader.blob(asset).arrayBuffer()).subarray(44)), pcmHash)
const score = planSound(doc, {}, { production: true })
assert.equal(score.hits.length, 1)
assert.equal(score.streams.length, 0)
assert.equal(score.hits[0].time, start)
const mix = doc.sound.mix
const stems = generate(score, null, mix, new Map([[asset.id, samples]]))
assert.equal(stems.parts.length, 1)
assert.equal(stems.parts[0].offset, 36000)
assert.equal(stems.parts[0].data.length, samples.length)
const result = mixdown(score, stems, mix)
assert.equal(result.left.length, doc.timeline.duration * result.rate)
assert.equal(result.right.length, result.left.length)
assert.ok(result.left.subarray(0, 36000).every((sample) => sample === 0))
assert.equal(score.dropped, 0)
assert.ok(result.peak > 0.25 && result.peak < 0.95)
assert.equal(result.limited, 0)
const wav = Buffer.from(await encodeWav(result.left, result.right, result.rate).arrayBuffer())
await writeFile(resolve(folder, 'cue.wav'), wav)
const rig = makePerson(doc.nodes.find((n) => n.id === 'reader').living.options)
const skin = rig.root.getObjectByName('Skin and lips')
const speech = skin.morphTargetDictionary.speech
const delta = skin.geometry.morphAttributes.position[speech]
// Find the adjacent inner edges of the two lip sheets by their opposite
// signed central speech deltas, independently of vertex numbering.
const extreme = (sign) => {
  let index = 0
  for (let i = 1; i < delta.count; i++) {
    const d = sign * (delta.getZ(i) - delta.getZ(index))
    if (
      d > 0 ||
      (d === 0 &&
        sign * skin.geometry.attributes.position.getZ(i) <
          sign * skin.geometry.attributes.position.getZ(index))
    )
      index = i
  }
  return index
}
const lo = extreme(-1),
  hi = extreme(1)
function measure(time) {
  rig.seek(time, 0.1)
  rig.root.updateMatrixWorld(true)
  const a = skin.getVertexPosition(lo, skin.position.clone())
  const b = skin.getVertexPosition(hi, skin.position.clone())
  const i = Math.round(time * result.rate)
  const window = result.left.subarray(Math.max(0, i - 480), i + 480)
  const rms = Math.sqrt(window.reduce((sum, v) => sum + v * v, 0) / window.length)
  return {
    time,
    mouth: skin.morphTargetInfluences[speech],
    openingMm: a.distanceTo(b),
    center: a.lerp(b, 0.5).toArray(),
    rms,
  }
}
const probes = mouth.map(([t, opening]) => {
  const sample = measure(start + t)
  assert.equal(sample.mouth, opening)
  return sample
})
const [closed, first, bridge, second, release] = [1, 3, 7, 9, 12].map((i) => probes[i])
assert.ok(closed.openingMm < 1 && release.openingMm < 1)
assert.ok(first.openingMm > 8 && bridge.openingMm < 2 && second.openingMm > 5)
assert.ok(first.rms > 0.08 && second.rms > 0.05 && release.rms < 0.02)
for (const probe of [...probes].reverse()) assert.deepEqual(measure(probe.time), probe)
const reverseSeeks = probes.length
const report = {
  source,
  pcmHash,
  asset,
  projectBytes: copy.length,
  projectSha256: hash(copy),
  camera: doc.camera,
  cueOrigin: start,
  pulseFrame: stems.parts[0].offset,
  clipFrames: samples.length,
  clipDuration: samples.length / result.rate,
  duration: result.left.length / result.rate,
  rate: result.rate,
  peak: result.peak,
  rms: result.rms,
  limited: result.limited,
  mixSha256: hash(wav),
  reverseSeeks,
  probes,
}
await writeFile(resolve(folder, 'review.json'), JSON.stringify(report, null, 2) + '\n')
console.log(out, report.projectBytes, report.projectSha256, report.peak, report.rms)
console.table(probes.map(({ time, mouth, openingMm, rms }) => ({ time, mouth, openingMm, rms })))
