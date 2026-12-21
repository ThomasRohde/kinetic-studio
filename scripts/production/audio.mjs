/** Offline engineering audit. The optional local master and authoring log
 * are read-only inputs. Output WAVs and independent scene copies stay
 * outside the website and source bundles. Run from the repository root. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { cpus } from 'node:os'
import { parseArgs } from 'node:util'
import { runnerImport } from 'vite'
import { benchCommands } from './friction.mjs'

const { values } = parseArgs({
  options: {
    reference: { type: 'string' },
    out: { type: 'string', default: '.test/p23/audio/measure' },
  },
})
const out = resolve(values.out)
await mkdir(out, { recursive: true })
const load = async (path) => (await runnerImport(resolve('src', path + '.ts'))).module
const { createDocument, applyCommands, serializeDocument, parseDocument } = await load('core/document')
const { audioPlan } = await load('sound/workload')
const { planSound } = await load('sound/events')
const { mixBlocks, generate } = await load('sound/mix')
const { waveBlocks } = await load('render/audio')
const { importProject } = await load('assets/package')
const kernel = new WebAssembly.Module(await readFile('src/sound/sdt.wasm'))
const report = { node: process.version, cpu: cpus()[0].model, reference: null, takes: {} }
const hash = (data) => createHash('sha256').update(data).digest('hex')

function loudness(file) {
  const { stderr, status, error } = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-vn',
      '-filter:a',
      'loudnorm=print_format=json',
      '-f',
      'null',
      '-',
    ],
    { windowsHide: true, encoding: 'utf8' },
  )
  if (error) throw error
  assert.equal(status, 0, stderr)
  const { input_i, input_tp } = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1))
  return { integratedLufs: Number(input_i), truePeakDb: Number(input_tp) }
}

async function take(label, doc) {
  const plan = audioPlan(doc)
  assert.deepEqual(plan.blockers, [])
  const start = performance.now()
  const score = planSound(doc, {}, { production: true })
  const mix = doc.sound.mix ?? {}
  const setup = performance.now() - start
  assert.equal(score.dropped, 0)
  async function measure(blockSize, save) {
    const begin = performance.now()
    const iterator = mixBlocks(score, generate(score, kernel, mix), mix, undefined, undefined, {
      blockSize,
      strict: true,
    })
    let stats,
      n = 0,
      blocks = 0,
      clipped = 0,
      l2 = 0,
      r2 = 0,
      delta = 0,
      boundary = 0,
      l0 = 0,
      r0 = 0
    const lsha = createHash('sha256'),
      rsha = createHash('sha256')
    async function* audio() {
      while (true) {
        const { value, done } = iterator.next()
        if (done) {
          stats = value
          return
        }
        const { left, right, rate, offset } = value
        assert.equal(offset, n)
        assert.equal(left.length, right.length)
        assert.equal(rate, plan.rate)
        assert(left.length <= blockSize)
        blocks++
        lsha.update(left)
        rsha.update(right)
        for (let i = 0; i < left.length; i++) {
          const l = left[i],
            r = right[i]
          const step = Math.max(Math.abs(l - l0), Math.abs(r - r0))
          if (!i && n) boundary = Math.max(boundary, step)
          delta = Math.max(delta, step)
          if (Math.abs(l) >= 1 || Math.abs(r) >= 1) clipped++
          l2 += l * l
          r2 += r * r
          l0 = l
          r0 = r
        }
        n += left.length
        yield value
      }
    }
    const file = resolve(out, label + '.wav')
    let wav
    if (save) {
      const blob = await waveBlocks(audio(), 48000, 16, new AbortController().signal)
      assert.equal(blob.size, plan.estimatedBytes)
      wav = new Uint8Array(await blob.arrayBuffer())
      await writeFile(file, wav)
    } else
      for await (const _ of audio()) {
        /* drain without retaining PCM */
      }
    const elapsed = performance.now() - begin
    assert.equal(stats.limited, 0)
    assert.equal(n, plan.frames)
    assert.equal(clipped, 0)
    const active = stats.channels.filter((c) => c.peak > 0)
    assert.equal(active.length, plan.sources)
    const streamSha = [lsha.digest('hex'), rsha.digest('hex')]
    return {
      blockSize,
      blocks,
      elapsed,
      streamSha,
      sha256: wav && hash(wav),
      active: active.map(({ id, peak }) => ({ id, peak })),
      maxVoices: stats.maxVoices,
      voiceSeconds: stats.seconds,
      clipped,
      limited: stats.limited,
      peak: stats.peak,
      rms: stats.rms,
      stereoRms: [Math.sqrt(l2 / n), Math.sqrt(r2 / n)],
      balanceDb: 10 * Math.log10(l2 / r2),
      preLimiterPeak: stats.inputPeak,
      preLimiterOverFrames: stats.over,
      compressedFrames: stats.compressedFrames,
      largestStep: delta,
      largestBoundaryStep: boundary,
      ...(save ? loudness(file) : {}),
    }
  }
  const main = await measure(12000, true)
  const repeat = await measure(8191, false)
  assert.deepEqual(main.streamSha, repeat.streamSha, label + ' samples changed with block size')
  const { streamSha, elapsed, blockSize, blocks, largestBoundaryStep } = repeat
  report.takes[label] = {
    revision: doc.revision,
    format: doc.version,
    plan,
    setupMs: setup,
    ...main,
    repeat: { streamSha, elapsed, blockSize, blocks, largestBoundaryStep },
  }
  console.log(
    label,
    plan.duration + 's',
    main.maxVoices + ' voices',
    main.voiceSeconds + ' voice-seconds',
    Math.round(main.elapsed) + ' ms',
    main.sha256,
  )
  await writeFile(resolve(out, 'audio.json'), JSON.stringify(report, null, 2))
}

