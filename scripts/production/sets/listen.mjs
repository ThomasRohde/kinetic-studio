// Laboratory stems from the native deterministic mixer. Intended only for
// tuning. Use the public Studio export for release WAV and movie delivery.
import { load } from './kit.mjs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
const { planSound } = await load('sound/events')
const { generate, mixdown } = await load('sound/mix')
const { parseDocument } = await load('core/index')
const [src, folder, filter = 'all', start = 0, length] = process.argv.slice(2)
const doc = parseDocument(await readFile(src, 'utf8'))
const score = planSound(doc, {}, { production: true })
const mix = doc.sound?.mix ?? {}
for (const group of filter.split(',')) {
  const keep = (item) => group === 'all' || group.split('+').includes(item.kind)
  const filtered = { ...score, streams: score.streams.filter(keep), hits: score.hits.filter(keep) }
  const duration = Number(length ?? score.duration - Number(start))
  const result = mixdown(filtered, generate(filtered, null, mix), mix, undefined, {
    rate: 48000,
    start: Number(start),
    duration,
  })
  const data = Buffer.alloc(44 + result.left.length * 4)
  data.write('RIFF', 0)
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(result.rate, 24)
  data.writeUInt32LE(result.rate * 4, 28)
  data.writeUInt16LE(4, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(data.length - 44, 40)
  for (let i = 0; i < result.left.length; i++) {
    data.writeInt16LE(Math.round(32767 * result.left[i]), 44 + 4 * i)
    data.writeInt16LE(Math.round(32767 * result.right[i]), 46 + 4 * i)
  }
  const out = folder + '/' + group + '.wav'
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, data)
  console.log(
    out,
    duration + 's',
    'hits',
    filtered.hits.length,
    'tracks',
    filtered.streams.length,
    'peak',
    result.peak,
    'rms',
    result.rms,
    'compressed',
    result.compressedFrames,
    'limited',
    result.limited,
  )
}