async function fixture(label, doc) {
  const serialized = serializeDocument(doc)
  await writeFile(resolve(out, label + '.kinetic.json'), serialized)
  const copy = parseDocument(JSON.parse(serialized))
  await take(label, copy)
}
await fixture(
  'friction-bench',
  applyCommands(
    createDocument('Friction bench · acoustic fixture', 'kinetic.friction-bench'),
    benchCommands(),
  ),
)

if (values.reference) {
  const local = (file) => readFile(resolve(values.reference, 'kinetic', file))
  const bytes = await local('leviathan.kinetic.json')
  const history = await local('webmcp-batches.json')
  const master = await importProject(new Blob([bytes]), {})
  assert.equal(hash(bytes), '8664a65aa3c14d778929ce01146a43a020c220de44f81a4d0723cab02c8f29ee')
  assert.equal(hash(history), 'a598042c1ca680cce85c240f24447fbe696e2f51f57c606ce97b0e26bab1e2bb')
  report.reference = {
    sha256: hash(bytes),
    historySha256: hash(history),
    revision: master.revision,
    nodes: master.nodes.length,
  }
  assert.equal(master.revision, 44)
  assert.equal(master.nodes.length, 3996)
  assert.equal(master.sound.sources.length, 6)
  const missing = JSON.parse(history)
    .batches.find((b) => b.revision === 33)
    .commands.filter((c) => c.op === 'sound' && !master.sound.sources.some((s) => s.targetId === c.ids[0]))
  assert.equal(missing.length, 5)
  await take('six', master)
  // Reintroduce just the omitted bindings on an independent copy. Preserve
  // all six final gains, the final camera tracks and the complete geometry.
  const eleven = applyCommands(master, missing)
  await fixture('eleven', eleven)
  // One slower complete traverse. Every motor, sheath and belt still reads
  // the keyed machine. Stretch camera and mechanism time by the same factor.
  const longer = parseDocument({
    ...eleven,
    name: 'BWE-09 · half-speed engineering take',
    timeline: { ...eleven.timeline, duration: 156 },
    motions: eleven.motions.map((m) =>
      m.kind !== 'keys'
        ? m
        : {
            ...m,
            keys: m.keys.map((k) => ({ ...k, time: 2 * k.time })),
          },
    ),
  })
  const add = (id, driveId, reference, gain, note, material) => ({
    op: 'sound',
    ids: [id],
    patch: {
      preset: material === 'belt' ? 'rubber' : 'steel',
      impact: 0,
      slip: 0,
      roll: 0,
      roughness: material ? 0.61 : 0.51,
      gain,
      ...(note ? { note } : {}),
      bindings: [
        {
          driveId,
          axis: 'z',
          property: 'rotation',
          reference,
          ...(material ? { kind: 'friction', material, pressure: 0.85 } : { kind: 'motor' }),
        },
      ],
    },
  })
  const sixteen = applyCommands(longer, [
    add('fan1_fanFrame', 'fan1Blades', 390, -13, 167),
    add('fan3_fanFrame', 'fan3Blades', 344, -15, 181),
    add('crownS0', 'crownS0', 24, -13, null, 'cable'),
    add('crownP0', 'crownP0', 24, -13, null, 'cable'),
    add('roll75', 'roll75', 277, -11, null, 'belt'),
  ])
  await fixture('sixteen', sixteen)
  assert.equal(hash(await local('leviathan.kinetic.json')), hash(bytes))
  assert.equal(hash(await local('webmcp-batches.json')), hash(history))
}
